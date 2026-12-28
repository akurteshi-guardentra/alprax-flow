import { defineConfig, devices } from '@playwright/test';

// SMOKE_URL points the tests at a deployed site. Without it they run against
// the local build in dist, served the way Cloudflare serves it, and leave out
// the @hosted checks, which need the real backend.
const hosted = process.env.SMOKE_URL;
const local = 'http://localhost:4173';

export default defineConfig({
  testDir: './e2e',
  timeout: 45_000,
  expect: { timeout: 15_000 },
  retries: process.env.CI ? 1 : 0, // A pass on retry is reported as flaky.
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [['github'], ['list'], ['html', { open: 'never' }]] : 'list',
  grepInvert: hosted ? undefined : /@hosted|@payments|@account/,
  use: { baseURL: hosted || local, screenshot: 'only-on-failure' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'phone', use: { ...devices['Pixel 7'] } },
  ],
  webServer: hosted ? undefined : {
    command: 'npx wrangler dev --env dev --port 4173',
    url: local,
    timeout: 60_000,
    reuseExistingServer: false,
  },
});
