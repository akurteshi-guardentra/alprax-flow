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
  await expect(page.getByLabel('Country')).toBeVisible();
});

for (const [width, height] of [[320, 450], [360, 560], [390, 664], [1280, 600]]) {
  test(`forms need no scrolling at ${width} x ${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const fits = async () => {
      // The card slides in first.
      await expect.poll(() => page.locator(width < 720 ? '.ax' : '.ax-card').evaluate(area => area.scrollHeight - area.clientHeight)).toBeLessThanOrEqual(1);
      await expect(page.locator('form button[type=submit]')).toBeInViewport({ ratio: 1 });
    };
    for (const path of ['/login', '/forgot-password', '/signup']) {
      await page.goto(path);
      await fits();
    }
    // Nothing is sent: this stops before the last step's button.
    const next = page.getByRole('button', { name: 'Continue' });
    await page.getByLabel('Country').selectOption('AT');
    await next.click();
    await page.getByLabel('First name').fill('Test');
    await page.getByLabel('Last name').fill('User');
    await fits();
    await next.click();
    await page.getByLabel('Email').fill('nobody@example.com');
    await fits();
    await next.click();
    await expect(page.getByLabel('Password')).toBeVisible();
    await fits();
  });
}

test('opened in the middle of an update, the app starts by itself a moment later', async ({ page }) => {
  // For up to a minute a new file's address can answer with the start page.
  let early = 3;
  await page.route('**/assets/*.js', route => early-- > 0 ? route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }) : route.continue());
  await page.goto('/login?next=%2Fhistory');
  await expect(page.getByLabel('Email')).toBeVisible();
  await expect(page).toHaveURL(/\/login\?next=%2Fhistory$/);
});

test('a page whose own file is late opens by itself too', async ({ page }) => {
  let early = 3;
  await page.route('**/assets/Signup-*.js', route => early-- > 0 ? route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }) : route.continue());
  await page.goto('/signup');
  await expect(page.getByLabel('Country')).toBeVisible();
});

test('a signed-out visitor cannot open the app', async ({ page }) => {
  await page.goto('/dashboard');
  await expect(page).toHaveURL(/\/login\?next=%2Fdashboard$/);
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

test('pages come with their protection, and test sites stay out of search engines @hosted', async ({ page }) => {
  const headers = (await page.goto('/login'))!.headers();
  expect(headers['content-security-policy']).toBe("frame-ancestors 'none'");
  expect(headers['x-frame-options']).toBe('DENY');
  expect(headers['x-content-type-options']).toBe('nosniff');
  expect(headers['strict-transport-security']).toContain('max-age=');
  expect(headers['permissions-policy']).toContain('camera=()');
  expect(headers['x-robots-tag']).toBe(process.env.TARGET === 'prod' ? undefined : 'noindex');
});

test('the app can reach the Stellar test network @hosted', async ({ page }) => {
  await page.goto('/');
  const network = await page.evaluate(async () => {
    const response = await fetch('https://horizon-testnet.stellar.org/');
    return (await response.json()).network_passphrase;
  });
  expect(network).toBe('Test SDF Network ; September 2015');
});
