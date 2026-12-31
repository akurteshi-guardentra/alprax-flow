import { expect, test, type Browser, type Page } from '@playwright/test';

// Signs in as our two test users and sends free test euros on the dev site.
// Run it with a plain reporter only: an HTML report would record the passwords.
const passwords = [process.env.TEST_USER_1_PASSWORD, process.env.TEST_USER_2_PASSWORD];
test.skip(!process.env.SMOKE_URL || !passwords[0] || !passwords[1], 'Needs the dev site and both test users');
test.describe.configure({ mode: 'serial', retries: 0, timeout: 10 * 60_000 });

const recipient = 'alprax.test2@guardentra.com';
/** The bills cost the first test user money that nobody gives back, so the second one helps out below this. */
const LOW_EUROS = 60;
let sender: Page, receiver: Page;

async function signIn(browser: Browser, user: 1 | 2) {
  const page = await browser.newPage();
  await page.goto('/login');
  await page.getByLabel('Email').fill(`alprax.test${user}@guardentra.com`);
  await page.getByLabel('Password').fill(passwords[user - 1]!);
  await page.locator('form button[type=submit]').click();
  await expect(page).toHaveURL(/\/dashboard$/);
  // An account from before the test euros opens a new one here, once.
  const setUp = page.getByRole('button', { name: 'Get my account ready' });
  const latest = page.getByRole('heading', { name: 'Latest' });
  await expect(setUp.or(latest)).toBeVisible();
  if (await setUp.isVisible()) {
    await setUp.click();
    await expect(page.getByText('Your account is ready.')).toBeVisible({ timeout: 60_000 });
    await page.getByRole('button', { name: 'Go to Home' }).click();
  }
  // Just after an update the app may load itself once more, which would cut off the next page.
  await expect(latest).toBeVisible();
  return page;
}

/** Fills in the Send screen like a person does, and returns the payment's number. */
async function send(page: Page, amount: string, to = recipient) {
  // A run that was cut off can leave a payment open for about 6 minutes. Until
  // then the app sends nothing and says so, which makes trying again safe.
  const giveUp = Date.now() + 7 * 60_000;
  for (;;) {
    await page.goto('/send-money');
    await page.getByRole('button', { name: /^Send to someone new/ }).click();
    await page.getByLabel('Their email or @username').fill(to);
    await page.getByRole('button', { name: 'Find them' }).click();
    await page.getByRole('button', { name: "Yes, that's them" }).click();
    await page.getByLabel(/^Amount in /).fill(amount);
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByText('This is test money')).toBeVisible();
    // One press asks, the second one sends, like sliding it across.
    await page.getByRole('button', { name: /^Send / }).click();
    await page.getByRole('button', { name: /^Send / }).click();
    const waiting = page.getByText(/^(Not sent yet|It wasn't sent)$/);
    await expect(async () => expect(/\/history\/[0-9a-f]{64}$/.test(page.url()) || await waiting.isVisible()).toBe(true)).toPass({ timeout: 90_000 });
    if (!await waiting.isVisible()) return page.url().slice(-64);
    if (Date.now() > giveUp) throw new Error('Still blocked after 7 minutes');
    console.log('An earlier payment is still open. Trying again in 30 seconds.');
    await page.waitForTimeout(30_000);
  }
}

/** Receipts are numbered by the first characters of the transaction. */
async function expectReceipt(page: Page, hash: string, headline: string, amount: string) {
  await page.goto('/history');
  const latest = page.locator('a[href^="/history/"]').first();
  await expect(latest).toBeVisible();
  await latest.click();
  await expect(page.getByRole('heading', { name: headline })).toBeVisible();
  await expect(page.getByText(hash.slice(0, 8).toUpperCase(), { exact: true })).toBeVisible();
  await expect(page.getByText(amount).first()).toBeVisible();
  await expect(page.getByText(/XLM|lumen|stellar/i)).toHaveCount(0);
}

test.beforeAll(async ({ browser }) => {
  [sender, receiver] = await Promise.all([signIn(browser, 1), signIn(browser, 2)]);
});

test('a payment arrives, with a receipt on both sides @payments', async () => {
  const hash = await send(sender, '0.11');
  await expect(sender.getByText('Arrived', { exact: true })).toBeVisible();
  await expectReceipt(sender, hash, 'Your money arrived', '€0.11');
  await expectReceipt(receiver, hash, 'You got money', '€0.11');
});

test('a payment is sent once although the reply was lost @payments', async () => {
  let sent = 0;
  await sender.route('**/functions/v1/stellar-payments/pay', async route => {
    if (route.request().method() !== 'POST') return route.continue();
    sent++;
    await route.fetch();
    await route.abort();
  });
  const hash = await send(sender, '0.12');
  expect(sent).toBe(1);
  await expectReceipt(receiver, hash, 'You got money', '€0.12');
});

/** A new example number (they start with 123), because a bill can be paid only once a month. Its bill is under 10 euros,
 * by the same sum as in bill-collector.ts, so that the test money lasts. */
function cheapCustomer(ending: string) {
  for (;;) {
    const letters = Array.from({ length: 3 }, () => String.fromCharCode(65 + Math.floor(Math.random() * 26))).join('');
    const code = `${letters}123${String(Math.floor(Math.random() * 1e5)).padStart(5, '0')}${ending}`;
    if ([...`xk-test-electricity${code}`].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) % 1_000_003, 7) % 5200 < 100) return code;
  }
}

/** Looks up a bill of the made-up electricity company, pays it and returns its receipt. */
async function payBill(page: Page, ending: string) {
  const customer = cheapCustomer(ending);
  await page.goto('/bills/pay/xk-test-electricity');
  await page.getByLabel('Customer number').fill(customer);
  await page.getByRole('button', { name: 'Show the bill' }).click();
  await expect(page.getByText(customer)).toBeVisible();
  const pay = page.getByRole('button', { name: /^Pay / });
  await expect(pay).toBeEnabled(); // Off when there is too little money, so stop here and not after ten minutes.
  await pay.click();
  await pay.click();
  await expect(page).toHaveURL(/\/bills\/[0-9a-f-]{36}$/, { timeout: 90_000 });
  await expect(page.getByText(customer)).toBeVisible();
}

test('a bill is paid, and money the company refuses comes back @payments', async () => {
  // Bills are shown to people who live in Kosovo or have switched it on, which this user does once.
  await sender.goto('/bills/pay/xk-test-electricity');
  const field = sender.getByLabel('Customer number'), notHere = sender.getByText("You can't pay this bill here");
  await expect(field.or(notHere)).toBeVisible();
  if (await notHere.isVisible()) {
    await sender.goto('/profile/country');
    const kosovo = sender.getByRole('switch', { name: 'I also pay bills in Kosovo' });
    await kosovo.click();
    await expect(kosovo).toHaveAttribute('aria-checked', 'true');
  }

  await sender.goto('/dashboard');
  const balance = sender.getByText(/^€[\d,]+\.\d\d$/).first();
  await expect(balance).toBeVisible();
  const euros = Number((await balance.innerText()).replace(/[€,]/g, ''));
  console.log(`The first test user has €${euros}.`);
  if (euros < LOW_EUROS) await send(receiver, '50', 'alprax.test1@guardentra.com');

  await payBill(sender, '45');
  await expect(sender.getByRole('heading', { name: 'Your bill is paid' })).toBeVisible({ timeout: 60_000 });
  await expect(sender.getByText('Receipt number')).toBeVisible();
  await payBill(sender, '33');
  await expect(sender.getByRole('heading', { name: 'Your money is back' })).toBeVisible({ timeout: 5 * 60_000 });
});
