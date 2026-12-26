import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

// Runs the real username migration in a throwaway in-memory database.
const id = n => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;
const [lena, arben, guarded] = [1, 2, 3].map(id);
let db;
const as = async (user, sql, params = [], { role = 'authenticated', aal = 'aal1' } = {}) => {
  await db.exec('begin');
  try {
    await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify(user ? { sub: user, aal } : {})]);
    await db.exec(`set local role ${role}`);
    const { rows } = await db.query(sql, params);
    await db.exec('commit');
    return rows;
  } catch (error) { await db.exec('rollback'); throw error; }
};
const choose = async (user, name, save = true, options) =>
  (await as(user, 'select public.choose_username($1,$2) as answer', [name, save], options))[0].answer;
const mine = async (user, options) => (await as(user, 'select public.my_username() as name', [], options))[0].name;
const find = async name => (await db.query("select user_id, email, display_name from public.find_person($1,'username',$2)", [guarded, name])).rows;

before(async () => {
  db = new PGlite();
  await db.exec(`create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
    create schema auth;
    create table auth.users(id uuid primary key, email text, email_confirmed_at timestamptz, phone text, phone_confirmed_at timestamptz);
    create table auth.mfa_factors(user_id uuid, status text);
    create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb $$;
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claims',true)::jsonb ->> 'sub','')::uuid $$;
    grant usage on schema auth, public to anon, authenticated, service_role;
    create table public.profiles(id uuid primary key, full_name text, username text, phone_number text, country text);
    create table public.stellar_accounts(user_id uuid);
    insert into auth.users(id) values ('${lena}'), ('${arben}'), ('${guarded}');
    insert into auth.mfa_factors values ('${guarded}','verified');
    insert into public.profiles values ('${lena}','Lena Huber',null,null,'AT'), ('${arben}','Arben Krasniqi','typed.by.hand',null,'XK');`);
  for (const name of ['20261225120000_find_person.sql', '20261226150000_usernames.sql', '20261226150000_usernames.sql']) {
    await db.exec(await readFile(new URL(`../../supabase/migrations/${name}`, import.meta.url), 'utf8')); // The last one twice: harmless.
  }
});
beforeEach(() => db.exec('delete from person_search.usernames; delete from person_search.username_checks; delete from person_search.searches'));
after(() => db?.close());

test('checking keeps nothing, saving keeps the name for good', async () => {
  assert.equal(await choose(lena, 'Lena.Huber', false), 'free');
  assert.equal(await mine(lena), null);
  assert.equal(await choose(lena, ' Lena.Huber '), 'saved');
  assert.equal(await mine(lena), 'lena.huber');
  assert.equal(await choose(lena, 'lena.huber'), 'saved'); // Saving twice, for example after a lost answer.
  assert.equal(await choose(lena, 'other.name'), 'have_one');
  assert.equal(await mine(lena), 'lena.huber');
});

test('nobody can take a name, or one that looks the same', async () => {
  await choose(lena, 'lena.huber');
  for (const name of ['lena.huber', 'LENA.HUBER', 'lenahuber', 'lena_huber', 'l.ena.huber']) assert.equal(await choose(arben, name), 'taken', name);
  await db.exec(`delete from auth.users where id='${lena}'`);
  try {
    assert.equal(await choose(arben, 'lena.huber'), 'taken');
    assert.deepEqual(await find('lena.huber'), []);
  } finally { await db.exec(`insert into auth.users(id) values ('${lena}')`); }
});

test('refuses broken names and ones that could pass for Alprax', async () => {
  for (const name of [null, '', 'ab', 'a'.repeat(21), '1lena', '.lena', 'lena.', 'le..na', 'le na', 'lena@x', 'lëna', 'lena-h', 'lena\nh']) assert.equal(await choose(lena, name), 'invalid', String(name));
  for (const name of ['alprax', 'alprax.help', 'my_al.prax', 'support', 's.upport', 'admin']) assert.equal(await choose(lena, name), 'reserved', name);
});

test('search finds a claimed name without giving away the email', async () => {
  await choose(arben, 'arben.k');
  assert.deepEqual(await find('Arben.K'), [{ user_id: arben, email: null, display_name: 'Arben K.' }]);
  assert.deepEqual(await find('arbenk'), []);
  assert.deepEqual(await find('typed.by.hand'), []); // Free text in the profile is nobody's name.
});

test('limits how many names one account can check', async () => {
  for (let i = 0; i < 60; i++) assert.equal(await choose(lena, `name${i}`, false), 'free');
  assert.equal(await choose(lena, 'one.more'), 'too_many');
  assert.equal(await choose(arben, 'one.more'), 'saved');
});

test('needs a full sign-in, and the tables stay private', async () => {
  for (const [user, options] of [[null, undefined], [guarded, undefined]]) {
    await assert.rejects(choose(user, 'some.name', true, options), /Not signed in/);
    await assert.rejects(mine(user, options), /Not signed in/);
  }
  assert.equal(await choose(guarded, 'some.name', true, { aal: 'aal2' }), 'saved');
  await assert.rejects(choose(lena, 'some.name', true, { role: 'anon' }), /permission denied/);
  for (const role of ['anon', 'authenticated']) for (const table of ['usernames', 'username_checks']) {
    await assert.rejects(as(lena, `select * from person_search.${table}`, [], { role }), /permission denied/);
  }
});
