import { expect, test, type Page } from '@playwright/test';
import { authenticator } from 'otplib';

// Turns on sign-in codes for our second test user, uses them, and takes them off
// again with the recovery code. Runs after the payment tests, because turning
// codes on ends that user's other sessions. Use a plain reporter only.
// On prod it uses an account that exists only during the test (live-account.mjs).
const email = process.env.TEST_USER_2_EMAIL || 'alprax.test2@guardentra.com';
const password = process.env.TEST_USER_2_PASSWORD;
test.skip(!process.env.SMOKE_URL || !password, 'Needs the dev site and the test user');
test.describe.configure({ retries: 0, timeout: 15 * 60_000 });

async function signIn(page: Page) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password!);
  await page.locator('form button[type=submit]').click();
}
async function recover(page: Page, code: string) {
  await page.getByRole('button', { name: "I don't have my app anymore" }).click();
  await page.getByLabel('Recovery code').fill(code);
  await page.getByRole('button', { name: 'Continue' }).click();
}

test('sign-in codes protect an account, and the recovery code gets back in @account', async ({ browser }) => {
  const first = await (await browser.newContext()).newPage();
  await signIn(first);
  await expect(first).toHaveURL(/\/dashboard$/);
  await first.goto('/setup-2fa');
  // The backend may still be on its way out when the site is already new.
  const code = first.locator('[data-recovery-code]');
  await expect(async () => {
    await first.getByRole('button', { name: 'Set it up' }).click({ timeout: 5_000 });
    await expect(code).toBeVisible({ timeout: 10_000 });
  }).toPass({ timeout: 10 * 60_000, intervals: [15_000] });
  const recovery = await code.innerText();
  await first.getByRole('button', { name: "I've written it down" }).click();
  const key = await first.locator('[data-setup-key]').innerText();
  await first.getByRole('button', { name: 'Continue' }).click();

  const second = await (await browser.newContext()).newPage();
  let on = false;
  try {
    await first.getByLabel('6-digit code').fill(authenticator.generate(key));
    on = true;
    await first.getByRole('button', { name: 'Turn on sign-in codes' }).click();
    await expect(first.getByRole('heading', { name: 'Sign-in codes are on' })).toBeVisible();

    // The password alone opens nothing, and the app's code does.
    await signIn(second);
    await expect(second.getByLabel('6-digit code')).toBeVisible();
    await second.goto('/dashboard');
    await expect(second.getByLabel('6-digit code')).toBeVisible();
    await second.waitForTimeout(30_000); // A code works only once, so wait for the next one.
    await second.getByLabel('6-digit code').fill(authenticator.generate(key));
    await second.getByRole('button', { name: 'Continue' }).click();
    await expect(second).toHaveURL(/\/dashboard$/);
  } finally {
    // Always leave the test user without codes, also when something above failed.
    if (on) {
      const third = await (await browser.newContext()).newPage();
      await signIn(third);
      await expect.poll(async () => third.url().endsWith('/dashboard') || await third.getByLabel('6-digit code').isVisible(), { timeout: 30_000 }).toBe(true);
      if (await third.getByLabel('6-digit code').isVisible()) await recover(third, recovery);
      await expect(third).toHaveURL(/\/dashboard$/);
      await third.goto('/setup-2fa');
      await expect(third.getByRole('button', { name: 'Set it up' })).toBeVisible();
    }
  }
});
