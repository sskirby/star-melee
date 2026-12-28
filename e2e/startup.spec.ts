// Before the game is up, and when it breaks: the loading screen, files that don't arrive, frames that
// fail, and saved tweaks that hang the page. (What the "could not start" screen says of a bad config: e2e/editor.spec.ts.)
import { test, expect, openGame, waitForGame, noPixels, TWEAKS_KEY } from './fixtures.ts';
import { globSync } from 'node:fs';
import type { Page } from '@playwright/test';

test.use({ viewport: { width: 640, height: 400 } });

const TWEAKS = { 'config/teams.json': { budgetStep: 10 } };

test('the title and "Loading" show until the game has its files', async ({ page }) => {
  let arrive = () => {};
  const held = new Promise<void>((resolve) => { arrive = resolve; });
  await page.route('**/config/game.json', async (route) => { await held; await route.continue(); });
  await openGame(page, { wait: false });
  // An error in a browser extension's script is no failure of the game's.
  await page.evaluate(() => window.dispatchEvent(new ErrorEvent('error', { message: 'x', filename: 'chrome-extension://x/y.js' })));
  await expect(page.locator('#loading')).toHaveText(/^\s*STAR MELEE\s*Loading\.\.\.\s*$/, { useInnerText: true });
  arrive();
  await waitForGame(page);
  await expect(page.locator('#menu')).toBeVisible();
  await expect(page.locator('#loading')).toHaveCount(0);
});

test('every config file is asked for before the code has arrived, and only once', async ({ page }) => {
  let arrive = () => {};
  const held = new Promise<void>((resolve) => { arrive = resolve; }), asked: string[] = [];
  await page.route(/\/assets\/.*\.js$/, async (route) => { await held; await route.continue(); });
  page.on('request', (r) => { const at = r.url().indexOf('/config/'); if (at >= 0) asked.push(r.url().slice(at + 1)); });
  const files = globSync('config/**/*.json').sort();
  await openGame(page, { wait: false, until: 'commit' });
  await expect.poll(() => asked.toSorted()).toEqual(files);
  arrive();
  await waitForGame(page);
  expect(asked.toSorted()).toEqual(files);
  expect(await page.evaluate(() => globalThis.earlyFiles), 'answers kept to get old').toBeUndefined();
});

test('when the code itself does not arrive, the page says so and offers a reload', async ({ page }) => {
  await page.route(/\/assets\/.*\.js$/, (route) => route.abort());
  await openGame(page, { wait: false });
  await expect(page.locator('#loading')).toHaveText(/^\s*STAR MELEE\s*The game could not be downloaded.*Reload\s*$/s, { useInnerText: true });
  await expect(page.getByRole('alert'), 'read out by a screen reader').toContainText('could not be downloaded');
  await page.unroute(/\/assets\/.*\.js$/);
  await page.getByRole('button', { name: 'Reload' }).click();
  await waitForGame(page);
});

test.describe('code that does not run', () => {
  test.use({ allowedErrors: /Invalid or unexpected token/ });
  // The game's own file, and those of three.js and React.
  for (const file of ['index', 'three', 'react']) {
    test(`is said so, not waited for (${file})`, async ({ page }) => {
      await page.route(new RegExp(`/assets/${file}.*\\.js$`), (route) => route.fulfill({ contentType: 'text/javascript', body: 'let a = @;' }));
      await openGame(page, { wait: false });
      await expect(page.locator('#loading')).toHaveText(/^\s*STAR MELEE\s*The game does not run in this browser.*Reload\s*$/s, { useInnerText: true });
    });
  }
});

test('opened from disk, the page says how to serve it', async ({ page }) => {
  await page.goto(new URL('../dist/index.html', import.meta.url).href);
  await expect(page.locator('#loading')).toContainText('Run "mise run serve"');
});

test('one dropped request does not stop the game from starting', async ({ page }) => {
  await page.route('**/config/game.json', (route) => route.abort(), { times: 1 });
  await openGame(page);
  await expect(page.locator('#menu')).toBeVisible();
});

