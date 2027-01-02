// The edges of a phone by touch: the swipe back from the left one, and what the notch and the rounded corners may cover.
import {
  test,
  expect,
  frames,
  goOnline,
  middleOf,
  noPixels,
  openGame,
  safeAreaInsets,
  sidesOf,
  spill,
  startDuel,
  startMatch,
  stopDrawing,
  tick,
  togglePause,
} from '../support/fixtures.ts';
import { fingersOn } from '../support/fingers.ts';
import type { Locator, Page } from '@playwright/test';
import { held } from './touch.set-up.ts';
import type { ShipNumber } from '../../src/sim/world/seats.ts';

// A phone held sideways.
test.use({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });

// (That Safari then stays on the page was seen in Apple's simulator: Chromium has no such swipe.)
/** Note on the page's body whether a finger that lands is refused to the browser. */
const noteRefusedTouches = (page: Page) =>
  page.evaluate(() => {
    const refuse = Event.prototype.preventDefault;
    TouchEvent.prototype.preventDefault = function () {
      refuse.call(this);
      if (this.type === 'touchstart') document.body.dataset.refused = String(this.defaultPrevented);
    };
  });

test('a thumb that lands near the left edge steers and is refused to Safari, which would go back a page', async ({
  page,
}) => {
  await openGame(page);
  await startDuel(page);
  await noteRefusedTouches(page);
  const fingers = await fingersOn(page),
    { y } = await middleOf(page.locator('#touch-rest > div'));
  const thumb = await fingers.down({ x: 3, y });
  await thumb.moveTo({ x: 73, y });
  await expect.poll(() => held(page)).toMatchObject({ thrust: true });
  await expect(page.locator('body')).toHaveAttribute('data-refused', 'true');
});

/**
 * For each set of fingers that land at once on the stick, this far from the left edge: is it refused to the browser?
 * (Made by hand, as Chromium tells of two fingers one by one.)
 */
const refusedTogether = (page: Page, landings: number[][]) =>
  page.locator('#touch-stick').evaluate(
    (target, landings) =>
      landings.map((xs) => {
        const land = new TouchEvent('touchstart', {
          cancelable: true,
          bubbles: true,
          changedTouches: xs.map((clientX, identifier) => new Touch({ identifier, target, clientX, clientY: 300 })),
        });
        target.dispatchEvent(land);
        return land.defaultPrevented;
      }),
    landings,
  );

test('of two fingers that land at once, the one near the left edge is refused to Safari, whichever is named first', async ({
  page,
}) => {
  await openGame(page);
  await startDuel(page);
  expect(
    await refusedTogether(page, [
      [200, 5],
      [5, 200],
      [200, 300],
    ]),
  ).toEqual([true, true, false]);
});

/** Is a finger that lands here, this near the left edge, refused to the browser? */
const refusedAt = (page: Page, sel: string, clientX = 5) =>
  page.locator(sel).evaluate((target, clientX) => {
    const land = new TouchEvent('touchstart', {
      cancelable: true,
      bubbles: true,
      changedTouches: [new Touch({ identifier: 1, target, clientX, clientY: 200 })],
    });
    target.dispatchEvent(land);
    return land.defaultPrevented;
  }, clientX);

/** A fight that is paused. Nothing of it reaches the GPU. */
async function pausedFight(page: Page) {
  await noPixels(page);
  await openGame(page);
  await startMatch(page);
  await frames(page, 1);
  await togglePause(page);
}

test("a finger near the left edge can't swipe back from the pause screen", async ({ page }) => {
  await pausedFight(page);
  expect(await refusedAt(page, '#pause')).toBe(true);
});

test('the pause screen still scrolls from a little way in from the left edge', async ({ page }) => {
  await pausedFight(page);
  expect(await refusedAt(page, '#pause', 15)).toBe(false);
});

const startCampaign = (page: Page) =>
  page.evaluate(() => {
    const g = window.starMelee;
    g.setMode('campaign');
    g.campaign.start();
    g.render();
  });

