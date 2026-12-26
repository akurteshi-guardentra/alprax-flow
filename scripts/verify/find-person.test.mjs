import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { parsePersonSearch } from '../../supabase/functions/_shared/person-search.ts';

const id = n => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;
const [caller, drita, unverified, twinA, twinB, spammer] = [1, 2, 3, 4, 5, 6].map(id);
let db;
const find = async (kind, value, by = caller) =>
  (await db.query('select * from public.find_person($1,$2,$3)', [by, kind, value])).rows;

before(async () => {
  db = new PGlite();
  await db.exec(`create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
    create schema auth;
    create table auth.users(id uuid primary key, email text, email_confirmed_at timestamptz, phone text, phone_confirmed_at timestamptz);
    create table public.profiles(id uuid primary key, full_name text, username text, phone_number text, country text);
    create table public.stellar_accounts(user_id uuid);
    insert into auth.users values ('${caller}','me@example.com',now(),null,null),
      ('${drita}','Drita_K@example.com',now(),'38344123456',now()), ('${unverified}','new@example.com',null,'38344999999',null);
    insert into public.profiles values ('${drita}','  Drita Maria Krasniqi ','Drita',null,'XK'),
      ('${unverified}','Fake',null,'38344123456',null), ('${twinA}','A B','twin',null,null), ('${twinB}','C D','TWIN',null,null);
    insert into public.stellar_accounts values ('${drita}'), ('${drita}');`);
  const sql = await readFile(new URL('../../supabase/migrations/20261225120000_find_person.sql', import.meta.url), 'utf8');
  await db.exec(sql);
  await db.exec(sql); // Applying twice must be harmless.
});
after(() => db?.close());

test('finds one person and shares only a short name and country', async () => {
  const person = { user_id: drita, display_name: 'Drita K.', country: 'XK', has_stellar_account: true };
  assert.deepEqual(await find('email', 'drita_k@example.com'), [{ ...person, email: 'drita_k@example.com' }]);
  assert.deepEqual(await find('username', 'drita'), [{ ...person, email: null }]);
  assert.deepEqual(await find('phone', '+38344123456'), [{ ...person, email: null }]);
});

test('never matches unverified details, ambiguous names or the caller', async () => {
  for (const [kind, value] of [['email', 'new@example.com'], ['phone', '+38344999999'], ['username', 'twin'],
    ['email', 'me@example.com'], ['email', '%@example.com'], ['email', 'nobody@example.com']]) {
    assert.deepEqual(await find(kind, value), [], `${kind} ${value}`);
  }
});

test('limits searches per account, including ones that find nobody', async () => {
  for (let i = 0; i < 20; i++) await find('email', `guess${i}@example.com`, spammer);
  await assert.rejects(find('email', 'drita_k@example.com', spammer), error => error.code === 'PT429');
  assert.equal((await find('email', 'drita_k@example.com')).length, 1); // Others are not affected.
});

test('browsers cannot call it directly', async () => {
  for (const role of ['anon', 'authenticated']) {
    await db.exec(`set role ${role}`);
    try {
      await assert.rejects(find('email', 'drita_k@example.com'), /permission denied/);
      await assert.rejects(db.query('select * from person_search.searches'), /permission denied/);
    } finally { await db.exec('reset role'); }
  }
});

test('reads emails, phone numbers and usernames', () => {
  assert.deepEqual(parsePersonSearch({ email: ' Drita_K@Example.com ' }), { kind: 'email', value: 'drita_k@example.com' });
  assert.deepEqual(parsePersonSearch({ query: '+383 (44) 123-456' }), { kind: 'phone', value: '+38344123456' });
  assert.deepEqual(parsePersonSearch({ query: '0038344123456' }), { kind: 'phone', value: '+38344123456' });
  assert.deepEqual(parsePersonSearch({ query: '@Drita' }), { kind: 'username', value: 'drita' });
  for (const body of [null, {}, { email: '@drita' }, { query: '044123456' }, { query: 'drita' }, { query: '%' }, { query: 5 }]) {
    assert.equal(parsePersonSearch(body), null);
  }
});
