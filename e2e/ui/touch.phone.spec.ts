// What a phone or its browser does by itself: zooming, full screen, turning upright, and how much is drawn.
import {
  test,
  expect,
  gameState,
  middleOf,
  noPixels,
  openGame,
  setTouchUi,
  startDuel,
  startMatch,
  stopDrawing,
  tick,
  togglePause,
  waitForGame,
  drawn,
  toEditor,
} from '../support/fixtures.ts';
import type { CDPSession, Page } from '@playwright/test';
import { exportTweaks } from '../../src/config/tweaks.ts';
import type { TweakFiles } from '../../src/config/types.ts';
import { openLobby, showRoomCode } from './touch.set-up.ts';

// A phone held sideways.
test.use({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });

/** Import a file of tweaks that changes what these of the player's own do, to something else. */
async function importConflicting(page: Page, tweaks: TweakFiles) {
  await toEditor(page);
  await page.setInputFiles('#tweaks .import-file', {
    name: 'theirs.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(exportTweaks(tweaks))),
  });
}

test('a phone held upright is asked to turn sideways over the dialog about an import too', async ({ page }) => {
  await openGame(page, { tweaks: { 'config/teams.json': { budgetStep: 7 } } });
  await importConflicting(page, { 'config/teams.json': { budgetStep: 8 } });
  const dialog = page.getByRole('dialog', { name: '1 conflict in this import' });
  await expect(dialog).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('#rotate-note')).toBeVisible();
  await expect(dialog).toBeHidden();
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(dialog).toBeVisible();
});

/** From now on `vh` is what it is in Safari on an iPhone: a hundredth of the page without the browser's bars, which is a fifth more than what shows. */
const makeVhLikeSafari = (page: Page) =>
  page.evaluate(() => {
    const css = [...document.styleSheets]
      .flatMap((sheet) => [...sheet.cssRules].map((rule) => rule.cssText))
      .join('\n');
    const style = document.createElement('style');
    style.textContent = css.replace(/([\d.]+)vh/g, (_, n) => `${Number(n) * 1.2}vh`);
    document.head.append(style);
  });

test("the tweaks editor fits an iPhone's screen, with Safari's bars", async ({ page }) => {
  await openGame(page, { tweaks: { 'config/teams.json': { budgetStep: 7 } } }); // (a phone only shows the way to it with some)
  await makeVhLikeSafari(page);
  await toEditor(page);
  await expect(page.locator('#tweaks .panel')).toBeInViewport({ ratio: 1 });
});

test("the buttons of an import with many conflicts stay on an iPhone's screen, with Safari's bars", async ({
  page,
}) => {
  const SHIPS = ['talon_interceptor', 'bastion_carrier', 'red_marlin', 'iron_swarm', 'hive_kraken', 'mire_leech'],
    withCrew = (crew: number) => Object.fromEntries(SHIPS.map((ship) => [`config/ships/${ship}.json`, { crew }]));
  await openGame(page, { tweaks: withCrew(7) });
  await makeVhLikeSafari(page);
  await importConflicting(page, withCrew(8));
  await expect(page.getByRole('dialog', { name: '6 conflicts in this import' })).toBeVisible();
  for (const name of ['Import & reload', 'Cancel import'])
    await expect(page.getByRole('button', { name })).toBeInViewport({ ratio: 1 });
});

test('a phone held upright is asked to turn sideways', async ({ page }) => {
  await openGame(page);
  await expect(page.locator('#rotate-note')).toBeHidden();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('#rotate-note')).toBeVisible();
});

/** A fight runs in the game's own loop, as for a player, but nothing of it is drawn. */
const runAFightUndrawn = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee;
    k.setRendering(false);
    k.startMatch({ seed: 1 });
    k.setManual(false);
  });

test('phones draw lighter unless asked not to, and ?fps shows the frame rate', async ({ page }) => {
  await openGame(page, { query: '?fps' });
  expect(
    await page.evaluate(() => [window.starMelee.renderer.lowPower, window.starMelee.renderer.gl.getPixelRatio() <= 2]),
  ).toEqual([true, true]);
  // The loop runs for real, but draws nothing: a frame takes software GL so long that the first count is slow to come.
  await runAFightUndrawn(page);
  await expect(page.locator('#fps')).toHaveText(/^\d+ fps$/);
  await page.evaluate(() => window.starMelee.setManual(true));
  await openGame(page, { query: '?quality=high' });
  expect(await page.evaluate(() => window.starMelee.renderer.lowPower)).toBe(false);
});

