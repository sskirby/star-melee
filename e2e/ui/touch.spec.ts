// Touch controls (src/ui/touch-ui.tsx): the aiming stick and ability buttons drive the player's ship.
import {
  test,
  expect,
  destroy,
  doubleClicks,
  frames,
  gameState,
  goOnline,
  middleOf,
  noPixels,
  openGame,
  pickedShip,
  safeAreaInsets,
  setTouchUi,
  sidesOf,
  spill,
  startDuel,
  startMatch,
  stopDrawing,
  tick,
  togglePause,
  toEditor,
  waitForGame,
  WELL_EQUIPPED,
  drawn,
} from '../support/fixtures.ts';
import { fingersOn, penOn } from '../support/fingers.ts';
import type { CDPSession, Locator, Page } from '@playwright/test';
import { SPECTATOR } from '../../src/online/protocol.ts';
import { exportTweaks } from '../../src/config/tweaks.ts';

// A phone held sideways.
test.use({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });

// Touch moves reach the page with the next animation frame, so poll.
const held = (page: Page) => page.evaluate(() => window.starMelee.keys.player(0));
const firstShip = (page: Page) =>
  page.evaluate(() => {
    const { alive, energy, cfg } = window.starMelee.world!.ships[0];
    return { alive, energy, type: cfg.id };
  });
const openLobby = (page: Page) => page.evaluate(() => window.starMelee.lobby.open());
const toast = (page: Page, text: string, { ms = 60_000, reload }: { ms?: number; reload?: boolean } = {}) =>
  page.evaluate(([text, ms, reload]) => window.starMelee.toast(text, ms, { offerReload: reload }), [
    text,
    ms,
    reload,
  ] as const);
const pickRandom = (page: Page) => page.evaluate(() => window.starMelee.choose(0, 'random'));
const isInside = ({ x, y }: { x: number; y: number }, box: { x: number; y: number; width: number; height: number }) =>
  x > box.x && x < box.x + box.width && y > box.y && y < box.y + box.height;

/** How many ticks the first ship takes to turn half a circle, the farthest it ever has to, and two to spare. */
const ticksForHalfATurn = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee;
    return Math.ceil(180 / (k.world!.ships[0].cfg.turnRate * k.world!.dt)) + 2;
  });

/** Where the stick points player 1's ship, or null. */
const stickAim = (page: Page) => page.evaluate(() => window.starMelee.keys.touch[0]?.aim ?? null);

test('the stick turns the ship to where it points and thrusts when pushed far; buttons fire', async ({ page }) => {
  await openGame(page);
  // A fixed fight (ships, arena and AI all from the seed), so eight seconds of flying ends the same way every run.
  await startDuel(page);
  await expect(page.locator('#touch-controls')).toBeVisible();
  // Ticks for this ship to turn half a circle, the farthest it ever has to.
  const halfTurn = await ticksForHalfATurn(page);

  const fingers = await fingersOn(page);
  const box = (await page.locator('#touch-stick').boundingBox())!;
  const o = { x: box.x + 150, y: box.y + box.height - 120 };
  /** This far from where the thumb comes down. */
  const off = (dx: number, dy: number) => ({ x: o.x + dx, y: o.y + dy });
  /** The ship has turned to where the stick points: what else it is doing. (Game.touchAim, unit-tested with steerToward.) */
  const facingTheStick = async () => {
    await tick(page, halfTurn);
    const a = await page.evaluate(() => ({ ...window.starMelee.touchAim(0)!, input: window.starMelee.humanInput(0) }));
    expect(Math.abs(a.off)).toBeLessThanOrEqual(a.step / 2 + 1e-9);
    return a.input;
  };

  const thumb = await fingers.down(off(0, 0));
  await thumb.moveTo(off(-30, 0)); // left, inside the inner ring: aim only
  // Wait for the move itself (it lands with the next frame): until then the thumb rests in the dead zone.
  await expect.poll(async () => Math.abs((await stickAim(page)) ?? 0)).toBeCloseTo(Math.PI); // ±π: straight left
  expect(await held(page)).toMatchObject({ thrust: false });
  expect(await facingTheStick()).toMatchObject({ left: false, right: false, thrust: false }); // holding still

  await thumb.moveTo(off(0, -70)); // up, past the inner ring: aim and thrust
  await expect.poll(() => held(page)).toMatchObject({ thrust: true });
  await expect(page.locator('#touch-stick .knob.thrusting')).toBeVisible();
  await facingTheStick();

  // A second thumb fires while the first keeps turning.
  await fingers.down('#touch-primary');
  await expect.poll(() => held(page)).toMatchObject({ thrust: true, primary: true, secondary: false });
  const before = await firstShip(page);
  expect(before.alive).toBe(true);
  await tick(page, 5);
  expect((await firstShip(page)).energy).toBeLessThan(before.energy); // it fired

  await fingers.liftAll();
  await expect
    .poll(() => held(page))
    .toEqual({ thrust: false, left: false, right: false, primary: false, secondary: false });
  expect(await stickAim(page)).toBeNull();

  // The pause button pauses, and the controls get out of the way.
  await page.locator('#touch-pause').tap();
  await expect(page.locator('#pause')).toBeVisible();
  await expect(page.locator('#touch-controls')).toBeHidden();
  await page.locator('#btn-resume').tap();
  await expect(page.locator('#touch-controls')).toBeVisible();

  // Pressing a key goes back to the keyboard.
  await page.keyboard.press('KeyW');
  await expect(page.locator('#touch-controls')).toBeHidden();
});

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
      g.renderer.outOfView = () => [{ player: 1, way: { x, y: 0 } }];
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

/** Keep the next touchend, to ask whether the page refused the browser its own click for it. */
async function catchTouchEnd(page: Page) {
  await page.evaluate(() =>
    window.addEventListener('touchend', (e) => {
      (window as { lifted?: Event }).lifted = e;
    }),
  );
  return () => page.evaluate(() => (window as { lifted?: Event }).lifted!.defaultPrevented);
}

test('a button that is pressed for long clicks as the finger lifts, and the browser adds no click', async ({
  page,
}) => {
  await openGame(page);
  const clickRefused = await catchTouchEnd(page);
  const fingers = await fingersOn(page);
  await fingers.down('#btn-settings');
  await fingers.liftAll({ inSeconds: 0.7 });
  await expect(page.locator('#settings')).toBeVisible();
  expect(await clickRefused()).toBe(true);
});

/** How often the gear on the menu is clicked by a press of 0.7 s. `cancelable`: false for a finger that stops a gliding list, which is how a browser tells of it. */
const clicksOfLongPress = (page: Page, cancelable: boolean) =>
  page.locator('#btn-settings').evaluate((target, cancelable) => {
    let clicks = 0;
    target.addEventListener('click', () => clicks++);
    const { x, y, width, height } = target.getBoundingClientRect(),
      changedTouches = [new Touch({ identifier: 1, target, clientX: x + width / 2, clientY: y + height / 2 })];
    for (const [type, timeStamp] of [
      ['touchstart', 1000],
      ['touchend', 1700],
    ] as const) {
      target.dispatchEvent(
        Object.defineProperty(new TouchEvent(type, { cancelable, bubbles: true, changedTouches }), 'timeStamp', {
          value: timeStamp,
        }),
      );
    }
    return clicks;
  }, cancelable);

test('a finger that stops a gliding list presses no button, however long it rests on one', async ({ page }) => {
  await openGame(page);
  expect([await clicksOfLongPress(page, false), await clicksOfLongPress(page, true)]).toEqual([0, 1]);
});

/** Move the resting stick to above where the stick can be used, and give a height that is on it there. */
const moveRestingStickAbove = (page: Page) =>
  page.evaluate(() => {
    const rest = document.querySelector<HTMLElement>('#touch-rest')!,
      area = document.querySelector('#touch-stick')!.getBoundingClientRect();
    rest.style.translate = '';
    rest.style.translate = `0 ${area.top - 50 - rest.getBoundingClientRect().top}px`; // (as it moves from under a ship, HudUpdates.updateTouch)
    return area.top - 40;
  });

test('a thumb on the resting stick steers, also when that has moved to above where the stick can be used', async ({
  page,
}) => {
  await openGame(page);
  await startDuel(page);
  const above = await moveRestingStickAbove(page);
  const fingers = await fingersOn(page),
    { x } = await middleOf(page.locator('#touch-rest > div'));
  const thumb = await fingers.down({ x, y: above });
  await thumb.moveTo({ x: x + 70, y: above });
  await expect.poll(() => held(page)).toMatchObject({ thrust: true });
  await thumb.lift();
});

test("the special button holds the ship's special for as long as it is pressed", async ({ page }) => {
  await openGame(page);
  await startDuel(page);
  const special = await page.evaluate(() => window.starMelee.config.ships[0].secondary!.name!);
  await expect(page.locator('#touch-secondary')).toHaveText(special);
  const fingers = await fingersOn(page);
  const { energy: before } = await firstShip(page);
  const thumb = await fingers.down('#touch-secondary');
  await expect.poll(() => held(page)).toMatchObject({ primary: false, secondary: true });
  await tick(page, 5);
  expect((await firstShip(page)).energy).toBeLessThan(before); // it was used
  await thumb.lift();
  await expect.poll(() => held(page)).toMatchObject({ primary: false, secondary: false });
});

/** How far the corners of a button's lines of text are from its middle, at most, and how far the inside of its ring is. */
const reachOfWords = (button: Locator) =>
  button.evaluate((el) => {
    const box = el.getBoundingClientRect(),
      text = document.createRange();
    text.selectNodeContents(el);
    const corners = [...text.getClientRects()].flatMap((r) =>
      [r.left, r.right].flatMap((x) =>
        [r.top, r.bottom].map((y) => Math.hypot(x - box.x - box.width / 2, y - box.y - box.height / 2)),
      ),
    );
    return { reach: Math.max(...corners), inside: el.clientWidth / 2 };
  });