test.describe('on a phone with a notch', () => {
  const NOTCH = 62;
  test.beforeEach(async ({ page }) => {
    await safeAreaInsets(page, { left: NOTCH, right: NOTCH });
    await openGame(page);
  });
  const fromSides = (page: Page, sel: string) => sidesOf(page.locator(sel));
  const fight = async (page: Page) => {
    await stopDrawing(page);
    await startMatch(page, { humans: [true, false] });
    await tick(page);
  };

  test('the page asks for all of the glass', async ({ page }) => {
    await expect(page.locator('meta[name=viewport]')).toHaveAttribute('content', /viewport-fit=cover/);
  });

  // (Safari also cuts off what is in something that scrolls, however fixed it is, which Chromium doesn't.)
  test('the arena and the dimming of a pause reach the edges of the glass, but no button does', async ({ page }) => {
    await fight(page);
    await togglePause(page);
    expect(await fromSides(page, '#view')).toEqual([0, 0]);
    expect(await fromSides(page, '.veil')).toEqual([0, 0]);
    expect(await fromSides(page, '#pause')).toEqual([NOTCH, NOTCH]);
    expect(await page.locator('.veil').evaluate((el) => !!el.closest('[class*="overflow-"]'))).toBe(false);
  });

  test('the campaign has its dark ground up to the edges of the glass', async ({ page }) => {
    await startCampaign(page);
    expect(await page.locator('#campaign').evaluate((el) => getComputedStyle(el, '::before').width)).toBe('844px');
  });

  test("the bar behind the button of a page that scrolls reaches the edges of the glass, but its boxes don't", async ({
    page,
  }) => {
    await page.evaluate(() => window.starMelee.openSidePage('settings'));
    const bar = page.locator('#settings > :has(> #btn-settings-close)');
    await expect(bar).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    expect(await sidesOf(bar)).toEqual([0, 0]);
    expect(Math.min(...(await fromSides(page, '#settings > .grid')))).toBeGreaterThanOrEqual(NOTCH);
    expect((await spill(page.locator('#settings'))).across, 'scrolls sideways').toBe(0);
  });

  /** The settings are open over a match online that waits for the other player. */
  const settingsWhileWaiting = async (page: Page) => {
    await stopDrawing(page);
    await goOnline(page);
    await page.evaluate(() => {
      const g = window.starMelee;
      Object.defineProperty(g, 'onlinePaused', { get: () => true });
      g.netWaiting = () => true;
      g.openSidePage('settings');
    });
  };

  test('the bar behind the notice of a match that waits, over the settings, reaches the edges of the glass', async ({
    page,
  }) => {
    await settingsWhileWaiting(page);
    expect(await sidesOf(page.locator('#settings > :has(#net-wait)'))).toEqual([0, 0]);
  });

  test('that notice is in the middle of what the phone leaves, also with a notch on one side only', async ({
    page,
  }) => {
    await safeAreaInsets(page, { left: NOTCH });
    await settingsWhileWaiting(page);
    const [left, right] = await fromSides(page, '#net-wait');
    expect(left - right).toBeCloseTo(NOTCH, 0);
  });

  test('the numbers of a countdown are placed by all of the glass, as the ships are', async ({ page }) => {
    await openGame(page, { countdown: true });
    await startMatch(page, { humans: [true, false] });
    expect(await fromSides(page, '#countdown')).toEqual([0, 0]);
  });

  test('a thumb that lands beside the notch steers', async ({ page }) => {
    await fight(page);
    const fingers = await fingersOn(page),
      { y } = await middleOf(page.locator('#touch-rest > div'));
    const thumb = await fingers.down({ x: 20, y });
    await thumb.moveTo({ x: 90, y });
    await expect.poll(() => held(page)).toMatchObject({ thrust: true });
  });

  test('the resting stick is beside what the notch may cover', async ({ page }) => {
    await fight(page);
    expect((await fromSides(page, '#touch-rest'))[0]).toBeGreaterThan(NOTCH);
  });

  /** The game takes it that player 2's ship is out of view, to the left (x -1) or to the right of it (1). */
  const shipOutOfView = (page: Page, x: number) =>
    page.evaluate((x) => {
      const g = window.starMelee;
      g.renderer.outOfView = () => [{ player: 1 as ShipNumber, way: { x, y: 0 } }];
      g.hud.updatePointers();
    }, x);

  for (const [side, x] of [
    ['left', -1],
    ['right', 1],
  ] as const)
    test(`the arrow to a ship out of view on the ${side} is beside what the notch may cover`, async ({ page }) => {
      await fight(page);
      await shipOutOfView(page, x);
      const gap = (await fromSides(page, '#ship-pointer-1'))[x < 0 ? 0 : 1];
      expect(gap).toBeGreaterThan(NOTCH);
      expect(gap).toBeLessThan(NOTCH + 10);
    });

  for (const player of [0, 1])
    test(`the card of a ship tapped in player ${player + 1}'s list is beside what the notch may cover`, async ({
      page,
    }) => {
      await page.locator('#players .player').nth(player).locator('.ships li').nth(2).tap();
      await expect(page.locator('#ship-tip')).toBeVisible();
      expect(Math.min(...(await fromSides(page, '#ship-tip')))).toBeGreaterThanOrEqual(NOTCH);
    });
});

