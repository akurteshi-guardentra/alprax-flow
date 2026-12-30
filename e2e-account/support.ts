import { expect, type Page } from '@playwright/test';
import { ports } from '../scripts/private-copy.mjs';

const mailbox = `http://127.0.0.1:${ports.mail}/api/v1`;
let count = 0;
/** A new address for every account, so tests never meet each other's. */
export const newAddress = () => `person-${process.pid}-${Date.now()}-${++count}@example.com`;
export const password = 'a-quiet-river-42';

/** The newest email to this address that arrived after `after` others. */
export async function readEmail(to: string, after = 0) {
  let found: { ID: string }[] = [];
  await expect.poll(async () => {
    const answer = await fetch(`${mailbox}/search?query=${encodeURIComponent(`to:"${to}"`)}`);
    found = (await answer.json()).messages;
    return found.length;
  }, { message: `an email to ${to}` }).toBeGreaterThan(after);
  const email = await (await fetch(`${mailbox}/message/${found[0].ID}`)).json();
  return { subject: email.Subject as string, link: /href="([^"]+)"/.exec(email.HTML)![1].replaceAll('&amp;', '&') };
}

/** Fills in the four steps. Ends at the last button's answer. */
export async function signUp(page: Page, email: string, name: [string, string] = ['Mira', 'Hoxha']) {
  const next = page.getByRole('button', { name: 'Continue' });
  await page.goto('/signup');
  await page.getByLabel('Country').selectOption('AT');
  await next.click();
  await page.getByLabel('First name').fill(name[0]);
  await page.getByLabel('Last name').fill(name[1]);
  await next.click();
  await page.getByLabel('Email').fill(email);
  await next.click();
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Create account' }).click();
}

export async function signIn(page: Page, email: string, word = password) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(word);
  await page.locator('form button[type=submit]').click();
}

/** A confirmed account, signed in on Home. */
export async function newAccount(page: Page) {
  const email = newAddress();
  await signUp(page, email);
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
  await page.goto((await readEmail(email)).link);
  await expect(page).toHaveURL(/\/dashboard#?$/);
  return email;
}