test('the longest word on a fire button stays inside its ring', async ({ page }) => {
  await openGame(page);
  await startMatch(page, { ships: ['golden_improbability', 'red_marlin'], humans: [true, false], seed: 7 });
  const button = page.locator('#touch-secondary');
  await expect(button).toHaveText('Improbability Drive');
  const { reach, inside } = await reachOfWords(button);
  expect(reach).toBeLessThanOrEqual(inside);
});

test('on the practice range a tap changes ships with a thumb on the stick', async ({ page }) => {
  await page.setViewportSize({ width: 568, height: 320 }); // (now: a tap makes the page full screen, which has its own size)
  await openGame(page);
  await page.evaluate(() => window.starMelee.setTarget());
  await startMatch(page);
  await tick(page);
  const flown = async () => (await firstShip(page)).type,
    first = await flown();
  const fingers = await fingersOn(page);
  await fingers.down({ x: 100, y: 230 }); // on the stick
  await fingers.tap('#btn-ship-next');
  await expect.poll(flown).not.toBe(first);
  await fingers.liftAll();
});

/** A fight against the flagship (three ships a side), or a duel, with the longest names there are. */
const fightWithLongestNames = (page: Page, { duel = false } = {}) =>
  page.evaluate(
    ({ duel, mods }) => {
      const g = window.starMelee;
      if (g.state !== 'menu') g.quitMatch();
      g.setMode('campaign');
      window.setOut(7);
      const c = g.campaign.run!,
        long = [...g.config.ships].sort((a, b) => b.name.length - a.name.length)[0];
      const fillTheFleetAndTheArk = () => {
        c.state.fleet = Array.from({ length: 4 }, () => ({ ...c.state.fleet[0], id: long.id }));
        c.state.ark = { ...c.state.flagship };
        c.state.escorts.length = 2;
        c.state.mods = mods;
      };
      /** One ship a side of the fight that is on, with its way out and its help. */
      const makeItADuel = () => {
        const {
          campaign: { help },
          world,
        } = g;
        g.newWorld([{ ship: long, human: true }, { ship: long }], 5, { wayOut: world!.wayOut, help: g.setup!.help });
        g.campaign.help = help;
      };
      fillTheFleetAndTheArk();
      g.campaign.onMap((x) => x.attackFlagship());
      if (duel) makeItADuel();
      g.startsIn = 0;
      for (const s of g.world!.ships) s.invuln = 999;
      g.tick(1 / 60);
      g.toast('A note from the menu that is still up as the fight begins', 60_000);
    },
    { duel, mods: WELL_EQUIPPED },
  );

/** The ark's buttons that lie over something or reach past the top row's two lines, and how many there are. */
async function arkButtons(page: Page) {
  const { onTheButtons, ...found } = await page.evaluate(() => {
    const box = (el: Element) => el.getBoundingClientRect(),
      buttons = [...document.querySelectorAll('#ark-bar button')],
      others = [...document.querySelectorAll('#hud [data-keep-clear], #touch-pause, #toast')];
    return {
      onTheButtons:
        !document.querySelector('#ark-bar')!.matches('[data-keep-clear]') &&
        buttons.every((b) => b.matches('[data-keep-clear]')),
      count: buttons.length,
      pause: others.length > 2 && !!document.querySelector('#touch-pause'),
      lowest: Math.max(...buttons.map((b) => box(b).bottom)),
      covered: buttons.flatMap((b) =>
        [...others, ...buttons]
          .filter((o) => o !== b && window.overlapping(box(o), box(b)))
          .map((o) => `${b.id} and ${o.id || o.className.slice(0, 12)}`),
      ),
    };
  });
  expect(onTheButtons, 'the pointers at the edge keep clear of the buttons, not of the room between them').toBe(true);
  return found;
}

/** What a finger would hit now, here and there along where the top of this box was. */
const idsAlong = (page: Page, { x, y, width }: { x: number; y: number; width: number }) =>
  page.evaluate(
    ([x, y, width]) => [0.1, 0.5, 0.9].map((part) => document.elementFromPoint(x + width * part, y + 16)?.id),
    [x, y, width],
  );

/** As a mod might: the repair crate has a longer name. */
const renameRepairCrate = (page: Page, name: string) =>
  page.evaluate((name) => {
    const g = window.starMelee,
      help = g.setup!.help!;
    Object.assign(g.setup!, { help: { ...help, crate: { ...help.crate, name } } });
    g.render();
  }, name);

/** Is a name in the first player's box cut short? */
const nameIsCut = (page: Page) =>
  page.evaluate(() => {
    const el = document.querySelector('#hud .p0 .truncate')!;
    return el.scrollWidth > el.clientWidth;
  });

/** Ours are lost, which the flagship's shield can't put off. */
const loseOurShips = (page: Page) =>
  page.evaluate(() => {
    const w = window.starMelee.world!;
    for (const s of w.ships)
      if (!s.side) {
        s.invuln = 0;
        w.damageShip(s, 9999);
      }
  });

const endTheCountdown = (page: Page) =>
  page.evaluate(() => {
    window.starMelee.startsIn = 0;
  });

test("in a fight of the campaign the ark's buttons are at the top edge, beside the pause button and clear of the ships' boxes", async ({
  page,
}) => {
  await noPixels(page);
  await page.addInitScript(() => {
    Element.prototype.requestFullscreen = () => Promise.resolve();
  }); // (a window that fills the screen can't be given another size)
  await openGame(page);
  for (const duel of [false, true]) {
    await fightWithLongestNames(page, { duel });
    const at = `${duel ? 'duel' : 'three a side'} at 844x390`,
      shut = await arkButtons(page);
    expect({ ...shut, lowest: 0 }, at).toEqual({ count: 2, pause: true, lowest: 0, covered: [] });
    expect(shut.lowest, `${at}: in the top row`).toBeLessThan(55);
    const call = (await page.locator('#btn-ark').boundingBox())!;
    await page.getByRole('button', { name: 'Call the ark' }).tap();
    expect(await idsAlong(page, call), `${at}: a second tap calls nothing`).toEqual(['btn-ark', 'btn-ark', 'btn-ark']);
    const open = await arkButtons(page);
    expect({ ...open, lowest: 0 }, `${at}, asked`).toEqual({ count: 4, pause: true, lowest: 0, covered: [] });
    expect(open.lowest, `${at}: one row`).toBeLessThan(55);
    await page.getByRole('button', { name: 'Not now' }).tap();
  }
  await page.setViewportSize({ width: 568, height: 320 });
  // Short on a phone, whole for a screen reader and on a tablet. The pause button between them can still be tapped.
  await fightWithLongestNames(page);
  await page.evaluate(() => window.starMelee.campaign.retreat());
  await page.getByRole('button', { name: 'Call the ark' }).tap();
  const reserve = page.getByRole('button', { name: 'Reserve stays home' });
  expect(await reserve.innerText()).toBe('Reserve stays');
  expect((await arkButtons(page)).covered).toEqual([]);
  await page.setViewportSize({ width: 1024, height: 768 });
  expect(await reserve.innerText()).toBe('Reserve stays home');
  await page.setViewportSize({ width: 568, height: 320 });
  await renameRepairCrate(page, 'Emergency repair drones');
  expect((await arkButtons(page)).covered, 'a longer name from the config is cut').toEqual([]);
  expect(await nameIsCut(page), 'a long name makes room for the buttons').toBe(true);
  await page.locator('#touch-pause').tap();
  await expect(page.locator('#pause')).toBeVisible();
  await togglePause(page);
  await endTheCountdown(page);
  await loseOurShips(page);
  await tick(page, 600);
  expect(await page.evaluate(() => window.starMelee.overlay)).toBe('over');
  expect(await nameIsCut(page), 'but not once they are gone').toBe(false);
});

/** Listen, from before a finger lifts, for this button to have handled the next that does. */
async function listenForLift(page: Page, button: string) {
  // (The braces keep evaluate from waiting for the promise itself.)
  await page.evaluate((button) => {
    (window as { lifted?: Promise<void> }).lifted = new Promise((done) =>
      document.querySelector(button)!.addEventListener('pointerup', () => setTimeout(done, 0), { once: true }),
    );
  }, button);
  return () => page.evaluate(() => (window as { lifted?: Promise<void> }).lifted);
}

test('an ability button stays held until the last finger on it lifts', async ({ page }) => {
  await openGame(page);
  await startDuel(page);
  const fingers = await fingersOn(page),
    at = await middleOf(page.locator('#touch-primary'));
  const one = await fingers.down({ x: at.x - 15, y: at.y }),
    two = await fingers.down({ x: at.x + 15, y: at.y });
  await expect.poll(() => held(page)).toMatchObject({ primary: true });
  const lifted = await listenForLift(page, '#touch-primary');
  await two.lift();
  await lifted();
  expect(await held(page)).toMatchObject({ primary: true });
  await one.lift();
  await expect.poll(() => held(page)).toMatchObject({ primary: false });
});

/** A fight begins with a first ship whose second ability drains its energy for as long as it is held. */
const startWithADrainingSecondary = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee,
      ship = k.config.ships.find((s) => s.secondary?.type === 'channel')!;
    k.startMatch({ ships: [ship.id, k.config.ships[0].id], humans: [true, true], seed: 7 });
  });

/** The first ship has this much energy: 'primary' is just what its primary takes. A frame goes by. */
async function setEnergy(page: Page, pick: 'none' | 'primary' | 'full'): Promise<void> {
  await page.evaluate((pick) => {
    const s = window.starMelee.world!.ships[0];
    s.energy = { none: 0, primary: s.cfg.primary!.energyCost, full: s.cfg.energy.max }[pick];
  }, pick);
  await tick(page);
}

