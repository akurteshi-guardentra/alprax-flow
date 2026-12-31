import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
const source = await readFile(new URL('../../public/sw.js', import.meta.url), 'utf8');
function worker(scope = 'https://fixture.invalid/alprax-flow/') {
  const handlers = new Map(), calls = { opened: [], notifications: [], skip: 0, claim: 0, closed: 0 };
  const forbidden = () => { throw new Error('Cache or network access forbidden'); };
  const self = {
    registration: { scope, showNotification: async (...args) => { calls.notifications.push(args); } },
    clients: { claim: async () => { calls.claim++; }, openWindow: async url => { calls.opened.push(url); } },
    skipWaiting: async () => { calls.skip++; },
    addEventListener: (name, handler) => handlers.set(name, handler),
  };
  const globals = { self, URL, fetch: forbidden, console: new Proxy({}, { get: () => forbidden }) };
  Object.defineProperty(globals, 'caches', { get: forbidden });
  runInNewContext(source, globals, { timeout: 1000 });
  async function dispatch(name, fields = {}) {
    const pending = [];
    handlers.get(name)?.({ ...fields, waitUntil: promise => pending.push(promise) });
    await Promise.all(pending);
  }
  return { handlers, calls, dispatch, notification: url => ({ data: url, close: () => { calls.closed++; } }) };
}
test('does not intercept or cache any request, precache, retry transactions, or erase existing caches', async () => {
  const w = worker();
  for (const event of ['install','fetch','sync']) assert.equal(w.handlers.has(event), false);
  for (const url of ['/dashboard','/auth/callback','/api/user/profile','https://api.invalid/transactions']) {
    await w.dispatch('fetch', { request: { url }, respondWith: () => { throw new Error('Request interception forbidden'); } });
  }
  await w.dispatch('activate'); assert.equal(w.calls.claim,1);
});
test('activates updates only for explicit messages from an owned scoped client', async () => {
  const w = worker();
  for (const url of [undefined,'https://other.invalid/alprax-flow/','https://fixture.invalid/other/']) {
    await w.dispatch('message', { data: { type: 'SKIP_WAITING' }, source: { url } });
  }
  await w.dispatch('message', { data: { type: 'OTHER' }, source: { url: 'https://fixture.invalid/alprax-flow/' } });
  assert.equal(w.calls.skip,0);
  await w.dispatch('message', { data: { type: 'SKIP_WAITING' }, source: { url: 'https://fixture.invalid/alprax-flow/dashboard' } });
  assert.equal(w.calls.skip,1);
});
for (const scope of ['https://fixture.invalid/','https://fixture.invalid/alprax-flow/']) test(`uses actual scoped favicon and safe notification destination at ${scope}`, async () => {
  const w = worker(scope);
  await w.dispatch('push', { data: { json: () => ({ title: 'Fixture', body: 'Message', url: 'dashboard' }) } });
  assert.equal(w.calls.notifications[0][1].icon,scope+'icon-192.png');
  assert.equal('tag' in w.calls.notifications[0][1],false);
  assert.equal(w.calls.notifications[0][1].data,scope+'dashboard');
  await w.dispatch('notificationclick', { notification: w.notification(scope+'dashboard') });
  assert.deepEqual(w.calls.opened,[scope+'dashboard']);
});
for (const url of ['javascript:alert(1)','https://other.invalid/alprax-flow/','//fixture.invalid/alprax-flow/','../private','/other/','/alprax-flow-other/','https://user:pass@fixture.invalid/alprax-flow/','/alprax-flow/%2e%2e/private','/alprax-flow/%2fprivate','/alprax-flow/%5cprivate','/alprax-flow/%',' dashboard',null]) test(`rejects unsafe notification target ${String(url)}`, async () => {
  const w = worker();
  await w.dispatch('notificationclick', { notification: w.notification(url) });
  assert.equal(w.calls.closed,1); assert.deepEqual(w.calls.opened,[]);
  await w.dispatch('push', { data: { json: () => ({ title: 'Fixture', url }) } });
  assert.equal(w.calls.notifications[0][1].data,null);
});
test('a notice that is sent twice is shown once', async () => {
  const w = worker();
  for (let n = 0; n < 2; n++) await w.dispatch('push', { data: { json: () => ({ id: 'one', title: 'Fixture', url: 'history' }) } });
  assert.deepEqual(w.calls.notifications.map(([, options]) => options.tag), ['one', 'one']);
});
test('ignores malformed pushes without opening a window', async () => {
  const w = worker();
  for (const data of [undefined, { json: () => { throw new Error('Malformed'); } }, { json: () => null }, { json: () => ({ title: 1 }) }]) await w.dispatch('push', { data });
  assert.deepEqual(w.calls.notifications,[]);
  assert.deepEqual(w.calls.opened,[]);
});

for (const control of ['\u0000', '\t', '\n', '\r', '\u001f', '\u007f']) {
  for (const encoded of [false, true]) test(`rejects ${encoded ? 'encoded' : 'raw'} ASCII control ${control.charCodeAt(0)}`, async () => {
    const w = worker();
    const target = '/alprax-flow/path' + (encoded ? encodeURIComponent(control) : control) + 'name';
    await w.dispatch('notificationclick', { notification: w.notification(target) });
    assert.deepEqual(w.calls.opened, []);
    await w.dispatch('push', { data: { json: () => ({ title: 'Fixture', url: target }) } });
    assert.equal(w.calls.notifications[0][1].data, null);
    await w.dispatch('message', { data: { type: 'SKIP_WAITING' }, source: { url: 'https://fixture.invalid' + target } });
    assert.equal(w.calls.skip, 0);
  });
}
