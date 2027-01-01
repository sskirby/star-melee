// Before the game is up, and when it breaks: the loading screen, code that doesn't arrive, frames that
// fail, and saved tweaks that hang the page. (What the "could not start" screen says of a bad config: e2e/editor/editor.spec.ts.)
import { test, expect, openGame, waitForGame, noPixels, TWEAKS_KEY } from '../support/fixtures.ts';
import type { BrowserContext, Page } from '@playwright/test';
import { holdBack } from '../support/fakes/held-download.ts';

test.use({ viewport: { width: 640, height: 400 } });

const TWEAKS = { 'config/teams.json': { budgetStep: 10 } };

test('the title and "Loading" show until the code has arrived', async ({ page }) => {
  const arrive = await holdBack(page, '**/assets/index-*.js');
  const opened = openGame(page, { wait: false });
  await expect(page.locator('#loading')).toBeVisible();
  // An error in a browser extension's script is no failure of the game's.
  await page.evaluate(() =>
    window.dispatchEvent(new ErrorEvent('error', { message: 'x', filename: 'chrome-extension://x/y.js' })),
  );
  await expect(page.locator('#loading')).toHaveText(/^\s*STAR MELEE\s*Loading\.\.\.\s*$/, { useInnerText: true });
  arrive();
  await opened;
  await waitForGame(page);
  await expect(page.locator('#menu')).toBeVisible();
  await expect(page.locator('#loading')).toHaveCount(0);
});

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });
  for (const [address, name] of [
    ['./', 'game'],
    ['arena.html', 'pilot arena'],
  ])
    test(`the ${name}'s page says that it needs it, and not that it is loading`, async ({ page }) => {
      await page.goto(address);
      await expect(page.locator('noscript p')).toContainText('needs JavaScript');
      await expect(page.locator('#loading-wait')).toBeHidden();
    });
});

/** How wide some words are drawn on the page, in this font, or the page's own. */
const widthOfWords = (page: Page, family: string) =>
  page.evaluate((family) => {
    const span = Object.assign(document.createElement('span'), { textContent: 'Choose the ships' });
    if (family) span.style.fontFamily = family;
    document.body.append(span);
    const { width } = span.getBoundingClientRect();
    span.remove();
    return width;
  }, family);

test('the page is drawn in the font that comes with the game', async ({ page }) => {
  await openGame(page);
  expect(await widthOfWords(page, '')).toBe(await widthOfWords(page, '"Inter Variable"'));
  expect(await widthOfWords(page, ''), 'and that has arrived').not.toBe(await widthOfWords(page, 'system-ui'));
});

/** The fonts that these words are drawn in, once they are on the page (in `#words`). */
async function fontsThatDraw(page: Page, context: BrowserContext, words: string) {
  await page.evaluate((words) => {
    const line = Object.assign(document.createElement('p'), { id: 'words', textContent: words });
    document.body.append(line);
    line.getBoundingClientRect(); // (lays it out: until then Chromium says that it has no fonts)
  }, words);
  const cdp = await context.newCDPSession(page);
  await cdp.send('DOM.enable');
  await cdp.send('CSS.enable');
  const { root } = await cdp.send('DOM.getDocument'),
    { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: '#words' });
  const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId });
  return fonts;
}

test('the four arrows that name keys are drawn in one font', async ({ page, context }) => {
  await openGame(page);
  const fonts = await fontsThatDraw(page, context, '←→↑↓');
  expect(fonts.map((font) => font.glyphCount)).toEqual([4]);
  // On the fonts of these tests any unknown name gives one font too, so see that it is the one of styles.css.
  const loaded = await page.evaluate(() =>
    [...document.fonts].filter((font) => font.family.replaceAll('"', '') === 'Arrows').map((font) => font.status),
  );
  expect(loaded).toEqual(['loaded']);
});

/** Where each picked ship's card stands, how high it is, and what it has left out to fit. */
const placesOfCards = (page: Page) =>
  page
    .locator('.picked-sheet')
    .evaluateAll((all) =>
      all.map((el) => [
        el.style.top,
        (el as HTMLElement).offsetHeight,
        'brief' in (el as HTMLElement).dataset,
        'bare' in (el as HTMLElement).dataset,
      ]),
    );

test("the ships' cards are fitted again when the font arrives after the menu", async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 700 }); // (where the taller cards go without their words)
  const arrive = await holdBack(page, '**/*.woff2');
  const opened = openGame(page, { wait: false }); // (which waits for the font)
  await expect(page.locator('.picked-sheet')).toHaveCount(2);
  const early = await placesOfCards(page);
  arrive();
  await opened;
  await waitForGame(page);
  const late = await placesOfCards(page);
  await page.evaluate(() => window.starMelee.render());
  expect(late).toEqual(await placesOfCards(page));
  expect(late, 'as they were in the other font').not.toEqual(early);
});