/** The first ship has energy for so many seconds of its draining secondary. A frame goes by. */
async function drainSecondaryTo(page: Page, seconds: number): Promise<void> {
  await page.evaluate((seconds) => {
    const s = window.starMelee.world!.ships[0],
      ab = s.cfg.secondary!;
    if (ab.type === 'channel') s.energy = ab.drainPerSecond * seconds;
  }, seconds);
  await tick(page);
}

test('an ability button is dimmed while there is not the energy for it', async ({ page }) => {
  await openGame(page);
  await startDuel(page, { humans: [true, true], frames: 0 });
  const primary = page.locator('#touch-primary'),
    secondary = page.locator('#touch-secondary');
  await setEnergy(page, 'full');
  await expect(primary).toHaveCSS('opacity', '1');
  await expect(secondary).toHaveCSS('opacity', '1');
  await setEnergy(page, 'primary'); // enough for the cheaper one only
  await expect(primary).toHaveCSS('opacity', '1');
  await expect(secondary).toHaveCSS('opacity', '0.35');
  await setEnergy(page, 'none');
  await expect(primary).toHaveCSS('opacity', '0.35');

  // Pressing it redraws the button: it stays dim. With the energy back it lights up.
  const fingers = await fingersOn(page);
  const thumb = await fingers.down('#touch-primary');
  await expect(primary).toHaveClass(/held/);
  await expect(primary).toHaveCSS('opacity', '0.35');
  await thumb.lift();
  await setEnergy(page, 'full');
  await expect(primary).toHaveCSS('opacity', '1');

  // One that drains as it is held isn't dimmed for running on its last drops, only once it has cut out.
  await startWithADrainingSecondary(page);
  await tick(page);
  await fingers.down('#touch-secondary');
  await expect.poll(() => held(page)).toMatchObject({ secondary: true });
  await drainSecondaryTo(page, 0.1);
  await expect(secondary).toHaveCSS('opacity', '1');
  await drainSecondaryTo(page, 0);
  await expect(secondary).toHaveCSS('opacity', '0.35');
});

/** A fight whose first ship has the second's ability with two modes, on a hull that does not show which it is in. */
const startWithHiddenModes = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee,
      { ships } = k.config;
    k.setRendering(false);
    k.startMatch({ ships: ['talon_interceptor', 'variable_kestrel'], humans: [true, false], seed: 5 });
    const [s] = k.world!.ships;
    s.cfg = { ...s.cfg, secondary: ships.find(({ id }) => id === 'variable_kestrel')!.secondary };
    k.hud.update();
  });

test('the button of an ability with two modes that the hull does not show says which one it is in', async ({
  page,
}) => {
  await openGame(page);
  await startWithHiddenModes(page);
  await expect(page.locator('#touch-secondary')).toHaveText('Fighter');
});

/** Move the camera so that ship `i` is drawn at this point of the screen, the other far from it. */
const showShipAt = (page: Page, x: number, y: number, i = 0) =>
  page.evaluate(
    ([x, y, i]) => {
      const k = window.starMelee,
        view = k.renderer.view,
        s = k.world!.ships[i],
        scale = innerHeight / view.h;
      Object.assign(k.world!.ships[1 - i], { x: s.x + k.world!.arena.width / 2, y: s.y });
      Object.assign(view, { x: s.x - (x - innerWidth / 2) / scale, y: s.y + (y - innerHeight / 2) / scale });
      k.tick(0); // drawn there, with no time passing
    },
    [x, y, i],
  );

/** Where the resting stick belongs: it may have moved already, as your ship starts there. */
const restingPlace = (rest: Locator) =>
  rest.evaluate((el: HTMLElement) => {
    const area = el.offsetParent!.getBoundingClientRect();
    return { x: area.left + el.offsetLeft + el.offsetWidth / 2, y: area.top + el.offsetTop + el.offsetHeight / 2 };
  });

/** Put something that says others keep clear of it, such as the ping, over the upper half of this box. */
const putInTheWay = (page: Page, box: { x: number; y: number; width: number; height: number }) =>
  page.evaluate(({ x, y, width, height }) => {
    const ping = Object.assign(document.createElement('div'), { id: 'in-the-way' });
    ping.dataset.keepClear = '';
    Object.assign(ping.style, {
      position: 'fixed',
      left: `${x}px`,
      top: `${y}px`,
      width: `${width}px`,
      height: `${height / 2}px`,
    });
    document.body.append(ping);
    window.starMelee.hud.update();
  }, box);

/** From here on, note how see-through the resting stick is as it first appears anew, and give that once asked. */
async function noteFirstOpacity(page: Page) {
  await page.evaluate(() => {
    new MutationObserver(() => {
      const el = document.querySelector('#touch-rest');
      if (el) (window as unknown as { __first: string }).__first ??= getComputedStyle(el).opacity;
    }).observe(document.querySelector('#touch-stick')!, { childList: true });
  });
  return () => page.evaluate(() => (window as unknown as { __first: string }).__first);
}

const cloak = (page: Page, i: number) =>
  page.evaluate((i) => {
    window.starMelee.world!.ships[i].cloak = 5;
    window.starMelee.hud.update();
  }, i);

test('the resting stick moves from under a ship, and once it has been used hides there instead', async ({ page }) => {
  await noPixels(page);
  await openGame(page);
  await startDuel(page, { humans: [true, true], frames: 0 });
  await frames(page, 1); // drawn once, for the ships' views
  const rest = page.locator('#touch-rest');
  const at = await restingPlace(rest);
  // Before a thumb has been on the stick, the hint moves out from under your own ship.
  await showShipAt(page, at.x, at.y);
  await expect(rest).toHaveCSS('opacity', '0.6');
  const moved = (await rest.boundingBox())!;
  expect(moved.y + moved.height).toBeLessThan(at.y);
  await showShipAt(page, at.x, at.y - 10); // a ship that drifts doesn't push it along
  expect((await rest.boundingBox())!.y).toBe(moved.y);
  // Nor does it lie over what says that others keep clear of it.
  await putInTheWay(page, moved);
  const aside = (await rest.boundingBox())!;
  expect(aside.x >= moved.x + moved.width || aside.y >= moved.y + moved.height / 2).toBe(true);
  await page.evaluate(() => document.getElementById('in-the-way')!.remove());
  const fingers = await fingersOn(page);
  const first = await fingers.down(at);
  await expect(rest).toHaveCount(0);
  await first.lift();
  // From then on it is hidden there instead.
  await expect(rest).toHaveCSS('opacity', '0');
  // As the thumb lifts, the new ring is hidden from the start.
  const second = await fingers.down(at);
  await expect(rest).toHaveCount(0);
  const firstOpacity = await noteFirstOpacity(page);
  await second.lift();
  await expect(rest).toHaveCount(1);
  expect(await firstOpacity()).toBe('0');

  await cloak(page, 0); // your own, so nothing is given away
  await expect(rest).toHaveCSS('opacity', '0');
  await showShipAt(page, at.x + 250, 60);
  await expect(rest).toHaveCSS('opacity', '0.6');

  // The other ship hides it too, unless it is cloaked: the other player's at this screen as much as the computer's.
  await showShipAt(page, at.x, at.y, 1);
  await expect(rest).toHaveCSS('opacity', '0');
  await cloak(page, 1);
  await expect(rest).toHaveCSS('opacity', '0.6');
});

/** A melee of two teams of six is on, the first of them led by the ship with the longest name. */
const meleeWithLongestName = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee,
      ids = k.config.ships.map((s) => s.id);
    const longest = [...k.config.ships].sort((a, b) => b.name.length - a.name.length)[0].id;
    k.setRendering(false);
    k.setMode('melee');
    while (k.seating.crowd.length > 2) k.seating.removeSeat(2);
    k.seating.crowd[0].team = [longest, ...ids.slice(0, 5)];
    k.seating.crowd[1].team = ids.slice(6, 12);
    k.startMatch({ seed: 1 });
    k.tick(1 / 60);
  });

/** As a mod might: every ship in the fight has a name of this length or more. */
const giveLongNames = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee;
    for (const s of k.world!.ships) s.cfg = { ...s.cfg, name: `The Long-Named Battlecruiser ${'x'.repeat(50)}` };
    k.render();
  });

test("on a phone the fight's panels are small", async ({ page }) => {
  await openGame(page);
  await meleeWithLongestName(page);
  for (const i of [0, 1]) {
    const box = (await page.locator(`#hud .p${i}`).boundingBox())!;
    expect(box.width).toBeLessThanOrEqual(185);
    expect(box.height).toBeLessThanOrEqual(45);
  }
  await expect(page.locator('#hud .energy .label').first()).toBeHidden();

  // A name from the config editor can be any length: it wraps short of the pause button.
  await page.setViewportSize({ width: 568, height: 320 });
  await giveLongNames(page);
  const pause = (await page.locator('#touch-pause').boundingBox())!;
  for (const [i, sel] of ['#hud .p0', '#hud .p1'].entries()) {
    const panel = page.locator(sel),
      { x, width } = (await panel.boundingBox())!;
    expect((await spill(panel)).across, sel).toBeLessThanOrEqual(0);
    if (i === 0) expect(x + width).toBeLessThanOrEqual(pause.x);
    else expect(x).toBeGreaterThanOrEqual(pause.x + pause.width);
  }

  // A tablet has the room for the full panels.
  await page.setViewportSize({ width: 1024, height: 768 });
  expect((await page.locator('#hud .p0').boundingBox())!.width).toBe(260);
  await expect(page.locator('#hud .energy .label').first()).toBeVisible();
  // By touch the names are on the fire buttons; for a keyboard they are on the panel, but not on a phone's.
  await expect(page.locator('#hud .ability')).toHaveCount(0);
  await setTouchUi(page, false);
  await expect(page.locator('#hud .ability').first()).toBeVisible();
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(page.locator('#hud .ability').first()).toBeHidden();
});

