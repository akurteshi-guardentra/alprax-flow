import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { newAccount } from './support';

// Checks every screen against WCAG 2.2 level AA, as far as a machine can.
const axe = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
type Fault = { id: string; help: string; nodes: { html: string }[] };

async function faults(page: Page) {
  await page.evaluate(axe);
  return page.evaluate(async () => {
    const { violations } = await (window as unknown as { axe: { run(where: Document, options: object): Promise<{ violations: Fault[] }> } }).axe
      .run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] });
    return violations.map(({ id, help, nodes }) => `${id}: ${help} ${nodes.map(node => node.html.slice(0, 120)).join(' | ')}`);
  });
}

async function check(page: Page, paths: string[]) {
  const titles = new Set<string>();
  for (const path of paths) {
    await page.goto(path);
    const heading = page.getByRole('heading', { level: 1 });
    await expect(heading, path).toBeVisible();
    await page.waitForTimeout(700); // The card slides in, and half-shown text has little contrast.
    expect.soft(await faults(page), path).toEqual([]);
    titles.add(await page.title());
  }
  return titles;
}

for (const colorScheme of ['light', 'dark'] as const) {
  test.describe(colorScheme, () => {
    test.use({ colorScheme, contextOptions: { reducedMotion: 'reduce' } });

    test('screens for visitors', async ({ page }) => {
      const paths = ['/', '/login', '/signup', '/forgot-password', '/reset-password', '/help', '/privacy', '/delete-account', '/not-a-page'];
      await check(page, paths);
    });

    test('screens for members', async ({ page }) => {
      test.setTimeout(120_000);
      await newAccount(page);
      const paths = ['/dashboard', '/send-money', '/receive-money', '/history', '/contacts', '/add-funds', '/kyc', '/setup-2fa', '/profile', '/profile/username', '/profile/details',
        '/profile/country', '/profile/safety', '/profile/data', '/profile/notifications', '/profile/assistants', '/help/write', '/review-payments'];
      const titles = await check(page, paths);
      expect(titles.size, `titles: ${[...titles].join(', ')}`).toBeGreaterThan(paths.length - 4);
    });
  });
}

test('a new screen takes the keyboard along, and hides the menu it covers', async ({ page, isMobile }) => {
  await newAccount(page);
  await page.getByRole('button', { name: 'Look around first' }).click();
  await page.getByRole('link', { name: 'History' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
  await expect(page).toHaveTitle('History – Alprax');
  await page.goto('/profile/details');
  await expect(page.getByLabel('Full name')).toBeVisible();
  await expect(page.getByRole('link', { name: 'History' })).toHaveCount(isMobile ? 0 : 1);
});
