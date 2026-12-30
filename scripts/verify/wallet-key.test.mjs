import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { hkdfSync } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import ts from 'typescript';
import { secondStepMissing } from '../../supabase/functions/_shared/second-step.ts';
import * as walletKeys from '../../supabase/functions/_shared/wallet-keys.ts';

// The real function and the real migration, with a made-up sign-in server.
const [old, fresh, third] = [1, 2, 3].map(n => `${String(n).repeat(8)}-1111-4111-8111-111111111111`);
const master = 'test master key', second = 'a second lock key that is long enough';
const calculated = owner => Buffer.from(hkdfSync('sha256', master, 'alprax-wallet-hkdf-v1', `alprax:wallet:${owner}`, 32)).toString('base64');
const token = (sub, aal = 'aal1') => `h.${Buffer.from(JSON.stringify({ sub, aal })).toString('base64url')}.s`;
let db, handler, env, factors;

const admin = {
  auth: { getUser: async jwt => {
    const { sub } = JSON.parse(Buffer.from(jwt.split('.')[1] ?? '', 'base64url').toString() || '{}');
    return sub ? { data: { user: { id: sub, factors: factors[sub] } }, error: null } : { data: { user: null }, error: new Error('bad token') };
  } },
  rpc: (name, values) => db.transaction(async tx => {
    await tx.exec('set local role service_role');
    const names = Object.keys(values);
    const { rows } = await tx.query(`select public.${name}(${names.map((key, i) => `${key} => $${i + 1}`)}) as answer`, Object.values(values));
    return { data: rows[0].answer, error: null };
  }).catch(error => ({ data: null, error })),
};
const ask = async jwt => {
  const response = await handler(new Request('https://project.example', { method: 'POST', headers: jwt ? { Authorization: `Bearer ${jwt}` } : {} }));
  return { status: response.status, ...await response.json() };
};
const kept = async () => (await db.query('select owner, version, locked from wallet_keys.keys order by owner')).rows;