test('a phone held upright is asked to turn sideways over the dialog about an import too', async ({ page }) => {
  await openGame(page, { tweaks: { 'config/teams.json': { budgetStep: 7 } } });
  await toEditor(page);
  const text = JSON.stringify(exportTweaks({ 'config/teams.json': { budgetStep: 8 } }));
  await page.setInputFiles('#tweaks .import-file', {
    name: 'theirs.json',
    mimeType: 'application/json',
    buffer: Buffer.from(text),
  });
  const dialog = page.getByRole('dialog', { name: '1 conflict in this import' });
  await expect(dialog).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('#rotate-note')).toBeVisible();
  await expect(dialog).toBeHidden();
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(dialog).toBeVisible();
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

test("by touch the menus show no keys, and a tapped ship's stat card closes with another tap", async ({ page }) => {
  await openGame(page);
  const menu = page.locator('#menu');
  await expect(menu).toBeVisible();
  await expect(menu).not.toContainText('(Enter)');
  await expect(menu).not.toContainText('Esc pauses');

  const p1 = page.locator('#players .player').first();
  const id = await page.evaluate(() => window.starMelee.config.ships[2].id);
  await p1.locator(`.ships li[data-id="${id}"]`).tap();
  expect(await pickedShip(page)).toBe(id); // the tap still picks it
  const tip = page.locator('#ship-tip');
  await expect(tip).toBeVisible();
  await tip.tap(); // closes, and doesn't pick whatever is under the card
  await expect(tip).toHaveCount(0);
  expect(await pickedShip(page)).toBe(id);

  await p1.locator(`.ships li[data-id="${id}"]`).tap();
  await expect(tip).toBeVisible();
  await page.locator('#players .player').nth(1).getByRole('button', { name: 'Computer' }).tap(); // anywhere else closes it too
  await expect(tip).toHaveCount(0);
});

/** As Safari tells of a finger that comes down on it. (Made by hand, as Chromium gives a click to what the finger was on.) */
const touchDown = (on: Locator) =>
  on.dispatchEvent('pointerdown', { pointerType: 'touch', isPrimary: true, bubbles: true });

test('a tap on a stat card only closes it, also when Safari gives the click to the tab that shows beside the card', async ({
  page,
}) => {
  await openGame(page);
  await page.locator('#players .ships li').nth(2).tap();
  const tip = page.locator('#ship-tip'),
    mode = () => page.evaluate(() => window.starMelee.mode);
  await expect(tip).toBeVisible();
  const before = await mode();
  await touchDown(tip);
  await page.getByRole('button', { name: 'Gauntlet' }).dispatchEvent('click');
  await expect(tip).toHaveCount(0);
  expect(await mode()).toBe(before);
});

/** Is the mouse press that a tap ends in refused to this box, which would take the focus by it? */
const refusesPress = (box: Locator) =>
  box.evaluate((box) => !box.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })));

test('nor does the search box beside a stat card take the focus from a tap on the card', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 }); // (a tablet: phones have no such box)
  await openGame(page);
  await page.locator('#players .ships li').nth(2).tap();
  const tip = page.locator('#ship-tip');
  await expect(tip).toBeVisible();
  await touchDown(tip);
  expect(await refusesPress(page.locator('.find').first())).toBe(true);
});

test('a finger on a tab still presses it when another lands on an open stat card', async ({ page }) => {
  await openGame(page);
  await page.locator('#players .ships li').nth(2).tap();
  await expect(page.locator('#ship-tip')).toBeVisible();
  const fingers = await fingersOn(page);
  const onTab = await fingers.down('#mode-tabs button:has-text("Gauntlet")');
  await fingers.down('#ship-tip');
  await onTab.lift();
  await expect.poll(() => page.evaluate(() => window.starMelee.mode)).toBe('gauntlet');
});

test('a mouse or trackpad on a touch screen picks a ship from under its own stat card', async ({ page }) => {
  await page.setViewportSize({ width: 893, height: 533 }); // narrow enough that the card lies over the list
  await openGame(page);
  const card = page.locator('.ships').first().locator('.ship-card').nth(1),
    tip = page.locator('#ship-tip');
  const id = (await card.getAttribute('data-id'))!;
  await pickRandom(page);
  const b = (await card.boundingBox())!,
    x = b.x + 10,
    y = b.y + b.height / 2;
  await page.mouse.move(x, y);
  await expect(tip).toHaveCSS('pointer-events', 'none');
  await expect(tip).not.toContainText('Tap to close');
  expect(isInside({ x, y }, (await tip.boundingBox())!), 'the card is over the pointer').toBe(true);
  await page.mouse.down();
  await page.mouse.up();
  expect(await pickedShip(page)).toBe(id);

  // A finger on a card the mouse opened closes it, and picks nothing from under it.
  await pickRandom(page);
  await expect(tip).toBeVisible();
  await page.touchscreen.tap(x, y);
  await expect(tip).toHaveCount(0);
  expect(await pickedShip(page)).toBe('random');

  // A finger on the ship the mouse is showing picks it and keeps its card, now one that a tap closes.
  const right = b.x + b.width - 10; // (beyond the card)
  await page.mouse.move(right, y);
  await expect(tip).toBeVisible();
  await page.touchscreen.tap(right, y);
  await expect(tip).toContainText('Tap to close');
  expect(await pickedShip(page)).toBe(id);

  // The mouse counts again as soon as it moves: the card goes from under it, and its click picks.
  await pickRandom(page);
  await page.mouse.move(x, y, { steps: 5 });
  await expect(tip).toHaveCSS('pointer-events', 'none');
  await page.mouse.down();
  await page.mouse.up();
  expect(await pickedShip(page)).toBe(id);

  // Nor does the box under such a card take the focus (which would open the keyboard).
  const find = page.locator('.find').first(),
    f = (await find.boundingBox())!;
  await page.mouse.move(b.x + 10, y - 2, { steps: 2 });
  await expect(tip).toBeVisible();
  const fx = f.x + 10,
    fy = f.y + f.height / 2;
  expect(isInside({ x: fx, y: fy }, (await tip.boundingBox())!), 'the card is over the box').toBe(true);
  await page.touchscreen.tap(fx, fy);
  await expect(tip).toHaveCount(0);
  await expect(find).not.toBeFocused();
});

test("a stylus taps a ship's stat card open and shut as a finger does, and hovers as a mouse does", async ({
  page,
}) => {
  // Narrow enough that the card lies over the list, and tall enough that no pick scrolls it, whatever the fonts.
  await page.setViewportSize({ width: 893, height: 800 });
  await openGame(page);
  const cards = page.locator('.ships').first().locator('.ship-card'),
    tip = page.locator('#ship-tip');
  const id = (await cards.nth(1).getAttribute('data-id'))!;
  await pickRandom(page);
  const b = (await cards.nth(1).boundingBox())!,
    other = (await cards.nth(0).boundingBox())!;
  const pen = await penOn(page);
  /** On the ship's own row, under its card, and a little beside that. */
  const onShip = { x: b.x + 10, y: b.y + b.height / 2 },
    besideIt = { x: onShip.x + 1, y: onShip.y },
    furtherOn = { x: onShip.x + 2, y: onShip.y };
  // (beyond the card; another ship's row)
  const right = b.x + b.width - 10,
    onOtherRow = other.y + other.height - 4;

  // A tap picks the ship and opens its card; a tap on the card only closes it.
  await pen.tap(onShip);
  await expect(tip).toContainText('Tap to close');
  expect(await pickedShip(page)).toBe(id);
  await pickRandom(page);
  await pen.tap(onShip);
  await expect(tip).toHaveCount(0);
  expect(await pickedShip(page)).toBe('random');
  await pen.hover(furtherOn); // (a stylus lifting off is still over the ship)
  await expect(tip).toHaveCount(0);
  await pen.hover({ x: -1, y: -1 }); // off the page and back onto the ship: its card shows again
  await pen.hover(furtherOn);
  await expect(tip).toBeVisible();
  await pen.hover({ x: right, y: onOtherRow });

  // Hovering opens a card on the way to a tap: on the ship's own row, under that card, one tap still picks it.
  await pen.hover(besideIt);
  await expect(tip).toBeVisible();
  await expect(tip).not.toContainText('Tap to close');
  await pen.tap(besideIt);
  await expect(tip).toContainText('Tap to close');
  expect(await pickedShip(page)).toBe(id);
  await pen.tap(besideIt);
  await expect(tip).toHaveCount(0);

  // Anywhere else on a card opened by hovering, a tap only closes it.
  await pen.hover({ x: right, y: onOtherRow });
  await pen.hover(furtherOn);
  await expect(tip).toBeVisible();
  await pen.tap({ x: onShip.x, y: onOtherRow });
  await expect(tip).toHaveCount(0);
  expect(await pickedShip(page)).toBe(id);
  await pickRandom(page);

  // After a tap it still hovers, and coming down on a tapped card doesn't close it before the tap does.
  await pen.tap({ x: right, y: onShip.y });
  await expect(tip).toContainText('Tap to close');
  await pickRandom(page);
  await pen.hover(onShip);
  await pen.hover(besideIt);
  await expect(tip).toContainText('Tap to close');
  await pen.tap(besideIt);
  await expect(tip).toHaveCount(0);
  expect(await pickedShip(page)).toBe('random');
  await pen.hover({ x: right, y: onOtherRow });
  await pen.hover({ x: right, y: onShip.y });
  await expect(tip).toBeVisible();
  await expect(tip).not.toContainText('Tap to close');
});