test('when the code itself does not arrive, the page says so and offers a reload', async ({ page }) => {
  await page.route(/\/assets\/.*\.js$/, (route) => route.abort());
  await openGame(page, { wait: false });
  await expect(page.locator('#loading')).toHaveText(/^\s*STAR MELEE\s*The game could not be downloaded.*Reload\s*$/s, {
    useInnerText: true,
  });
  await expect(page.getByRole('alert'), 'read out by a screen reader').toContainText('could not be downloaded');
  await page.unroute(/\/assets\/.*\.js$/);
  await page.getByRole('button', { name: 'Reload' }).click();
  await waitForGame(page);
});

test.describe('code that does not run', () => {
  test.use({ allowedErrors: /Invalid or unexpected token/ });
  // The game's own file, and those of its config, three.js and React.
  for (const file of ['index', 'config', 'three', 'react']) {
    test(`is said so, not waited for (${file})`, async ({ page }) => {
      await page.route(new RegExp(`/assets/${file}.*\\.js$`), (route) =>
        route.fulfill({ contentType: 'text/javascript', body: 'let a = @;' }),
      );
      await openGame(page, { wait: false });
      await expect(page.locator('#loading')).toHaveText(
        /^\s*STAR MELEE\s*The game does not run in this browser.*Reload\s*$/s,
        { useInnerText: true },
      );
    });
  }
});

test('opened from disk, the page says how to serve it', async ({ page }) => {
  await page.goto(new URL('../../dist/index.html', import.meta.url).href);
  await expect(page.locator('#loading')).toContainText('Run "mise run serve"');
});

/** Let the loop run, without drawing the game, into a frame that draws the menus again, which fails the first two times (React tries
 * once more by itself). */
const failDrawingTheMenusTwice = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee;
    k.setRendering(false);
    k.tick(0); // (the first draws the menus again anyway)
    let left = 2;
    Object.defineProperty(k, 'spectating', {
      configurable: true,
      get: () => {
        if (left-- > 0) throw new Error('frame test error');
        return false;
      },
    });
    const { tick } = k;
    k.tick = () => {
      k.tick = tick;
      k.render();
    };
    k.setManual(false);
  });

// (What else a failed frame does and doesn't: integration/app/failed-frames.test.ts.)
test.describe('a frame that fails', () => {
  test.use({ allowedErrors: /frame test error/ });

  /** Let the loop run, without drawing; the next `times` steps of the world fail. */
  const failSteps = (page: Page, times: number) =>
    page.evaluate((times) => {
      let left = times;
      const k = window.starMelee,
        { step } = k.world!;
      k.setRendering(false);
      k.world!.step = function (inputs) {
        if (left-- > 0) throw new Error('frame test error');
        step.call(this, inputs);
      };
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
    await failDrawingTheMenusTwice(page);
    await expect.poll(() => page.evaluate(() => window.starMelee.reported.size)).toBe(1);
    await expect(page.locator('#menu')).toBeVisible();
  });
});

