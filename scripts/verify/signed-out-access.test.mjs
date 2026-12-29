import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

// Runs the real migration in a throwaway in-memory database.
const owner = '11111111-1111-4111-8111-111111111111';
const tables = ['profiles', 'user_roles', 'payment_method_credentials'];
const backendOnly = tables.slice(1);
let db, migration;

before(async () => {
  migration = await readFile(new URL('../../supabase/migrations/20261229100000_close_signed_out_access.sql', import.meta.url), 'utf8');
  db = new PGlite();
  // Wide open on purpose, so only the migration can be what closes it.
  await db.exec(`create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
    grant usage on schema public to anon, authenticated, service_role;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
    alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;`);
  for (const name of tables) await db.exec(`create table public.${name}(id serial, user_id uuid, note text);
    alter table public.${name} enable row level security;
    create policy open on public.${name} for all using (true) with check (true);
    insert into public.${name}(user_id, note) values ('${owner}', 'before');`);
  await db.exec(`grant select (note) on public.profiles to anon;
    create function public.hello() returns text language sql as $$ select 'hello' $$;`);
  await db.exec(migration);
  await db.exec(migration); // Applying twice must be harmless.
});
after(async () => { await db?.close(); });
async function as(role, sql) {
  await db.exec('BEGIN');
  try {
    await db.exec(`set local role ${role}`);
    return (await db.query(sql)).rows;
  } finally { await db.exec('ROLLBACK'); }
}
const writes = name => [`insert into public.${name}(note) values ('x') returning note`,
  `update public.${name} set note = 'x' returning note`, `delete from public.${name} returning note`];
const denied = /permission denied/;

test('signed-out visitors can read, change and call nothing', async () => {
  for (const name of tables) for (const sql of [`select note from public.${name}`, `truncate public.${name}`,
    `insert into public.${name} default values`, `insert into public.${name} select * from public.${name} where false`, ...writes(name)])
    await assert.rejects(as('anon', sql), denied, sql);
  await assert.rejects(as('anon', 'select public.hello()'), denied);
  await assert.rejects(as('anon', `select nextval('public.profiles_id_seq')`), denied);
});
test('signed-in people keep reading and saving, and cannot empty a table', async () => {
  for (const name of tables) {
    assert.equal((await as('authenticated', `select note from public.${name}`)).length, 1);
    await assert.rejects(as('authenticated', `truncate public.${name}`), denied);
  }
  for (const sql of writes('profiles')) assert.equal((await as('authenticated', sql)).length, 1);
  assert.equal((await as('authenticated', 'select public.hello() as said'))[0].said, 'hello');
});
test('roles and card details are written by the backend only', async () => {
  for (const name of backendOnly) for (const sql of writes(name)) {
    await assert.rejects(as('authenticated', sql), denied, sql);
    assert.equal((await as('service_role', sql)).length, 1);
  }
});
test('a table added later is closed to signed-out visitors too', async () => {
  await db.exec('create table public.added_later(id int)');
  await assert.rejects(as('anon', 'select * from public.added_later'), denied);
  await as('authenticated', 'select * from public.added_later');
  await db.exec('drop table public.added_later');
});
test('it stops, changing nothing, if something stays open', async () => {
  await db.exec(`create role visitors nologin; grant visitors to anon; create table public.shared(id int); grant select on public.shared to visitors;`);
  await assert.rejects(db.exec(migration), /can still use: shared/);
  await db.exec('drop table public.shared; revoke visitors from anon; drop role visitors');
});