/** Count from here on how often a pause is asked for, and note what is clicked. Gives both once asked. */
async function countToggles(page: Page) {
  await page.evaluate(() => {
    const k = window.starMelee,
      w = window as unknown as { __toggles: number; __clicks: string[] };
    w.__toggles = 0;
    w.__clicks = [];
    const toggle = k.togglePause;
    k.togglePause = () => {
      w.__toggles++;
      toggle.call(k);
    };
    document.addEventListener('click', (e) => w.__clicks.push((e.target as Element).id), true);
  });
  return () =>
    page.evaluate(() => {
      const w = window as unknown as { __toggles: number; __clicks: string[] };
      return { toggles: w.__toggles, clicks: w.__clicks };
    });
}

/**
 * As online, where the fight goes on until both sides have paused: from here on, asking for a pause is counted, and nothing more.
 * Gives what undoes this.
 */
async function onlyCountToggles(page: Page) {
  await page.evaluate(() => {
    const k = window.starMelee,
      w = window as unknown as { __toggles: number; __toggle: () => void };
    w.__toggle = k.togglePause;
    k.togglePause = () => {
      w.__toggles++;
    };
  });
  return () =>
    page.evaluate(() => {
      window.starMelee.togglePause = (window as unknown as { __toggle: () => void }).__toggle;
    });
}

test('the pause button works while a thumb is on the stick or a button, and a tap on its own pauses once', async ({
  page,
}) => {
  await openGame(page);
  await startDuel(page);
  const seen = await countToggles(page);
  const fingers = await fingersOn(page);
  const state = () => gameState(page);

  for (const sel of ['#touch-stick', '#touch-primary']) {
    const thumb = await fingers.down(sel);
    await fingers.tap('#touch-pause'); // this finger lifts; the thumb stays
    await expect.poll(state, sel).toBe('paused');
    await thumb.lift();
    await togglePause(page);
    await expect(page.locator('#touch-pause')).toBeVisible();
  }

  // A finger that slides off the button before lifting has changed its mind.
  const pause = await middleOf(page.locator('#touch-pause'));
  const finger = await fingers.down(pause);
  await finger.moveTo({ x: pause.x, y: pause.y + 120 });
  await finger.lift();
  expect(await state()).toBe('playing');

  // One tap: paused once, and no click follows it onto the pause screen.
  const before = await seen();
  await page.locator('#touch-pause').tap();
  await expect.poll(state).toBe('paused');
  await page.waitForTimeout(400); // lint-ok sleep: a click after a tap comes within 300 ms
  expect(await state()).toBe('paused');
  expect(await seen()).toEqual({ toggles: before.toggles + 1, clicks: before.clicks });

  // Online the button stays up until both sides pause: no click may follow the tap there either, asking again.
  await togglePause(page);
  const toggleAgain = await onlyCountToggles(page);
  const asked = (await seen()).toggles;
  await page.locator('#touch-pause').tap();
  await expect.poll(async () => (await seen()).toggles).toBe(asked + 1);
  await page.waitForTimeout(400); // lint-ok sleep: as above
  expect(await seen()).toEqual({ toggles: asked + 1, clicks: before.clicks });
  await toggleAgain();
  await togglePause(page);

  // A click with no touch (a screen reader, a mouse) pauses too.
  await togglePause(page);
  await page.locator('#touch-pause').evaluate((el: HTMLElement) => el.click());
  expect(await state()).toBe('paused');
});

test('Resume and Quit can be tapped while a thumb still rests where the stick was, and a tap on its own counts once', async ({
  page,
}) => {
  await openGame(page);
  await stopDrawing(page);
  await startDuel(page, { frames: 0 });
  const seen = await countToggles(page);
  await tick(page);
  const fingers = await fingersOn(page);
  const state = () => gameState(page);
  const toggles = async () => (await seen()).toggles;
  const stick = await middleOf(page.locator('#touch-stick'));
  /** A thumb comes down where the stick is, and a second finger pauses: the thumb stays, and `sel` is on the pause screen. */
  const pauseUnderThumb = async (sel: string) => {
    const thumb = await fingers.down(stick);
    await fingers.tap('#touch-pause');
    await expect.poll(state).toBe('paused');
    return { thumb, button: await middleOf(page.locator(sel)) };
  };

  // A second finger that drags away, even back onto the button, is no tap.
  const { thumb, button: resume } = await pauseUnderThumb('#btn-resume');
  const dragging = await fingers.down(resume);
  await dragging.moveTo({ x: resume.x + 30, y: resume.y });
  await dragging.moveTo(resume);
  await dragging.lift();
  expect(await state()).toBe('paused');
  await thumb.lift();

  // The thumb may lift first: the browser sends no click for this finger even then.
  const first = await fingers.down(stick);
  const second = await fingers.down(resume);
  await first.lift();
  await second.lift();
  await expect.poll(state).toBe('playing');
  await togglePause(page);

  // Nor when another finger lands and lifts while this one is on the button: the browser drops its own tap then.
  const onButton = await fingers.down(resume);
  await fingers.tap(stick);
  await onButton.lift();
  await expect.poll(state).toBe('playing');
  await togglePause(page);

  const before = await toggles();
  const resting = await fingers.down(stick);
  await fingers.tap(resume);
  await expect.poll(state).toBe('playing');
  expect(await toggles()).toBe(before + 1);
  await resting.lift();

  const { thumb: under, button: quit } = await pauseUnderThumb('#btn-quit');
  await fingers.tap(quit);
  await expect.poll(state).toBe('menu');
  await under.lift();

  // With no other finger down it is the browser's click, once.
  await startDuel(page, { frames: 0 });
  await togglePause(page);
  const alone = await toggles();
  await page.locator('#btn-resume').tap();
  await expect.poll(state).toBe('playing');
  await page.waitForTimeout(400); // lint-ok sleep: a click after a tap comes within 300 ms
  expect(await toggles()).toBe(alone + 1);
});

/** Count the clicks from here on, and give their number once asked. */
async function countClicks(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __presses: number };
    w.__presses = 0;
    document.addEventListener('click', () => w.__presses++, true);
  });
  return () => page.evaluate(() => (window as unknown as { __presses: number }).__presses);
}

test('two fingers on one button are one press', async ({ page }) => {
  await openGame(page);
  await stopDrawing(page);
  await page.evaluate(() => window.starMelee.pickSides('free'));
  const button = page.locator('#players .player').first().getByTitle('Bigger budget');
  await button.scrollIntoViewIfNeeded();
  const presses = await countClicks(page);
  const at = await middleOf(button);
  const fingers = await fingersOn(page);
  // The second lifts first: the browser would have sent no click of its own for either.
  const one = await fingers.down({ x: at.x - 4, y: at.y }),
    two = await fingers.down({ x: at.x + 4, y: at.y });
  await two.lift();
  await one.lift();
  await page.waitForTimeout(400); // lint-ok sleep: as above
  expect(await presses()).toBe(1);
});

/** The first player picks the last ship of the list: its id. */
const pickTheLastShip = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee;
    const id = k.config.ships.at(-1)!.id;
    k.choose(0, id);
    return id;
  });

/** Where the first list of ships starts and ends, and where this ship's card in it does. */
const listAndCardEdges = (page: Page, ship: string) =>
  page
    .locator('#players .ships')
    .first()
    .evaluate((el, id) => {
      const box = (e: Element) => {
        const r = e.getBoundingClientRect();
        return { top: r.top, bottom: r.bottom };
      };
      return { list: box(el), card: box(el.querySelector(`li[data-id="${id}"]`)!) };
    }, ship);

test('the menu opens at its top, and picking a ship scrolls only the list', async ({ page }) => {
  await openGame(page);
  const menu = page.locator('#menu');
  const top = () => menu.evaluate((el) => el.scrollTop);
  expect(await top()).toBe(0);
  const last = await pickTheLastShip(page);
  expect(await top()).toBe(0);
  const { card, list } = await listAndCardEdges(page, last);
  expect(card.top).toBeGreaterThanOrEqual(list.top - 1);
  expect(card.bottom).toBeLessThanOrEqual(list.bottom + 1);
});

/** The first ship cannot be hurt. */
const shieldFromHarm = (page: Page) =>
  page.evaluate(() => {
    window.starMelee.world!.ships[0].invuln = 99;
  });

test('a stat card opened between two fights closes when the next one starts, not before', async ({ page }) => {
  await openGame(page);
  await page.evaluate(() => window.starMelee.setMode('gauntlet'));
  await startMatch(page, { seed: 1 });
  await shieldFromHarm(page);
  await destroy(page, 1, { frames: 230 });
  await page.evaluate(() => window.starMelee.gauntlet.choose(0)); // (then the ways on are up, with their ships)
  const next = page.locator('#gauntlet-between [data-tip-ship]').first(),
    tip = page.locator('#ship-tip');
  await next.tap();
  await expect(tip).toBeVisible();
  await tick(page, 90);
  await expect(tip).toBeVisible();
  await page.evaluate(() => window.starMelee.gauntlet.choose(0));
  await tick(page, 2);
  expect(await gameState(page)).toBe('playing');
  await expect(tip).toHaveCount(0);
});

/** Back on the menu, and to a melee between two teams, of one ship and of six. */
const pickUnevenTeams = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee,
      ids = k.config.ships.map((s) => s.id);
    k.showMenu();
    k.setMode('melee');
    k.seating.setSides('teams');
    while (k.seating.crowd.length > 2) k.seating.removeSeat(2);
    k.seating.fleets[0].team = ids.slice(0, 1);
    k.seating.fleets[1].team = ids.slice(1, 7);
  });

