import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn, execFile } from 'node:child_process';
import { readFile, writeFile, mkdir, rm, realpath, lstat, access } from 'node:fs/promises';
import { resolve, join, dirname, basename, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { transform } from 'esbuild';

// Synthetic-only real Chromium proof. Never uses a user profile or loads the app.
// Browser flags/target interception are NOT OS-wide network isolation.
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const logs = join(root, 'logs'); const runId = randomUUID(); const owned = join(logs, `auth-authority-browser-${runId}`);
const profile = join(owned, 'profile'); const marker = join(owned, 'owner.txt');
const databaseName = `alprax-auth-proof-${runId}`; const resetDatabaseName = `alprax-auth-reset-${runId}`;
const browserExecutable = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const violations = []; const requests = new Map(); let nextId = 0; let socket; let browser; let server; let origin; let checks = 0; let evaluations = 0;
const wait = ms => new Promise(done => setTimeout(done, ms));
async function bounded(promise, ms, message) { let timer; try { return await Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), ms); })]); } finally { clearTimeout(timer); } }
function command(method, params = {}, sessionId) {
  const id = ++nextId;
  return bounded(new Promise((resolveCommand, reject) => { requests.set(id, { resolveCommand, reject }); socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })); }), 10000, 'CDP command timed out').finally(() => requests.delete(id));
}
async function evaluate(sessionId, expression) {
  const evaluation = ++evaluations;
  const result = await command('Runtime.evaluate', { expression: `(async () => (${expression}))()`, awaitPromise: true, returnByValue: true }, sessionId);
  if (result.exceptionDetails) throw new Error(`Browser fixture evaluation ${evaluation} failed (${result.exceptionDetails.exception?.className ?? 'unknown'})`);
  return result.result.value;
}
async function tab() {
  const { targetId } = await command('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await command('Target.attachToTarget', { targetId, flatten: true });
  await command('Runtime.enable', {}, sessionId); await command('Page.enable', {}, sessionId);
  // Enable before fixture navigation; every page request is explicitly allowlisted.
  await command('Fetch.enable', { patterns: [{ urlPattern: '*' }] }, sessionId);
  await command('Page.navigate', { url: origin + '/' }, sessionId);
  for (let attempt = 0; attempt < 50; attempt++) { if (await evaluate(sessionId, 'location.origin === ' + JSON.stringify(origin) + ' && document.readyState === "complete"')) return sessionId; await wait(50); }
  throw new Error('Fixture navigation timed out');
}
const sessionFixture = owner => ({ ownerId: owner, sessionId: `fixture-session-${owner}`, accessToken: 'synthetic-access', refreshToken: 'synthetic-refresh', assurance: 'aal2' });
async function openStore(sessionId, name = databaseName, variable = 'store') {
  await evaluate(sessionId, `(globalThis.${variable} = (await import('/store.js')).createSessionAuthorityStore({databaseName:${JSON.stringify(name)},indexedDB,timeoutMs:3000}), true)`);
}
try {
  await access(browserExecutable);
  await mkdir(owned, { recursive: true }); await writeFile(marker, runId, { flag: 'wx' });
  const source = await readFile(join(root, 'src/lib/auth/session-authority-store.ts'), 'utf8');
  const compiled = (await transform(source, { loader: 'ts', format: 'esm', target: 'esnext' })).code;
  server = createServer((req, res) => {
    if (req.url === '/') { res.writeHead(200, { 'Content-Type': 'text/html', 'Content-Security-Policy': "default-src 'none'; script-src 'self'; connect-src 'self'; img-src 'none'" }); res.end('<!doctype html><title>Isolated authority fixture</title>'); }
    else if (req.url === '/store.js') { res.writeHead(200, { 'Content-Type': 'text/javascript' }); res.end(compiled); }
    else { if (req.url !== '/favicon.ico') violations.push('Unexpected fixture server request'); res.writeHead(404); res.end(); }
  });
  await new Promise((ready, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', ready); });
  origin = `http://127.0.0.1:${server.address().port}`;
  browser = spawn(browserExecutable, ['--headless=new', `--user-data-dir=${profile}`, '--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1', '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--disable-component-update', '--disable-default-apps', '--disable-extensions', '--disable-sync', '--disable-domain-reliability', '--disable-client-side-phishing-detection', '--metrics-recording-only', 'about:blank'], { windowsHide: true, stdio: 'ignore' });
  let launchError = false; browser.once('error', () => { launchError = true; });
  let address;
  for (let attempt = 0; attempt < 150; attempt++) {
    if (launchError || browser.exitCode !== null) throw new Error('Owned browser launch failed');
    try { address = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).trim().split(/\r?\n/); break; } catch (error) { if (error.code !== 'ENOENT') throw error; }
    await wait(100);
  }
  if (!address || !/^\d+$/.test(address[0]) || !address[1]?.startsWith('/devtools/browser/')) throw new Error('Owned debugger address unavailable');
  socket = new WebSocket(`ws://127.0.0.1:${address[0]}${address[1]}`);
  await bounded(new Promise((ready, reject) => { socket.addEventListener('open', ready, { once: true }); socket.addEventListener('error', reject, { once: true }); }), 5000, 'Debugger connection timed out');
  socket.addEventListener('message', event => {
    const message = JSON.parse(event.data);
    if (message.id) { const pending = requests.get(message.id); if (pending) { if (message.error) pending.reject(new Error('CDP command failed')); else pending.resolveCommand(message.result); } return; }
    if (message.method === 'Fetch.requestPaused') {
      const url = new URL(message.params.request.url); const allowed = url.origin === origin && ['/', '/store.js', '/favicon.ico'].includes(url.pathname) && !url.search;
      if (!allowed) violations.push(`Denied fixture request: ${url.origin}${url.pathname}`);
      void command(allowed ? 'Fetch.continueRequest' : 'Fetch.failRequest', { requestId: message.params.requestId, ...(allowed ? {} : { errorReason: 'BlockedByClient' }) }, message.sessionId).catch(() => { violations.push('Request interception failed'); });
    }
  });
  const a = await tab(); const b = await tab(); await openStore(a); await openStore(b);
  const leases = await Promise.all([evaluate(a, 'store.beginTransition()'), evaluate(b, 'store.beginTransition()')]);
  assert.notEqual(leases[0].generation, leases[1].generation); assert.equal(leases[0].epoch, leases[1].epoch); assert.notEqual(leases[0].nonce, leases[1].nonce); checks++;
  const older = leases[0].generation < leases[1].generation ? 0 : 1; const sessions = [a, b]; const newest = 1 - older;
  assert.equal(await evaluate(sessions[older], `store.publish(${JSON.stringify(leases[older])},${JSON.stringify(sessionFixture('old'))})`), false); checks++;
  assert.equal(await evaluate(sessions[newest], `store.publish(${JSON.stringify(leases[newest])},${JSON.stringify(sessionFixture('new'))})`), true);
  assert.equal(await evaluate(sessions[older], `store.publish(${JSON.stringify(leases[newest])},${JSON.stringify(sessionFixture('duplicate'))})`), false); checks++;
  assert.equal(await evaluate(a, '(await store.read()).session.ownerId'), 'new'); assert.equal(await evaluate(b, '(await store.read()).session.ownerId'), 'new'); checks++;
  // Exercise a real aborted transaction after its write request succeeds. Its
  // temporary tombstone must not replace the previously committed ready record.
  await evaluate(a, `new Promise((resolve,reject)=>{const open=indexedDB.open(${JSON.stringify(databaseName)},1);open.onerror=()=>reject(new Error('Owned open failed'));open.onsuccess=()=>{const db=open.result;const tx=db.transaction('authority','readwrite');const records=tx.objectStore('authority');const read=records.get('current');read.onsuccess=()=>{const value=read.result;value.phase='empty';value.session=null;const write=records.put(value,'current');write.onsuccess=()=>tx.abort();};tx.onabort=()=>{db.close();resolve(true)};tx.oncomplete=()=>{db.close();reject(new Error('Expected abort'))};};})`);
  assert.equal(await evaluate(b, '(await store.read()).session.ownerId'), 'new'); checks++;
  const beforeLogout = await evaluate(a, 'store.beginTransition()'); await evaluate(b, 'store.invalidate()');
  assert.equal(await evaluate(a, `store.publish(${JSON.stringify(beforeLogout)},${JSON.stringify(sessionFixture('stale'))})`), false); assert.equal(await evaluate(b, '(await store.read()).phase'), 'empty'); checks++;
  await evaluate(a, 'store.close()'); await evaluate(b, 'store.close()'); await openStore(a);
  assert.equal(await evaluate(a, '(await store.read()).phase'), 'empty'); checks++;
  await openStore(a, resetDatabaseName, 'resetStore'); const oldDatabaseLease = await evaluate(a, 'resetStore.beginTransition()');
  await evaluate(a, 'resetStore.close()');
  await evaluate(a, `new Promise((resolve,reject)=>{const request=indexedDB.deleteDatabase(${JSON.stringify(resetDatabaseName)});request.onsuccess=()=>resolve(true);request.onerror=request.onblocked=()=>reject(new Error('Owned deletion failed'));})`);
  await openStore(b, resetDatabaseName, 'resetStore'); const newDatabaseLease = await evaluate(b, 'resetStore.beginTransition()');
  assert.equal(oldDatabaseLease.generation, newDatabaseLease.generation); assert.notEqual(oldDatabaseLease.epoch, newDatabaseLease.epoch);
  assert.equal(await evaluate(b, `resetStore.publish(${JSON.stringify(oldDatabaseLease)},${JSON.stringify(sessionFixture('old-db'))})`), false); checks++;
  assert.equal(await evaluate(b, `resetStore.publish(${JSON.stringify(newDatabaseLease)},${JSON.stringify(sessionFixture('new-db'))})`), true); checks++;
  await evaluate(b, `new Promise((resolve,reject)=>{const request=indexedDB.open(${JSON.stringify(databaseName)},2);request.onsuccess=()=>{request.result.close();resolve(true)};request.onerror=request.onblocked=()=>reject(new Error('Owned version change failed'));})`);
  assert.equal(await evaluate(a, 'store.read().then(()=>false,()=>true)'), true); checks++;
  assert.deepEqual(violations, []);
  console.log(`Isolated real Chromium IndexedDB proof passed: ${checks} checks in two same-origin tabs. No app/auth execution; no OS network-isolation or crash-durability claim.`);
} catch (error) {
  console.error(`Authority browser proof failed after ${checks} completed assertions:`, error instanceof Error ? error.message : 'Unknown failure'); process.exitCode = 1;
} finally {
  if (socket?.readyState === WebSocket.OPEN) { try { await command('Browser.close'); } catch { /* Own process fallback below. */ } socket.close(); }
  if (browser?.pid && browser.exitCode === null) {
    try { await bounded(new Promise(done => browser.once('exit', done)), 5000, 'Owned browser shutdown deadline'); }
    catch {
      await new Promise(resolveKill => execFile('taskkill', ['/PID', String(browser.pid), '/T', '/F'], { windowsHide: true, timeout: 5000 }, () => resolveKill()));
      if (browser.exitCode === null) {
        try { await bounded(new Promise(done => browser.once('exit', done)), 5000, 'Owned process remains running'); }
        catch { console.error('Owned browser did not exit; retaining its exact temporary profile'); process.exitCode = 1; }
      }
    }
  }
  if (server?.listening) await new Promise(done => { server.close(done); server.closeAllConnections(); });
  // Recursive cleanup is limited to this exact fresh run directory, verified in one runtime.
  try {
    if (browser?.pid && browser.exitCode === null) throw new Error('Do not clean a running browser profile');
    const canonical = await realpath(owned); const logsCanonical = await realpath(logs); const rel = relative(logsCanonical, canonical);
    assert.equal(canonical.toLowerCase(), resolve(owned).toLowerCase()); assert.equal(rel, basename(owned)); assert.ok(!rel.includes(sep));
    assert.equal(basename(owned), `auth-authority-browser-${runId}`); assert.equal((await lstat(owned)).isSymbolicLink(), false); assert.equal(await readFile(marker, 'utf8'), runId);
    await rm(canonical, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  } catch (error) { if (error.code !== 'ENOENT') { console.error('Owned browser cleanup failed'); process.exitCode = 1; } }
}
