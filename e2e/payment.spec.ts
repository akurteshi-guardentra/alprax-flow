import { expect, test, type Browser, type Page } from '@playwright/test';

// Signs in as our two test users and sends free test XLM on the dev site.
// Run it with a plain reporter only: an HTML report would record the passwords.
const passwords = [process.env.TEST_USER_1_PASSWORD, process.env.TEST_USER_2_PASSWORD];
test.skip(!process.env.SMOKE_URL || !passwords[0] || !passwords[1], 'Needs the dev site and both test users');
test.describe.configure({ mode: 'serial', retries: 0, timeout: 10 * 60_000 });

let sender: Page, receiver: Page, address: string;

async function signIn(browser: Browser, user: 1 | 2) {
  const page = await browser.newPage();
  await page.goto('/login');
  await page.getByLabel('Email').fill(`alprax.test${user}@guardentra.com`);
  await page.getByLabel('Password').fill(passwords[user - 1]!);
  await page.locator('form button[type=submit]').click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await page.goto('/wallet');
  await expect(page.getByText(/^\d+\.\d{7} XLM$/)).toBeVisible();
  return page;
}

async function send(page: Page, to: string, amount: string) {
  const review = page.getByRole('region', { name: 'Review test payment' });
  const status = review.getByRole('status');
  // A run that was cut off can leave a payment open for about 6 minutes. Until
  // then the app sends nothing and says so, which makes trying again safe.
  const giveUp = Date.now() + 7 * 60_000;
  for (;;) {
    await review.getByLabel('Recipient address').fill(to);
    await review.getByLabel('Amount in test XLM').fill(amount);
    await review.getByRole('button', { name: 'Review fee and total' }).click();
    await review.getByRole('button', { name: 'Confirm test payment' }).click();
    await expect(status).toHaveText(/^(Payment confirmed|An earlier payment) /, { timeout: 60_000 });
    const text = await status.innerText();
    const hash = /^Payment confirmed in ledger \d+\. Transaction: ([0-9a-f]{64})$/.exec(text)?.[1];
    if (hash) return hash;
    expect(text).toMatch(/was not sent/);
    if (Date.now() > giveUp) throw new Error(`Still blocked after 7 minutes: ${text}`);
    console.log('An earlier payment is still open. Trying again in 30 seconds.');
    await page.waitForTimeout(30_000);
  }
}

/** Receipts are numbered by the first characters of the transaction. */
async function expectReceipt(page: Page, hash: string, headline: string) {
  await page.goto('/history');
  const latest = page.locator('a[href^="/history/"]').first();
  await expect(latest).toBeVisible();
  await latest.click();
  await expect(page.getByRole('heading', { name: headline })).toBeVisible();
  await expect(page.getByText(hash.slice(0, 8).toUpperCase(), { exact: true })).toBeVisible();
  await page.goto('/wallet');
}

test.beforeAll(async ({ browser }) => {
  [sender, receiver] = await Promise.all([signIn(browser, 1), signIn(browser, 2)]);
  address = await receiver.getByText(/^G[A-Z2-7]{55}$/).innerText();
});

test('a payment arrives, with a receipt on both sides @payments', async () => {
  const hash = await send(sender, address, '0.1');
  await expectReceipt(sender, hash, 'Your money arrived');
  await expectReceipt(receiver, hash, 'You got money');
});

test('a payment is confirmed although the network reply was lost @payments', async () => {
  let sent = 0;
  await sender.route('https://horizon-testnet.stellar.org/transactions', async route => {
    if (route.request().method() !== 'POST') return route.continue();
    sent++;
    await route.fetch();
    await route.abort();
  });
  await send(sender, address, '0.1');
  expect(sent).toBe(1);
});
