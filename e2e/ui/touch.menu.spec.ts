// The menu on a phone and by touch: its lists, its buttons, and what it leaves out for want of room.
import { test, expect, goOnline, middleOf, openGame, pickedShip, spill, tick, toEditor } from '../support/fixtures.ts';
import { fingersOn } from '../support/fingers.ts';
import type { Locator, Page } from '@playwright/test';
import type { PlayerNumber } from '../../src/config/players.ts';

// A phone held sideways.
test.use({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });

/** The first player picks the last ship of the list: its id. */
const pickTheLastShip = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee;
    const id = k.config.ships.at(-1)!.id;
    k.choose(0 as PlayerNumber, id);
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
    k.setFilter(0 as PlayerNumber, '');
    k.choose(0 as PlayerNumber, k.config.ships[0].id);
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
    for (let i = 0; i < 40; i++) k.seating.stepBudget(0 as PlayerNumber, -1);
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

/** Keep the next touchend, to ask whether the page refused the browser its own click for it. */
async function catchTouchEnd(page: Page) {
  await page.evaluate(() =>
    window.addEventListener('touchend', (e) => {
      (window as { lifted?: Event }).lifted = e;
    }),
  );
  return () => page.evaluate(() => (window as { lifted?: Event }).lifted!.defaultPrevented);
}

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
