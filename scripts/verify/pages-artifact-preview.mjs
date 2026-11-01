import assert from 'node:assert/strict';
import { readFile, readdir, realpath, stat } from 'node:fs/promises';
import { createServer, get } from 'node:http';
import { dirname, extname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';

// This is a synthetic Pages preview, not evidence of hosted GitHub behavior.
// Never imports application bundles or runs registration/service-worker scripts.
const repository = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const expectedDist = join(repository, 'dist');
const base = '/alprax-flow/';
const limit = 32 * 1024 * 1024;
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.png': 'image/png', '.woff2': 'font/woff2' };
let server;
let origin;
let requests = 0;
let assertions = 0;
const files = new Map();
function contained(root, path) {
  const value = relative(root, path);
  return value !== '..' && !value.startsWith(`..${sep}`) && !value.startsWith(sep) && !/^[A-Za-z]:/.test(value);
}
async function inventory(directory, root) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    const canonical = await realpath(path);
    assert.ok(contained(root, canonical), 'Artifact symlink escapes dist');
    assert.ok(!entry.isSymbolicLink(), 'Artifact symlinks are not supported');
    if (entry.isDirectory()) await inventory(path, root);
    else {
      assert.ok(entry.isFile(), 'Unsupported artifact entry');
      assert.ok((await stat(path)).size <= limit, 'Artifact exceeds bounded read limit');
      files.set(relative(root, path).split(sep).join('/'), await readFile(path));
    }
  }
}
function assetPath(value, against = `${origin}${base}`) {
  assert.equal(typeof value, 'string', 'Asset URL must be a string');
  assert.ok(!/[\\\x00-\x1f\x7f]/.test(value), 'Invalid asset URL');
  const url = new URL(value, against);
  assert.equal(url.origin, origin, 'External resource is not allowed');
  assert.ok(url.pathname.startsWith(base), 'Asset escapes Pages base');
  const decoded = decodeURIComponent(url.pathname.slice(base.length));
  assert.ok(!decoded.split('/').some(part => part === '..' || part === '.') && !decoded.includes('\\'), 'Invalid artifact path');
  assert.ok(files.has(decoded), 'Referenced artifact is missing');
  return { url, key: decoded };
}
function request(path) {
  const target = new URL(path, origin);
  assert.equal(target.origin, origin, 'Only own loopback server may be requested');
  requests++;
  return new Promise((resolveRequest, reject) => {
    const req = get({ hostname: '127.0.0.1', port: server.address().port, path: target.pathname + target.search, agent: false }, response => {
      const chunks = []; let size = 0;
      response.on('data', chunk => { size += chunk.length; if (size > limit) req.destroy(new Error('Response exceeds limit')); else chunks.push(chunk); });
      response.on('error', reject);
      response.on('end', () => resolveRequest({ status: response.statusCode, type: response.headers['content-type'], body: Buffer.concat(chunks) }));
    });
    const deadline = setTimeout(() => req.destroy(new Error('Loopback request deadline exceeded')), 5000);
    req.once('close', () => clearTimeout(deadline)); req.once('error', reject);
  });
}
function bootstrap(html, id, href) {
  const matches = [...html.matchAll(new RegExp(`<script id="${id}">([\\s\\S]*?)<\\/script>`, 'g'))];
  assert.equal(matches.length, 1, 'Expected exactly one bootstrap');
  const url = new URL(href); const calls = [];
  let deniedCalls = 0;
  const denied = () => { deniedCalls++; throw new Error('Unexpected bootstrap effect'); };
  const location = Object.freeze({ origin: url.origin, pathname: url.pathname, search: url.search, hash: url.hash, replace: target => calls.push({ kind: 'redirect', target }) });
  const window = Object.freeze({ location, history: Object.freeze({ replaceState: (state, title, target) => calls.push({ kind: 'restore', target }) }), localStorage: new Proxy({}, { get: denied }), sessionStorage: new Proxy({}, { get: denied }), navigator: new Proxy({}, { get: denied }) });
  runInNewContext(matches[0][1], { window, URL, URLSearchParams, fetch: denied, console: new Proxy({}, { get: denied }), navigator: new Proxy({}, { get: denied }) }, { timeout: 1000, contextCodeGeneration: { strings: false, wasm: false } });
  assert.equal(deniedCalls, 0, 'Bootstrap attempted a forbidden effect');
  return calls;
}
try {
  const root = await realpath(expectedDist);
  assert.equal(root.toLowerCase(), expectedDist.toLowerCase(), 'dist must be a real repository directory');
  await inventory(root, root);
  for (const key of ['index.html', '404.html', 'manifest.json', 'sw.js']) assert.ok(files.has(key), `Required artifact missing: ${key}`);
  const index = files.get('index.html').toString('utf8');
  const missing = files.get('404.html').toString('utf8');
  assert.ok(!index.includes('%BASE_URL%'), 'Build did not replace BASE_URL');
  assert.ok(!index.includes('gptengineer.js'), 'External development module remains');
  assert.match(index, /<script id="alprax-pages-restore">/);
  assert.equal(index.indexOf('<script'), index.indexOf('<script id="alprax-pages-restore">'), 'Restore must be the first script');
  assert.ok(index.indexOf('id="alprax-pages-restore"') < index.indexOf('type="module"'), 'Restore must precede application modules');
  server = createServer((req, res) => {
    try {
      const url = new URL(req.url, origin);
      let key = url.pathname.startsWith(base) ? decodeURIComponent(url.pathname.slice(base.length)) : null;
      if (key === '') key = 'index.html';
      const body = key !== null ? files.get(key) : undefined;
      res.writeHead(body ? 200 : 404, { 'Content-Type': body ? (mime[extname(key)] || 'application/octet-stream') : 'text/html', 'Cache-Control': 'no-store' });
      res.end(body || files.get('404.html'));
    } catch { res.writeHead(400); res.end(); }
  });
  server.requestTimeout = 5000; server.headersTimeout = 5000;
  await new Promise((ready, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', ready); });
  origin = `http://127.0.0.1:${server.address().port}`;
  const refs = [];
  for (const tag of index.matchAll(/<(script|link)\b[^>]*>/gi)) {
    const attrs = Object.fromEntries([...tag[0].matchAll(/([\w-]+)=["']([^"']*)["']/g)].map(match => [match[1].toLowerCase(), match[2]]));
    if (tag[1].toLowerCase() === 'script' && attrs.src) refs.push(attrs.src);
    if (tag[1].toLowerCase() === 'link' && /^(stylesheet|modulepreload|preload|manifest|icon|apple-touch-icon)$/.test(attrs.rel || '')) refs.push(attrs.href);
  }
  assert.ok(refs.some(ref => ref.endsWith('.js')), 'Missing built module reference');
  const manifest = JSON.parse(files.get('manifest.json').toString('utf8'));
  for (const field of ['scope', 'start_url']) {
    assert.equal(typeof manifest[field], 'string', 'Manifest URL is missing');
    const target = new URL(manifest[field], origin + base);
    assert.equal(target.origin, origin, 'External manifest URL');
    assert.equal(target.pathname, base, 'Manifest URL differs from Pages base');
  }
  for (const icon of manifest.icons || []) refs.push(new URL(icon.src, origin + base + 'manifest.json').href);
  for (const shortcut of manifest.shortcuts || []) {
    assert.equal(typeof shortcut.url, 'string', 'Shortcut URL missing');
    assert.ok(!/[\\\x00-\x1f\x7f]/.test(shortcut.url), 'Invalid shortcut URL');
    const target = new URL(shortcut.url, origin + base + 'manifest.json');
    assert.equal(target.origin, origin, 'External shortcut URL');
    assert.ok(target.pathname.startsWith(base), 'Shortcut escapes Pages base');
    const decoded = decodeURIComponent(target.pathname);
    assert.ok(!/[\\\x00-\x1f\x7f]/.test(decoded), 'Invalid shortcut pathname');
    assert.ok(new URL(decoded, origin).pathname.startsWith(base), 'Decoded shortcut escapes base');
    for (const icon of shortcut.icons || []) refs.push(new URL(icon.src, origin + base + 'manifest.json').href);
  }
  refs.push(base + 'sw.js');
  for (const ref of new Set(refs)) {
    const { url, key } = assetPath(ref); const response = await request(url.href);
    assert.equal(response.status, 200); assert.deepEqual(response.body, files.get(key));
    assert.equal(response.type, mime[extname(key)] || 'application/octet-stream'); assertions++;
  }
  for (const path of ['dashboard', 'login?next=%2Fdashboard', '.lovable/oauth/consent?authorization_id=synthetic%26value', 'reset-password?code=synthetic-code', 'payments?literal=%252F&space=a+b&empty=']) {
    const full = base + path; const hash = '#access_token=synthetic-fixture&type=recovery';
    const response = await request(full); assert.equal(response.status, 404); assert.deepEqual(response.body, files.get('404.html'));
    const redirect = bootstrap(missing, 'alprax-pages-redirect', origin + full + hash);
    assert.equal(redirect.length, 1); assert.equal(redirect[0].kind, 'redirect');
    const target = new URL(redirect[0].target, origin); assert.equal(target.origin, origin); assert.equal(target.pathname, base);
    assert.equal(target.hash, hash); assert.ok(!target.search.includes('access_token')); assert.equal(target.searchParams.get('__alprax_path'), full);
    const rootResponse = await request(target.href); assert.equal(rootResponse.status, 200);
    const restored = bootstrap(rootResponse.body.toString('utf8'), 'alprax-pages-restore', target.href);
    assert.deepEqual(restored, [{ kind: 'restore', target: full + hash }]); assertions++;
  }
  for (const path of ['//outside.invalid/', '/outside/', '/alprax-flow//outside', '/alprax-flow/%5cevil', '/alprax-flow/%00bad']) {
    assert.deepEqual(bootstrap(index, 'alprax-pages-restore', origin + base + '?__alprax_path=' + encodeURIComponent(path)), []); assertions++;
  }
  console.log(`Synthetic loopback Pages artifact checks passed: ${assertions} checks, ${requests} requests. No app, auth, or worker execution; not hosted deployment proof.`);
} catch (error) {
  console.error('Pages artifact verification failed:', error instanceof Error ? error.message : 'Unknown failure');
  process.exitCode = 1;
} finally {
  if (server?.listening) await new Promise(resolveClose => { server.close(resolveClose); server.closeAllConnections(); });
}