test('text boxes have letters big enough that an iPhone does not zoom in on them', async ({ page }) => {
  await openGame(page);
  await expect(page.locator('.find').first()).toHaveCSS('font-size', '16px');
  await openLobby(page);
  await expect(page.locator('#join-code')).toHaveCSS('font-size', '16px');
  await showRoomCode(page, 'ABCD');
  await expect(page.locator('#invite-link')).toHaveCSS('font-size', '16px');
});

/** The page as the server sends it, changed by `change`. Before `openGame`. */
const servePage = (page: Page, change: (html: string) => string) =>
  page.route(
    (url) => url.pathname === '/',
    async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, body: change(await response.text()) });
    },
  );

type Point = { x: number; y: number; id: number };
/** Drags one finger, or two apart or together, 100 px in small steps, as a browser only takes slow moves for a scroll or a pinch. */
async function drag(
  cdp: CDPSession,
  { x, y }: { x: number; y: number },
  fingers: 1 | 2,
  way: 'apart' | 'together' = 'apart',
) {
  const at = (d: number): Point[] =>
    fingers === 1
      ? [{ x, y: y - d, id: 1 }]
      : [
          { x: x - 20 - d, y, id: 1 },
          { x: x + 20 + d, y, id: 2 },
        ];
  const steps = Array.from({ length: 11 }, (_, i) => at(i * 10));
  if (way === 'together') steps.reverse();
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', touchPoints: Point[]) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
  await touch('touchStart', steps[0]);
  for (const step of steps.slice(1)) await touch('touchMove', step);
  await touch('touchEnd', []);
}

/** How far the page is zoomed in after two fingers have spread on this element. */
async function zoomAfterPinch(page: Page, cdp: CDPSession, sel: string) {
  await drag(cdp, await middleOf(page.locator(sel)), 2);
  await drawn(page);
  return page.evaluate(() => visualViewport!.scale);
}

/** What fingers could zoom in Safari, which forgets what the page around it says inside anything that scrolls: each of those has to say it itself. */
const zoomableInSafari = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('*')]
      .filter(
        (el) =>
          /auto|scroll/.test(getComputedStyle(el).overflow) &&
          !['none', 'pan-x pan-y'].includes(getComputedStyle(el).touchAction),
      )
      .map((el) => `${el.tagName}#${el.id}.${el.className}`),
  );

/** Does the page refuse this that Safari tells it of a pinch? */
const refusesPinch = (page: Page, type: 'gesturestart' | 'gesturechange' = 'gesturestart') =>
  page.evaluate((type) => !document.body.dispatchEvent(new Event(type, { bubbles: true, cancelable: true })), type);

const refusesBothPinchEvents = async (page: Page) => [
  await refusesPinch(page, 'gesturestart'),
  await refusesPinch(page, 'gesturechange'),
];

test('fingers can not zoom the page, on the menu, in a fight or on the pause screen, but still scroll a list', async ({
  page,
}) => {
  await noPixels(page);
  // An iPhone lets fingers zoom whatever the viewport says, so the styles have to stop pinches by themselves: they get a page without that limit.
  await servePage(page, (html) => {
    const limit = ', maximum-scale=1, user-scalable=no';
    expect(html, 'an iPhone needs this not to zoom in on a small text box').toContain(limit);
    return html.replace(limit, '');
  });
  // A touch makes the game full screen, where Chromium never zooms: an iPhone has no full screen.
  await page.addInitScript(() => {
    Element.prototype.requestFullscreen = () => Promise.reject(new Error('refused'));
  });
  await openGame(page);
  const cdp = await page.context().newCDPSession(page);
  const list = '.ships >> nth=0';
  expect(await zoomAfterPinch(page, cdp, list)).toBe(1);
  expect(await zoomableInSafari(page)).toEqual([]);
  await drag(cdp, await middleOf(page.locator(list)), 1);
  await expect.poll(() => page.locator(list).evaluate((el) => el.scrollTop)).toBeGreaterThan(0);

  await startDuel(page);
  for (const sel of ['#view', '#touch-controls']) expect(await zoomAfterPinch(page, cdp, sel), sel).toBe(1);
  await page.locator('#touch-pause').tap();
  await expect(page.locator('#pause')).toBeVisible();
  expect(await zoomAfterPinch(page, cdp, '#pause')).toBe(1);
  expect(await zoomableInSafari(page)).toEqual([]);

  // Safari also tells the page of a pinch, which is refused, but not once the page is zoomed in: that pinch may be the way out.
  expect(await refusesBothPinchEvents(page)).toEqual([true, true]);
  await page.evaluate(() => window.starMelee.pauseOrWait());
  await expect(page.locator('#pause')).toBeHidden();
  await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 2 }); // however it got there
  await expect(page.locator('html')).toHaveClass(/zoomed/);
  expect(await refusesBothPinchEvents(page)).toEqual([false, false]);
  const pannedTo = () => page.evaluate(() => [visualViewport!.pageLeft, visualViewport!.pageTop]),
    before = await pannedTo();
  await drag(cdp, { x: 211, y: 150 }, 1);
  expect(await pannedTo(), 'one finger still steers, and does not move the page').toEqual(before);
  await drag(cdp, { x: 211, y: 100 }, 2, 'together');
  await expect.poll(() => page.evaluate(() => visualViewport!.scale), 'a pinch in the fight zooms back out').toBe(1);
  await expect(page.locator('html')).not.toHaveClass(/zoomed/);
  expect(await zoomAfterPinch(page, cdp, '#view')).toBe(1);
});

