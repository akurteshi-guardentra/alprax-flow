import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

// Runs the real migration in a throwaway in-memory database. Supabase's own parts are stand-ins.
let db;
before(async () => {
  const migration = (await readFile(new URL('../../supabase/migrations/20261227160000_security_watch.sql', import.meta.url), 'utf8'))
    .replace(/^ *CREATE EXTENSION (\w+) .*$/gm, 'NULL;'); // Not available here.
  db = new PGlite();
  await db.exec(`create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
    create schema auth; create schema vault; create schema net; create schema cron; create schema stellar_payments; create schema person_search;
    create table auth.users(created_at timestamptz default now());
    create table auth.audit_log_entries(payload json, created_at timestamptz default now());
    create table stellar_payments.attempts(owner_id int, created_at timestamptz default now());
    create table person_search.searches(at timestamptz default now());
    create table public.user_roles(role text); alter table public.user_roles enable row level security;
    create table vault.decrypted_secrets(name text, decrypted_secret text);
    create table net.sent(url text, body jsonb);
    create function net.http_post(url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}', timeout_milliseconds int default 5000)
      returns bigint language sql as $$ insert into net.sent values (url, body); select 1::bigint $$;
    create table cron.job(jobname text primary key, schedule text, command text);
    create function cron.schedule(a text, b text, c text) returns bigint language sql as
      $$ insert into cron.job values (a, b, c) on conflict (jobname) do update set schedule = b, command = c; select 1::bigint $$;`);
  await db.exec(migration);
  await db.exec("update security_watch.limits set at_least = 6 where kind = 'sign_ups'");
  await db.exec(migration); // Applying twice must be harmless.
});
after(async () => { await db?.close(); });
beforeEach(async () => {
  await db.exec(`truncate auth.users, auth.audit_log_entries, stellar_payments.attempts, person_search.searches, public.user_roles,
    vault.decrypted_secrets, net.sent, security_watch.alerts; drop table if exists public.forgotten;`);
});
const check = () => db.exec('select security_watch.check_now()');
const rows = async sql => (await db.query(sql)).rows;
const kinds = async () => (await rows('select kind from security_watch.alerts order by kind')).map(row => row.kind);
const webhook = () => db.exec("insert into vault.decrypted_secrets values ('security_alert_webhook', 'https://hooks.invalid/x')");

test('it runs every five minutes, once', async () => {
  assert.deepEqual(await rows('select * from cron.job'), [{ jobname: 'security-watch', schedule: '*/5 * * * *', command: 'SELECT security_watch.check_now()' }]);
});

test('normal activity raises nothing, and a changed limit is kept', async () => {
  await db.exec(`insert into auth.users select now() from generate_series(1, 5);
    insert into auth.users select now() - interval '1 hour' from generate_series(1, 50);
    insert into stellar_payments.attempts select 1 from generate_series(1, 19);`);
  await check();
  assert.deepEqual(await kinds(), []);
});

test('each kind of unusual activity is found', async () => {
  await db.exec(`insert into auth.users select now() from generate_series(1, 6);
    insert into auth.audit_log_entries select '{"action":"login"}' from generate_series(1, 60);
    insert into auth.audit_log_entries select '{"action":"user_recovery_requested"}' from generate_series(1, 10);
    insert into stellar_payments.attempts select 1 from generate_series(1, 20);
    insert into stellar_payments.attempts select n from generate_series(2, 21) n;
    insert into person_search.searches select now() from generate_series(1, 100);
    insert into public.user_roles values ('admin'); create table public.forgotten(x int);`);
  await check();
  assert.deepEqual(await kinds(), ['admin_access', 'open_tables', 'password_resets', 'payments', 'payments_one_person', 'person_searches', 'sign_ins', 'sign_ups']);
});

test('an alert is sent once, and again only after six hours', async () => {
  await webhook();
  await db.exec("insert into public.user_roles values ('admin')");
  await check(); await check();
  const sent = await rows('select * from net.sent');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].url, 'https://hooks.invalid/x');
  assert.match(sent[0].body.text, /^Alprax security alert: accounts with admin access: 1 \(\d\d \w{3} \d\d:\d\d UTC\)\.$/);
  await db.exec("update security_watch.alerts set raised_at = raised_at - interval '7 hours'");
  await check();
  assert.equal((await rows('select * from net.sent')).length, 2);
});

test('alerts wait for the webhook, but not longer than a day', async () => {
  await db.exec("insert into public.user_roles values ('admin'); insert into security_watch.alerts (kind, seen, raised_at) values ('sign_ups', 9, now() - interval '2 days')");
  await check();
  assert.equal((await rows('select * from net.sent')).length, 0);
  await webhook(); await check();
  assert.equal((await rows('select * from net.sent')).length, 1);
});

test('one broken check does not stop the others', async () => {
  await db.exec("alter table person_search.searches rename to gone; insert into public.user_roles values ('admin')");
  try { await check(); assert.deepEqual(await kinds(), ['admin_access']); }
  finally { await db.exec('alter table person_search.gone rename to searches'); }
});

test('nobody using the app can see or run any of it', async () => {
  for (const role of ['anon', 'authenticated', 'service_role']) {
    for (const sql of ['select * from security_watch.alerts', 'select security_watch.check_now()']) {
      await db.exec('begin'); await db.exec(`set local role ${role}`);
      await assert.rejects(db.query(sql), /permission denied/);
      await db.exec('rollback');
    }
  }
});