test('with the shipped copy of the config out of reach, a mistake is still named and a missing file is a failed download', async ({ page }) => {
  await page.route('**/assets/shipped-config-*.js', (route) => route.abort());
  await openGame(page, { tweaks: { 'config/game.json': { render: 5 } }, wait: false });
  await expect(page.locator('#fatal pre')).toHaveText(/render must be an object, not 5/);
  await expect(page.locator('#btn-fatal-notweaks')).toBeVisible();
  await page.route('**/config/net.json', (route) => route.fulfill({ status: 404 }));
  await page.reload();
  await expect(page.locator('#fatal pre')).toHaveText(/^Could not download what config\/net\.json leaves out \(.*\)\s*Check your internet connection, then reload\.$/);
});

test('a file that never arrives is named, with a reload and no blame for the tweaks', async ({ page }) => {
  await page.route('**/config/game.json', (route) => route.abort());
  await openGame(page, { tweaks: TWEAKS, wait: false });
  await expect(page.locator('#fatal pre')).toHaveText(/^Could not download config\/game\.json \(.*\)\s*Check your internet connection, then reload\.$/);
  await expect(page.locator('#fatal').getByRole('alert'), 'read out by a screen reader').toContainText('config/game.json');
  await expect(page.locator('#fatal button')).toHaveText(['Reload']);
  await page.unroute('**/config/game.json');
  await page.click('#btn-fatal-reload');
  await waitForGame(page);
});

// (What else a failed frame does and doesn't: test/failed-frames.test.ts.)
test.describe('a frame that fails', () => {
  test.use({ allowedErrors: /frame test error/ });

  /** Let the loop run, without drawing; the next `times` steps of the world fail. */
  const failSteps = (page: Page, times: number) => page.evaluate((times) => {
    const k = window.kirbyMelee, { step } = k.world!;
    k.setRendering(false);
    k.world!.step = function (inputs) { if (times-- > 0) throw new Error('frame test error'); step.call(this, inputs); };
    k.setManual(false);
  }, times);

  test('again and again stops the game, with a reload', async ({ page }) => {
    const reports: string[] = [];
    page.on('pageerror', (e) => reports.push(e.message));
    await openGame(page);
    await failSteps(page, Infinity);
    await expect(page.locator('#fatal')).toContainText('The game stopped');
    await expect(page.locator('#fatal pre')).toHaveText('frame test error');
    expect(reports).toEqual(['frame test error']);
    await page.click('#btn-fatal-reload');
    await waitForGame(page);
  });

  test('in drawing the menus has them drawn again', async ({ page }) => {
    await openGame(page);
    await page.evaluate(() => {
      const k = window.kirbyMelee;
      k.setRendering(false);
      k.tick(0); // (the first draws the menus again anyway)
      let left = 2; // (React tries once more by itself)
      Object.defineProperty(k, 'spectating', { configurable: true, get: () => { if (left-- > 0) throw new Error('frame test error'); return false; } });
      const { tick } = k;
      k.tick = () => { k.tick = tick; k.render(); };
      k.setManual(false);
    });
    await expect.poll(() => page.evaluate(() => window.kirbyMelee.reported.size)).toBe(1);
    await expect(page.locator('#menu')).toBeVisible();
  });

});

