import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { build, migrations } from '../../supabase/fresh-project/build.mjs';

// Builds the whole database in a disposable Supabase PostgreSQL container and
// checks who can do what. Never accepts a database URL.
const image = 'supabase/postgres@sha256:407e2a430da86b95e9bd135dc2fab113265a6074d9c64b20e4f098829c98f626';
const container = `alprax-fresh-project-${randomUUID()}`;

function docker(args, input = '', timeout = 60000) {
  return new Promise((resolve, reject) => {
    const child = spawn('docker', args, { stdio: 'pipe' });
    let stdout = '', stderr = '';
    const timer = setTimeout(() => child.kill(), timeout);
    child.stdout.on('data', data => { stdout += data; });
    child.stderr.on('data', data => { stderr += data; });
    child.on('error', error => { clearTimeout(timer); reject(error); });
    child.on('close', code => {
      clearTimeout(timer);
      if (code === 0) resolve(stdout.trim());
      else reject(new Error(stderr.trim() || `docker ${args[0]} failed (${code})`));
    });
    child.stdin.on('error', () => {}); // Reported by close.
    child.stdin.end(input);
  });
}
const sql = (query, user = 'postgres') => docker(['exec', '-i', container,
  'psql', '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-h', 'localhost', '-U', user, '-d', 'postgres'], query);
const rejects = (query, message) => assert.rejects(sql(query), message);

const lena = '11111111-1111-4111-8111-111111111111';
const arben = '22222222-2222-4222-8222-222222222222';
// Runs a query the way the API does for a signed-in or signed-out visitor.
const as = (role, sub, query) => `begin; set local role ${role};
  select set_config('request.jwt.claims', '${JSON.stringify(sub ? { sub, role, aal: 'aal1' } : { role })}', true) \\g /dev/null
  ${query}; commit;`;

