import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hkdfSync } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';
import { secondStepMissing } from '../../supabase/functions/_shared/second-step.ts';

const owner = '11111111-1111-4111-8111-111111111111';
const master = 'test master key';

async function load() {
  const source = await readFile(new URL('../../supabase/functions/wallet-encryption-key/index.ts', import.meta.url), 'utf8');
  const code = ts.transpileModule(source.replace(/^import .*$/gm, ''),
    { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  let handler;
  const env = { SUPABASE_URL: 'https://project.example', SUPABASE_ANON_KEY: 'anon', WALLET_MASTER_KEY: master };
  // Like the real client: without a session, getUser() needs the token itself.
  const createClient = () => ({ auth: { getUser: async token => token === 'good' || token === 'needs.code'
    ? { data: { user: { id: owner, factors: token === 'good' ? [] : [{ status: 'verified' }] } }, error: null } : { data: { user: null }, error: new Error('Auth session missing!') } } });
  new Function('Deno', 'createClient', 'corsHeaders', 'secondStepMissing', code)({ env: { get: name => env[name] }, serve: run => { handler = run; } }, createClient, {}, secondStepMissing);
  return token => handler(new Request('https://project.example', { method: 'POST', headers: token ? { Authorization: `Bearer ${token}` } : {} }));
}

test('gives a signed-in user the same key every time, and nobody else', async () => {
  const call = await load();
  const expected = Buffer.from(hkdfSync('sha256', master, 'alprax-wallet-hkdf-v1', `alprax:wallet:${owner}`, 32)).toString('base64');
  const response = await call('good');
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { key: expected });
  assert.equal((await call('bad')).status, 401);
  assert.equal((await call()).status, 401);
  assert.equal((await call('needs.code')).status, 403);
});