/** How far something is from the left and the top of the window, and how much narrower it is. */
const gapsToTheGlass = (of: Locator) =>
  of.evaluate((el) => {
    const { left, top, width } = el.getBoundingClientRect();
    return [left, top, innerWidth - width];
  });

test.describe('on an Android phone', () => {
  test.use({
    userAgent:
      'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36',
  });

  test('the page leaves the camera to Android, and keeps no strip free for it', async ({ page }) => {
    await safeAreaInsets(page, { left: 62, top: 20 });
    await openGame(page);
    await expect(page.locator('meta[name=viewport]')).not.toHaveAttribute('content', /viewport-fit/);
    expect(await gapsToTheGlass(page.locator('#ui'))).toEqual([0, 0, 0]);
  });
});

const startFightPastTheCountdown = (page: Page) =>
  page.evaluate(() => {
    const g = window.starMelee;
    g.setRendering(false);
    g.startMatch({ humans: [true, false] });
    g.startsIn = 0;
    g.tick(1 / 60);
  });

test("a finger on empty arena is on the canvas, which leaves it none of the browser's own moves", async ({ page }) => {
  await openGame(page);
  await startFightPastTheCountdown(page);
  expect(await page.evaluate(() => document.elementFromPoint(500, 60)?.id)).toBe('view');
});

test('a finger near the left edge of the menu may swipe back', async ({ page }) => {
  await openGame(page);
  expect(await refusedAt(page, '#menu')).toBe(false);
});

test('a finger near the left edge of the tweaks editor may not swipe back while it has unsaved changes', async ({
  page,
}) => {
  await openGame(page);
  await page.evaluate(() => window.starMelee.openEditor());
  await expect(page.locator('#tweaks .cm-content')).toBeVisible();
  expect(await refusedAt(page, '#tweaks')).toBe(false);
  await page.evaluate(() => window.starMelee.editor!.edits.edit('{}'));
  expect(await refusedAt(page, '#tweaks')).toBe(true);
});

/** Move a button to the left edge of the screen, 150 px down. */
const moveToLeftEdge = (button: Locator) =>
  button.evaluate((b) => {
    Object.assign(b.style, { position: 'fixed', left: '0', top: '150px' });
  });

test('a button at the left edge of the pause screen still takes a tap', async ({ page }) => {
  await pausedFight(page);
  await moveToLeftEdge(page.locator('#btn-resume'));
  await page.touchscreen.tap(10, 160);
  await expect(page.locator('#pause')).toBeHidden();
});