test("with Safari's Page Zoom set, a page nobody pinched does not count as zoomed in", async ({ page }) => {
  await noPixels(page);
  // (Page Zoom shows as a scale other than 1, which only a viewport like this gives Chromium.)
  await servePage(page, (html) =>
    html.replace(/(?<=name="viewport" content=")[^"]*/, 'width=563, initial-scale=1.5, minimum-scale=1.5'),
  );
  await openGame(page);
  expect(await page.evaluate(() => visualViewport!.scale)).toBeCloseTo(1.5, 1);
  await expect(page.locator('html')).not.toHaveClass(/zoomed/);
  expect(await refusesPinch(page)).toBe(true);
});

test.describe('with a mouse or trackpad', () => {
  test.use({ hasTouch: false, isMobile: false });
  test('a pinch on the trackpad of a Mac may zoom', async ({ page }) => {
    await noPixels(page);
    await openGame(page);
    expect(await refusesPinch(page)).toBe(false);
  });
});

/** How often the page has asked for the whole screen. (From before it opens.) */
async function countFullScreen(page: Page): Promise<() => Promise<number>> {
  await page.addInitScript(() => {
    const w = window as Window & { askedFull?: number },
      real = Element.prototype.requestFullscreen;
    w.askedFull = 0;
    Element.prototype.requestFullscreen = function (options) {
      w.askedFull!++;
      return real.call(this, options);
    };
  });
  return () => page.evaluate(() => (window as Window & { askedFull?: number }).askedFull!);
}

/** A fight, begun from the menu, is on the pause screen. */
async function pauseAFight(page: Page) {
  await stopDrawing(page);
  await startMatch(page, { seed: 1 });
  await tick(page);
  await togglePause(page);
}

test('a player who left full screen gets it back with a button, on the menu or the pause screen', async ({ page }) => {
  const asked = await countFullScreen(page);
  await openGame(page);
  const full = () => page.evaluate(() => !!document.fullscreenElement);
  const button = page.locator('.btn-fullscreen');
  await expect(button).toBeVisible();
  await page.locator('#menu .player h2').first().tap(); // the first touch asks by itself
  await expect.poll(full).toBe(true);
  await expect(button).toHaveCount(0);
  await page.evaluate(() => document.exitFullscreen());
  await expect(button).toBeVisible();
  await page.locator('#menu .player h2').first().tap(); // but only the first
  expect(await asked()).toBe(1);
  await button.tap();
  await expect.poll(full).toBe(true);
  await expect(button).toHaveCount(0);
  await pauseAFight(page);
  await expect(page.locator('#pause')).toBeVisible();
  await expect(button).toHaveCount(0);
  const quit = async () => {
    const b = (await page.locator('#btn-quit').boundingBox())!;
    return [Math.round(b.x), Math.round(b.y)];
  };
  const before = await quit();
  await page.evaluate(() => document.exitFullscreen());
  await expect(button).toBeVisible();
  expect(await quit(), 'Quit stays where it is as the button comes and goes').toEqual(before);
  await button.tap();
  await expect.poll(full).toBe(true);
  await setTouchUi(page, false);
  await page.evaluate(() => document.exitFullscreen());
  await expect.poll(full).toBe(false);
  await expect(button, 'not for a keyboard player').toHaveCount(0);
});

