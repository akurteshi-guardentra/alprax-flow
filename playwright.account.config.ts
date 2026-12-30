import { defineConfig, devices } from '@playwright/test';
import { ports } from './scripts/private-copy.mjs';

// Opens accounts and reads emails, so it only ever runs against the throwaway
// system on this computer: node scripts/private-copy.mjs up
const site = `http://127.0.0.1:${ports.site}`;

export default defineConfig({
  testDir: './e2e-account',
  timeout: 60_000,
  expect: { timeout: 15_000 },
  retries: process.env.CI ? 1 : 0, // A pass on retry is reported as flaky.
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: { baseURL: site, screenshot: 'only-on-failure' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'phone', use: { ...devices['Pixel 7'] } },
  ],
  webServer: {
    command: `npx vite preview --outDir .private-copy/dist --host 127.0.0.1 --port ${ports.site} --strictPort`,
    url: site,
    reuseExistingServer: false,
  },
});