test.describe('saved tweaks that hang the page', () => {
  /** The page never gets a frame once the game runs, as if the first had never ended, and is thrown away without a goodbye. */
  const hang = (page: Page) => page.addInitScript(() => {
    if (sessionStorage.getItem('hung')) return;
    sessionStorage.setItem('hung', '1');
    const { requestAnimationFrame } = window;
    window.requestAnimationFrame = (run) => { window.requestAnimationFrame = () => 0; return requestAnimationFrame(run); };
    window.addEventListener('pagehide', (e) => e.stopImmediatePropagation());
  });

  // Not with openGame, which takes over the clock.
  const start = async (page: Page, tweaks: object, query = '') => {
    await noPixels(page);
    await page.addInitScript(([key, files]) => localStorage.setItem(key, JSON.stringify({ format: 'kirby-melee-tweaks', version: 1, configVersion: 1, files })), [TWEAKS_KEY, tweaks] as const);
    await page.goto(`/${query}`);
    await page.waitForFunction(() => window.kirbyMelee, null, { polling: 100 }); // (not on frames, as there may be none)
  };

  test('are left out if the player likes, on the next load', async ({ page }) => {
    await hang(page);
    await start(page, TWEAKS);
    await page.reload();
    await expect(page.locator('#fatal')).toContainText('Start without your tweaks?');
    await expect(page.locator('#fatal button')).toHaveText(['Start without tweaks', 'Delete all tweaks', 'Try again with them']);
    await page.click('#btn-fatal-reload');
    await page.waitForFunction(() => window.kirbyMelee?.tweaks.tweaked === 1);
  });

  test('are left out without losing an invite', async ({ page }) => {
    await page.addInitScript(() => { if (!location.search.includes('notweaks')) sessionStorage.setItem('kirbyMelee.starting', '1'); });
    await openGame(page, { tweaks: TWEAKS, query: '?join=ABCDE', wait: false });
    await page.route(/peerjs\.com/, (route) => route.abort());
    await Promise.all([page.waitForURL(/notweaks/), page.click('#btn-fatal-notweaks')]);
    expect(new URL(page.url()).searchParams.get('join')).toBe('ABCDE');
  });

  test('are found out while the game is being set up too', async ({ page }) => {
    // Building the game needs a WebGL context: look at the mark as it asks for one.
    await page.addInitScript(() => {
      const { getContext } = HTMLCanvasElement.prototype;
      HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...args: Parameters<typeof getContext>) {
        (window as { markThen?: string | null }).markThen ??= sessionStorage.getItem('kirbyMelee.starting');
        return getContext.apply(this, args);
      } as typeof getContext;
    });
    await openGame(page, { tweaks: TWEAKS });
    expect(await page.evaluate(() => (window as { markThen?: string | null }).markThen)).toBe('1');
  });

  test('are not suspected when a healthy game is reloaded at once', async ({ page }) => {
    // The first frame is the wait for a paint, the second the game's own. No other comes before the reload.
    await page.addInitScript(() => {
      const { requestAnimationFrame } = window;
      let left = 2;
      window.requestAnimationFrame = (run) => (left-- > 0 ? requestAnimationFrame(run) : 0);
    });
    await start(page, TWEAKS);
    await page.waitForFunction(() => window.kirbyMelee.played === 1, null, { polling: 100 });
    expect(await page.evaluate(() => sessionStorage.getItem('kirbyMelee.starting'))).toBe('1');
    await page.evaluate(() => { window.kirbyMelee.last = performance.now(); }); // (however slow this machine is)
    await page.reload();
    await page.waitForFunction(() => window.kirbyMelee, null, { polling: 100 });
    await expect(page.locator('#fatal')).toHaveCount(0);
  });

  test('are suspected when a game that crawls is reloaded', async ({ page }) => {
    // Every frame takes over a second, by its clock.
    await page.addInitScript(() => {
      if (sessionStorage.getItem('crawled')) return;
      const { requestAnimationFrame } = window;
      let now = performance.now();
      window.requestAnimationFrame = (run) => requestAnimationFrame(() => { run(now = Math.max(now, performance.now()) + 1500); sessionStorage.setItem('crawled', '1'); });
    });
    await start(page, TWEAKS);
    await page.waitForFunction(() => window.kirbyMelee.played > 2, null, { polling: 100 });
    await page.reload();
    await expect(page.locator('#fatal')).toContainText('Start without your tweaks?');
  });

  test('a game that got going is not taken for one that hung', async ({ page }) => {
    await start(page, TWEAKS);
    await page.waitForFunction(() => sessionStorage.getItem('kirbyMelee.starting') === null, null, { timeout: 30_000 });
    await page.reload();
    await page.waitForFunction(() => window.kirbyMelee);
    await expect(page.locator('#fatal')).toHaveCount(0);
  });
});