test('opened from its home screen icon, the game has no full-screen button and asks for nothing', async ({ page }) => {
  const asked = await countFullScreen(page);
  await page.addInitScript(() => {
    const real = window.matchMedia.bind(window);
    window.matchMedia = (q) => real(q.includes('standalone') ? 'all' : q);
  });
  await openGame(page);
  await expect(page.locator('.btn-fullscreen')).toHaveCount(0);
  await page.locator('#menu .player h2').first().tap();
  expect(await asked()).toBe(0);
});

test.describe('on an iPhone', () => {
  const SAFARI =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1';
  test.use({ userAgent: SAFARI });

  test('Safari says how to get the game full screen, until told not to', async ({ page }) => {
    await page.addInitScript(() => Object.defineProperty(document, 'fullscreenEnabled', { value: false }));
    await openGame(page);
    const hint = page.locator('.home-hint');
    await expect(page.locator('#menu .home-hint')).toContainText('Add to Home Screen');
    await expect(page.locator('.btn-fullscreen')).toHaveCount(0);
    await expect(page.locator('#arena-link'), 'there is room for one').toBeHidden();
    await pauseAFight(page);
    await expect(page.locator('#pause .home-hint')).toBeVisible();
    for (const width of [568, 605, 660]) {
      await page.setViewportSize({ width, height: 232 });
      const close = (await hint.getByRole('button').boundingBox())!,
        gear = (await page.locator('#btn-settings').boundingBox())!;
      expect(close.x + close.width, `its ✕ is clear of the gear, ${width} px wide`).toBeLessThan(gear.x - 5);
    }
    await page.evaluate(() => window.starMelee.quitMatch());
    await hint.getByRole('button').tap();
    await expect(hint).toHaveCount(0);
    await expect(page.locator('#arena-link')).toBeVisible();
    await page.reload();
    await waitForGame(page);
    await expect(page.locator('#arena-link')).toBeVisible();
    await expect(hint).toHaveCount(0);
  });
});

test('turning the phone upright pauses a local fight, which waits to be resumed once it is sideways again', async ({
  page,
}) => {
  await openGame(page);
  await startDuel(page, { seed: 1, frames: 0 });
  await tick(page, 5);
  const state = () => gameState(page);
  expect(await state()).toBe('playing');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('#rotate-note')).toBeVisible();
  await expect.poll(state).toBe('paused');
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(page.locator('#rotate-note')).toBeHidden();
  await tick(page, 5);
  expect(await state()).toBe('paused');
  await page.locator('#btn-resume').tap();
  expect(await state()).toBe('playing');
});

test('a tap leaves no focus ring behind, and a key brings it back', async ({ page }) => {
  await openGame(page);
  const ring = (sel: string) => page.locator(sel).evaluate((el) => getComputedStyle(el).outlineStyle);
  // Before anything is touched: what a screen focuses as it comes up.
  await page.locator('#btn-how').focus();
  expect(await ring('#btn-how')).toBe('none');
  await page.locator('#btn-how').tap();
  await expect(page.locator('#btn-how-close')).toBeFocused(); // (still there for a keyboard or a screen reader)
  expect(await ring('#btn-how-close')).toBe('none');
  await page.keyboard.press('Shift');
  expect(await ring('#btn-how-close')).toBe('solid');
  await page.locator('#btn-how-close').tap();

  // The pause's own highlight, on the button Enter would press, goes the same way.
  await startMatch(page);
  await tick(page);
  await page.locator('#touch-pause').tap();
  expect(await ring('#btn-resume')).toBe('none');
  await page.keyboard.press('Shift');
  expect(await ring('#btn-resume')).toBe('solid');
  await page.locator('#btn-quit').tap();

  // A text box keeps its ring, and what is typed on the phone's own keyboard brings none to the buttons.
  await page.locator('#btn-online').tap();
  await page.locator('#lobby-name').tap();
  await page.keyboard.type('Ada');
  expect(await ring('#lobby-name')).not.toBe('none');
  await page.keyboard.press('Enter');
  await page.locator('#btn-host').focus();
  expect(await ring('#btn-host')).toBe('none');
  // A pen writes on that keyboard just the same.
  await page.locator('#lobby-name').dispatchEvent('pointerdown', { pointerType: 'pen' });
  await page.locator('#lobby-name').focus();
  await page.keyboard.type('m');
  await page.keyboard.press('Enter');
  await page.locator('#btn-host').focus();
  expect(await ring('#btn-host')).toBe('none');
});