test("on a phone the running score stands beside the result, not over the buttons' room", async ({ page }) => {
  await openGame(page);
  await startDuel(page, { seed: 1, frames: 0 });
  await destroy(page, 1);
  const height = async (sel: string) => (await middleOf(page.locator(sel))).y;
  expect(Math.abs((await height('#tally')) - (await height('#over p:has-text("crew left")')))).toBeLessThan(4);

  // After a melee between two teams, whose lists take more room, Rematch is still in view on a small phone.
  await page.setViewportSize({ width: 667, height: 311 });
  await pickUnevenTeams(page);
  await startMatch(page, { seed: 1 });
  await destroy(page, 0);
  await expect(page.locator('#btn-rematch')).toBeInViewport({ ratio: 1 });
});

test('on a phone the link to the pilot arena is in the bar, beside the buttons, with who leads', async ({ page }) => {
  await openGame(page);
  const link = page.locator('#arena-link');
  for (const [width, height] of [
    [932, 430],
    [844, 390],
    [667, 331],
    [568, 320],
  ]) {
    await page.setViewportSize({ width, height });
    await expect(link).toHaveText(/^AI pilot arena .+ leads/);
    const [a, fight, bar] = await Promise.all(
        [link, page.locator('#btn-fight'), page.locator('#menu-bar')].map(async (l) => (await l.boundingBox())!),
      ),
      at = `${width}x${height}`;
    expect(a.x, at).toBeGreaterThan(0);
    expect(a.x + a.width, at).toBeLessThan(fight.x);
    expect([a.y >= bar.y, a.y + a.height <= bar.y + bar.height, bar.height < 60], at).toEqual([true, true, true]);
  }
});

/** Empty the first list's filter, and pick the first ship. */
const pickTheFirstShipAgain = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee;
    k.setFilter(0, '');
    k.choose(0, k.config.ships[0].id);
  });

test("a phone has no room for the filter box and sort, but a tablet's keyboard does not take the box from under it", async ({
  page,
}) => {
  await openGame(page);
  const box = page.locator('.find').first();
  await expect(page.locator('.ships').first()).toBeVisible();
  await expect(page.locator('.find-row:visible')).toHaveCount(0);
  for (const [width, height, low] of [
    [1180, 820, 420],
    [893, 533, 300],
  ]) {
    await page.setViewportSize({ width, height });
    await expect(page.locator('.find-row:visible')).toHaveCount(2);
    await box.focus();
    await page.setViewportSize({ width, height: low }); // the keyboard opens, where that makes the page smaller
    await expect(box).toBeVisible();
    await box.pressSequentially('r');
    // A press takes the focus from the box before it lands, and nothing may move under the finger.
    const second = page.locator('.ships').first().locator('.ship-card').nth(1);
    const id = await second.getAttribute('data-id');
    await second.click();
    expect(await pickedShip(page), `${width} px wide`).toBe(id);
    await pickTheFirstShipAgain(page);
  }
});

/** On the melee's tab, with the first side's budget as low as it goes. */
const meleeWithTheSmallestTeam = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee;
    k.setMode('melee');
    for (let i = 0; i < 40; i++) k.seating.stepBudget(0, -1);
  });

test('on a phone the lists fill the height however little is in them', async ({ page }) => {
  await page.setViewportSize({ width: 932, height: 430 });
  await openGame(page);
  await meleeWithTheSmallestTeam(page);
  const bottom = async (sel: string) => {
    const b = (await page.locator(sel).first().boundingBox())!;
    return b.y + b.height;
  };
  expect((await page.locator('#menu-bar').boundingBox())!.y - (await bottom('#players'))).toBeLessThan(10);
  expect((await bottom('#players')) - (await bottom('#players .team-list'))).toBeLessThan(10);

  // A tap on a ship shows its stats, and one on its Keep button keeps it, without the stats over it.
  const ship = page.locator('.team-list li').first(),
    keep = ship.locator('.keep');
  await keep.tap();
  await expect(keep).toHaveText('Kept');
  await expect(page.locator('#ship-tip')).toHaveCount(0);
  await ship.tap({ position: { x: 20, y: 10 } });
  await expect(page.locator('#ship-tip')).toBeVisible();
  await page.locator('#ship-tip').tap(); // (closes them)
  await expect(page.locator('#ship-tip')).toHaveCount(0);
  await expect(keep).toHaveText('Kept');
  // Beside another finger too, for which browsers send no click.
  const onKeep = await middleOf(keep);
  const fingers = await fingersOn(page);
  const resting = await fingers.down({ x: 400, y: 5 }),
    pressing = await fingers.down(onKeep);
  await resting.lift();
  await pressing.lift();
  await expect(keep).toHaveText('Keep');
});

/** The narrowest phone, on a free for all with every seat taken, so that the columns are at their narrowest. The first two seats, a player and a computer, have one of every ship: how many. */
async function everyShipInAFullMelee(page: Page) {
  await page.setViewportSize({ width: 667, height: 311 });
  await openGame(page);
  return page.evaluate(() => {
    const g = window.starMelee;
    g.setMode('melee');
    for (let i = 0; i < 4; i++) g.seating.addSeat('computer');
    for (const pick of g.picks.slice(0, 2)) pick.team = g.config.ships.map((s) => s.id);
    g.render();
    return g.config.ships.length;
  });
}

/** The words of these names that are broken in two. */
const brokenWords = (names: Locator) =>
  names.evaluateAll((all) =>
    all.flatMap((el) => {
      el.style.letterSpacing = '0.2px'; // (another browser may draw the letters a little wider)
      const text = el.firstChild!,
        range = document.createRange();
      return [...text.textContent!.matchAll(/\S+/g)]
        .filter((word) => {
          range.setStart(text, word.index);
          range.setEnd(text, word.index + word[0].length);
          return range.getClientRects().length > 1;
        })
        .map(String);
    }),
  );

for (const [i, whose] of ['your card, beside its Keep button', "a computer's card"].entries())
  test(`on the narrowest phone no word of a ship's name is broken in two on ${whose}`, async ({ page }) => {
    const ships = await everyShipInAFullMelee(page),
      names = page.locator(`.player[data-player="${i}"] .team-list .name`);
    await expect(names).toHaveCount(ships);
    expect(await brokenWords(names)).toEqual([]);
  });

test('on a phone with a keyboard the menu fits too, and picking by key keeps the card clear of the buttons', async ({
  page,
}) => {
  await openGame(page);
  await page.setViewportSize({ width: 640, height: 360 });
  // Until a key shows that there is a keyboard, player 2 can't be human. (Clicks, as the first tap would go full screen.)
  const human = (i: number) => page.locator(`.player[data-player="${i}"]`).getByRole('button', { name: 'Human' });
  await expect(human(0)).toHaveAttribute('aria-pressed', 'true');
  await expect(human(1)).toHaveCount(0);
  await page.keyboard.press('KeyS');
  await human(1).click();
  await expect(human(0)).toHaveAttribute('aria-pressed', 'true');
  await expect(human(1)).toHaveAttribute('aria-pressed', 'true');
  await tick(page);
  expect((await spill(page.locator('#menu'))).across, 'scrolls sideways').toBe(0);
  const box = async (sel: string) => (await page.locator(sel).first().boundingBox())!;
  await page.setViewportSize({ width: 568, height: 320 });
  await page.evaluate(() => window.starMelee.setMode('melee'));
  expect((await box('#players .team-list')).height, 'the team list').toBeGreaterThan(60);
  await page.setViewportSize({ width: 844, height: 260 });
  await page.evaluate(() => window.starMelee.setMode('duel'));
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press('KeyS');
    await tick(page);
    const card = await box('#players .ships .sel');
    expect(card.y + card.height).toBeLessThanOrEqual((await box('#menu-bar')).y + 1);
  }
});

test('the invisible READY tag lets taps through', async ({ page }) => {
  await openGame(page);
  await goOnline(page);
  await expect(page.locator('#players .ready-tag').first()).toHaveCSS('pointer-events', 'none');
});

/** Scroll something all the way down, or back up. */
const scrollToEnd = (what: Locator, down: boolean) =>
  what.evaluate((el, down) => {
    el.scrollTop = down ? el.scrollHeight : 0;
  }, down);

test('on a phone too short for the menu, Fight! stays in view as it scrolls', async ({ page }) => {
  await page.setViewportSize({ width: 568, height: 232 });
  await openGame(page);
  for (const down of [false, true]) {
    await scrollToEnd(page.locator('#players-room'), down);
    await expect(page.locator('#btn-fight')).toBeInViewport({ ratio: 1 });
  }
});

/** Scroll all the way down, and say how far that is. */
const scrollToBottom = (what: Locator) =>
  what.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
    return el.scrollTop;
  });

/** A melee against the computer, with two computers more. */
const seatTwoComputers = (page: Page) =>
  page.evaluate(() => {
    const g = window.starMelee;
    g.setMode('melee');
    g.seating.setSides('pve');
    for (let i = 0; i < 2; i++) g.seating.addSeat('computer');
    g.render();
  });

/** How far the menu's buttons are below the columns of the players. */
const gapAboveTheMenuButtons = (page: Page) =>
  page.evaluate(() => {
    const at = (sel: string) => document.querySelector(sel)!.getBoundingClientRect();
    return at('#menu-bar').top - at('#players-room').bottom;
  });

test("on a phone too low for a large team online, the columns scroll above the menu's buttons, not behind them", async ({
  page,
}) => {
  await page.setViewportSize({ width: 667, height: 280 });
  await openGame(page);
  await goOnline(page);
  await seatTwoComputers(page);
  expect(await scrollToBottom(page.locator('#players-room')), 'they scroll').toBeGreaterThan(20);
  expect(await gapAboveTheMenuButtons(page)).toBeGreaterThanOrEqual(0);
  expect((await spill(page.locator('#menu'))).down).toBe(0);
});

