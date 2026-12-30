// Makes the store pictures from the built app: npm run build:app && node mobile/store/pictures.mjs [folder]
// Everything the app shows here is invented. It talks to nobody: a request without a stand-in answer stops the script.
import { existsSync, mkdirSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire(import.meta.url)('playwright');
const here = path.dirname(fileURLToPath(import.meta.url));
const dist = path.join(here, '../../dist');
const out = process.argv[2] ?? path.join(here, 'pictures');

const owner = '00000000-0000-4000-8000-000000000001';
const account = 'GDTQP4UKVLPZ65XT2FATWJ75ZHL5Q4CLWY7ULARHZHOQACEPBCHNT5ZF';
const issuer = 'GAWUXR7RJMKCK4INF4PGRSSRH6DM46RZQGFDQ774D4JHBVLUJGDKKXOH';
const daysAgo = days => new Date(Date.UTC(2027, 0, 20, 10, 24) - days * 86_400_000).toISOString();
const now = new Date(daysAgo(0));
const people = [['Arta Berisha', 'Kosovo'], ['Jonas Weber', 'Germany'], ['Mira Leka', 'Albania'], ['Blerim Hoxha', 'Kosovo']];
const payments = [['Arta Berisha', 'Kosovo', 120, 0, 'sent'], ['Jonas W.', null, 35.5, 1, 'received'], ['Mira Leka', 'Albania', 60, 3, 'sent'],
  ['Blerim Hoxha', 'Kosovo', 45, 6, 'sent'], ['Arta Berisha', 'Kosovo', 120, 12, 'sent'], ['Jonas Weber', 'Germany', 18.9, 15, 'sent']];
const hash = index => `7c41e9${index}a`.repeat(8);
const user = { id: owner, aud: 'authenticated', role: 'authenticated', email: 'lena@example.com', email_confirmed_at: daysAgo(90), created_at: daysAgo(90),
  app_metadata: { provider: 'email' }, user_metadata: { first_name: 'Lena', last_name: 'Hofer', country: 'AT' }, identities: [], factors: [] };
const part = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const until = Math.floor(now / 1000) + 3600;
const session = { access_token: `${part({ alg: 'HS256', typ: 'JWT' })}.${part({ sub: owner, exp: until, aal: 'aal1', amr: [{ method: 'password' }], session_id: owner })}.c2lnbmVk`,
  token_type: 'bearer', expires_in: 3600, expires_at: until, refresh_token: 'none', user };

const answers = {
  '/auth/v1/token': session, '/auth/v1/user': user,
  '/rest/v1/profiles': [{ id: owner, user_account_id: 'ALF-00000001', full_name: 'Lena Hofer', country: 'AT', preferred_currency: 'EUR' }],
  '/rest/v1/stellar_accounts': [{ id: owner, user_id: owner, public_key: account, is_primary: true, created_at: daysAgo(90) }],
  '/rest/v1/favorite_recipients': people.map(([recipient_name, country], index) => ({ id: `${index}`, user_id: owner, recipient_name, country, currency: 'EUR', stellar_address: issuer })),
  '/rest/v1/stellar_transactions': payments.map(([recipient_name, recipient_country, amount, days, transaction_type], index) => ({
    id: `${index}`, user_id: owner, stellar_tx_hash: hash(index), created_at: daysAgo(days), completed_at: daysAgo(days), amount, fee: 0, from_asset: 'EUR', to_asset: 'EUR',
    status: 'completed', transaction_type, confirmation_id: hash(index).slice(0, 8), recipient_name, recipient_country })),
  '/rest/v1/rpc/my_notices': { off: [], unread: 0, notices: [] },
  '/rest/v1/rpc/my_payment_senders': [], '/rest/v1/rpc/my_sending_block': null, '/rest/v1/rpc/my_username': null, '/rest/v1/rpc/my_payment_review_access': 'none',
  [`/accounts/${account}`]: { id: account, account_id: account, sequence: '1', subentry_count: 2, thresholds: { low_threshold: 1, med_threshold: 2, high_threshold: 2 },
    balances: [{ balance: '482.5000000', limit: '922337203685.4775807', is_authorized: true, asset_type: 'credit_alphanum4', asset_code: 'EUR', asset_issuer: issuer },
      { balance: '0.0000000', asset_type: 'native' }], signers: [issuer, account].map(key => ({ weight: 1, key, type: 'ed25519_public_key' })) },
  [`/accounts/${account}/payments`]: { _embedded: { records: [] } },
};

const languages = [['en-US', 'Email', 'Password'], ['de-DE', 'E-Mail', 'Passwort'], ['sq-AL', 'Email', 'Fjalëkalimi']];
const browser = await chromium.launch();
async function open(locale, viewport, deviceScaleFactor) {
  const context = await browser.newContext({ viewport, deviceScaleFactor, isMobile: viewport.width < 720, hasTouch: true, locale, timezoneId: 'Europe/Vienna', reducedMotion: 'reduce' });
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  const missing = new Set();
  await page.clock.setFixedTime(now);
  await page.addInitScript(key => localStorage.setItem(key, '5'), `alprax:look:${owner}`);
  await context.route('**/*', route => {
    const { hostname, pathname, search } = new URL(route.request().url());
    if (hostname === 'localhost') {
      const file = path.join(dist, pathname);
      return route.fulfill({ path: existsSync(file) && !statSync(file).isDirectory() ? file : path.join(dist, 'index.html') });
    }
    const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 200, headers });
    if (!(pathname in answers)) { missing.add(pathname + search); return route.abort(); }
    const answer = answers[pathname];
    const single = route.request().headers().accept?.includes('pgrst.object');
    return route.fulfill({ status: 200, headers, contentType: 'application/json', body: JSON.stringify(single ? answer[0] : answer) });
  });
  return { page, missing, context };
}

