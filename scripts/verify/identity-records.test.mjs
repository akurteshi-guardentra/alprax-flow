import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

// Runs the real identity-check migrations in a throwaway in-memory database.
const migration = name => readFile(new URL(`../../supabase/migrations/${name}`, import.meta.url), 'utf8');
const owner = '11111111-1111-4111-8111-111111111111';
const newcomer = '22222222-2222-4222-8222-222222222222';
let db;

async function as(role, user, run) {
  await db.exec('BEGIN');
  try {
    await db.query("select set_config('request.jwt.claim.sub',$1,true)", [user]);
    await db.exec(`set local role ${role}`);
    return await run();
  } finally { await db.exec('ROLLBACK'); }
}

before(async () => {
  db = new PGlite();
  await db.exec(`create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
    create schema auth; create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    grant usage on schema auth, public to anon, authenticated, service_role;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    insert into auth.users values ('${owner}'), ('${newcomer}');
    create table public.profiles(id uuid primary key, full_name text, kyc_level text default 'basic', kyc_verified_at timestamptz);
    alter table public.profiles enable row level security;
    create policy own_profile on public.profiles for all to authenticated using (auth.uid()=id) with check (auth.uid()=id);
    insert into public.profiles(id, full_name) values ('${owner}', 'Before');`);
  await db.exec(await migration('20250808225146_73603e65-9521-4142-91bd-1005427db6ef.sql'));
  await db.exec(`insert into public.kyc_verifications(user_id, status) values ('${owner}', 'pending')`);
  // A permissive policy that a dashboard edit could have left behind.
  await db.exec('create policy leftover on public.kyc_verifications for all to authenticated using (true) with check (true)');
  const records = await migration('20261224230000_server_owned_identity_checks.sql');
  await db.exec(records);
  await db.exec(records); // Applying twice must be harmless.
});
after(async () => { await db?.close(); });

test('a user can read but not write identity checks, even if grants come back', async () => {
  const writes = [
    `insert into public.kyc_verifications(user_id, status) values ('${owner}', 'approved')`,
    "update public.kyc_verifications set status='approved' returning id",
    'delete from public.kyc_verifications returning id',
  ];
  await as('authenticated', owner, async () => {
    assert.equal((await db.query('select status from public.kyc_verifications')).rows[0].status, 'pending');
  });
  for (const sql of writes) for (const role of ['anon', 'authenticated']) {
    await as(role, owner, () => assert.rejects(db.query(sql), /permission denied/));
  }
  await db.exec('grant all on public.kyc_verifications to authenticated');
  try {
    await as('authenticated', owner, () => assert.rejects(db.query(writes[0]), /row-level security/));
    for (const sql of writes.slice(1)) {
      await as('authenticated', owner, async () => assert.equal((await db.query(sql)).rows.length, 0));
    }
  } finally { await db.exec('revoke insert, update, delete, truncate, references, trigger on public.kyc_verifications from authenticated'); }
});

test('a user edits their own profile but not its identity fields', async () => {
  await as('authenticated', owner, async () => {
    assert.equal((await db.query("update public.profiles set full_name='After', kyc_level=kyc_level returning full_name")).rows[0].full_name, 'After');
  });
  for (const change of ["kyc_level='verified'", 'kyc_verified_at=now()', 'kyc_level=null']) {
    await as('authenticated', owner, () => assert.rejects(db.query(`update public.profiles set ${change}`), /set by the backend/));
  }
  await as('authenticated', newcomer, () => assert.rejects(
    db.query(`insert into public.profiles(id, kyc_level) values ('${newcomer}', 'verified')`), /set by the backend/));
  await as('authenticated', newcomer, async () => {
    assert.equal((await db.query(`insert into public.profiles(id) values ('${newcomer}') returning kyc_level`)).rows[0].kyc_level, 'basic');
  });
});

test('the backend can still record a result', async () => {
  await as('service_role', owner, async () => {
    assert.equal((await db.query("update public.kyc_verifications set status='approved' returning id")).rows.length, 1);
    assert.equal((await db.query("update public.profiles set kyc_level='verified', kyc_verified_at=now() returning kyc_level")).rows[0].kyc_level, 'verified');
  });
});
