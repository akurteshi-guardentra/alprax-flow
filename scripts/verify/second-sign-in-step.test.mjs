import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { secondStepMissing } from '../../supabase/functions/_shared/second-step.ts';

// Runs the real migration in a throwaway in-memory database.
const withApp = '11111111-1111-4111-8111-111111111111';
const unfinished = '22222222-2222-4222-8222-222222222222'; // Started adding an app, never confirmed it.
const plain = '33333333-3333-4333-8333-333333333333';
const tables = ['public.contacts', 'storage.objects'];
let db;

before(async () => {
  const migration = await readFile(new URL('../../supabase/migrations/20261225110000_require_second_sign_in_step.sql', import.meta.url), 'utf8');
  db = new PGlite();
  await db.exec(`create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
    create schema auth; create schema storage;
    create function auth.jwt() returns jsonb language sql stable as $$ select nullif(current_setting('request.jwt.claims',true),'')::jsonb $$;
    create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt()->>'sub')::uuid $$;
    grant usage on schema auth, public, storage to anon, authenticated, service_role;
    create table auth.mfa_factors(user_id uuid, status text);
    insert into auth.mfa_factors values ('${withApp}','verified'),('${unfinished}','unverified');`);
  for (const name of tables) await db.exec(`create table ${name}(user_id uuid, note text);
    grant all on ${name} to anon, authenticated, service_role;
    alter table ${name} enable row level security;
    create policy own_rows on ${name} for all to authenticated using (auth.uid()=user_id) with check (auth.uid()=user_id);
    insert into ${name} values ('${withApp}','a'),('${unfinished}','b'),('${plain}','c');`);
  await db.exec(migration);
  await db.exec(migration); // Applying twice must be harmless.
});
after(async () => { await db?.close(); });

async function as(role, claims, run) {
  await db.exec('BEGIN');
  try {
    await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify(claims)]);
    await db.exec(`set local role ${role}`);
    return await run();
  } finally { await db.exec('ROLLBACK'); }
}
const count = async sql => (await db.query(sql)).rows.length;

for (const aal of ['aal1', 'aal3', '', undefined]) test(`an account with an app gets nothing at level ${aal}`, async () => {
  for (const name of tables) {
    const claims = { sub: withApp, aal };
    assert.equal(await as('authenticated', claims, () => count(`select * from ${name}`)), 0);
    assert.equal(await as('authenticated', claims, () => count(`update ${name} set note='x' returning note`)), 0);
    assert.equal(await as('authenticated', claims, () => count(`delete from ${name} returning note`)), 0);
    await as('authenticated', claims, () => assert.rejects(db.query(`insert into ${name} values ('${withApp}','x')`), /row-level security/));
  }
});
test('after the code the account reaches its own rows only', async () => {
  for (const name of tables) {
    const rows = await as('authenticated', { sub: withApp, aal: 'aal2' }, async () => (await db.query(`select note from ${name}`)).rows);
    assert.deepEqual(rows, [{ note: 'a' }]);
  }
});
test('accounts without a confirmed app and the backend work as before', async () => {
  for (const name of tables) {
    for (const sub of [unfinished, plain]) assert.equal(await as('authenticated', { sub, aal: 'aal1' }, () => count(`update ${name} set note='x' returning note`)), 1);
    assert.equal(await as('service_role', {}, () => count(`select * from ${name}`)), 3);
  }
});
test('visitors cannot call the check and nobody can read the list of apps', async () => {
  await as('anon', {}, () => assert.rejects(db.query('select public.second_sign_in_step_done()'), /permission denied/));
  await as('authenticated', { sub: plain }, () => assert.rejects(db.query('select * from auth.mfa_factors'), /permission denied/));
});

test('edge functions make the same decision', () => {
  const token = claims => `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.s`;
  const user = { factors: [{ status: 'verified' }] };
  assert.equal(secondStepMissing(token({ aal: 'aal2', name: 'ë?>' }), user), false);
  for (const bad of [token({ aal: 'aal1' }), token({}), 'broken', '']) assert.equal(secondStepMissing(bad, user), true);
  for (const factors of [undefined, null, [], [{ status: 'unverified' }]]) assert.equal(secondStepMissing(token({ aal: 'aal1' }), { factors }), false);
});
test('every function that serves a signed-in user makes the check', async () => {
  for (const name of ['confirm-payment', 'create-payment-intent', 'find-user-by-email', 'wallet-encryption-key']) {
    const source = await readFile(new URL(`../../supabase/functions/${name}/index.ts`, import.meta.url), 'utf8');
    const check = source.indexOf('if (secondStepMissing(');
    assert.ok(check > source.indexOf('.auth.getUser('), name);
  }
});