try {
  await Promise.all(languages.map(async ([locale, email, password]) => {
    const folder = path.join(out, locale);
    mkdirSync(folder, { recursive: true });
    // 1320 x 2868, the size of the largest iPhone. Google Play takes the same pictures.
    const { page, missing, context } = await open(locale, { width: 440, height: 956 }, 3);
    const picture = async name => { await page.evaluate(() => document.fonts.ready); await page.waitForTimeout(700); await page.screenshot({ path: path.join(folder, `${name}.png`) }); };
    await page.goto('https://localhost/');
    await page.locator('h1').waitFor();
    await picture('1-welcome');
    await page.goto('https://localhost/login');
    await page.getByLabel(email, { exact: true }).fill(user.email);
    await page.getByLabel(password, { exact: true }).fill('not-a-password');
    await page.locator('form button[type=submit]').click();
    await page.getByText('Your money').or(page.locator('.ax-big')).first().waitFor();
    // Once more, without the greeting that covers the top.
    await page.goto('https://localhost/dashboard');
    await page.getByText('Mira Leka').first().waitFor();
    await picture('2-home');
    await page.goto('https://localhost/send-money');
    await page.getByRole('button', { name: /Arta Berisha/ }).last().click();
    await page.getByRole('button', { name: '€100' }).first().click();
    await picture('3-amount');
    await page.goto(`https://localhost/history/${hash(0)}`);
    await page.getByText(/Arta/).first().waitFor();
    await picture('4-receipt');
    await page.goto('https://localhost/history');
    await page.getByText('Jonas Weber').last().waitFor();
    await picture('5-history');
    // The wide picture at the top of the Google Play page.
    const wide = await open(locale, { width: 1024, height: 500 }, 1);
    await wide.page.goto('https://localhost/');
    await wide.page.locator('h1').waitFor();
    await wide.page.addStyleTag({ content: `.ax{display:block!important}.ax-card,.ax-desk{display:none!important}
      .ax-hero{position:absolute!important;inset:0!important;width:1024px!important;height:500px!important;max-width:none!important;margin:0!important;border-radius:0!important}
      .ax-edge{display:none!important}.ax-hero h1{font-size:46px!important;line-height:1.05!important;max-width:620px!important}` });
    await wide.page.evaluate(() => document.fonts.ready);
    await wide.page.waitForTimeout(700);
    await wide.page.screenshot({ path: path.join(folder, 'feature-graphic.png') });
    await wide.context.close();
    if (missing.size) throw new Error(`No stand-in answer for ${[...missing].join(', ')}`);
    await context.close();
  }));
} finally { await browser.close(); }
