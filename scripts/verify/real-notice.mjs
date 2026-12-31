// Sends a notice through Google's real push service to a real Chrome, with a key made for this run.
// Needs a screen, Chrome and the internet: xvfb-run node --experimental-strip-types scripts/verify/real-notice.mjs
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { chromium } from '@playwright/test';
import { tell, webPublicKey } from '../../supabase/functions/_shared/phone-notices.ts';

const worker = readFileSync(new URL('../../public/sw.js', import.meta.url)); // The app's own.
const server = createServer((request, response) => {
  response.setHeader('Content-Type', request.url === '/sw.js' ? 'text/javascript' : 'text/html');
  response.end(request.url === '/sw.js' ? worker : '<!doctype html><title>Alprax</title>');
}).listen(0, '127.0.0.1');
await new Promise(resolve => server.once('listening', resolve));
const site = `http://localhost:${server.address().port}`;
const { x, y, d } = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ format: 'jwk' }), key = [x, y, d].join('.');

const browser = await chromium.launchPersistentContext(mkdtempSync(`${tmpdir()}/notice-`), { channel: 'chrome', headless: false });
try {
  await browser.grantPermissions(['notifications'], { origin: site });
  const page = await browser.newPage();
  await page.goto(site);
  const { endpoint, keys } = await page.evaluate(async applicationServerKey => {
    await navigator.serviceWorker.register('sw.js');
    const { pushManager } = await navigator.serviceWorker.ready;
    return (await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey })).toJSON();
  }, webPublicKey(key));
  console.log('Subscribed at', new URL(endpoint).origin);
  // The database keeps only addresses of this form.
  assert.match(endpoint, /^https:\/\/(fcm\.googleapis\.com|jmt17\.google\.com)\/[!-~]+$/);
  assert.match(keys.p256dh, /^[\w-]{87}$/); assert.match(keys.auth, /^[\w-]{22}$/);

  const id = randomUUID(), device = { session: id, channel: 'web', address: endpoint, key: keys.p256dh, secret: keys.auth, language: 'sq' };
  // Google sometimes doesn't know a new address yet. Alprax then tries again for ten minutes, so this does too, for one.
  const send = () => tell(id, 'arrived', [device], { web: key, contact: 'https://alprax.example' });
  const start = Date.now();
  let [result] = await send();
  while (result === 'gone' && Date.now() - start < 60_000) { await new Promise(resolve => setTimeout(resolve, 5_000)); [result] = await send(); }
  console.log(`Google said "${result}" after ${Math.round((Date.now() - start) / 1000)} seconds`);
  assert.equal(result, 'sent');
  const shown = await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready;
    for (const end = Date.now() + 40_000; Date.now() < end; await new Promise(resolve => setTimeout(resolve, 250))) {
      const [notice] = await registration.getNotifications();
      if (notice) return { title: notice.title, body: notice.body, tag: notice.tag, data: notice.data };
    }
  });
  assert.deepEqual(shown, { title: 'Mbërritën para', body: 'Hap Alprax për të parë kush i dërgoi.', tag: id, data: `${site}/history` });
  console.log('Chrome showed the notice');

  await page.evaluate(async () => (await (await navigator.serviceWorker.ready).pushManager.getSubscription()).unsubscribe());
  console.log('After turning it off:', await tell(randomUUID(), 'arrived', [device], { web: key, contact: 'https://alprax.example' }));
} finally {
  await browser.close();
  server.close();
}