before(async () => {
  db = new PGlite();
  await db.exec(`create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
    create schema auth; create table auth.users(id uuid primary key); create table public.stellar_accounts(user_id uuid);
    insert into auth.users values ('${old}'), ('${fresh}'), ('${third}');`);
  await db.exec(await readFile(new URL('../../supabase/migrations/20261230160000_wallet_keys.sql', import.meta.url), 'utf8'));
  const source = await readFile(new URL('../../supabase/functions/wallet-encryption-key/index.ts', import.meta.url), 'utf8');
  const code = ts.transpileModule(source.replace(/^import .*$/gm, ''), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  const given = { ...walletKeys, secondStepMissing, corsHeaders: {}, createClient: () => admin,
    Deno: { env: { get: name => env[name] }, serve: run => { handler = run; } } };
  new Function(...Object.keys(given), code)(...Object.values(given));
});
beforeEach(async () => {
  env = { SUPABASE_URL: 'https://project.example', SUPABASE_SERVICE_ROLE_KEY: 'service', WALLET_MASTER_KEY: master };
  factors = {};
  await db.exec(`delete from wallet_keys.keys; delete from wallet_keys.locks; delete from wallet_keys.openings;
    delete from public.stellar_accounts; insert into public.stellar_accounts values ('${old}');
    update wallet_keys.settings set open = true;`);
});
after(() => db?.close());

test('the calculated key never changes: existing wallets depend on it', async () => {
  // A fixed value, so that a change on both sides is noticed too.
  assert.equal(calculated(old), '3QE8KVmRZwXMZGz7X9bgWC6HxjpwKm+A4rqQA2POsd4=');
  assert.equal(Buffer.from(await walletKeys.calculatedWalletKey(master, old)).toString('base64'), calculated(old));
});
test('a wallet from before keeps its key and a new person gets a random one, the same every time', async () => {
  for (let i = 0; i < 2; i++) assert.deepEqual(await ask(token(old)), { status: 200, key: calculated(old) });
  const first = await ask(token(fresh));
  assert.equal(Buffer.from(first.key, 'base64').length, 32);
  assert.notEqual(first.key, calculated(fresh));
  await db.exec(`insert into public.stellar_accounts values ('${fresh}')`);
  assert.deepEqual(await ask(token(fresh)), first);
  assert.notEqual((await ask(token(third))).key, first.key);
});
test('strangers and half-finished sign-ins get nothing', async () => {
  factors[fresh] = [{ status: 'verified' }];
  assert.equal((await ask()).status, 401);
  assert.equal((await ask('broken')).status, 401);
  assert.equal((await ask(token(fresh))).status, 403);
  assert.deepEqual(await kept(), []);
  assert.equal((await ask(token(fresh, 'aal2'))).status, 200);
});
test('ten first requests at the same time agree on one key', async () => {
  const answers = await Promise.all(Array.from({ length: 10 }, () => ask(token(fresh))));
  assert.equal(answers[0].status, 200);
  assert.equal(new Set(answers.map(answer => answer.key)).size, 1);
});
test('replacing the lock key keeps every wallet key, and the first secret can then go', async () => {
  const keys = [await ask(token(old)), await ask(token(fresh))];
  const locked = (await kept()).map(row => row.locked);
  env.WALLET_LOCK_KEY_2 = second;
  await ask(token(third)); // Moves the other two as well.
  assert.deepEqual((await kept()).map(row => row.version), [2, 2, 2]);
  assert.ok((await kept()).every(row => !locked.includes(row.locked)));
  delete env.WALLET_MASTER_KEY;
  assert.deepEqual([await ask(token(old)), await ask(token(fresh))], keys);
});
test('an old wallet is kept even if its owner does not come back in time', async () => {
  env.WALLET_LOCK_KEY_2 = second;
  await ask(token(fresh));
  delete env.WALLET_MASTER_KEY;
  assert.deepEqual(await ask(token(old)), { status: 200, key: calculated(old) });
});
test('without the first secret an old wallet that was not kept is refused, not given a new key', async () => {
  env = { ...env, WALLET_MASTER_KEY: undefined, WALLET_LOCK_KEY_2: second };
  assert.equal((await ask(token(old))).status, 500);
  assert.deepEqual(await kept(), []);
});
test('a wrong, missing or short lock key stops everything and stores nothing', async () => {
  env.WALLET_LOCK_KEY_2 = second;
  await ask(token(fresh));
  const good = env, before = await kept();
  for (const change of [{ WALLET_MASTER_KEY: 'another' }, { WALLET_LOCK_KEY_2: `${second}!` }, { WALLET_LOCK_KEY_2: undefined }, { WALLET_LOCK_KEY_3: 'short' }]) {
    env = { ...good, ...change };
    assert.equal((await ask(token(third))).status, 500, JSON.stringify(change));
  }
  env = { ...good, WALLET_MASTER_KEY: undefined, WALLET_LOCK_KEY_2: undefined };
  assert.deepEqual(await ask(token(third)), { status: 500, error: 'Server not configured' });
  assert.deepEqual(await kept(), before);
});
test('a locked key does not open for another person', async () => {
  const { key } = await ask(token(fresh));
  await ask(token(third));
  assert.ok(!JSON.stringify(await kept()).includes(key));
  await db.exec(`update wallet_keys.keys set locked = (select locked from wallet_keys.keys where owner = '${fresh}') where owner = '${third}'`);
  assert.equal((await ask(token(third))).status, 500);
});
test('the emergency stop holds every key back, and openings are written down', async () => {
  await ask(token(fresh));
  await db.exec('update wallet_keys.settings set open = false');
  assert.deepEqual(await ask(token(fresh)), { status: 503, error: 'Wallets are paused' });
  assert.deepEqual((await db.query('select owner from wallet_keys.openings')).rows, [{ owner: fresh }]);
});
test('browsers reach neither the keys nor the functions', async () => {
  for (const role of ['anon', 'authenticated']) for (const sql of ['select * from wallet_keys.keys', 'update wallet_keys.settings set open = true',
    `select public.wallet_key_open('${old}', '{"1":"x"}')`, `select public.wallet_key_keep('${old}', null, 1, 'x')`, 'select public.wallet_keys_waiting(1, 1)'])
    await assert.rejects(db.transaction(async tx => { await tx.exec(`set local role ${role}`); await tx.query(sql); }), /permission denied/);
});