try {
  await docker(['run', '-d', '--rm', '--network', 'none', '--name', container, '-e', 'POSTGRES_PASSWORD=fixture', image], '', 240000);
  // The database restarts once while it sets itself up.
  const deadline = Date.now() + 90000;
  for (let ready = 0; ready < 3;) {
    if (Date.now() > deadline) throw new Error('PostgreSQL did not start');
    ready = await sql('select 1').then(() => ready + 1, () => 0);
    await new Promise(resolve => setTimeout(resolve, 500));
  }

  // The parts that Supabase's sign-in and file services add to a project, and
  // the defaults of a new hosted project: public tables are granted to nobody.
  await sql(`
    create table if not exists auth.mfa_factors (id uuid primary key default gen_random_uuid(), user_id uuid not null, status text not null);
    create table if not exists auth.sessions (id uuid primary key default gen_random_uuid(), user_id uuid not null);
    create or replace function auth.jwt() returns jsonb language sql stable as
      $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
    create or replace function auth.uid() returns uuid language sql stable as $$ select (auth.jwt() ->> 'sub')::uuid $$;
    alter table auth.users add column if not exists phone text, add column if not exists phone_confirmed_at timestamptz,
      add column if not exists email_confirmed_at timestamptz, add column if not exists is_sso_user boolean not null default false;
    create unique index if not exists users_email_partial_key on auth.users (email) where (is_sso_user = false);
    alter table auth.sessions add column if not exists created_at timestamptz, add column if not exists ip inet, add column if not exists user_agent text;
    grant select on auth.mfa_factors to postgres;
    grant all on auth.sessions to postgres;
    grant usage on schema auth to anon, authenticated, service_role;
    create schema if not exists storage;
    grant usage on schema storage to postgres, anon, authenticated, service_role;
    create table if not exists storage.buckets (id text primary key, name text not null, public boolean default false);
    create table if not exists storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text);
    alter table storage.buckets owner to postgres;
    alter table storage.objects owner to postgres;
    alter table storage.objects enable row level security;
    grant all on storage.objects to authenticated;
    create or replace function storage.foldername(name text) returns text[] language sql immutable as
      $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
    alter default privileges for role postgres in schema public revoke all on tables from anon, authenticated, service_role;
    alter default privileges for role postgres in schema public revoke all on sequences from anon, authenticated, service_role;
  `, 'supabase_admin');

  // Built once, all or nothing.
  const files = ['baseline.sql', ...migrations()];
  await rejects(build().replace(/COMMIT;\s*$/, 'select 1/0;'), /division by zero/);
  assert.equal(await sql(`select count(*) from pg_tables where schemaname = 'public'`), '0');
  await sql(build());
  assert.equal(await sql('select string_agg(name, \',\' order by name) from alprax_setup.applied'), [...files].sort().join(','));
  await rejects(build(), /not empty/);
  await sql(build(files)); // Nothing new: only the closing steps, again.
  assert.throws(() => build(['baseline.sql', '20990101000000_unknown.sql']), /not in this version/);

  // Every closing check notices what it is for, and undoes the whole run.
  for (const [mistake, message] of [
    ['create table public.oops (id int)', /without row rules: oops/],
    ['create table public.oops (id int); alter table public.oops enable row level security; grant select on public.oops to anon', /signed-out visitors can use: oops/],
    ['create table public.oops (id int); alter table public.oops enable row level security', /backend cannot read: oops/],
    ['create view public.oops as select * from public.profiles', /skip the row rules: oops/],
    ['grant truncate on public.profiles to authenticated', /owner-like rights for users: profiles/],
    ['grant update (amount) on public.orders to authenticated', /users can write: orders/],
    ['create function public.oops() returns int language sql as $$ select 1 $$', /visitors can call: oops/],
    ['grant usage on schema person_search to authenticated', /open to the browser: person_search/],
  ]) await rejects(build(files).replace('BEGIN;', () => `BEGIN;\n${mistake};`), message);

  // Two people sign up. Each gets a profile and sees only their own.
  await sql(`insert into auth.users (id, email) values ('${lena}', 'lena@example.com'), ('${arben}', 'arben@example.com')`, 'supabase_admin');
  assert.equal(await sql(as('authenticated', lena, 'select id from public.profiles')), lena);
  await sql(as('authenticated', lena, `update public.profiles set full_name = 'Lena' where true`));
  assert.equal(await sql(`select string_agg(coalesce(full_name, '-'), ',' order by id) from public.profiles`), 'Lena,-');
  await rejects(as('authenticated', lena, `update public.profiles set kyc_level = 'verified'`), /set by the backend/);

  // A person is found by confirmed email, however it is typed, through the index and not by reading every account.
  const search = email => as('service_role', null, `select user_id, email from public.find_person('${arben}', 'email', '${email}')`);
  assert.equal(await sql(search('lena@example.com')), '');
  await sql(`update auth.users set email_confirmed_at = now() where id = '${lena}'`, 'supabase_admin');
  assert.equal(await sql(search('Lena@Example.com')), `${lena}|lena@example.com`);
  const plan = query => sql(`set enable_seqscan = off; explain ${query}`, 'supabase_admin');
  assert.match(await plan(`select id from auth.users u where u.email = lower('Lena@Example.com') and not u.is_sso_user`), /users_email_partial_key/);
  assert.match(await plan(`select from stellar_payments.wallets where owner_id = '${lena}'`), /wallets_owner/);

  // Twenty people who open an account at the same moment get a helper each.
  const helpers = await Promise.all(Array.from({ length: 20 }, () =>
    sql(as('service_role', null, `select public.stellar_lend_helper(gen_random_uuid()) ->> 'number'`))));
  assert.equal(new Set(helpers).size, 20);
  assert.ok(helpers.every(Boolean));
  await rejects(as('authenticated', lena, `select public.stellar_lend_helper('${lena}')`), /permission denied/);

  // No country has bills until Alprax opens it, and a person can't settle a bill or read the tables.
  await sql(`update public.profiles set country = 'XK' where id = '${lena}'`);
  assert.equal(await sql(as('authenticated', lena, 'select public.my_bills()')), '{"saved": [], "payments": [], "companies": [], "countries": []}');
  await rejects(as('authenticated', lena, `select public.stellar_settle_bill('${lena}', gen_random_uuid(), 'refused', null)`), /permission denied/);
  await rejects(as('authenticated', lena, 'select * from bills.saved'), /permission denied/);
  await rejects(as('anon', null, 'select public.my_bills()'), /permission denied/);
  await sql(as('authenticated', lena, `select public.agree_to_terms('2026-12-30')`));
  const kept = JSON.parse(await sql(as('authenticated', lena, 'select public.my_data()')));
  assert.deepEqual([kept.terms.length, kept.sign_ins, kept.id_checks], [1, [], []]);
  await rejects(as('anon', null, 'select public.my_data()'), /permission denied/);
  // An open bill makes the database call the payment server, but only where its address is set.
  assert.equal(await sql(`select command from cron.job where jobname = 'finish-bills'`), 'SELECT bills.go_on()');
  await sql(`insert into bills.payments (owner, company, code, holder, period, due, cents, quoted_at, state, hash, paid_at)
    values ('${lena}', 'xk-test-water', '12345', 'Test T.', '2026-11', '2026-12-01', 100, now() - interval '3 minutes', 'paid', 'x', now())`);
  await sql('select bills.go_on()');
  assert.equal(await sql('select count(*) from net.http_request_queue'), '0');
  assert.match(await sql(`begin; insert into bills.server (url) values ('https://example.invalid/functions/v1/stellar-payments');
    select bills.go_on(); select url from net.http_request_queue; rollback`), /example\.invalid\/functions\/v1\/stellar-payments\/bills\/finish/);
  await sql('delete from bills.payments');

  // Assistants stay closed until somebody opens them. Then a key reads for its own person, and a new password ends it.
  const approve = `select public.approve_assistant('https://claude.ai/api/mcp/auth_callback', 'CrlVwe1WSHWuTQYh3iczmx3aS-faRx6C92k9_hNxl4A')`;
  await rejects(as('authenticated', lena, approve), /Assistants are closed/);
  await sql('update assistants.settings set open = true');
  const code = await sql(as('authenticated', lena, approve));
  const swap = `select public.assistant_swap_code('${code}', 'claude', 'https://claude.ai/api/mcp/auth_callback', '${'v'.repeat(50)}') ->> 'read'`;
  await rejects(as('authenticated', lena, swap), /permission denied/);
  const key = await sql(as('service_role', null, swap));
  const check = as('service_role', null, `select public.assistant_check('${key}')`);
  assert.equal(await sql(check), 'ok');
  for (const what of ['profile', 'wallet', 'people', 'payments']) await sql(as('service_role', null, `select public.assistant_read('${key}', '${what}')`));
  await rejects(as('authenticated', arben, `select public.assistant_read('${key}', 'profile')`), /permission denied/);
  await sql(`update auth.users set encrypted_password = 'new' where id = '${lena}'`, 'supabase_admin');
  assert.equal(await sql(check), '');
  await sql('update assistants.settings set open = false');

  // A notice calls the function that tells the person's phones. The sign-in server deletes a sign-in, and its phone goes too.
  assert.equal(await sql(`select command from cron.job where jobname = 'phone-notices'`), 'SELECT phone_notices.go_on()');
  await sql(`grant all on auth.sessions to supabase_auth_admin; insert into auth.sessions (id, user_id) values ('${arben}', '${lena}')`, 'supabase_admin');
  await sql(`begin; set local role authenticated; select set_config('request.jwt.claims', '{"sub":"${lena}","session_id":"${arben}","aal":"aal1"}', true);
    select public.set_phone_notices('android', 'a-made-up-phone-address', null, null, 'sq'); commit`);
  assert.match(await sql(`begin; insert into phone_notices.server (url) values ('https://example.invalid/functions/v1/phone-notices');
    insert into account_service.notices (owner, kind) values ('${lena}', 'arrived'); select url from net.http_request_queue; rollback`), /example\.invalid\/functions\/v1\/phone-notices\/send/);
  await sql(`delete from auth.sessions where id = '${arben}'`, 'supabase_auth_admin');
  assert.equal(await sql('select count(*) from phone_notices.devices'), '0');

  // Signed-out visitors reach nothing. Backend records are closed to everyone else.
  await rejects(as('anon', null, 'select * from public.profiles'), /permission denied/);
  await rejects(as('anon', null, 'select public.my_username()'), /permission denied/);
  for (const table of ['orders', 'payment_intents', 'funding_transactions', 'kyc_verifications', 'wallet_balances', 'user_wallets', 'user_roles', 'transactions'])
    await rejects(as('authenticated', lena, `insert into public.${table} default values`), /permission denied/);
  await rejects(as('authenticated', lena, 'select * from stellar_payments.attempts'), /permission denied/);
  assert.equal(await sql(as('service_role', null, 'select count(*) from public.profiles')), '2');

  // A wallet can be added for yourself only, and not changed afterwards.
  const wallet = owner => `insert into public.stellar_accounts (user_id, public_key, encrypted_secret) values ('${owner}', 'G', 'x')`;
  await sql(as('authenticated', lena, wallet(lena)));
  await rejects(as('authenticated', lena, wallet(arben)), /row-level security/);
  await rejects(as('authenticated', lena, 'delete from public.stellar_accounts'), /permission denied/);
  assert.equal(await sql(as('authenticated', arben, 'select count(*) from public.stellar_accounts')), '0');

  // Nobody can call their own business verified.
  const business = (extra, value) => `insert into public.business_profiles (user_id, business_name, business_type${extra}) values ('${lena}', 'Shop', 'retail'${value})`;
  await sql(as('authenticated', lena, business('', '')));
  await rejects(as('authenticated', lena, business(', verified', ', true')), /permission denied/);
  await rejects(as('authenticated', lena, 'update public.business_profiles set verified = true'), /permission denied/);
  await sql(as('authenticated', lena, `update public.business_profiles set industry = 'food'`));

  // Family groups are visible to their creator and members, and to no one else.
  await sql(`with g as (insert into public.family_groups (creator_id, name, group_code) values ('${lena}', 'Home', 'AAA') returning id)
    insert into public.family_members (family_group_id, user_id, role) select id, '${arben}', 'member' from g;
    insert into public.family_groups (creator_id, name, group_code) values ('${lena}', 'Private', 'BBB')`);
  const family = `select (select count(*) from public.family_groups) || ',' || (select count(*) from public.family_members)`;
  assert.equal(await sql(as('authenticated', lena, family)), '2,1');
  assert.equal(await sql(as('authenticated', arben, family)), '1,1');
  await rejects(as('authenticated', arben, `insert into public.family_members (family_group_id, user_id, role) select id, '${arben}', 'admin' from public.family_groups`), /permission denied/);

  // Documents stay in their owner's folder.
  const file = owner => `insert into storage.objects (bucket_id, name) values ('kyc_documents', '${owner}/id.jpg')`;
  await sql(as('authenticated', lena, file(lena)));
  await rejects(as('authenticated', arben, file(lena)), /row-level security/);
  assert.equal(await sql(as('authenticated', arben, 'select count(*) from storage.objects')), '0');

  // With an authenticator app, nothing shows until the code is entered.
  await sql(`insert into auth.mfa_factors (id, user_id, status) values (gen_random_uuid(), '${lena}', 'verified')`, 'supabase_admin');
  assert.equal(await sql(as('authenticated', lena, 'select count(*) from public.profiles')), '0');
  assert.equal(await sql(as('authenticated', lena, 'select count(*) from storage.objects')), '0');
  assert.equal(await sql(as('authenticated', arben, 'select count(*) from public.profiles')), '1');

  console.log(`Fresh project: ${files.length} files built, access checks passed`);
} finally {
  await docker(['rm', '-f', container]).catch(() => {});
}