test("on a phone the menu's buttons stand on the stars, without a bar behind them", async ({ page }) => {
  await openGame(page);
  await expect(page.locator('#menu-bar')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
});

test('on a phone nothing cuts off the glow of a player who is ready', async ({ page }) => {
  await page.setViewportSize({ width: 667, height: 311 });
  await openGame(page);
  await goOnline(page);
  await page.evaluate(() => window.starMelee.setMode('duel'));
  await expect(page.locator('#players-room')).toHaveCSS('overflow-y', 'visible');
});

test('the way to the config editor is on a tablet for everyone, on a phone only for who has tweaks', async ({
  page,
}) => {
  await openGame(page);
  await page.evaluate(() => window.starMelee.openSidePage('settings')); // (not by a tap, which makes the page full screen, with a size of its own)
  await expect(page.locator('#settings')).toBeVisible();
  await expect(page.locator('#btn-tweaks')).toBeHidden();
  await page.setViewportSize({ width: 1024, height: 768 });
  await expect(page.locator('#btn-tweaks')).toBeVisible();
});

test('on a phone, who has tweaks can change them in the editor', async ({ page }) => {
  await openGame(page, { tweaks: { 'config/game.json': { arena: { width: 4700 } } } });
  await toEditor(page);
  await expect(page.locator('#tweaks')).toBeVisible();
  // Typing in it, on the screen's own keyboard, does not say that there is a real one.
  await page.locator('#tweaks .cm-content').tap();
  await page.keyboard.type(' ');
  await expect(page.locator('#tweaks .files button.draft')).toHaveCount(1);
  expect(await page.evaluate(() => [window.starMelee.touchOnly, document.documentElement.dataset.pointer])).toEqual([
    true,
    'touch',
  ]);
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

/**
 * Before `openGame`: a phone that has a share sheet and can hold its screen lit, neither of which the test browser has. Either refuses
 * while `refuse` says so.
 */
async function fakeShareAndWakeLock(page: Page) {
  type Phone = Window & { shared?: ShareData[]; lit?: number; refuse?: string; lock?: { released: boolean } };
  await page.addInitScript(() => {
    const w = window as Window & { shared?: ShareData[]; lit?: number; refuse?: string; lock?: { released: boolean } };
    w.shared = [];
    w.lit = 0;
    Object.defineProperty(navigator, 'share', {
      writable: true,
      value: async (data: ShareData) => {
        w.shared!.push(data);
        if (w.refuse) throw new DOMException('', w.refuse);
      },
    });
    Object.defineProperty(navigator, 'wakeLock', {
      value: {
        request: async () => {
          if (w.refuse === 'light') throw new DOMException('', 'NotAllowedError');
          w.lit!++;
          return (w.lock = {
            released: false,
            async release() {
              if (!this.released) {
                this.released = true;
                w.lit!--;
              }
            },
          } as { released: boolean });
        },
      },
    });
  });
  return {
    /** How many times over the screen is held lit now. */
    lit: () => page.evaluate(() => (window as Phone).lit),
    /** All that the share sheet has been given. */
    shared: () => page.evaluate(() => (window as Phone).shared!),
    /** From here on: a DOMException of this name from the sheet, or 'light' for no light. '' refuses nothing. */
    refuse: (what: string) =>
      page.evaluate((what) => {
        (window as Phone).refuse = what;
      }, what),
    /** From here on the sheet stays up, until the returned call makes it fail. */
    async keepSheetUp() {
      await page.evaluate(() => {
        let fail = () => {};
        Object.assign(window, { failShare: () => fail() });
        navigator.share = () =>
          new Promise((_, no) => {
            fail = () => no(new DOMException('', 'DataError'));
          });
      });
    },
    /** As the browser does while the page is hidden, and then the page comes back. */
    letGoOfLight: () =>
      page.evaluate(() => {
        const w = window as Phone;
        w.lock!.released = true;
        w.lit!--;
        document.dispatchEvent(new Event('visibilitychange'));
      }),
  };
}

/** The Play online dialog is waiting for a room: for one to join, or one of its own. */
const startConnecting = (page: Page, role: 'join' | 'host') =>
  page.evaluate((role) => {
    const { lobby } = window.starMelee;
    Object.assign(lobby, { pending: { close() {} }, role });
    window.starMelee.render();
  }, role);

/** As once the server has given the room its code. */
const roomOpens = (page: Page, code: string) =>
  page.evaluate((code) => {
    const { lobby } = window.starMelee;
    Object.assign(lobby, { pending: { close() {} }, role: 'host' });
    lobby.showCode(code);
    lobby.setStatus('Waiting');
  }, code);

/** Bad news comes to the dialog while the share sheet is up, and then the sheet fails. The game has heard of it by the end. */
const failShareAfterBadNews = (page: Page, news: string) =>
  page.evaluate(async (news) => {
    window.starMelee.lobby.setStatus(news, { isError: true });
    (window as unknown as { failShare(): void }).failShare();
    await new Promise((done) => setTimeout(done));
  }, news);

/** The screen is no longer to be kept on, then is again, then is not, all at once. */
const stopWantingTheScreenLit = (page: Page) =>
  page.evaluate(() => {
    const { screenLight } = window.starMelee;
    screenLight.keepOn(false);
    screenLight.keepOn(true);
    screenLight.keepOn(false);
  });

test('hosting on a phone, the link goes to the share sheet, and the screen stays lit while waiting or watching', async ({
  page,
}) => {
  const phone = await fakeShareAndWakeLock(page);
  await openGame(page);
  await openLobby(page);
  expect(await phone.lit()).toBe(0);
  await startConnecting(page, 'join');
  expect(await phone.lit(), 'not while joining').toBe(0);
  await roomOpens(page, 'ABCD');
  await expect.poll(phone.lit).toBe(1);
  await page.locator('#btn-share-link').tap();
  const link = await page.locator('#invite-link').inputValue();
  expect((await phone.shared()).map((s) => s.url)).toEqual([link]);
  // Closing the sheet is no failure; anything else is, and says what to do.
  const status = page.locator('#online-status');
  for (const [refuse, says] of [
    ['AbortError', 'Waiting'],
    ['NotAllowedError', 'Could not share the link. Copy it instead.'],
  ]) {
    await phone.refuse(refuse);
    await page.locator('#btn-share-link').tap();
    await expect.poll(async () => (await phone.shared()).length).toBe(refuse === 'AbortError' ? 2 : 3);
    await expect(status).toHaveText(says);
  }
  // Worse news that comes while the sheet is up is not replaced by its failure.
  await phone.keepSheetUp();
  await page.locator('#btn-share-link').tap();
  await failShareAfterBadNews(page, 'Lost');
  await expect(status).toHaveText('Lost');
  // The browser lets go of the light while the page is hidden: it is asked again.
  await phone.letGoOfLight();
  await expect.poll(phone.lit).toBe(1);
  await page.evaluate(() => window.starMelee.leaveOnline());
  await expect.poll(phone.lit).toBe(0);
  // Safari refuses a page that wasn't just tapped, as for a spectator who came by a link: the first tap gets it.
  await phone.refuse('light');
  await goOnline(page, SPECTATOR);
  expect(await page.evaluate(() => window.starMelee.spectating)).toBe(true);
  expect(await phone.lit()).toBe(0);
  await phone.refuse('');
  await page.locator('#net-info .truncate >> nth=0').tap();
  await expect.poll(phone.lit).toBe(1);
  // Nobody watches any more, before the browser has answered: it is let go once it does.
  await stopWantingTheScreenLit(page);
  await expect.poll(phone.lit).toBe(0);
});

test('typing a room code is not switching to a keyboard', async ({ page }) => {
  await openGame(page);
  await openLobby(page);
  await page.locator('#join-code').tap();
  await page.keyboard.type('ab');
  await expect(page.locator('#join-code')).toHaveValue('ab');
  expect(await page.evaluate(() => window.starMelee.touchUi)).toBe(true);
  await expect(page.locator('#btn-online-cancel')).toHaveText('Cancel');

  await page.locator('#join-code').blur();
  await page.keyboard.press('KeyW'); // outside a text box, a key is a key
  expect(await page.evaluate(() => window.starMelee.touchUi)).toBe(false);
});

for (const size of [
  { width: 844, height: 390 },
  { width: 568, height: 320 },
]) {
  test(`on a ${size.width}x${size.height} phone the screen moves up while a room code is typed, and Join still takes the tap`, async ({
    page,
  }) => {
    await page.setViewportSize(size); // before any tap, which fills the screen and fixes its size
    await openGame(page);
    await openLobby(page);
    const resting = (await page.locator('#join-code').boundingBox())!;
    await page.locator('#join-code').tap();
    await page.locator('#join-code').fill('ab');
    // Held sideways, a phone's keyboard leaves about the top 40% of the screen.
    const above = async (id: string) => {
      const box = (await page.locator(id).boundingBox())!;
      expect(box.y, id).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height, id).toBeLessThanOrEqual(size.height * 0.4);
    };
    await above('#join-code');
    await page.locator('#online-join button').tap(); // takes the focus from the box, and still has to be pressed
    await expect(page.locator('#online-status')).not.toBeEmpty();
    await expect.poll(async () => (await page.locator('#join-code').boundingBox())!.y).toBeGreaterThan(resting.y - 30);
    await page.locator('#join-code').tap();
    await page.keyboard.press('Enter'); // the keyboard's Go key leaves it up
    for (const id of ['#join-code', '#online-join button', '#online-status']) await above(id);
  });
}

test('a toast keeps clear of the room code box while it is typed in', async ({ page }) => {
  await openGame(page);
  await openLobby(page);
  await toast(page, 'Lost connection to the other player.', { ms: 30_000 });
  await page.locator('#join-code').tap();
  const message = (await page.locator('#toast').boundingBox())!,
    box = (await page.locator('#join-code').boundingBox())!;
  expect(message.y).toBeGreaterThan(box.y + box.height);
  await page.locator('#join-code').fill('ab');
  await page.locator('#online-join button').tap(); // the toast must not come back up over Join before the tap is over
  await expect(page.locator('#online-status')).not.toBeEmpty();
});

/** The middle of the bit of a "Keep" that lies under the message. */
const keepUnderMessage = (page: Page) =>
  page.evaluate(() => {
    const m = document.querySelector('#toast')!.getBoundingClientRect(),
      keep = [...document.querySelectorAll('button[aria-label^="Keep"]')]
        .map((b) => b.getBoundingClientRect())
        .find((b) => b.right > m.left + 8 && b.left < m.right && b.top < m.bottom - 8 && b.bottom > m.top + 8)!;
    return {
      x: (Math.max(keep.left, m.left) + Math.min(keep.right, m.right)) / 2,
      y: (Math.max(keep.top, m.top) + Math.min(keep.bottom, m.bottom)) / 2,
    };
  });

const meleeWithATeamOfFour = (page: Page) =>
  page.evaluate(() => {
    const g = window.starMelee;
    g.setMode('melee');
    g.picks[0].team = g.config.ships.slice(0, 4).map((s) => s.id);
  });

test('a tap on a message in the menu closes it, and the next presses the button it lay over', async ({ page }) => {
  await page.setViewportSize({ width: 667, height: 311 });
  await openGame(page);
  await meleeWithATeamOfFour(page);
  await toast(page, 'The other player left. The host is waiting for someone else to join.');
  const spot = await keepUnderMessage(page);
  const kept = page.locator('button[aria-label^="Keep"][aria-pressed="true"]');
  await page.touchscreen.tap(spot.x, spot.y);
  await expect(page.locator('#toast')).toHaveCount(0);
  await expect(kept).toHaveCount(0);
  await page.touchscreen.tap(spot.x, spot.y);
  await expect(kept).toHaveCount(1);
});

test('a double tap on a message presses nothing beside it', async ({ page }) => {
  await page.setViewportSize({ width: 667, height: 311 });
  await doubleClicks(page);
  await openGame(page);
  await toast(page, 'Your room code has stopped working, so nobody else can join.');
  const message = (await page.locator('#toast').boundingBox())!,
    fight = (await page.locator('#btn-fight').boundingBox())!;
  const x = Math.max(message.x, fight.x) + 10;
  await page.touchscreen.tap(x, message.y + message.height - 4);
  await page.touchscreen.tap(x, fight.y + 4);
  await expect(page.locator('#toast')).toHaveCount(0);
  expect(await gameState(page)).not.toBe('playing');
});

test('the text of a message can be selected with the mouse on a laptop with a touch screen', async ({ page }) => {
  await openGame(page);
  await setTouchUi(page, true);
  await toast(page, 'Send your friends the room code: ABCDEF');
  const text = (await page.locator('#toast > span').boundingBox())!;
  await page.mouse.move(text.x + 2, text.y + text.height / 2);
  await page.mouse.down();
  await page.mouse.move(text.x + text.width - 2, text.y + text.height / 2);
  await page.mouse.up();
  expect(await page.evaluate(() => getSelection()!.toString())).toContain('room code');
});

test('a tap beside Reload leaves its message up, and the ✕ closes it', async ({ page }) => {
  await openGame(page);
  await toast(page, 'Your copy of the game is older.', { reload: true });
  await page.locator('#toast > span').tap();
  await expect(page.locator('#btn-toast-action')).toBeVisible();
  await page.locator('#btn-toast-close').tap();
  await expect(page.locator('#toast')).toHaveCount(0);
});

/** The dialog shows the code of a room, or with null none. */
const showRoomCode = (page: Page, code: string | null) =>
  page.evaluate((code) => {
    const { lobby } = window.starMelee;
    lobby.code = code;
    lobby.setStatus('');
  }, code);

test('a room code box that went while typed in leaves nothing behind', async ({ page }) => {
  await openGame(page);
  await openLobby(page);
  const resting = (await page.locator('#join-code').boundingBox())!;
  await page.locator('#join-code').tap();
  await showRoomCode(page, 'ABCDEF'); // the room opened meanwhile
  await expect(page.locator('#room-code')).toBeVisible();
  await showRoomCode(page, null);
  expect(await page.locator('#join-code').boundingBox()).toEqual(resting);
  await page.locator('#join-code').tap();
  await expect.poll(async () => (await page.locator('#join-code').boundingBox())!.y).toBeLessThan(20);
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

test('on the pause screen a tap on the speaker opens the volume slider, the only one there, and mutes nothing', async ({
  page,
}) => {
  await openGame(page);
  await stopDrawing(page);
  await startDuel(page, { ships: ['red_marlin', 'bastion_carrier'], seed: 1, frames: 0 });
  const speaker = page.locator('#sound-toggle'),
    slider = page.locator('#volume input');
  await page.touchscreen.tap(300, 200); // lets sound start
  await page.waitForFunction(() => window.starMelee.sound.ready);
  await togglePause(page);
  await expect(page.locator('#pause')).toBeVisible();
  await expect(page.locator('#pause input[type=range]')).toHaveCount(0);
  await expect(slider).toBeHidden();
  await speaker.tap();
  await expect(slider).toBeVisible();
  expect(await page.evaluate(() => window.starMelee.sound.muted)).toBe(false);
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

/** A fight against the flagship, with three repair crates aboard the ark, which has just been asked for help. */
const fightWithRepairCrates = (page: Page) =>
  page.evaluate(() => {
    const g = window.starMelee;
    g.setMode('campaign');
    window.setOut(7);
    const { state } = g.campaign.run!;
    Object.assign(state, { ark: { ...state.flagship }, mods: [{ id: 'crates', level: 3 }] });
    g.campaign.onMap((c) => c.attackFlagship());
    g.startsIn = 0;
    g.tick(1 / 60);
    g.campaign.askArk();
    g.render();
  });

/** How far the words of a button reach, cut off or not, and where the room for them ends. */
const wordsAndRoom = (button: Locator) =>
  button.evaluate((b) => {
    const text = document.createRange(),
      { paddingRight, borderRightWidth } = getComputedStyle(b);
    text.selectNodeContents(b);
    return {
      words: Math.max(...[...text.getClientRects()].map((r) => r.right)),
      end: b.getBoundingClientRect().right - parseFloat(paddingRight) - parseFloat(borderRightWidth),
    };
  });

test('on the narrowest phone the button for repair crates shows how many are left', async ({ page }) => {
  await noPixels(page);
  await page.setViewportSize({ width: 667, height: 311 });
  await openGame(page);
  await fightWithRepairCrates(page);
  const button = page.locator('#btn-help-crate');
  await expect(button).toHaveText('Repair crate ×2');
  const { words, end } = await wordsAndRoom(button);
  expect(words).toBeLessThan(end + 0.1); // (a hair for rounding)
});

/** How high the area is where a finger hits each of the buttons `sel` finds, and the buttons of the menu that something else covers a corner of. */
const touchAreas = (page: Page, sel: string) =>
  page.evaluate((sel) => {
    const on = (x: number, y: number) => document.elementFromPoint(x, y)?.closest('button');
    /** From how far up to how far down a tap lands on it, through its middle. */
    const heightThatTakesATap = (button: HTMLElement) => {
      button.scrollIntoView({ block: 'nearest' });
      const r = button.getBoundingClientRect(),
        x = r.x + r.width / 2;
      let top = r.y + r.height / 2,
        bottom = top;
      while (on(x, top - 1) === button) top--;
      while (on(x, bottom + 1) === button) bottom++;
      return bottom - top;
    };
    /** Does a tap on one of its corners land on another button? */
    const hasACornerTaken = (button: HTMLElement) => {
      const r = button.getBoundingClientRect();
      return [
        [r.left + 2, r.top + 2],
        [r.right - 2, r.top + 2],
        [r.left + 2, r.bottom - 2],
        [r.right - 2, r.bottom - 2],
      ].some(([x, y]) => {
        const hit = on(x, y);
        return hit && hit !== button;
      });
    };
    const heights = [...document.querySelectorAll<HTMLElement>(sel)].map(heightThatTakesATap);
    const covered = [
      ...document.querySelectorAll<HTMLElement>('#menu button:not(.keep)' /* whose own areas reach the next ship's */),
    ]
      .filter(hasACornerTaken)
      .map((button) => button.textContent);
    return { heights, covered };
  }, sel);

/** A melee of four, on these sides, with a convoy to bring through if it is of teams. */
const seatFour = (page: Page, sides: Parameters<Window['starMelee']['seating']['setSides']>[0]) =>
  page.evaluate((sides) => {
    const g = window.starMelee;
    g.setMode('melee');
    g.seating.setSides(sides);
    if (sides === 'teams') g.seating.setGoal({ kind: 'convoy' });
    while (g.seating.crowd.length < 4) g.seating.addSeat('computer');
    g.render();
  }, sides);

for (const [sides, sel] of [
  ['free', '.seat .remove, .seat .skill button'],
  ['teams', '.pilot button, .swap-roles'],
] as const) {
  test(`on the narrowest phone the melee's seat buttons take a finger's touch (${sides})`, async ({ page }) => {
    await page.setViewportSize({ width: 667, height: 311 });
    await openGame(page);
    await seatFour(page, sides);
    const { heights, covered } = await touchAreas(page, sel);
    expect(heights.length).toBeGreaterThan(3);
    expect(Math.min(...heights)).toBeGreaterThanOrEqual(26); // (about half as much again as is drawn: two rows of chips have no more between them)
    expect(covered).toEqual([]);
  });
}
