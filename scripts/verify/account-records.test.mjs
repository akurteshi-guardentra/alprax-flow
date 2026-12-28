import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

// Runs the real migration in a throwaway in-memory database.
const tables = ['wallet_balances', 'user_wallets', 'user_rewards', 'referrals', 'payment_transactions',
  'payment_methods', 'stored_payment_methods', 'transfer_impact_metrics', 'user_auth_methods', 'two_factor_auth'];
const present = tables.filter(name => name !== 'referrals'); // One table is missing on purpose.
const owner = '11111111-1111-4111-8111-111111111111';
let db, migration;

before(async () => {
  migration = await readFile(new URL('../../supabase/migrations/20261225100000_backend_only_account_records.sql', import.meta.url), 'utf8');
  db = new PGlite();
  await db.exec(`create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
    create schema auth; create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    grant usage on schema auth, public to anon, authenticated, service_role;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;`);
  for (const name of present) await db.exec(`create table public.${name}(user_id uuid, note text);
    alter table public.${name} enable row level security;
    create policy own_rows on public.${name} for all to authenticated using (auth.uid()=user_id) with check (auth.uid()=user_id);
    insert into public.${name} values ('${owner}', 'before');`);
  await db.exec(migration);
  await db.exec(migration); // Applying twice must be harmless.
});
after(async () => { await db?.close(); });
async function as(role, run) {
  await db.exec('BEGIN');
  try {
    await db.query("select set_config('request.jwt.claim.sub',$1,true)", [owner]);
    await db.exec(`set local role ${role}`);
    return await run();
  } finally { await db.exec('ROLLBACK'); }
}
const writes = name => [`insert into public.${name} values ('${owner}','x') returning note`,
  `update public.${name} set note='x' returning note`, `delete from public.${name} returning note`];

test('users keep reading their rows and lose every write; the backend keeps both', async () => {
  for (const name of present) {
    assert.equal((await as('authenticated', () => db.query(`select note from public.${name}`))).rows[0].note, 'before');
    for (const sql of writes(name)) {
      for (const role of ['anon', 'authenticated']) await as(role, () => assert.rejects(db.query(sql), /permission denied/));
      assert.equal((await as('service_role', () => db.query(sql))).rows.length, 1);
    }
  }
});
test('writes stay closed if grants come back', async () => {
  for (const name of present) await db.exec(`grant all on public.${name} to authenticated`);
  try {
    for (const name of present) {
      const [insert, update, remove] = writes(name);
      await as('authenticated', () => assert.rejects(db.query(insert), /row-level security/));
      for (const sql of [update, remove]) assert.equal((await as('authenticated', () => db.query(sql))).rows.length, 0);
    }
  } finally { await db.exec(migration); }
});
test('it stops, changing nothing, if a caller-rights function writes one of the tables', async () => {
  await db.exec(`create function public.fixture_writer() returns void language sql as $$ update public.user_wallets set note='x' $$`);
  await assert.rejects(db.exec(migration), /fixture_writer\(\) writes user_wallets/);
  await db.exec('drop function public.fixture_writer()');
});
test('the app does not write these tables from the browser', async () => {
  const src = new URL('../../src/', import.meta.url);
  for (const file of await readdir(src, { recursive: true })) {
    if (!/\.tsx?$/.test(file) || file.startsWith('tests')) continue;
    const text = await readFile(new URL(file.replaceAll('\\', '/'), src), 'utf8');
    for (const name of tables)
      assert.doesNotMatch(text, new RegExp(`from\\(\\s*['"]${name}['"]\\s*\\)\\s*\\.(insert|update|upsert|delete)\\(`), `${file} writes ${name}`);
  }
});
