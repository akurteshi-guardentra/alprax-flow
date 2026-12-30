import { expect, test } from '@playwright/test';
import { newAccount, newAddress, password, readEmail, signIn, signUp } from './support';

test('opening an account: four steps, an email, and in', async ({ page, browser }) => {
  const email = newAddress();
  await signUp(page, email);
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
  await expect(page.getByText(email)).toBeVisible();

  // The password alone opens nothing until the email is confirmed.
  const other = await (await browser.newContext()).newPage();
  await signIn(other, email);
  await expect(other.getByText(email)).toBeVisible();
  await expect(other).not.toHaveURL(/dashboard/);

  const { subject, link } = await readEmail(email);
  expect(subject).toBe('Confirm your email');
  await page.goto(link);
  await expect(page).toHaveURL(/\/dashboard#?$/);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Mira');

  await page.goto('/profile/details');
  await expect(page.getByLabel('Full name')).toHaveValue('Mira Hoxha');

  // The link works once.
  const late = await (await browser.newContext()).newPage();
  await late.goto(link);
  await expect(late.locator('main')).toBeVisible();
  await late.goto('/dashboard');
  await expect(late).toHaveURL(/\/login/);
});

test('a second sign-up with the same email tells nothing and changes nothing', async ({ page, browser }) => {
  const email = await newAccount(page);
  const stranger = await (await browser.newContext()).newPage();
  await signUp(stranger, email, ['Someone', 'Else']);
  await expect(stranger.getByRole('heading', { name: 'Check your email' })).toBeVisible();
  await page.goto('/profile/details');
  await expect(page.getByLabel('Full name')).toHaveValue('Mira Hoxha');
});

test('a short password is refused', async ({ page }) => {
  await page.goto('/signup');
  const next = page.getByRole('button', { name: 'Continue' });
  await page.getByLabel('Country').selectOption('XK');
  await next.click();
  await page.getByLabel('First name').fill('A');
  await page.getByLabel('Last name').fill('B');
  await next.click();
  await page.getByLabel('Email').fill(newAddress());
  await next.click();
  await page.getByLabel('Password').fill('short');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByLabel('Password')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeHidden();
});

test('a forgotten password: an email, a new one, and the old one is dead', async ({ page, browser }) => {
  const email = await newAccount(page);
  const lost = await (await browser.newContext()).newPage();
  await lost.goto('/login');
  await lost.getByRole('button', { name: /Forgot/ }).click();
  await expect(lost.getByRole('heading', { name: 'Reset your password' })).toBeVisible();
  await lost.getByLabel('Email').fill(email);
  await lost.locator('form button[type=submit]').click();
  await expect(lost.getByRole('heading', { name: 'Check your email' })).toBeVisible();

  const { subject, link } = await readEmail(email, 1);
  expect(subject).toBe('Choose a new password');
  await lost.goto(link);
  await expect(lost.getByRole('heading', { name: 'Choose a new password' })).toBeVisible();
  const fresh = 'another-river-77';
  for (const field of await lost.locator('input[autocomplete="new-password"]').all()) await field.fill(fresh);
  await lost.locator('form button[type=submit]').click();
  await expect(lost.getByRole('heading', { name: 'Password updated' })).toBeVisible();

  const later = await (await browser.newContext()).newPage();
  await signIn(later, email, password);
  await expect(later.getByText('Invalid login credentials')).toBeVisible();
  await signIn(later, email, fresh);
  await expect(later).toHaveURL(/\/dashboard#?$/);

  // The link works once.
  const again = await (await browser.newContext()).newPage();
  await again.goto(link);
  await expect(again.getByRole('heading', { name: 'Password reset link required' })).toBeVisible();
});

test('asking for a new password does not tell whether an account exists', async ({ page }) => {
  await page.goto('/forgot-password');
  await page.getByLabel('Email').fill(newAddress());
  await page.locator('form button[type=submit]').click();
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
});
