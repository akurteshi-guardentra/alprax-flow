import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

// Runs the real profile migration in a throwaway in-memory database.
const migration = name => readFile(new URL(`../../supabase/migrations/${name}`, import.meta.url), 'utf8');
const withProfile = '11111111-1111-4111-8111-111111111111';
const withoutProfile = '22222222-2222-4222-8222-222222222222';
const newcomer = '33333333-3333-4333-8333-333333333333';
let db;

const profile = async id => (await db.query('select * from public.profiles where id=$1', [id])).rows;

// Like Supabase: a separate role, with no rights on public.profiles, adds users.
async function signUp(id) {
  await db.exec('set role supabase_auth_admin');
  try { await db.query('insert into auth.users(id) values ($1)', [id]); }
  finally { await db.exec('reset role'); }
}

before(async () => {
  db = new PGlite();
  await db.exec(`create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
    create role supabase_auth_admin nologin;
    create schema auth; create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    grant usage on schema auth, public to anon, authenticated, service_role, supabase_auth_admin;
    grant insert, select on auth.users to supabase_auth_admin;
    create table public.profiles(id uuid primary key references auth.users(id) on delete cascade, full_name text,
      kyc_level text default 'basic', kyc_verified_at timestamptz, user_account_id text unique);
    alter table public.profiles enable row level security;
    grant select, insert, update on public.profiles to authenticated;
    create policy own_profile on public.profiles for all to authenticated using (auth.uid()=id) with check (auth.uid()=id);
    create table public.kyc_verifications(id uuid primary key);
    create table public.stellar_transactions(id uuid primary key, stellar_tx_hash text);
    insert into auth.users values ('${withProfile}'), ('${withoutProfile}');
    insert into public.profiles(id, full_name, user_account_id) values ('${withProfile}', 'Before', 'ALF-KEEPME00');`);
  // The live BEFORE INSERT triggers on profiles must accept the new row too.
  const accountIds = await migration('20251023143441_9957c467-b88a-4226-a397-cfd2a9d0d2bb.sql');
  const start = accountIds.indexOf('CREATE OR REPLACE FUNCTION generate_user_account_id()');
  const end = accountIds.indexOf('-- 4.', start);
  assert.ok(start > 0 && end > start);
  await db.exec(accountIds.slice(start, end));
  await db.exec(await migration('20261224230000_server_owned_identity_checks.sql'));
  const profiles = await migration('20261226090000_create_profile_for_new_users.sql');
  await db.exec(profiles);
  await db.exec(profiles); // Applying twice must be harmless.
});
after(async () => { await db?.close(); });

test('an existing user without a profile gets one, and other profiles stay as they were', async () => {
  const [added] = await profile(withoutProfile);
  assert.equal(added.kyc_level, 'basic');
  assert.match(added.user_account_id, /^ALF-/);
  const [kept] = await profile(withProfile);
  assert.equal(kept.full_name, 'Before');
  assert.equal(kept.user_account_id, 'ALF-KEEPME00');
});

test('a new user gets a profile that only they can read', async () => {
  await signUp(newcomer);
  const [created] = await profile(newcomer);
  assert.equal(created.kyc_level, 'basic');
  assert.match(created.user_account_id, /^ALF-/);
  for (const [user, visible] of [[newcomer, 1], [withProfile, 0]]) {
    await db.exec('BEGIN');
    try {
      await db.query("select set_config('request.jwt.claim.sub',$1,true)", [user]);
      await db.exec('set local role authenticated');
      assert.equal((await db.query('select id from public.profiles where id=$1', [newcomer])).rows.length, visible);
    } finally { await db.exec('ROLLBACK'); }
  }
});

test('a trigger that already fills in the profile keeps working', async () => {
  const id = '44444444-4444-4444-8444-444444444444';
  await db.exec(`create function public.handle_new_user() returns trigger language plpgsql security definer set search_path=''
      as $$ begin insert into public.profiles(id, full_name) values (new.id, 'From the older trigger'); return new; end $$;
    create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();`);
  try {
    await signUp(id);
    assert.deepEqual((await profile(id)).map(row => row.full_name), ['From the older trigger']);
  } finally { await db.exec('drop trigger on_auth_user_created on auth.users; drop function public.handle_new_user()'); }
});

test('browser roles cannot call the function', async () => {
  for (const role of ['anon', 'authenticated']) {
    const { rows } = await db.query("select has_function_privilege($1,'public.create_profile_for_new_user()','execute') as ok", [role]);
    assert.equal(rows[0].ok, false);
  }
});
