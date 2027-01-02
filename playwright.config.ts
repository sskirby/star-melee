// Browser UI tests (e2e/<area>/*.spec.ts). Run with `mise run e2e` or `npx playwright test`.
// They build the game and serve dist/ on a port of their own, so they test what ships and
// never touch the servers you test by hand. To run them in two checkouts at once, give each
// its own E2E_PORT: on the same port, one would test the other's build.
import { defineConfig, devices } from '@playwright/test';
import { FONTS_ENV } from './e2e/support/fonts.ts';

const PORT = Number(process.env.E2E_PORT || 8790);

export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0, // a test that needs a retry to pass is a bug to fix, not to hide
  reporter: process.env.CI ? [['list'], ['github'], ['html', { open: 'never' }]] : 'dot', // a dot for each test, and the failures in full
  use: {
    baseURL: `http://localhost:${PORT}/`,
    viewport: { width: 1400, height: 900 },
    launchOptions: { env: FONTS_ENV },
    // Nothing pulses: on the software GL of these tests an endless animation repaints the page all through every test.
    contextOptions: { reducedMotion: 'reduce' },
    trace: 'off', // recording slows drawing tests by half: add `--trace on` to look into a failure (CI does, for the tests that failed)
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1400, height: 900 } } }],
  webServer: {
    command: `node tools/serve.ts --built ${PORT}`,
    timeout: 120_000,
    url: `http://localhost:${PORT}/`,
    reuseExistingServer: !process.env.CI,
  },
});
