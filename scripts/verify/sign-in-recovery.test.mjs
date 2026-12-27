import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import ts from 'typescript';
import { hashRecoveryCode, newRecoveryCode, readRecoveryCode } from '../../supabase/functions/_shared/recovery-code.ts';
import { secondStepMissing } from '../../supabase/functions/_shared/second-step.ts';

// The real function and the real migration, with a made-up sign-in server.
const owner = '11111111-1111-4111-8111-111111111111', other = '22222222-2222-4222-8222-222222222222';
const token = (sub, aal) => `h.${Buffer.from(JSON.stringify({ sub, aal })).toString('base64url')}.s`;
let db, handler, factors, calls, broken;

const admin = {
  auth: {
    getUser: async jwt => {
      const { sub } = JSON.parse(Buffer.from(jwt.split('.')[1] ?? '', 'base64url').toString() || '{}');
      return sub ? { data: { user: { id: sub, factors: factors[sub] } }, error: null } : { data: { user: null }, error: new Error('bad token') };
    },
    admin: {
      signOut: async (_jwt, scope) => { calls.push(`signOut ${scope}`); return { error: null }; },
      mfa: { deleteFactor: async ({ userId, id }) => {
        if (broken) return { error: new Error('down') };
        calls.push(`delete ${id}`); factors[userId] = factors[userId].filter(factor => factor.id !== id); return { error: null };
      } },
    },
  },
  rpc: async (name, values) => {
    const names = Object.keys(values);
    try {
      await db.exec('set role service_role');
      const { rows } = await db.query(`select public.${name}(${names.map((key, i) => `${key} => $${i + 1}`)}) as answer`, Object.values(values));
      return { data: rows[0].answer, error: null };
    } catch (error) { return { data: null, error }; } finally { await db.exec('reset role'); }
  },
};
const call = async (path, jwt, body = {}) => {
  const response = await handler(new Request(`https://project.example/functions/v1/sign-in-recovery/${path}`, {
    method: 'POST', headers: jwt ? { Authorization: `Bearer ${jwt}` } : {}, body: JSON.stringify(body) }));
  return { status: response.status, ...await response.json() };
};

before(async () => {
  db = new PGlite();
  await db.exec(`create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
    create schema auth; create table auth.users(id uuid primary key); insert into auth.users values ('${owner}'), ('${other}');`);
  const sql = await readFile(new URL('../../supabase/migrations/20261227160000_sign_in_recovery.sql', import.meta.url), 'utf8');
  await db.exec(sql);
  await db.exec(sql); // Applying twice must be harmless.
  const source = await readFile(new URL('../../supabase/functions/sign-in-recovery/index.ts', import.meta.url), 'utf8');
  const code = ts.transpileModule(source.replace(/^import .*$/gm, ''), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  new Function('Deno', 'createClient', 'corsHeaders', 'secondStepMissing', 'hashRecoveryCode', 'newRecoveryCode', 'readRecoveryCode', code)(
    { env: { get: name => name }, serve: run => { handler = run; } }, () => admin, {}, secondStepMissing, hashRecoveryCode, newRecoveryCode, readRecoveryCode);
});
beforeEach(async () => {
  calls = []; broken = false;
  factors = { [owner]: [{ id: 'app', status: 'verified' }], [other]: [{ id: 'other-app', status: 'verified' }] };
  await db.exec('delete from sign_in_recovery.codes; delete from sign_in_recovery.wrong_tries');
});
after(() => db?.close());

test('codes are long, random and forgiving to type', () => {
  const code = newRecoveryCode();
  assert.match(code, /^([0-9A-HJKMNP-TV-Z]{4}-){4}[0-9A-HJKMNP-TV-Z]{4}$/);
  assert.notEqual(code, newRecoveryCode());
  assert.equal(readRecoveryCode(` ${code.toLowerCase().replaceAll('-', ' ')} `), code);
  assert.equal(readRecoveryCode('oil0-0000-0000-0000-0000'), '0110-0000-0000-0000-0000');
  for (const bad of ['', '123456', `${code}A`, code.slice(1), 'U'.repeat(20), null, 5, 'A'.repeat(1000)]) assert.equal(readRecoveryCode(bad), null);
});
test('the recovery code gets a person in who has only the password, once', async () => {
  const { code } = await call('new', token(owner, 'aal2'));
  assert.deepEqual(await call('use', token(owner, 'aal1'), { code: code.toLowerCase() }), { status: 200, result: 'right' });
  assert.deepEqual(calls, ['signOut others', 'delete app']);
  factors[owner] = [{ id: 'new-app', status: 'verified' }];
  assert.equal((await call('use', token(owner, 'aal1'), { code })).result, 'wrong');
});
test('the password alone gives no new code, and strangers get nothing', async () => {
  assert.equal((await call('new', token(owner, 'aal1'))).status, 403);
  for (const path of ['new', 'use']) for (const jwt of [undefined, 'broken']) assert.equal((await call(path, jwt)).status, 401);
  assert.deepEqual(calls, []);
});
test('a code opens only its own account, and only the newest one works', async () => {
  const { code: old } = await call('new', token(owner, 'aal2'));
  const { code } = await call('new', token(owner, 'aal2'));
  assert.equal((await call('use', token(other, 'aal1'), { code })).result, 'wrong');
  assert.equal((await call('use', token(owner, 'aal1'), { code: old })).result, 'wrong');
  assert.deepEqual(calls, []);
  const { rows } = await db.query('select hash from sign_in_recovery.codes');
  assert.ok(rows.length === 1 && !JSON.stringify(rows).includes(code)); // Only the hash is kept.
});
test('after ten wrong codes even the right one waits', async () => {
  const { code } = await call('new', token(owner, 'aal2'));
  for (let i = 0; i < 10; i++) assert.equal((await call('use', token(owner, 'aal1'), { code: newRecoveryCode() })).result, 'wrong');
  assert.equal((await call('use', token(owner, 'aal1'), { code })).result, 'too_many');
  await db.exec("update sign_in_recovery.wrong_tries set at = at - interval '25 hours'");
  assert.equal((await call('use', token(owner, 'aal1'), { code })).result, 'right');
});
test('a failure halfway, or a lost answer, does not lock anyone out', async () => {
  const { code } = await call('new', token(owner, 'aal2'));
  broken = true;
  assert.equal((await call('use', token(owner, 'aal1'), { code })).status, 503);
  broken = false;
  for (let i = 0; i < 2; i++) assert.equal((await call('use', token(owner, 'aal1'), { code })).result, 'right');
});
test('browsers cannot reach the codes or the functions', async () => {
  for (const role of ['anon', 'authenticated']) {
    await db.exec(`set role ${role}`);
    try {
      for (const sql of ['select * from sign_in_recovery.codes', `select public.recovery_code_keep('${owner}','x')`,
        `select public.recovery_code_check('${owner}','x')`, `select public.recovery_code_used('${owner}','x')`])
        await assert.rejects(db.query(sql), /permission denied/);
    } finally { await db.exec('reset role'); }
  }
});
