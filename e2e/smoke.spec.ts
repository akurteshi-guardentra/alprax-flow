import { expect, test } from '@playwright/test';

// Read-only: these run on production too, so they never create or change data.

test('home page loads without errors', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Create account' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('home page leads to sign-in', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: /Sign in/ }).click();
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByLabel('Password')).toBeVisible();
});

test('a direct link opens its page', async ({ page }) => {
  const response = await page.goto('/signup');
  expect(response?.status()).toBe(200);
  await expect(page.getByLabel('Email')).toBeVisible();
});

test('a signed-out visitor cannot open the wallet', async ({ page }) => {
  await page.goto('/wallet');
  await expect(page).toHaveURL(/\/login\?next=%2Fwallet$/);
  await expect(page.getByLabel('Password')).toBeVisible();
});

test('security headers are set', async ({ request }) => {
  const headers = (await request.get('/')).headers();
  expect(headers['x-frame-options']).toBe('DENY');
  expect(headers['x-content-type-options']).toBe('nosniff');
});

test('the browser blocks scripts and servers the app does not use', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Create account' })).toBeVisible();
  const blocked = await page.evaluate(async () => {
    const found: string[] = [];
    document.addEventListener('securitypolicyviolation', event => found.push(event.effectiveDirective));
    const inline = document.createElement('script');
    inline.textContent = 'window.injected = true';
    document.head.append(inline);
    await fetch('https://example.com/').catch(() => {});
    await new Promise(done => setTimeout(done, 100));
    return { found, ran: 'injected' in window };
  });
  expect(blocked).toEqual({ found: ['script-src-elem', 'connect-src'], ran: false });
});

test('sign-in reaches this environment\'s backend @hosted', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Email').fill('smoke-check@example.com');
  await page.getByLabel('Password').fill('not-a-real-password');
  const answer = page.waitForResponse(response => response.url().includes('/auth/v1/token') && response.request().method() === 'POST');
  await page.locator('form button[type=submit]').click();
  const response = await answer;
  // 400 means the backend checked the password. A wrong project key gives 401.
  expect(response.status()).toBe(400);
  if (process.env.VITE_SUPABASE_URL) {
    expect(new URL(response.url()).origin).toBe(new URL(process.env.VITE_SUPABASE_URL).origin);
  }
  await expect(page.getByText('Invalid login credentials')).toBeVisible();
});

test('the app can reach the Stellar test network @hosted', async ({ page }) => {
  await page.goto('/');
  const network = await page.evaluate(async () => {
    const response = await fetch('https://horizon-testnet.stellar.org/');
    return (await response.json()).network_passphrase;
  });
  expect(network).toBe('Test SDF Network ; September 2015');
});
