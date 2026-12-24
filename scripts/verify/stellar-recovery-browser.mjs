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
const logs = join(root, 'logs'); const runId = randomUUID(); const owned = join(logs, `stellar-recovery-browser-${runId}`);
const profile = join(owned, 'profile'); const marker = join(owned, 'owner.txt');
// Select an existing binary only; both modes use a new owned profile and the
// same strict request audit. Never attach to the owner's normal browser.
const browserExecutable = process.argv.includes('--chrome')
  ? 'C:/Program Files/Google/Chrome/Application/chrome.exe'
  : 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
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
try {
  await access(browserExecutable);
  await mkdir(owned, { recursive: true }); await writeFile(marker, runId, { flag: 'wx' });
  const source = await readFile(join(root, 'src/services/stellar/attempt-journal.ts'), 'utf8');
  const compiled = (await transform(source, { loader: 'ts', format: 'esm', target: 'esnext' })).code;
  server = createServer((req, res) => {
    if (req.url === '/') { res.writeHead(200, { 'Content-Type': 'text/html', 'Content-Security-Policy': "default-src 'none'; script-src 'self'; connect-src 'self'; img-src 'none'" }); res.end('<!doctype html><title>Isolated Stellar recovery fixture</title>'); }
    else if (req.url === '/journal.js') { res.writeHead(200, { 'Content-Type': 'text/javascript' }); res.end(compiled); }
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
      const url = new URL(message.params.request.url); const allowed = url.origin === origin && ['/', '/journal.js', '/favicon.ico'].includes(url.pathname) && !url.search;
      if (!allowed) violations.push(`Denied fixture request: ${url.origin}${url.pathname}`);
      void command(allowed ? 'Fetch.continueRequest' : 'Fetch.failRequest', { requestId: message.params.requestId, ...(allowed ? {} : { errorReason: 'BlockedByClient' }) }, message.sessionId).catch(() => { violations.push('Request interception failed'); });
    }
  });
  const walletSource = 'G' + 'A'.repeat(55);
  const attempt = { hash:'a'.repeat(64), source:walletSource, destination:'G'+'B'.repeat(55), amount:'1', network:'Test SDF Network ; September 2015' };
  const receipt = {hash:attempt.hash,attemptId:'11111111-1111-4111-8111-111111111111'};
  const alternate = {...receipt,attemptId:'22222222-2222-4222-8222-222222222222'};
  async function openJournal(sessionId, owner) {
    await evaluate(sessionId, `(globalThis.ownerCheck=async()=>{}, globalThis.currentCheck=()=>{}, globalThis.journal=(await import('/journal.js')).createStellarAttemptJournal(${JSON.stringify(owner)},${JSON.stringify(walletSource)},{storage:localStorage,locks:navigator.locks,assertOwner:()=>ownerCheck(),assertCurrentOwner:()=>currentCheck()}),true)`);
  }
  for (const mobile of [false,true]) {
    const a=await tab(), b=await tab(),owner=mobile?'fixture-mobile':'fixture-desktop';
    for(const sessionId of [a,b])await command('Emulation.setDeviceMetricsOverride',{width:mobile?390:1280,height:mobile?844:800,deviceScaleFactor:1,mobile},sessionId);
    await openJournal(a,owner);await openJournal(b,owner);
    const races=await Promise.all([a,b].map(sessionId=>evaluate(sessionId,`journal.reserve(${JSON.stringify(attempt)}).then(g=>(globalThis.guard=g,true),()=>false)`)));
    assert.equal(races.filter(Boolean).length,1);checks++;
    const winner=races[0]?a:b,otherTab=races[0]?b:a;
    const receipts=await Promise.all([evaluate(winner,`journal.retainReceipt(${JSON.stringify(receipt)}).then(()=>true,()=>false)`),evaluate(otherTab,`journal.retainReceipt(${JSON.stringify(alternate)}).then(()=>true,()=>false)`)]);
    assert.equal(receipts.filter(Boolean).length,1);checks++;
    const saved=receipts[0]?receipt:alternate;
    assert.equal(await evaluate(winner,'(guard(),true)'),true);checks++;
    await command('Page.reload',{},otherTab);
    for(let i=0;i<50;i++){if(await evaluate(otherTab,'document.readyState === "complete" && typeof journal === "undefined"'))break;await wait(50);}
    assert.equal(await evaluate(otherTab,'document.readyState === "complete" && typeof journal === "undefined"'),true,'Reload must replace the old journal context');
    await openJournal(otherTab,owner);
    assert.deepEqual(await evaluate(otherTab,'journal.readReceipt()'),saved);checks++;
    assert.equal(await evaluate(otherTab,`journal.reserve(${JSON.stringify(attempt)}).then(()=>false,()=>true)`),true);checks++;
    // Hold authentication in one tab while the other corrupts the exact receipt.
    await evaluate(otherTab,'(globalThis.authCalls=0,globalThis.waiting=false,globalThis.release=null,globalThis.ownerCheck=async()=>{if(++authCalls===2){waiting=true;await new Promise(r=>release=r);}},globalThis.pendingRead=journal.readReceipt().then(()=>false,()=>true),true)');
    for(let i=0;i<50;i++){if(await evaluate(otherTab,'waiting'))break;await wait(20);}
    assert.equal(await evaluate(otherTab,'waiting'),true);
    const receiptKey='alprax:stellar:testnet:attempt:'+encodeURIComponent(owner)+':'+walletSource+':receipt';
    await evaluate(winner,`(localStorage.setItem(${JSON.stringify(receiptKey)},'changed'),true)`);
    assert.equal(await evaluate(otherTab,'(release(),pendingRead)'),true);checks++;
    await openJournal(otherTab,owner+'-different');assert.equal(await evaluate(otherTab,'journal.readReceipt()'),null);checks++;
  }
  assert.deepEqual(violations,[]);
  console.log(`Isolated Chromium receipt recovery PASS: ${checks} checks across desktop/mobile viewport modes, real reload/localStorage/Web Locks. Synthetic ownership; no app UI, signing, ledger, physical mobile or OS network isolation acceptance.`);

} catch (error) {
  console.error(`Stellar recovery browser proof failed after ${checks} completed assertions:`, error instanceof Error ? error.message : 'Unknown failure'); process.exitCode = 1;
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
    assert.equal(basename(owned), `stellar-recovery-browser-${runId}`); assert.equal((await lstat(owned)).isSymbolicLink(), false); assert.equal(await readFile(marker, 'utf8'), runId);
    await rm(canonical, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  } catch (error) { if (error.code !== 'ENOENT') { console.error('Owned browser cleanup failed'); process.exitCode = 1; } }
}
