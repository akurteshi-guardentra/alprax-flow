import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decide, look } from '../../watch/check.mjs';

const env = { SITE: 'https://site.example', SUPABASE: 'https://db.example', SUPABASE_KEY: 'public' };
const healthy = {
  'https://site.example/version.json': [200, '{"commit":"abc"}'],
  'https://db.example/auth/v1/health': [200, '{}'],
  'https://db.example/rest/v1/profiles?select=id&limit=1': [401, '{"code":"42501"}'],
  'https://db.example/functions/v1/wallet-encryption-key': [401, '{}'],
};
const server = (changed = {}) => async url => {
  const [status, text] = { ...healthy, ...changed }[url] ?? (() => { throw new Error('offline'); })();
  return { status, text: async () => text };
};
const noWait = async () => {};
const minute = 60_000;

test('says nothing is down when every part answers as it should', async () => {
  assert.deepEqual(await look(env, server(), noWait), []);
});
test('names the part that is down, also when the rest works', async () => {
  const database = 'https://db.example/rest/v1/profiles?select=id&limit=1';
  assert.deepEqual(await look(env, server({ [database]: [503, 'no database'] }), noWait), ['database']);
  // An open table would answer 200. That is wrong too.
  assert.deepEqual(await look(env, server({ [database]: [200, '[]'] }), noWait), ['database']);
  assert.deepEqual(await look(env, server({ 'https://site.example/version.json': [200, '<html>'] }), noWait), ['website']);
  assert.deepEqual(await look(env, async () => { throw new Error('offline'); }, noWait), ['website', 'sign-in', 'database', 'wallet server']);
});
test('a single failed try is not an outage', async () => {
  let calls = 0;
  const flaky = async url => { if (calls++ === 0) throw new Error('blip'); return server()(url); };
  assert.deepEqual(await look(env, flaky, noWait), []);
});
test('one outage: one alert after the second bad check, a reminder after six hours, then the all-clear', () => {
  let state; const said = [];
  const run = (minutes, down) => { const next = decide(state, down, minutes * minute); state = next.state; if (next.message) said.push([minutes, next.message]); };
  run(0, []); run(5, ['website']); run(10, []); // A short blip stays quiet.
  run(15, ['website']); run(20, ['website']); run(25, ['website', 'database']); run(200, ['website']);
  run(380, ['website']); run(385, ['website']); run(390, []); run(395, []);
  assert.deepEqual(said.map(([at]) => at), [20, 380, 390]);
  assert.match(said[0][1], /not working: website\./);
  assert.match(said[2][1], /works again.*370 minutes/);
});
