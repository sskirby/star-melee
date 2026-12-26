// The check of the live site (live/*.spec.ts), which .github/workflows/live.yml runs after every deploy.
// Run it by hand with `mise run live`; LIVE_URL points it at another copy (which has to end in a slash).
import { defineConfig } from '@playwright/test';
import { SITE } from './live/repository.ts';

export default defineConfig({
  testDir: 'live',
  timeout: 90_000,
  expect: { timeout: 20_000 },
  forbidOnly: !!process.env.CI,
  workers: 1,
  retries: process.env.CI ? 1 : 0, // over the real internet, unlike e2e/, where a retry would hide a bug
  reporter: process.env.CI ? [['list'], ['github']] : 'list',
  use: {
    baseURL: process.env.LIVE_URL || SITE,
    viewport: { width: 640, height: 400 }, // small, as the drawing is done by the CPU
  },
});
