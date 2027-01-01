// Touch controls (src/ui/touch-ui.tsx): the aiming stick and ability buttons drive the player's ship.
import {
  test,
  expect,
  doubleClicks,
  openGame,
  noPixels,
  waitForGame,
  WELL_EQUIPPED,
  toEditor,
} from '../support/fixtures.ts';
import type { CDPSession, Locator, Page } from '@playwright/test';
import type { NetLink } from '../../src/online/net.ts';
import type { Game } from '../../src/app/main.ts';

// A phone held sideways.
test.use({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });

const tick = (page: Page, n = 1) =>
  page.evaluate((n) => {
    const k = window.starMelee;
    k.setRendering(false);
    for (let i = 0; i < n; i++) k.tick(1 / 60);
  }, n);

// Touch moves reach the page with the next animation frame, so poll.
const held = (page: Page) => page.evaluate(() => window.starMelee.keys.player(0));

type Point = { x: number; y: number; id: number };
/** Real touches (pointerType "touch"), several at once: Playwright's touchscreen only taps. A touchEnd lifts the fingers it names, or all of them if none. */
const touch = (cdp: CDPSession, type: 'touchStart' | 'touchMove' | 'touchEnd', points: Point[]) =>
  cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points });

async function centre(page: Page, sel: string) {
  const b = (await page.locator(sel).boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

test('the stick turns the ship to where it points and thrusts when pushed far; buttons fire', async ({ page }) => {
  await openGame(page);
  // A fixed fight (ships, arena and AI all from the seed), so eight seconds of flying ends the same way every run.
  await page.evaluate(() => {
    const k = window.starMelee;
    k.startMatch({ ships: [k.config.ships[0].id, k.config.ships[1].id], humans: [true, false], seed: 7 });
  });
  await tick(page);
  await expect(page.locator('#touch-controls')).toBeVisible();
  // Ticks for this ship to turn half a circle, the farthest it ever has to.
  const halfTurn = await page.evaluate(() => {
    const k = window.starMelee;
    return Math.ceil(180 / (k.world!.ships[0].cfg.turnRate * k.world!.dt)) + 2;
  });

  const cdp = await page.context().newCDPSession(page);
  const box = (await page.locator('#touch-stick').boundingBox())!;
  const o = { x: box.x + 150, y: box.y + box.height - 120 };
  const thumb = (dx: number, dy: number): Point => ({ x: o.x + dx, y: o.y + dy, id: 1 });
  // How far the ship is from the stick's heading (Game.touchAim, unit-tested with steerToward), and the keys it holds.
  const aimed = () =>
    page.evaluate(() => ({ ...window.starMelee.touchAim(0)!, input: window.starMelee.humanInput(0) }));

  await touch(cdp, 'touchStart', [thumb(0, 0)]);
  await touch(cdp, 'touchMove', [thumb(-30, 0)]); // left, inside the inner ring: aim only
  // Wait for the move itself (it lands with the next frame): until then the thumb rests in the dead zone.
  await expect.poll(() => page.evaluate(() => Math.abs(window.starMelee.keys.touch[0]?.aim ?? 0))).toBeCloseTo(Math.PI); // ±π: straight left
  expect(await held(page)).toMatchObject({ thrust: false });
  await tick(page, halfTurn);
  let a = await aimed();
  expect(Math.abs(a.off)).toBeLessThanOrEqual(a.step / 2 + 1e-9); // facing it...
  expect(a.input).toMatchObject({ left: false, right: false, thrust: false }); // ...and holding still

  await touch(cdp, 'touchMove', [thumb(0, -70)]); // up, past the inner ring: aim and thrust
  await expect.poll(() => held(page)).toMatchObject({ thrust: true });
  await expect(page.locator('#touch-stick .knob.thrusting')).toBeVisible();
  await tick(page, halfTurn);
  a = await aimed();
  expect(Math.abs(a.off)).toBeLessThanOrEqual(a.step / 2 + 1e-9);

  // A second thumb fires while the first keeps turning.
  const fire = await centre(page, '#touch-primary');
  await touch(cdp, 'touchStart', [thumb(0, -70), { ...fire, id: 2 }]);
  await expect.poll(() => held(page)).toMatchObject({ thrust: true, primary: true, secondary: false });
  const ship = () =>
    page.evaluate(() => {
      const s = window.starMelee.world!.ships[0];
      return { alive: s.alive, energy: s.energy };
    });
  const before = await ship();
  expect(before.alive).toBe(true);
  await tick(page, 5);
  expect((await ship()).energy).toBeLessThan(before.energy); // it fired

  await touch(cdp, 'touchEnd', []);
  await expect
    .poll(() => held(page))
    .toEqual({ thrust: false, left: false, right: false, primary: false, secondary: false });
  expect(await page.evaluate(() => window.starMelee.keys.touch[0]?.aim ?? null)).toBeNull();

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
test('a thumb that lands near the left edge steers and is refused to Safari, which would go back a page', async ({
  page,
}) => {
  await openGame(page);
  await page.evaluate(() => {
    const k = window.starMelee;
    k.startMatch({ ships: [k.config.ships[0].id, k.config.ships[1].id], humans: [true, false], seed: 7 });
    const refuse = Event.prototype.preventDefault;
    TouchEvent.prototype.preventDefault = function () {
      refuse.call(this);
      if (this.type === 'touchstart') document.body.dataset.refused = String(this.defaultPrevented);
    };
  });
  await tick(page);
  const cdp = await page.context().newCDPSession(page);
  const { y } = await centre(page, '#touch-rest > div');
  await touch(cdp, 'touchStart', [{ x: 3, y, id: 1 }]);
  await touch(cdp, 'touchMove', [{ x: 73, y, id: 1 }]);
  await expect.poll(() => held(page)).toMatchObject({ thrust: true });
  await expect(page.locator('body')).toHaveAttribute('data-refused', 'true');
});

test('of two fingers that land at once, the one near the left edge is refused to Safari, whichever is named first', async ({
  page,
}) => {
  await openGame(page);
  await page.evaluate(() => {
    const k = window.starMelee;
    k.startMatch({ ships: [k.config.ships[0].id, k.config.ships[1].id], humans: [true, false], seed: 7 });
  });
  await tick(page);
  expect(
    await page.evaluate(() => {
      const target = document.querySelector('#touch-stick')!;
      return [
        [200, 5],
        [5, 200],
        [200, 300],
      ].map((xs) => {
        // (made by hand, as Chromium tells of two fingers one by one)
        const land = new TouchEvent('touchstart', {
          cancelable: true,
          bubbles: true,
          changedTouches: xs.map((clientX, identifier) => new Touch({ identifier, target, clientX, clientY: 300 })),
        });
        target.dispatchEvent(land);
        return land.defaultPrevented;
      });
    }),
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

test("a finger near the left edge can't swipe back from the pause screen", async ({ page }) => {
  await noPixels(page);
  await openGame(page);
  await page.evaluate(() => {
    const g = window.starMelee;
    g.startMatch();
    g.tick(1 / 60);
    g.togglePause();
  });
  expect(await refusedAt(page, '#pause')).toBe(true);
});

test('the pause screen still scrolls from a little way in from the left edge', async ({ page }) => {
  await noPixels(page);
  await openGame(page);
  await page.evaluate(() => {
    const g = window.starMelee;
    g.startMatch();
    g.tick(1 / 60);
    g.togglePause();
  });
  expect(await refusedAt(page, '#pause', 15)).toBe(false);
});

test.describe('on a phone with a notch', () => {
  const NOTCH = 62;
  test.beforeEach(async ({ page }) => {
    await keepClear(page, NOTCH, NOTCH);
    await openGame(page);
  });
  const keepClear = async (page: Page, left: number, right: number) => {
    const devtools = await page.context().newCDPSession(page);
    await devtools.send('Emulation.setSafeAreaInsetsOverride', {
      insets: { left, leftMax: left, right, rightMax: right },
    });
  };
  /** How far it is from each side of the glass. */
  const sidesOf = (what: Locator) =>
    what.evaluate((el) => {
      const { left, right } = el.getBoundingClientRect();
      return [left, innerWidth - right];
    });
  const fromSides = (page: Page, sel: string) => sidesOf(page.locator(sel));
  const fight = (page: Page, how: Parameters<Game['startMatch']>[0] = {}) =>
    page.evaluate((how) => {
      const g = window.starMelee;
      g.setRendering(false);
      g.startMatch({ humans: [true, false], ...how });
      g.tick(1 / 60);
    }, how);

  test('the page asks for all of the glass', async ({ page }) => {
    await expect(page.locator('meta[name=viewport]')).toHaveAttribute('content', /viewport-fit=cover/);
  });

  // (Safari also cuts off what is in something that scrolls, however fixed it is, which Chromium doesn't.)
  test('the arena and the dimming of a pause reach the edges of the glass, but no button does', async ({ page }) => {
    await fight(page);
    await page.evaluate(() => window.starMelee.togglePause());
    expect(await fromSides(page, '#view')).toEqual([0, 0]);
    expect(await fromSides(page, '.veil')).toEqual([0, 0]);
    expect(await fromSides(page, '#pause')).toEqual([NOTCH, NOTCH]);
    expect(await page.locator('.veil').evaluate((el) => !!el.closest('[class*="overflow-"]'))).toBe(false);
  });

  test('the campaign has its dark ground up to the edges of the glass', async ({ page }) => {
    await page.evaluate(() => {
      const g = window.starMelee;
      g.setMode('campaign');
      g.campaign.start();
      g.render();
    });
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
    expect(await page.locator('#settings').evaluate((el) => el.scrollWidth - el.clientWidth), 'scrolls sideways').toBe(
      0,
    );
  });

  /** The settings are open over a match online that waits for the other player. */
  const settingsWhileWaiting = (page: Page) =>
    page.evaluate(() => {
      const g = window.starMelee;
      g.setRendering(false);
      g.connectOnline({ send() {}, close() {} } as unknown as NetLink, 0, 'TEST');
      Object.defineProperty(g, 'onlinePaused', { get: () => true });
      g.netWaiting = () => true;
      g.openSidePage('settings');
    });

  test('the bar behind the notice of a match that waits, over the settings, reaches the edges of the glass', async ({
    page,
  }) => {
    await settingsWhileWaiting(page);
    expect(await sidesOf(page.locator('#settings > :has(#net-wait)'))).toEqual([0, 0]);
  });

  test('that notice is in the middle of what the phone leaves, also with a notch on one side only', async ({
    page,
  }) => {
    await keepClear(page, NOTCH, 0);
    await settingsWhileWaiting(page);
    const [left, right] = await fromSides(page, '#net-wait');
    expect(left - right).toBeCloseTo(NOTCH, 0);
  });

  test('the numbers of a countdown are placed by all of the glass, as the ships are', async ({ page }) => {
    await openGame(page, { countdown: true });
    await page.evaluate(() => {
      const g = window.starMelee;
      g.startMatch({ humans: [true, false] });
    });
    expect(await fromSides(page, '#countdown')).toEqual([0, 0]);
  });

  test('a thumb that lands beside the notch steers', async ({ page }) => {
    await fight(page);
    const cdp = await page.context().newCDPSession(page),
      { y } = await centre(page, '#touch-rest > div');
    await touch(cdp, 'touchStart', [{ x: 20, y, id: 1 }]);
    await touch(cdp, 'touchMove', [{ x: 90, y, id: 1 }]);
    await expect.poll(() => held(page)).toMatchObject({ thrust: true });
  });

  test('the resting stick is beside what the notch may cover', async ({ page }) => {
    await fight(page);
    expect((await fromSides(page, '#touch-rest'))[0]).toBeGreaterThan(NOTCH);
  });

  for (const [side, x] of [
    ['left', -1],
    ['right', 1],
  ] as const)
    test(`the arrow to a ship out of view on the ${side} is beside what the notch may cover`, async ({ page }) => {
      await fight(page);
      await page.evaluate((x) => {
        const g = window.starMelee;
        g.renderer.outOfView = () => [{ player: 1, way: { x, y: 0 } }];
        g.hud.updatePointers();
      }, x);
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

test.describe('on an Android phone', () => {
  test.use({
    userAgent:
      'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36',
  });

  test('the page leaves the camera to Android, and keeps no strip free for it', async ({ page }) => {
    const devtools = await page.context().newCDPSession(page);
    await devtools.send('Emulation.setSafeAreaInsetsOverride', {
      insets: { left: 62, leftMax: 62, top: 20, topMax: 20 },
    });
    await openGame(page);
    await expect(page.locator('meta[name=viewport]')).not.toHaveAttribute('content', /viewport-fit/);
    expect(
      await page.locator('#ui').evaluate((el) => {
        const { left, top, width } = el.getBoundingClientRect();
        return [left, top, innerWidth - width];
      }),
    ).toEqual([0, 0, 0]);
  });
});

test("a finger on empty arena is on the canvas, which leaves it none of the browser's own moves", async ({ page }) => {
  await openGame(page);
  await page.evaluate(() => {
    const g = window.starMelee;
    g.setRendering(false);
    g.startMatch({ humans: [true, false] });
    g.startsIn = 0;
    g.tick(1 / 60);
  });
  expect(await page.evaluate(() => document.elementFromPoint(500, 60)?.id)).toBe('view');
});

test('a finger near the left edge of the menu may swipe back', async ({ page }) => {
  await openGame(page);
  expect(await refusedAt(page, '#menu')).toBe(false);
});

test('a button at the left edge of the pause screen still takes a tap', async ({ page }) => {
  await noPixels(page);
  await openGame(page);
  await page.evaluate(() => {
    const g = window.starMelee;
    g.startMatch();
    g.tick(1 / 60);
    g.togglePause();
  });
  await page.locator('#btn-resume').evaluate((b) => {
    Object.assign(b.style, { position: 'fixed', left: '0', top: '150px' });
  });
  await page.touchscreen.tap(10, 160);
  await expect(page.locator('#pause')).toBeHidden();
});

test('a button that is pressed for long clicks as the finger lifts, and the browser adds no click', async ({
  page,
}) => {
  await openGame(page);
  await page.evaluate(() =>
    window.addEventListener('touchend', (e) => {
      (window as { lifted?: Event }).lifted = e;
    }),
  );
  const cdp = await page.context().newCDPSession(page);
  await touch(cdp, 'touchStart', [{ ...(await centre(page, '#btn-settings')), id: 1 }]);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [], timestamp: Date.now() / 1000 + 0.7 });
  await expect(page.locator('#settings')).toBeVisible();
  expect(await page.evaluate(() => (window as { lifted?: Event }).lifted!.defaultPrevented)).toBe(true);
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

test('a thumb on the resting stick steers, also when that has moved to above where the stick can be used', async ({
  page,
}) => {
  await openGame(page);
  await page.evaluate(() => {
    const k = window.starMelee;
    k.startMatch({ ships: [k.config.ships[0].id, k.config.ships[1].id], humans: [true, false], seed: 7 });
  });
  await tick(page);
  const above = await page.evaluate(() => {
    const rest = document.querySelector<HTMLElement>('#touch-rest')!,
      area = document.querySelector('#touch-stick')!.getBoundingClientRect();
    rest.style.translate = '';
    rest.style.translate = `0 ${area.top - 50 - rest.getBoundingClientRect().top}px`; // (as it moves from under a ship, HudUpdates.updateTouch)
    return area.top - 40;
  });
  const cdp = await page.context().newCDPSession(page),
    { x } = await centre(page, '#touch-rest > div');
  await touch(cdp, 'touchStart', [{ x, y: above, id: 1 }]);
  await touch(cdp, 'touchMove', [{ x: x + 70, y: above, id: 1 }]);
  await expect.poll(() => held(page)).toMatchObject({ thrust: true });
  await touch(cdp, 'touchEnd', []);
});

test("the special button holds the ship's special for as long as it is pressed", async ({ page }) => {
  await openGame(page);
  await page.evaluate(() => {
    const k = window.starMelee;
    k.startMatch({ ships: [k.config.ships[0].id, k.config.ships[1].id], humans: [true, false], seed: 7 });
  });
  await tick(page);
  const special = await page.evaluate(() => window.starMelee.config.ships[0].secondary!.name!);
  await expect(page.locator('#touch-secondary')).toHaveText(special);
  const cdp = await page.context().newCDPSession(page);
  const energy = () => page.evaluate(() => window.starMelee.world!.ships[0].energy);
  const before = await energy();
  await touch(cdp, 'touchStart', [{ ...(await centre(page, '#touch-secondary')), id: 1 }]);
  await expect.poll(() => held(page)).toMatchObject({ primary: false, secondary: true });
  await tick(page, 5);
  expect(await energy()).toBeLessThan(before); // it was used
  await touch(cdp, 'touchEnd', []);
  await expect.poll(() => held(page)).toMatchObject({ primary: false, secondary: false });
});

test('the longest word on a fire button stays inside its ring', async ({ page }) => {
  await openGame(page);
  await page.evaluate(() =>
    window.starMelee.startMatch({ ships: ['golden_improbability', 'red_marlin'], humans: [true, false], seed: 7 }),
  );
  const button = page.locator('#touch-secondary');
  await expect(button).toHaveText('Improbability Drive');
  // How far the corners of its lines of text are from its middle, at most, and how far the inside of the ring is.
  const { reach, inside } = await button.evaluate((el) => {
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
  expect(reach).toBeLessThanOrEqual(inside);
});

test('on the practice range a tap changes ships with a thumb on the stick', async ({ page }) => {
  await page.setViewportSize({ width: 568, height: 320 }); // (now: a tap makes the page full screen, which has its own size)
  await openGame(page);
  await page.evaluate(() => {
    window.starMelee.setTarget();
    window.starMelee.startMatch();
  });
  await tick(page);
  const flown = () => page.evaluate(() => window.starMelee.world!.ships[0].cfg.id),
    first = await flown();
  const cdp = await page.context().newCDPSession(page),
    stick = { x: 100, y: 230, id: 1 };
  await touch(cdp, 'touchStart', [stick]);
  const next = { ...(await centre(page, '#btn-ship-next')), id: 2 };
  await touch(cdp, 'touchStart', [stick, next]);
  await touch(cdp, 'touchEnd', [next]);
  await expect.poll(flown).not.toBe(first);
  await touch(cdp, 'touchEnd', []);
});

test("in a battle of the campaign the ark's buttons are at the top edge, beside the pause button and clear of the ships' boxes", async ({
  page,
}) => {
  await noPixels(page);
  await page.addInitScript(() => {
    Element.prototype.requestFullscreen = () => Promise.resolve();
  }); // (a window that fills the screen can't be given another size)
  await openGame(page);
  /** A battle against the flagship (three ships a side), or a duel, with the longest names there are. */
  const fight = (duel: boolean) =>
    page.evaluate(
      ({ duel, mods }) => {
        const g = window.starMelee;
        if (g.state !== 'menu') g.quitMatch();
        g.setMode('campaign');
        window.setOut(7);
        const c = g.campaign.run!,
          id = g.config.ships
            .map((s) => s.id)
            .sort(
              (a, b) =>
                g.config.ships.find((s) => s.id === b)!.name.length -
                g.config.ships.find((s) => s.id === a)!.name.length,
            )[0];
        c.state.fleet = Array.from({ length: 4 }, () => ({ ...c.state.fleet[0], id }));
        c.state.ark = { ...c.state.flagship };
        c.state.escorts.length = 2;
        c.state.mods = mods;
        g.campaign.onMap((x) => x.attackFlagship());
        if (duel) {
          const {
              campaign: { help },
              world,
            } = g,
            long = g.config.ships.find((s) => s.id === id)!;
          g.newWorld([{ ship: long, human: true }, { ship: long }], 5, { wayOut: world!.wayOut, help: g.setup!.help });
          g.campaign.help = help;
        }
        g.startsIn = 0;
        for (const s of g.world!.ships) s.invuln = 999;
        g.tick(1 / 60);
        g.toast('A note from the menu that is still up as the battle begins', 60_000);
      },
      { duel, mods: WELL_EQUIPPED },
    );
  /** The ark's buttons that lie over something or reach past the top row's two lines, and how many there are. */
  const checked = () =>
    page.evaluate(() => {
      const box = (el: Element) => el.getBoundingClientRect(),
        buttons = [...document.querySelectorAll('#ark-bar button')],
        others = [...document.querySelectorAll('#hud [data-keep-clear], #touch-pause, #toast')];
      const over = (a: DOMRect, b: DOMRect) =>
        b.left < a.right && b.right > a.left && b.top < a.bottom && b.bottom > a.top;
      if (
        document.querySelector('#ark-bar')!.matches('[data-keep-clear]') ||
        !buttons.every((b) => b.matches('[data-keep-clear]'))
      )
        throw new Error('the pointers at the edge keep clear of the buttons, not of the room between them');
      return {
        count: buttons.length,
        pause: others.length > 2 && !!document.querySelector('#touch-pause'),
        lowest: Math.max(...buttons.map((b) => box(b).bottom)),
        covered: buttons.flatMap((b) =>
          [...others, ...buttons]
            .filter((o) => o !== b && over(box(o), box(b)))
            .map((o) => `${b.id} and ${o.id || o.className.slice(0, 12)}`),
        ),
      };
    });
  for (const duel of [false, true]) {
    await fight(duel);
    for (const [width, height] of [[844, 390]]) {
      await page.setViewportSize({ width, height });
      const at = `${duel ? 'duel' : 'three a side'} at ${width}x${height}`,
        shut = await checked();
      expect({ ...shut, lowest: 0 }, at).toEqual({ count: 2, pause: true, lowest: 0, covered: [] });
      expect(shut.lowest, `${at}: in the top row`).toBeLessThan(55);
      const { x, y, width: wide } = (await page.locator('#btn-ark').boundingBox())!;
      await page.getByRole('button', { name: 'Call the ark' }).tap();
      const under = await page.evaluate(
        ([x, y, wide]) => [0.1, 0.5, 0.9].map((part) => document.elementFromPoint(x + wide * part, y + 16)?.id),
        [x, y, wide],
      );
      expect(under, `${at}: a second tap calls nothing`).toEqual(['btn-ark', 'btn-ark', 'btn-ark']);
      const open = await checked();
      expect({ ...open, lowest: 0 }, `${at}, asked`).toEqual({ count: 4, pause: true, lowest: 0, covered: [] });
      expect(open.lowest, `${at}: one row, or two where it is narrow`).toBeLessThan(width > 800 ? 55 : 95);
      await page.getByRole('button', { name: 'Not now' }).tap();
    }
  }
  await page.setViewportSize({ width: 568, height: 320 });
  // Short on a phone, whole for a screen reader and on a tablet. The pause button between them can still be tapped.
  await fight(false);
  await page.evaluate(() => window.starMelee.campaign.retreat());
  await page.getByRole('button', { name: 'Call the ark' }).tap();
  const reserve = page.getByRole('button', { name: 'Reserve stays home' });
  expect(await reserve.innerText()).toBe('Reserve stays');
  expect((await checked()).covered).toEqual([]);
  await page.setViewportSize({ width: 1024, height: 768 });
  expect(await reserve.innerText()).toBe('Reserve stays home');
  await page.setViewportSize({ width: 568, height: 320 });
  await page.evaluate(() => {
    const g = window.starMelee,
      help = g.setup!.help!;
    Object.assign(g.setup!, { help: { ...help, crate: { ...help.crate, name: 'Emergency repair drones' } } });
    g.render();
  });
  expect((await checked()).covered, 'a longer name from the config is cut').toEqual([]);
  const cut = () =>
    page.evaluate(() => {
      const el = document.querySelector('#hud .p0 .truncate')!;
      return el.scrollWidth > el.clientWidth;
    });
  expect(await cut(), 'a long name makes room for the buttons').toBe(true);
  await page.locator('#touch-pause').tap();
  await expect(page.locator('#pause')).toBeVisible();
  await page.evaluate(() => {
    const g = window.starMelee;
    g.togglePause();
    g.startsIn = 0;
  });
  // (Ours are lost, which the flagship's shield can't put off.)
  await page.evaluate(() => {
    const w = window.starMelee.world!;
    for (const s of w.ships)
      if (!s.side) {
        s.invuln = 0;
        w.damageShip(s, 9999);
      }
  });
  await tick(page, 600);
  expect(await page.evaluate(() => window.starMelee.overlay)).toBe('over');
  expect(await cut(), 'but not once they are gone').toBe(false);
});

test('an ability button stays held until the last finger on it lifts', async ({ page }) => {
  await openGame(page);
  await page.evaluate(() => {
    const k = window.starMelee;
    k.startMatch({ ships: [k.config.ships[0].id, k.config.ships[1].id], humans: [true, false], seed: 7 });
  });
  await tick(page);
  const cdp = await page.context().newCDPSession(page),
    at = await centre(page, '#touch-primary');
  const [one, two] = [
    { ...at, x: at.x - 15, id: 1 },
    { ...at, x: at.x + 15, id: 2 },
  ];
  await touch(cdp, 'touchStart', [one]);
  await touch(cdp, 'touchStart', [one, two]);
  await expect.poll(() => held(page)).toMatchObject({ primary: true });
  // Listening before the finger lifts: the braces keep evaluate from waiting for the promise itself.
  await page.evaluate(() => {
    (window as { lifted?: Promise<void> }).lifted = new Promise((done) =>
      document
        .querySelector('#touch-primary')!
        .addEventListener('pointerup', () => setTimeout(done, 0), { once: true }),
    );
  });
  await touch(cdp, 'touchEnd', [two]);
  await page.evaluate(() => (window as { lifted?: Promise<void> }).lifted);
  expect(await held(page)).toMatchObject({ primary: true });
  await touch(cdp, 'touchEnd', []);
  await expect.poll(() => held(page)).toMatchObject({ primary: false });
});

test('an ability button is dimmed while there is not the energy for it', async ({ page }) => {
  await openGame(page);
  await page.evaluate(() => {
    const k = window.starMelee;
    k.startMatch({ ships: [k.config.ships[0].id, k.config.ships[1].id], humans: [true, true], seed: 7 });
  });
  const primary = page.locator('#touch-primary'),
    secondary = page.locator('#touch-secondary');
  const setEnergy = async (pick: 'none' | 'primary' | 'full') => {
    await page.evaluate((pick) => {
      const s = window.starMelee.world!.ships[0];
      s.energy = pick === 'none' ? 0 : pick === 'full' ? s.cfg.energy.max : s.cfg.primary!.energyCost;
    }, pick);
    await tick(page);
  };
  await setEnergy('full');
  await expect(primary).toHaveCSS('opacity', '1');
  await expect(secondary).toHaveCSS('opacity', '1');
  await setEnergy('primary'); // enough for the cheaper one only
  await expect(primary).toHaveCSS('opacity', '1');
  await expect(secondary).toHaveCSS('opacity', '0.35');
  await setEnergy('none');
  await expect(primary).toHaveCSS('opacity', '0.35');

  // Pressing it redraws the button: it stays dim. With the energy back it lights up.
  const cdp = await page.context().newCDPSession(page);
  await touch(cdp, 'touchStart', [{ ...(await centre(page, '#touch-primary')), id: 1 }]);
  await expect(primary).toHaveClass(/held/);
  await expect(primary).toHaveCSS('opacity', '0.35');
  await touch(cdp, 'touchEnd', []);
  await setEnergy('full');
  await expect(primary).toHaveCSS('opacity', '1');

  // One that drains as it is held isn't dimmed for running on its last drops, only once it has cut out.
  await page.evaluate(() => {
    const k = window.starMelee,
      ship = k.config.ships.find((s) => s.secondary?.type === 'channel')!;
    k.startMatch({ ships: [ship.id, k.config.ships[0].id], humans: [true, true], seed: 7 });
  });
  await tick(page);
  await touch(cdp, 'touchStart', [{ ...(await centre(page, '#touch-secondary')), id: 1 }]);
  await expect.poll(() => held(page)).toMatchObject({ secondary: true });
  const drainTo = async (seconds: number) => {
    await page.evaluate((seconds) => {
      const s = window.starMelee.world!.ships[0],
        ab = s.cfg.secondary!;
      if (ab.type === 'channel') s.energy = ab.drainPerSecond * seconds;
    }, seconds);
    await tick(page);
  };
  await drainTo(0.1);
  await expect(secondary).toHaveCSS('opacity', '1');
  await drainTo(0);
  await expect(secondary).toHaveCSS('opacity', '0.35');
});

test('the button of an ability with two modes that the hull does not show says which one it is in', async ({
  page,
}) => {
  await openGame(page);
  await page.evaluate(() => {
    const k = window.starMelee,
      { ships } = k.config;
    k.setRendering(false);
    k.startMatch({ ships: ['talon_interceptor', 'variable_kestrel'], humans: [true, false], seed: 5 });
    const [s] = k.world!.ships;
    s.cfg = { ...s.cfg, secondary: ships.find(({ id }) => id === 'variable_kestrel')!.secondary };
    k.hud.update();
  });
  await expect(page.locator('#touch-secondary')).toHaveText('Fighter');
});

test('the resting stick moves from under a ship, and once it has been used hides there instead', async ({ page }) => {
  await noPixels(page);
  await openGame(page);
  await page.evaluate(() => {
    const k = window.starMelee;
    k.startMatch({ ships: [k.config.ships[0].id, k.config.ships[1].id], humans: [true, true], seed: 7 });
    k.tick(1 / 60); // drawn once, for the ships' views
  });
  const rest = page.locator('#touch-rest');
  /** Move the camera so that ship `i` is drawn at this point of the screen, the other far from it. */
  const showAt = (x: number, y: number, i = 0) =>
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
  // Where it belongs: it may have moved already, as your ship starts there.
  const at = await rest.evaluate((el: HTMLElement) => {
    const area = el.offsetParent!.getBoundingClientRect();
    return { x: area.left + el.offsetLeft + el.offsetWidth / 2, y: area.top + el.offsetTop + el.offsetHeight / 2 };
  });
  // Before a thumb has been on the stick, the hint moves out from under your own ship.
  await showAt(at.x, at.y);
  await expect(rest).toHaveCSS('opacity', '0.6');
  const moved = (await rest.boundingBox())!;
  expect(moved.y + moved.height).toBeLessThan(at.y);
  await showAt(at.x, at.y - 10); // a ship that drifts doesn't push it along
  expect((await rest.boundingBox())!.y).toBe(moved.y);
  // Nor does it lie over what says that others keep clear of it, such as the ping.
  await page.evaluate(({ x, y, width, height }) => {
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
  }, moved);
  const aside = (await rest.boundingBox())!;
  expect(aside.x >= moved.x + moved.width || aside.y >= moved.y + moved.height / 2).toBe(true);
  await page.evaluate(() => document.getElementById('in-the-way')!.remove());
  const first = await page.context().newCDPSession(page);
  await touch(first, 'touchStart', [{ ...at, id: 1 }]);
  await expect(rest).toHaveCount(0);
  await touch(first, 'touchEnd', []);
  // From then on it is hidden there instead.
  await expect(rest).toHaveCSS('opacity', '0');
  // As the thumb lifts, the new ring is hidden from the start.
  await touch(first, 'touchStart', [{ ...at, id: 1 }]);
  await expect(rest).toHaveCount(0);
  await page.evaluate(() => {
    new MutationObserver(() => {
      const el = document.querySelector('#touch-rest');
      if (el) (window as unknown as { __first: string }).__first ??= getComputedStyle(el).opacity;
    }).observe(document.querySelector('#touch-stick')!, { childList: true });
  });
  await touch(first, 'touchEnd', []);
  await expect(rest).toHaveCount(1);
  expect(await page.evaluate(() => (window as unknown as { __first: string }).__first)).toBe('0');

  const cloaked = (i: number) =>
    page.evaluate((i) => {
      window.starMelee.world!.ships[i].cloak = 5;
      window.starMelee.hud.update();
    }, i);
  await cloaked(0); // your own, so nothing is given away
  await expect(rest).toHaveCSS('opacity', '0');
  await showAt(at.x + 250, 60);
  await expect(rest).toHaveCSS('opacity', '0.6');

  // The other ship hides it too, unless it is cloaked: the other player's at this screen as much as the computer's.
  await showAt(at.x, at.y, 1);
  await expect(rest).toHaveCSS('opacity', '0');
  await cloaked(1);
  await expect(rest).toHaveCSS('opacity', '0.6');
});

test("on a phone the fight's panels are small", async ({ page }) => {
  await openGame(page);
  await page.evaluate(() => {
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
  for (const i of [0, 1]) {
    const box = (await page.locator(`#hud .p${i}`).boundingBox())!;
    expect(box.width).toBeLessThanOrEqual(185);
    expect(box.height).toBeLessThanOrEqual(45);
  }
  await expect(page.locator('#hud .energy .label').first()).toBeHidden();

  // A name from the config editor can be any length: it wraps short of the pause button.
  await page.setViewportSize({ width: 568, height: 320 });
  await page.evaluate(() => {
    const k = window.starMelee;
    for (const s of k.world!.ships) s.cfg = { ...s.cfg, name: `The Long-Named Battlecruiser ${'x'.repeat(50)}` };
    k.render();
  });
  const pause = (await page.locator('#touch-pause').boundingBox())!;
  for (const [i, sel] of ['#hud .p0', '#hud .p1'].entries()) {
    const { left, right, spills } = await page.locator(sel).evaluate((el) => {
      const r = el.getBoundingClientRect();
      return { left: r.left, right: r.right, spills: el.scrollWidth > el.clientWidth };
    });
    expect(spills, sel).toBe(false);
    if (i === 0) expect(right).toBeLessThanOrEqual(pause.x);
    else expect(left).toBeGreaterThanOrEqual(pause.x + pause.width);
  }

  // A tablet has the room for the full panels.
  await page.setViewportSize({ width: 1024, height: 768 });
  expect((await page.locator('#hud .p0').boundingBox())!.width).toBe(260);
  await expect(page.locator('#hud .energy .label').first()).toBeVisible();
  // By touch the names are on the fire buttons; for a keyboard they are on the panel, but not on a phone's.
  await expect(page.locator('#hud .ability')).toHaveCount(0);
  await page.evaluate(() => {
    const k = window.starMelee;
    k.touchUi = false;
    k.render();
  });
  await expect(page.locator('#hud .ability').first()).toBeVisible();
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(page.locator('#hud .ability').first()).toBeHidden();
});

test('a phone held upright is asked to turn sideways', async ({ page }) => {
  await openGame(page);
  await expect(page.locator('#rotate-note')).toBeHidden();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('#rotate-note')).toBeVisible();
});

test('phones draw lighter unless asked not to, and ?fps shows the frame rate', async ({ page }) => {
  await openGame(page, { query: '?fps' });
  expect(
    await page.evaluate(() => [window.starMelee.renderer.lowPower, window.starMelee.renderer.gl.getPixelRatio() <= 2]),
  ).toEqual([true, true]);
  // The loop runs for real, but draws nothing: a frame takes software GL so long that the first count is slow to come.
  await page.evaluate(() => {
    const k = window.starMelee;
    k.setRendering(false);
    k.startMatch({ seed: 1 });
    k.setManual(false);
  });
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
  expect(await page.evaluate(() => window.starMelee.picks[0].ship)).toBe(id); // the tap still picks it
  const tip = page.locator('#ship-tip');
  await expect(tip).toBeVisible();
  await tip.tap(); // closes, and doesn't pick whatever is under the card
  await expect(tip).toHaveCount(0);
  expect(await page.evaluate(() => window.starMelee.picks[0].ship)).toBe(id);

  await p1.locator(`.ships li[data-id="${id}"]`).tap();
  await expect(tip).toBeVisible();
  await page.locator('#players .player').nth(1).getByRole('button', { name: 'Computer' }).tap(); // anywhere else closes it too
  await expect(tip).toHaveCount(0);
});

test('a tap on a stat card only closes it, also when Safari gives the click to the tab that shows beside the card', async ({
  page,
}) => {
  await openGame(page);
  await page.locator('#players .ships li').nth(2).tap();
  const tip = page.locator('#ship-tip'),
    mode = () => page.evaluate(() => window.starMelee.mode);
  await expect(tip).toBeVisible();
  const before = await mode();
  // (Made by hand, as Chromium gives a click to what the finger was on.)
  await tip.dispatchEvent('pointerdown', { pointerType: 'touch', isPrimary: true, bubbles: true });
  await page.getByRole('button', { name: 'Gauntlet' }).dispatchEvent('click');
  await expect(tip).toHaveCount(0);
  expect(await mode()).toBe(before);
});

test('nor does the search box beside a stat card take the focus from a tap on the card', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 }); // (a tablet: phones have no such box)
  await openGame(page);
  await page.locator('#players .ships li').nth(2).tap();
  const tip = page.locator('#ship-tip');
  await expect(tip).toBeVisible();
  await tip.dispatchEvent('pointerdown', { pointerType: 'touch', isPrimary: true, bubbles: true });
  const refused = await page
    .locator('.find')
    .first()
    .evaluate((box) => !box.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })));
  expect(refused).toBe(true);
});

test('a finger on a tab still presses it when another lands on an open stat card', async ({ page }) => {
  await openGame(page);
  await page.locator('#players .ships li').nth(2).tap();
  await expect(page.locator('#ship-tip')).toBeVisible();
  const cdp = await page.context().newCDPSession(page);
  const tab = { ...(await centre(page, '#mode-tabs button:has-text("Gauntlet")')), id: 1 },
    card = { ...(await centre(page, '#ship-tip')), id: 2 };
  await touch(cdp, 'touchStart', [tab]);
  await touch(cdp, 'touchStart', [tab, card]);
  await touch(cdp, 'touchEnd', [tab]);
  await expect.poll(() => page.evaluate(() => window.starMelee.mode)).toBe('gauntlet');
});

test('a mouse or trackpad on a touch screen picks a ship from under its own stat card', async ({ page }) => {
  await page.setViewportSize({ width: 893, height: 533 }); // narrow enough that the card lies over the list
  await openGame(page);
  const card = page.locator('.ships').first().locator('.ship-card').nth(1),
    tip = page.locator('#ship-tip');
  const id = (await card.getAttribute('data-id'))!;
  const pick = () => page.evaluate(() => window.starMelee.picks[0].ship);
  await page.evaluate(() => window.starMelee.choose(0, 'random'));
  const b = (await card.boundingBox())!,
    x = b.x + 10,
    y = b.y + b.height / 2;
  await page.mouse.move(x, y);
  await expect(tip).toHaveCSS('pointer-events', 'none');
  await expect(tip).not.toContainText('Tap to close');
  const t = (await tip.boundingBox())!;
  expect(x > t.x && x < t.x + t.width && y > t.y && y < t.y + t.height, 'the card is over the pointer').toBe(true);
  await page.mouse.down();
  await page.mouse.up();
  expect(await pick()).toBe(id);

  // A finger on a card the mouse opened closes it, and picks nothing from under it.
  await page.evaluate(() => window.starMelee.choose(0, 'random'));
  await expect(tip).toBeVisible();
  await page.touchscreen.tap(x, y);
  await expect(tip).toHaveCount(0);
  expect(await pick()).toBe('random');

  // A finger on the ship the mouse is showing picks it and keeps its card, now one that a tap closes.
  const right = b.x + b.width - 10; // (beyond the card)
  await page.mouse.move(right, y);
  await expect(tip).toBeVisible();
  await page.touchscreen.tap(right, y);
  await expect(tip).toContainText('Tap to close');
  expect(await pick()).toBe(id);

  // The mouse counts again as soon as it moves: the card goes from under it, and its click picks.
  await page.evaluate(() => window.starMelee.choose(0, 'random'));
  await page.mouse.move(x, y, { steps: 5 });
  await expect(tip).toHaveCSS('pointer-events', 'none');
  await page.mouse.down();
  await page.mouse.up();
  expect(await pick()).toBe(id);

  // Nor does the box under such a card take the focus (which would open the keyboard).
  const find = page.locator('.find').first(),
    f = (await find.boundingBox())!;
  await page.mouse.move(b.x + 10, y - 2, { steps: 2 });
  await expect(tip).toBeVisible();
  const over = (await tip.boundingBox())!,
    fx = f.x + 10,
    fy = f.y + f.height / 2;
  expect(
    fx > over.x && fx < over.x + over.width && fy > over.y && fy < over.y + over.height,
    'the card is over the box',
  ).toBe(true);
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
  const pick = () => page.evaluate(() => window.starMelee.picks[0].ship);
  const id = (await cards.nth(1).getAttribute('data-id'))!;
  await page.evaluate(() => window.starMelee.choose(0, 'random'));
  const b = (await cards.nth(1).boundingBox())!,
    x = b.x + 10,
    y = b.y + b.height / 2;
  const cdp = await page.context().newCDPSession(page);
  const pen = (type: 'mouseMoved' | 'mousePressed' | 'mouseReleased', px: number, py: number) =>
    cdp.send('Input.dispatchMouseEvent', {
      type,
      x: px,
      y: py,
      pointerType: 'pen',
      ...(type === 'mouseMoved'
        ? { buttons: 0 }
        : { button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1 }),
    });
  const tap = async (px: number, py: number) => {
    await pen('mousePressed', px, py);
    await pen('mouseReleased', px, py);
  };
  // (beyond the card; another ship's row)
  const right = b.x + b.width - 10,
    other = (await cards.nth(0).boundingBox())!;

  // A tap picks the ship and opens its card; a tap on the card only closes it.
  await tap(x, y);
  await expect(tip).toContainText('Tap to close');
  expect(await pick()).toBe(id);
  await page.evaluate(() => window.starMelee.choose(0, 'random'));
  await tap(x, y);
  await expect(tip).toHaveCount(0);
  expect(await pick()).toBe('random');
  await pen('mouseMoved', x + 2, y); // (a stylus lifting off is still over the ship)
  await expect(tip).toHaveCount(0);
  await pen('mouseMoved', -1, -1); // off the page and back onto the ship: its card shows again
  await pen('mouseMoved', x + 2, y);
  await expect(tip).toBeVisible();
  await pen('mouseMoved', right, other.y + other.height - 4);

  // Hovering opens a card on the way to a tap: on the ship's own row, under that card, one tap still picks it.
  await pen('mouseMoved', x + 1, y);
  await expect(tip).toBeVisible();
  await expect(tip).not.toContainText('Tap to close');
  await tap(x + 1, y);
  await expect(tip).toContainText('Tap to close');
  expect(await pick()).toBe(id);
  await tap(x + 1, y);
  await expect(tip).toHaveCount(0);

  // Anywhere else on a card opened by hovering, a tap only closes it.
  await pen('mouseMoved', right, other.y + other.height - 4);
  await pen('mouseMoved', x + 2, y);
  await expect(tip).toBeVisible();
  await tap(x, other.y + other.height - 4);
  await expect(tip).toHaveCount(0);
  expect(await pick()).toBe(id);
  await page.evaluate(() => window.starMelee.choose(0, 'random'));

  // After a tap it still hovers, and coming down on a tapped card doesn't close it before the tap does.
  await tap(right, y);
  await expect(tip).toContainText('Tap to close');
  await page.evaluate(() => window.starMelee.choose(0, 'random'));
  await pen('mouseMoved', x, y);
  await pen('mouseMoved', x + 1, y);
  await expect(tip).toContainText('Tap to close');
  await tap(x + 1, y);
  await expect(tip).toHaveCount(0);
  expect(await pick()).toBe('random');
  await pen('mouseMoved', right, other.y + other.height - 4);
  await pen('mouseMoved', right, y);
  await expect(tip).toBeVisible();
  await expect(tip).not.toContainText('Tap to close');
});

test('the pause button works while a thumb is on the stick or a button, and a tap on its own pauses once', async ({
  page,
}) => {
  await openGame(page);
  await page.evaluate(() => {
    const k = window.starMelee;
    k.startMatch({ ships: [k.config.ships[0].id, k.config.ships[1].id], humans: [true, false], seed: 7 });
    const w = window as unknown as { __toggles: number; __clicks: string[] };
    w.__toggles = 0;
    w.__clicks = [];
    const toggle = k.togglePause;
    k.togglePause = () => {
      w.__toggles++;
      toggle.call(k);
    };
    document.addEventListener('click', (e) => w.__clicks.push((e.target as Element).id), true);
  });
  await tick(page);
  const cdp = await page.context().newCDPSession(page);
  const state = () => page.evaluate(() => window.starMelee.state);
  const seen = () =>
    page.evaluate(() => {
      const w = window as unknown as { __toggles: number; __clicks: string[] };
      return { toggles: w.__toggles, clicks: w.__clicks };
    });
  const pause = { ...(await centre(page, '#touch-pause')), id: 2 };

  for (const sel of ['#touch-stick', '#touch-primary']) {
    const thumb = { ...(await centre(page, sel)), id: 1 };
    await touch(cdp, 'touchStart', [thumb]);
    await touch(cdp, 'touchStart', [thumb, pause]);
    await touch(cdp, 'touchEnd', [pause]); // this finger lifts; the thumb stays
    await expect.poll(state, sel).toBe('paused');
    await touch(cdp, 'touchEnd', []);
    await page.evaluate(() => window.starMelee.togglePause());
    await expect(page.locator('#touch-pause')).toBeVisible();
  }

  // A finger that slides off the button before lifting has changed its mind.
  await touch(cdp, 'touchStart', [pause]);
  await touch(cdp, 'touchMove', [{ ...pause, y: pause.y + 120 }]);
  await touch(cdp, 'touchEnd', []);
  expect(await state()).toBe('playing');

  // One tap: paused once, and no click follows it onto the pause screen.
  const before = await seen();
  await page.locator('#touch-pause').tap();
  await expect.poll(state).toBe('paused');
  await page.waitForTimeout(400); // lint-ok sleep: a click after a tap comes within 300 ms
  expect(await state()).toBe('paused');
  expect(await seen()).toEqual({ toggles: before.toggles + 1, clicks: before.clicks });

  // Online the button stays up until both sides pause: no click may follow the tap there either, asking again.
  await page.evaluate(() => {
    const k = window.starMelee,
      w = window as unknown as { __toggles: number };
    k.togglePause();
    (window as unknown as { __toggle: () => void }).__toggle = k.togglePause;
    k.togglePause = () => {
      w.__toggles++;
    };
  });
  const asked = (await seen()).toggles;
  await page.locator('#touch-pause').tap();
  await expect.poll(async () => (await seen()).toggles).toBe(asked + 1);
  await page.waitForTimeout(400); // lint-ok sleep: as above
  expect(await seen()).toEqual({ toggles: asked + 1, clicks: before.clicks });
  await page.evaluate(() => {
    window.starMelee.togglePause = (window as unknown as { __toggle: () => void }).__toggle;
    window.starMelee.togglePause();
  });

  // A click with no touch (a screen reader, a mouse) pauses too.
  await page.evaluate(() => window.starMelee.togglePause());
  await page.locator('#touch-pause').evaluate((el: HTMLElement) => el.click());
  expect(await state()).toBe('paused');
});

test('Resume and Quit can be tapped while a thumb still rests where the stick was, and a tap on its own counts once', async ({
  page,
}) => {
  await openGame(page);
  await page.evaluate(() => {
    const k = window.starMelee;
    k.setRendering(false);
    k.startMatch({ ships: [k.config.ships[0].id, k.config.ships[1].id], humans: [true, false], seed: 7 });
    const w = window as unknown as { __toggles: number };
    w.__toggles = 0;
    const toggle = k.togglePause;
    k.togglePause = () => {
      w.__toggles++;
      toggle.call(k);
    };
  });
  await tick(page);
  const cdp = await page.context().newCDPSession(page);
  const state = () => page.evaluate(() => window.starMelee.state);
  const toggles = () => page.evaluate(() => (window as unknown as { __toggles: number }).__toggles);
  const thumb = { ...(await centre(page, '#touch-stick')), id: 1 };
  /** Pause with a second finger, leaving the thumb down, and return where `sel` is on the pause screen. */
  const pauseUnderThumb = async (sel: string) => {
    const pause = { ...(await centre(page, '#touch-pause')), id: 2 };
    await touch(cdp, 'touchStart', [thumb]);
    await touch(cdp, 'touchStart', [thumb, pause]);
    await touch(cdp, 'touchEnd', [pause]);
    await expect.poll(state).toBe('paused');
    return { ...(await centre(page, sel)), id: 3 };
  };

  // A second finger that drags away, even back onto the button, is no tap.
  const resume = await pauseUnderThumb('#btn-resume');
  await touch(cdp, 'touchStart', [thumb, resume]);
  await touch(cdp, 'touchMove', [thumb, { ...resume, x: resume.x + 30 }]);
  await touch(cdp, 'touchMove', [thumb, resume]);
  await touch(cdp, 'touchEnd', [resume]);
  expect(await state()).toBe('paused');
  await touch(cdp, 'touchEnd', []);

  // The thumb may lift first: the browser sends no click for this finger even then.
  await touch(cdp, 'touchStart', [thumb]);
  await touch(cdp, 'touchStart', [thumb, resume]);
  await touch(cdp, 'touchEnd', [thumb]);
  await touch(cdp, 'touchEnd', [resume]);
  await expect.poll(state).toBe('playing');
  await page.evaluate(() => window.starMelee.togglePause());

  // Nor when another finger lands and lifts while this one is on the button: the browser drops its own tap then.
  await touch(cdp, 'touchStart', [resume]);
  await touch(cdp, 'touchStart', [resume, thumb]);
  await touch(cdp, 'touchEnd', [thumb]);
  await touch(cdp, 'touchEnd', []);
  await expect.poll(state).toBe('playing');
  await page.evaluate(() => window.starMelee.togglePause());

  const before = await toggles();
  await touch(cdp, 'touchStart', [thumb, resume]);
  await touch(cdp, 'touchEnd', [resume]);
  await expect.poll(state).toBe('playing');
  expect(await toggles()).toBe(before + 1);
  await touch(cdp, 'touchEnd', []);

  const quit = await pauseUnderThumb('#btn-quit');
  await touch(cdp, 'touchStart', [thumb, quit]);
  await touch(cdp, 'touchEnd', [quit]);
  await expect.poll(state).toBe('menu');
  await touch(cdp, 'touchEnd', []);

  // With no other finger down it is the browser's click, once.
  await page.evaluate(() => {
    const k = window.starMelee;
    k.startMatch({ ships: [k.config.ships[0].id, k.config.ships[1].id], humans: [true, false], seed: 7 });
    k.togglePause();
  });
  const alone = await toggles();
  await page.locator('#btn-resume').tap();
  await expect.poll(state).toBe('playing');
  await page.waitForTimeout(400); // lint-ok sleep: a click after a tap comes within 300 ms
  expect(await toggles()).toBe(alone + 1);
});

test('two fingers on one button are one press', async ({ page }) => {
  await openGame(page);
  await page.evaluate(() => window.starMelee.setRendering(false));
  await page.evaluate(() => window.starMelee.pickSides('free'));
  const button = page.locator('#players .player').first().getByTitle('Bigger budget');
  await button.scrollIntoViewIfNeeded();
  await page.evaluate(() => {
    const w = window as unknown as { __presses: number };
    w.__presses = 0;
    document.addEventListener('click', () => w.__presses++, true);
  });
  const b = (await button.boundingBox())!;
  const one = { x: b.x + b.width / 2 - 4, y: b.y + b.height / 2, id: 1 },
    two = { ...one, x: one.x + 8, id: 2 };
  const cdp = await page.context().newCDPSession(page);
  // The second lifts first: the browser would have sent no click of its own for either.
  await touch(cdp, 'touchStart', [one]);
  await touch(cdp, 'touchStart', [one, two]);
  await touch(cdp, 'touchEnd', [two]);
  await touch(cdp, 'touchEnd', []);
  await page.waitForTimeout(400); // lint-ok sleep: as above
  expect(await page.evaluate(() => (window as unknown as { __presses: number }).__presses)).toBe(1);
});

test('the menu opens at its top, and picking a ship scrolls only the list', async ({ page }) => {
  await openGame(page);
  const menu = page.locator('#menu');
  const top = () => menu.evaluate((el) => el.scrollTop);
  expect(await top()).toBe(0);
  const last = await page.evaluate(() => {
    const k = window.starMelee;
    const id = k.config.ships.at(-1)!.id;
    k.choose(0, id);
    return id;
  });
  expect(await top()).toBe(0);
  const { card, list } = await page
    .locator('#players .ships')
    .first()
    .evaluate((el, id) => {
      const box = (e: Element) => {
        const r = e.getBoundingClientRect();
        return { top: r.top, bottom: r.bottom };
      };
      return { list: box(el), card: box(el.querySelector(`li[data-id="${id}"]`)!) };
    }, last);
  expect(card.top).toBeGreaterThanOrEqual(list.top - 1);
  expect(card.bottom).toBeLessThanOrEqual(list.bottom + 1);
});

test('a stat card opened between two fights closes when the next one starts, not before', async ({ page }) => {
  await openGame(page);
  await page.evaluate(() => {
    const k = window.starMelee;
    k.setMode('gauntlet');
    k.startMatch({ seed: 1 });
    k.world!.ships[0].invuln = 99;
    k.world!.damageShip(k.world!.ships[1], 999);
  });
  await tick(page, 230);
  await page.evaluate(() => window.starMelee.gauntlet.choose(0)); // (then the ways on are up, with their ships)
  const next = page.locator('#gauntlet-between [data-tip-ship]').first(),
    tip = page.locator('#ship-tip');
  await next.tap();
  await expect(tip).toBeVisible();
  await tick(page, 90);
  await expect(tip).toBeVisible();
  await page.evaluate(() => window.starMelee.gauntlet.choose(0));
  await tick(page, 2);
  expect(await page.evaluate(() => window.starMelee.state)).toBe('playing');
  await expect(tip).toHaveCount(0);
});

test("on a phone the running score stands beside the result, not over the buttons' room", async ({ page }) => {
  await openGame(page);
  await page.evaluate(() => {
    const k = window.starMelee;
    k.startMatch({ ships: [k.config.ships[0].id, k.config.ships[1].id], humans: [true, false], seed: 1 });
    k.world!.damageShip(k.world!.ships[1], 999);
  });
  await tick(page, 200);
  const middle = async (sel: string) => {
    const b = (await page.locator(sel).boundingBox())!;
    return b.y + b.height / 2;
  };
  expect(Math.abs((await middle('#tally')) - (await middle('#over p:has-text("crew left")')))).toBeLessThan(4);

  // After a melee between two teams, whose lists take more room, Rematch is still in view on a small phone.
  await page.setViewportSize({ width: 667, height: 311 });
  await page.evaluate(() => {
    const k = window.starMelee,
      ids = k.config.ships.map((s) => s.id);
    k.showMenu();
    k.setMode('melee');
    k.seating.setSides('teams');
    while (k.seating.crowd.length > 2) k.seating.removeSeat(2);
    k.seating.fleets[0].team = ids.slice(0, 1);
    k.seating.fleets[1].team = ids.slice(1, 7);
    k.startMatch({ seed: 1 });
    k.world!.damageShip(k.world!.ships[0], 999);
  });
  await tick(page, 200);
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
    expect(await page.evaluate(() => window.starMelee.picks[0].ship), `${width} px wide`).toBe(id);
    await page.evaluate(() => {
      const k = window.starMelee;
      k.setFilter(0, '');
      k.choose(0, k.config.ships[0].id);
    });
  }
});

test('on a phone the lists fill the height however little is in them', async ({ page }) => {
  await page.setViewportSize({ width: 932, height: 430 });
  await openGame(page);
  await page.evaluate(() => {
    const k = window.starMelee;
    k.setMode('melee');
    for (let i = 0; i < 40; i++) k.seating.stepBudget(0, -1);
  });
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
  const { x, y, width, height } = (await keep.boundingBox())!,
    touch = await page.context().newCDPSession(page);
  const finger = { x: 400, y: 5, id: 1 },
    tap = { x: x + width / 2, y: y + height / 2, id: 2 };
  for (const [type, touchPoints] of [
    ['touchStart', [finger]],
    ['touchStart', [finger, tap]],
    ['touchEnd', [finger]],
    ['touchEnd', []],
  ] as const)
    await touch.send('Input.dispatchTouchEvent', { type, touchPoints: [...touchPoints] });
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

for (const [i, whose] of ['your card, beside its Keep button', "a computer's card"].entries())
  test(`on the narrowest phone no word of a ship's name is broken in two on ${whose}`, async ({ page }) => {
    const ships = await everyShipInAFullMelee(page),
      names = page.locator(`.player[data-player="${i}"] .team-list .name`);
    await expect(names).toHaveCount(ships);
    const broken = await names.evaluateAll((all) =>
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
    expect(broken).toEqual([]);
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
  expect(await page.locator('#menu').evaluate((el) => el.scrollWidth - el.clientWidth), 'scrolls sideways').toBe(0);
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
  await page.evaluate(() => window.starMelee.connectOnline({ send() {}, close() {} } as unknown as NetLink, 0, 'TEST'));
  await expect(page.locator('#players .ready-tag').first()).toHaveCSS('pointer-events', 'none');
});

test('on a phone too short for the menu, Fight! stays in view as it scrolls', async ({ page }) => {
  await page.setViewportSize({ width: 568, height: 232 });
  await openGame(page);
  for (const down of [false, true]) {
    await page.locator('#players-room').evaluate((el, down) => {
      el.scrollTop = down ? el.scrollHeight : 0;
    }, down);
    await expect(page.locator('#btn-fight')).toBeInViewport({ ratio: 1 });
  }
});

test("on a phone too low for a large team online, the columns scroll above the menu's buttons, not behind them", async ({
  page,
}) => {
  await page.setViewportSize({ width: 667, height: 280 });
  await openGame(page);
  await page.evaluate(() => {
    const g = window.starMelee;
    g.connectOnline({ send() {}, close() {} } as unknown as NetLink, 0, 'TEST');
    g.setMode('melee');
    g.seating.setSides('pve');
    for (let i = 0; i < 2; i++) g.seating.addSeat('computer');
    g.render();
  });
  const room = page.locator('#players-room');
  expect(
    await room.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
      return el.scrollTop;
    }),
    'they scroll',
  ).toBeGreaterThan(20);
  expect(
    await page.evaluate(() => {
      const at = (sel: string) => document.querySelector(sel)!.getBoundingClientRect();
      return at('#menu-bar').top - at('#players-room').bottom;
    }),
  ).toBeGreaterThanOrEqual(0);
  expect(await page.locator('#menu').evaluate((el) => el.scrollHeight - el.clientHeight)).toBe(0);
});

test("on a phone the menu's buttons stand on the stars, without a bar behind them", async ({ page }) => {
  await openGame(page);
  await expect(page.locator('#menu-bar')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
});

test('on a phone nothing cuts off the glow of a player who is ready', async ({ page }) => {
  await page.setViewportSize({ width: 667, height: 311 });
  await openGame(page);
  await page.evaluate(() => {
    const g = window.starMelee;
    g.connectOnline({ send() {}, close() {} } as unknown as NetLink, 0, 'TEST');
    g.setMode('duel');
  });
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
  await page.evaluate(() => window.starMelee.lobby.open());
  await expect(page.locator('#join-code')).toHaveCSS('font-size', '16px');
  await page.evaluate(() => {
    const { lobby } = window.starMelee;
    lobby.showCode('ABCD');
    window.starMelee.render();
  });
  await expect(page.locator('#invite-link')).toHaveCSS('font-size', '16px');
});

test('fingers can not zoom the page, on the menu, in a fight or on the pause screen, but still scroll a list', async ({
  page,
}) => {
  await noPixels(page);
  // An iPhone lets fingers zoom whatever the viewport says, so the styles have to stop pinches by themselves: they get a page without that limit.
  await page.route(
    (url) => url.pathname === '/',
    async (route) => {
      const response = await route.fetch(),
        html = await response.text(),
        limit = ', maximum-scale=1, user-scalable=no';
      expect(html, 'an iPhone needs this not to zoom in on a small text box').toContain(limit);
      await route.fulfill({ response, body: html.replace(limit, '') });
    },
  );
  // A touch makes the game full screen, where Chromium never zooms: an iPhone has no full screen.
  await page.addInitScript(() => {
    Element.prototype.requestFullscreen = () => Promise.reject(new Error('refused'));
  });
  await openGame(page);
  const cdp = await page.context().newCDPSession(page);
  /** Drags one finger, or two apart or together, 100 px in small steps, as a browser only takes slow moves for a scroll or a pinch. */
  const drag = async ({ x, y }: { x: number; y: number }, fingers: 1 | 2, way: 'apart' | 'together' = 'apart') => {
    const at = (d: number): Point[] =>
      fingers === 1
        ? [{ x, y: y - d, id: 1 }]
        : [
            { x: x - 20 - d, y, id: 1 },
            { x: x + 20 + d, y, id: 2 },
          ];
    const steps = Array.from({ length: 11 }, (_, i) => at(i * 10));
    if (way === 'together') steps.reverse();
    await touch(cdp, 'touchStart', steps[0]);
    for (const step of steps.slice(1)) await touch(cdp, 'touchMove', step);
    await touch(cdp, 'touchEnd', []);
  };
  const zoomAfterPinch = async (sel: string) => {
    await drag(await centre(page, sel), 2);
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    return page.evaluate(() => visualViewport!.scale);
  };
  // Safari forgets what the page around it says inside anything that scrolls, so each of those has to say it itself.
  const zoomInSafari = () =>
    page.evaluate(() =>
      [...document.querySelectorAll('*')]
        .filter(
          (el) =>
            /auto|scroll/.test(getComputedStyle(el).overflow) &&
            !['none', 'pan-x pan-y'].includes(getComputedStyle(el).touchAction),
        )
        .map((el) => `${el.tagName}#${el.id}.${el.className}`),
    );
  const list = '.ships >> nth=0';
  expect(await zoomAfterPinch(list)).toBe(1);
  expect(await zoomInSafari()).toEqual([]);
  await drag(await centre(page, list), 1);
  await expect.poll(() => page.locator(list).evaluate((el) => el.scrollTop)).toBeGreaterThan(0);

  await page.evaluate(() => {
    const k = window.starMelee;
    k.startMatch({ ships: [k.config.ships[0].id, k.config.ships[1].id], humans: [true, false], seed: 7 });
  });
  await tick(page);
  for (const sel of ['#view', '#touch-controls']) expect(await zoomAfterPinch(sel), sel).toBe(1);
  await page.locator('#touch-pause').tap();
  await expect(page.locator('#pause')).toBeVisible();
  expect(await zoomAfterPinch('#pause')).toBe(1);
  expect(await zoomInSafari()).toEqual([]);

  // Safari also tells the page of a pinch, which is refused, but not once the page is zoomed in: that pinch may be the way out.
  const pinchRefused = () =>
    page.evaluate(() =>
      ['gesturestart', 'gesturechange'].map(
        (type) => !document.body.dispatchEvent(new Event(type, { bubbles: true, cancelable: true })),
      ),
    );
  expect(await pinchRefused()).toEqual([true, true]);
  await page.evaluate(() => window.starMelee.pauseOrWait());
  await expect(page.locator('#pause')).toBeHidden();
  await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 2 }); // however it got there
  await expect(page.locator('html')).toHaveClass(/zoomed/);
  expect(await pinchRefused()).toEqual([false, false]);
  const pannedTo = () => page.evaluate(() => [visualViewport!.pageLeft, visualViewport!.pageTop]),
    before = await pannedTo();
  await drag({ x: 211, y: 150 }, 1);
  expect(await pannedTo(), 'one finger still steers, and does not move the page').toEqual(before);
  await drag({ x: 211, y: 100 }, 2, 'together');
  await expect.poll(() => page.evaluate(() => visualViewport!.scale), 'a pinch in the fight zooms back out').toBe(1);
  await expect(page.locator('html')).not.toHaveClass(/zoomed/);
  expect(await zoomAfterPinch('#view')).toBe(1);
});

test("with Safari's Page Zoom set, a page nobody pinched does not count as zoomed in", async ({ page }) => {
  await noPixels(page);
  // (Page Zoom shows as a scale other than 1, which only a viewport like this gives Chromium.)
  await page.route(
    (url) => url.pathname === '/',
    async (route) => {
      const response = await route.fetch(),
        html = await response.text();
      await route.fulfill({
        response,
        body: html.replace(/(?<=name="viewport" content=")[^"]*/, 'width=563, initial-scale=1.5, minimum-scale=1.5'),
      });
    },
  );
  await openGame(page);
  expect(await page.evaluate(() => visualViewport!.scale)).toBeCloseTo(1.5, 1);
  await expect(page.locator('html')).not.toHaveClass(/zoomed/);
  expect(
    await page.evaluate(() =>
      document.body.dispatchEvent(new Event('gesturestart', { bubbles: true, cancelable: true })),
    ),
  ).toBe(false);
});

test.describe('with a mouse or trackpad', () => {
  test.use({ hasTouch: false, isMobile: false });
  test('a pinch on the trackpad of a Mac may zoom', async ({ page }) => {
    await noPixels(page);
    await openGame(page);
    expect(
      await page.evaluate(() =>
        document.body.dispatchEvent(new Event('gesturestart', { bubbles: true, cancelable: true })),
      ),
    ).toBe(true);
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
  await page.evaluate(() => {
    const k = window.starMelee;
    k.setRendering(false);
    k.startMatch({ seed: 1 });
    k.tick(1 / 60);
    k.togglePause();
  });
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
  await page.evaluate(() => {
    const k = window.starMelee;
    k.touchUi = false;
    k.render();
    return document.exitFullscreen();
  });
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
    await page.evaluate(() => {
      const k = window.starMelee;
      k.setRendering(false);
      k.startMatch({ seed: 1 });
      k.tick(1 / 60);
      k.togglePause();
    });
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

test('hosting on a phone, the link goes to the share sheet, and the screen stays lit while waiting or watching', async ({
  page,
}) => {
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
  await openGame(page);
  const lit = () => page.evaluate(() => (window as Window & { lit?: number }).lit);
  await page.evaluate(() => window.starMelee.lobby.open());
  expect(await lit()).toBe(0);
  await page.evaluate(() => {
    const { lobby } = window.starMelee;
    Object.assign(lobby, { pending: { close() {} }, role: 'join' });
    window.starMelee.render();
  });
  expect(await lit(), 'not while joining').toBe(0);
  await page.evaluate(() => {
    // as once the server has given the room its code
    const { lobby } = window.starMelee;
    Object.assign(lobby, { pending: { close() {} }, role: 'host' });
    lobby.showCode('ABCD');
    lobby.setStatus('Waiting');
  });
  await expect.poll(lit).toBe(1);
  await page.locator('#btn-share-link').tap();
  const link = await page.locator('#invite-link').inputValue();
  expect(await page.evaluate(() => (window as Window & { shared?: ShareData[] }).shared!.map((s) => s.url))).toEqual([
    link,
  ]);
  // Closing the sheet is no failure; anything else is, and says what to do.
  const status = page.locator('#online-status');
  for (const [refuse, says] of [
    ['AbortError', 'Waiting'],
    ['NotAllowedError', 'Could not share the link. Copy it instead.'],
  ]) {
    await page.evaluate((r) => {
      (window as Window & { refuse?: string }).refuse = r;
    }, refuse);
    await page.locator('#btn-share-link').tap();
    await expect
      .poll(() => page.evaluate(() => (window as Window & { shared?: ShareData[] }).shared!.length))
      .toBe(refuse === 'AbortError' ? 2 : 3);
    await expect(status).toHaveText(says);
  }
  // Worse news that comes while the sheet is up is not replaced by its failure.
  await page.evaluate(() => {
    let fail = () => {};
    Object.assign(window, { failShare: () => fail() });
    navigator.share = () =>
      new Promise((_, no) => {
        fail = () => no(new DOMException('', 'DataError'));
      });
  });
  await page.locator('#btn-share-link').tap();
  await page.evaluate(async () => {
    window.starMelee.lobby.setStatus('Lost', true);
    (window as unknown as { failShare(): void }).failShare();
    await new Promise((done) => setTimeout(done));
  }); // (the game has heard of it)
  await expect(status).toHaveText('Lost');
  // The browser lets go of the light while the page is hidden: it is asked again.
  await page.evaluate(() => {
    const w = window as Window & { lit?: number; lock?: { released: boolean } };
    w.lock!.released = true;
    w.lit!--;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect.poll(lit).toBe(1);
  await page.evaluate(() => window.starMelee.leaveOnline());
  await expect.poll(lit).toBe(0);
  // Safari refuses a page that wasn't just tapped, as for a spectator who came by a link: the first tap gets it.
  await page.evaluate(() => {
    (window as Window & { refuse?: string }).refuse = 'light';
  });
  await page.evaluate(() =>
    window.starMelee.connectOnline({ send() {}, close() {} } as unknown as NetLink, -1 /* SPECTATOR */, 'TEST'),
  );
  expect(await page.evaluate(() => window.starMelee.spectating)).toBe(true);
  expect(await lit()).toBe(0);
  await page.evaluate(() => {
    (window as Window & { refuse?: string }).refuse = '';
  });
  await page.locator('#net-info .truncate >> nth=0').tap();
  await expect.poll(lit).toBe(1);
  // Nobody watches any more, before the browser has answered: it is let go once it does.
  await page.evaluate(() => {
    const { screenLight } = window.starMelee;
    screenLight.keepOn(false);
    screenLight.keepOn(true);
    screenLight.keepOn(false);
  });
  await expect.poll(lit).toBe(0);
});

test('typing a room code is not switching to a keyboard', async ({ page }) => {
  await openGame(page);
  await page.evaluate(() => window.starMelee.lobby.open());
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
    await page.evaluate(() => window.starMelee.lobby.open());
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
  await page.evaluate(() => {
    const k = window.starMelee;
    k.lobby.open();
    k.toast('Lost connection to the other player.', 30000);
  });
  await page.locator('#join-code').tap();
  const toast = (await page.locator('#toast').boundingBox())!,
    box = (await page.locator('#join-code').boundingBox())!;
  expect(toast.y).toBeGreaterThan(box.y + box.height);
  await page.locator('#join-code').fill('ab');
  await page.locator('#online-join button').tap(); // the toast must not come back up over Join before the tap is over
  await expect(page.locator('#online-status')).not.toBeEmpty();
});

test('a tap on a message in the menu closes it, and the next presses the button it lay over', async ({ page }) => {
  await page.setViewportSize({ width: 667, height: 311 });
  await openGame(page);
  await page.evaluate(() => {
    const g = window.starMelee;
    g.setMode('melee');
    g.picks[0].team = g.config.ships.slice(0, 4).map((s) => s.id);
    g.toast('The other player left. The host is waiting for someone else to join.', 60_000);
  });
  // The middle of the bit of a "Keep" that lies under the message.
  const spot = await page.evaluate(() => {
    const m = document.querySelector('#toast')!.getBoundingClientRect(),
      keep = [...document.querySelectorAll('button[aria-label^="Keep"]')]
        .map((b) => b.getBoundingClientRect())
        .find((b) => b.right > m.left + 8 && b.left < m.right && b.top < m.bottom - 8 && b.bottom > m.top + 8)!;
    return {
      x: (Math.max(keep.left, m.left) + Math.min(keep.right, m.right)) / 2,
      y: (Math.max(keep.top, m.top) + Math.min(keep.bottom, m.bottom)) / 2,
    };
  });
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
  await page.evaluate(() =>
    window.starMelee.toast('Your room code has stopped working, so nobody else can join.', 60_000),
  );
  const message = (await page.locator('#toast').boundingBox())!,
    fight = (await page.locator('#btn-fight').boundingBox())!;
  const x = Math.max(message.x, fight.x) + 10;
  await page.touchscreen.tap(x, message.y + message.height - 4);
  await page.touchscreen.tap(x, fight.y + 4);
  await expect(page.locator('#toast')).toHaveCount(0);
  expect(await page.evaluate(() => window.starMelee.state)).not.toBe('playing');
});

test('the text of a message can be selected with the mouse on a laptop with a touch screen', async ({ page }) => {
  await openGame(page);
  await page.evaluate(() => {
    const g = window.starMelee;
    g.touchUi = true;
    g.toast('Send your friends the room code: ABCDE', 60_000);
  });
  const text = (await page.locator('#toast > span').boundingBox())!;
  await page.mouse.move(text.x + 2, text.y + text.height / 2);
  await page.mouse.down();
  await page.mouse.move(text.x + text.width - 2, text.y + text.height / 2);
  await page.mouse.up();
  expect(await page.evaluate(() => getSelection()!.toString())).toContain('room code');
});

test('a tap beside Reload leaves its message up, and the ✕ closes it', async ({ page }) => {
  await openGame(page);
  await page.evaluate(() => window.starMelee.toast('Your copy of the game is older.', 60_000, true));
  await page.locator('#toast > span').tap();
  await expect(page.locator('#btn-toast-action')).toBeVisible();
  await page.locator('#btn-toast-close').tap();
  await expect(page.locator('#toast')).toHaveCount(0);
});

test('a room code box that went while typed in leaves nothing behind', async ({ page }) => {
  await openGame(page);
  await page.evaluate(() => window.starMelee.lobby.open());
  const resting = (await page.locator('#join-code').boundingBox())!;
  await page.locator('#join-code').tap();
  await page.evaluate(() => {
    const { lobby } = window.starMelee;
    lobby.code = 'ABCDE';
    lobby.setStatus('');
  }); // the room opened meanwhile
  await expect(page.locator('#room-code')).toBeVisible();
  await page.evaluate(() => {
    const { lobby } = window.starMelee;
    lobby.code = null;
    lobby.setStatus('');
  });
  expect(await page.locator('#join-code').boundingBox()).toEqual(resting);
  await page.locator('#join-code').tap();
  await expect.poll(async () => (await page.locator('#join-code').boundingBox())!.y).toBeLessThan(20);
});

test('turning the phone upright pauses a local fight, which waits to be resumed once it is sideways again', async ({
  page,
}) => {
  await openGame(page);
  await page.evaluate(() => {
    const k = window.starMelee;
    k.startMatch({ ships: [k.config.ships[0].id, k.config.ships[1].id], humans: [true, false], seed: 1 });
  });
  await tick(page, 5);
  const state = () => page.evaluate(() => window.starMelee.state);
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
  await page.evaluate(() => {
    const k = window.starMelee;
    k.setRendering(false);
    k.startMatch({ ships: ['red_marlin', 'bastion_carrier'], humans: [true, false], seed: 1 });
  });
  const speaker = page.locator('#sound-toggle'),
    slider = page.locator('#volume input');
  await page.touchscreen.tap(300, 200); // lets sound start
  await page.waitForFunction(() => window.starMelee.sound.ready);
  await page.evaluate(() => window.starMelee.togglePause());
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
  await page.evaluate(() => window.starMelee.startMatch());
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

test('on the narrowest phone the button for repair crates shows how many are left', async ({ page }) => {
  await noPixels(page);
  await page.setViewportSize({ width: 667, height: 311 });
  await openGame(page);
  await page.evaluate(() => {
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
  const button = page.locator('#btn-help-crate');
  await expect(button).toHaveText('Repair crate ×2');
  // How far its words reach, cut off or not, and where the room for them ends.
  const { words, end } = await button.evaluate((b) => {
    const text = document.createRange(),
      { paddingRight, borderRightWidth } = getComputedStyle(b);
    text.selectNodeContents(b);
    return {
      words: Math.max(...[...text.getClientRects()].map((r) => r.right)),
      end: b.getBoundingClientRect().right - parseFloat(paddingRight) - parseFloat(borderRightWidth),
    };
  });
  expect(words).toBeLessThan(end + 0.1); // (a hair for rounding)
});

/** How high the area is where a finger hits each of the buttons `sel` finds, and the buttons of the menu that something else covers a corner of. */
const touchAreas = (page: Page, sel: string) =>
  page.evaluate((sel) => {
    const on = (x: number, y: number) => document.elementFromPoint(x, y)?.closest('button');
    const heights = [...document.querySelectorAll<HTMLElement>(sel)].map((button) => {
      button.scrollIntoView({ block: 'nearest' });
      const r = button.getBoundingClientRect(),
        x = r.x + r.width / 2;
      let top = r.y + r.height / 2,
        bottom = top;
      while (on(x, top - 1) === button) top--;
      while (on(x, bottom + 1) === button) bottom++;
      return bottom - top;
    });
    const covered = [
      ...document.querySelectorAll<HTMLElement>('#menu button:not(.keep)' /* whose own areas reach the next ship's */),
    ]
      .filter((button) => {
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
      })
      .map((button) => button.textContent);
    return { heights, covered };
  }, sel);

for (const [sides, sel] of [
  ['free', '.seat .remove, .seat .skill button'],
  ['teams', '.pilot button, .swap-roles'],
] as const) {
  test(`on the narrowest phone the melee's seat buttons take a finger's touch (${sides})`, async ({ page }) => {
    await page.setViewportSize({ width: 667, height: 311 });
    await openGame(page);
    await page.evaluate((sides) => {
      const g = window.starMelee;
      g.setMode('melee');
      g.seating.setSides(sides);
      if (sides === 'teams') g.seating.setGoal({ kind: 'convoy' });
      while (g.seating.crowd.length < 4) g.seating.addSeat('computer');
      g.render();
    }, sides);
    const { heights, covered } = await touchAreas(page, sel);
    expect(heights.length).toBeGreaterThan(3);
    expect(Math.min(...heights)).toBeGreaterThanOrEqual(26); // (about half as much again as is drawn: two rows of chips have no more between them)
    expect(covered).toEqual([]);
  });
}