test.describe('saved tweaks that hang the page', () => {
  /** The page never gets a frame once the game runs, as if the first had never ended, and is thrown away without a goodbye. */
  const hang = (page: Page) =>
    page.addInitScript(() => {
      if (sessionStorage.getItem('hung')) return;
      sessionStorage.setItem('hung', '1');
      const { requestAnimationFrame } = window;
      window.requestAnimationFrame = (run) => {
        window.requestAnimationFrame = () => 0;
        return requestAnimationFrame(run);
      };
      window.addEventListener('pagehide', (e) => e.stopImmediatePropagation());
    });

  // Not with openGame, which takes over the clock.
  const start = async (page: Page, tweaks: object, query = '') => {
    await noPixels(page);
    await page.addInitScript(
      ([key, files]) =>
        localStorage.setItem(key, JSON.stringify({ format: 'star-melee-tweaks', version: 1, configVersion: 1, files })),
      [TWEAKS_KEY, tweaks] as const,
    );
    await page.goto(`/${query}`);
    await page.waitForFunction(() => window.starMelee, null, { polling: 100 }); // (not on frames, as there may be none)
  };

  /** Building the game needs a WebGL context: note in `window.markThen` what the mark says as it asks for one. */
  const noteTheMarkAsTheGameIsBuilt = (page: Page) =>
    page.addInitScript(() => {
      const { getContext } = HTMLCanvasElement.prototype;
      HTMLCanvasElement.prototype.getContext = function (
        this: HTMLCanvasElement,
        ...args: Parameters<typeof getContext>
      ) {
        (window as { markThen?: string | null }).markThen ??= sessionStorage.getItem('starMelee.starting');
        return getContext.apply(this, args);
      } as typeof getContext;
    });
  /** The first frame is the wait for a paint, the second the game's own. No other comes after those. */
  const giveTwoFramesOnly = (page: Page) =>
    page.addInitScript(() => {
      const { requestAnimationFrame } = window;
      let left = 2;
      window.requestAnimationFrame = (run) => (left-- > 0 ? requestAnimationFrame(run) : 0);
    });
  /** Until it is loaded again, every frame takes over a second, by its clock. */
  const crawlOnTheFirstLoad = (page: Page) =>
    page.addInitScript(() => {
      if (sessionStorage.getItem('crawled')) return;
      const { requestAnimationFrame } = window;
      let now = performance.now();
      window.requestAnimationFrame = (run) =>
        requestAnimationFrame(() => {
          run((now = Math.max(now, performance.now()) + 1500));
          sessionStorage.setItem('crawled', '1');
        });
    });

  test('are left out if the player likes, on the next load', async ({ page }) => {
    await hang(page);
    await start(page, TWEAKS);
    await page.reload();
    await expect(page.locator('#fatal')).toContainText('Start without your tweaks?');
    await expect(page.locator('#fatal button')).toHaveText([
      'Start without tweaks',
      'Delete all tweaks',
      'Try again with them',
    ]);
    await page.click('#btn-fatal-reload');
    await page.waitForFunction(() => window.starMelee?.tweaks.tweaked === 1);
  });

  test('are left out without losing an invite', async ({ page }) => {
    await page.addInitScript(() => {
      if (!location.search.includes('notweaks')) sessionStorage.setItem('starMelee.starting', '1');
    });
    await openGame(page, { tweaks: TWEAKS, query: '?join=ABCDEF', wait: false });
    await page.route(/peerjs\.com/, (route) => route.abort());
    await Promise.all([page.waitForURL(/notweaks/), page.click('#btn-fatal-notweaks')]);
    expect(new URL(page.url()).searchParams.get('join')).toBe('ABCDEF');
  });

  test('are found out while the game is being set up too', async ({ page }) => {
    await noteTheMarkAsTheGameIsBuilt(page);
    await openGame(page, { tweaks: TWEAKS });
    expect(await page.evaluate(() => (window as { markThen?: string | null }).markThen)).toBe('1');
  });

  test('are not suspected when a healthy game is reloaded at once', async ({ page }) => {
    await giveTwoFramesOnly(page);
    await start(page, TWEAKS);
    await page.waitForFunction(() => window.starMelee.played === 1, null, { polling: 100 });
    expect(await page.evaluate(() => sessionStorage.getItem('starMelee.starting'))).toBe('1');
    await page.evaluate(() => {
      window.starMelee.last = performance.now();
    }); // (however slow this machine is)
    await page.reload();
    await page.waitForFunction(() => window.starMelee, null, { polling: 100 });
    await expect(page.locator('#fatal')).toHaveCount(0);
  });

  test('are suspected when a game that crawls is reloaded', async ({ page }) => {
    await crawlOnTheFirstLoad(page);
    await start(page, TWEAKS);
    await page.waitForFunction(() => window.starMelee.played > 2, null, { polling: 100 });
    await page.reload();
    await expect(page.locator('#fatal')).toContainText('Start without your tweaks?');
  });

  test('a game that got going is not taken for one that hung', async ({ page }) => {
    await start(page, TWEAKS);
    await page.waitForFunction(() => sessionStorage.getItem('starMelee.starting') === null, null, { timeout: 30_000 });
    await page.reload();
    await page.waitForFunction(() => window.starMelee);
    await expect(page.locator('#fatal')).toHaveCount(0);
  });
});

/** From the next load: a name, a volume, a setting and a tweak are saved under the names they had under the game's old one. */
const saveUnderTheOldName = (page: Page) =>
  page.addInitScript(() => {
    localStorage.setItem('kirbyMelee.name', 'Ann');
    localStorage.setItem('kirbyMelee.volume', '0.25');
    localStorage.setItem('kirbyMelee.settings', '{"frameRate":true}');
    localStorage.setItem(
      'kirby-melee.tweaks',
      JSON.stringify({
        format: 'kirby-melee-tweaks',
        version: 1,
        configVersion: 1,
        files: { 'config/ships/talon_interceptor.json': { crew: 55 } },
      }),
    );
  });

test("what was saved under the game's old name is there from the first frame", async ({ page }) => {
  await saveUnderTheOldName(page);
  await openGame(page);
  expect(
    await page.evaluate(() => {
      const g = window.starMelee;
      return [g.myName, g.sound.volume, g.ship('talon_interceptor').crew];
    }),
  ).toEqual(['Ann', 0.25, 55]);
  await page.evaluate(() =>
    window.starMelee.startMatch({ ships: ['talon_interceptor', 'iron_swarm'], humans: [true, true], seed: 1 }),
  );
  await expect(page.locator('#fps'), 'a setting, which is read as the files load').toBeAttached();
});
