// The campaign's screens in a browser: the map that is drawn, its buttons, clicks and layout. (The flow and the words:
// integration/campaign/; its rules: unit/src/campaign/.)
import {
  test,
  expect,
  frames,
  hold,
  middle,
  mouseNoticed,
  noPixels,
  openGame,
  spill,
  tickUntil,
  waitForGame,
  WELL_EQUIPPED,
  drawn,
  setTouchUi,
  scrollTo,
} from '../support/fixtures.ts';
import { lookAway, showConvoy, showTransport, showWayOut, showWreck } from '../support/missions.ts';
import { plainPictures } from '../support/fakes/painter.ts';
import { mapSize, placeOf } from '../../src/campaign/ui/campaign-map.ts';
import type { Locator, Page } from '@playwright/test';

interface Hex {
  row: number;
  col: number;
}
type Box = NonNullable<Awaited<ReturnType<Locator['boundingBox']>>>;

/**
 * Stop the page's clock, `ms` later than it was, for the dates of its events too: long enough, unless told otherwise, that a click
 * is no longer the second of a double one. It only goes on by this, so a slow machine changes nothing.
 */
const later = (page: Page, ms = 550) =>
  page.evaluate((ms) => {
    const at = new Event('now').timeStamp + ms;
    Object.defineProperty(Event.prototype, 'timeStamp', { configurable: true, get: () => at });
  }, ms);
/** Where a hex is on the page. */
const spot = async (page: Page, h: Hex) => {
  const box = (await page.locator('#map').boundingBox())!,
    map = await page.evaluate(() => window.starMelee.campaign.run!.rules.map);
  const { x, y } = placeOf(h, mapSize(map, box));
  return { x: box.x + x, y: box.y + y };
};
/** A new campaign is under way, with nothing in front of the map. */
const setOut = (page: Page) =>
  page.evaluate(() => {
    window.starMelee.setMode('campaign');
    window.setOut(7);
  });
/** Change the game's state as `what` says, and have the page show it. (`what` runs in the page: it can use nothing from outside.) */
const changeGame = (page: Page, what: (g: Window['starMelee']) => void) =>
  page.evaluate(`(${what})(window.starMelee); window.starMelee.render()`);
const turnOf = (page: Page) => page.evaluate(() => window.starMelee.campaign.run!.state.turn);
const arkHex = (page: Page) => page.evaluate(() => window.starMelee.campaign.run!.state.ark);
const fleetSize = (page: Page) => page.evaluate(() => window.starMelee.campaign.run!.state.fleet.length);
/** The id of what has the keyboard's focus, or the tag's name if it has none. */
const focused = (page: Page) => page.evaluate(() => document.activeElement!.id || document.activeElement!.tagName);
const scrollTop = (of: Locator) => of.evaluate((el) => el.scrollTop);
const scrollToEnd = (of: Locator) =>
  of.evaluate((el) => {
    el.scrollTop = 9999;
  });

/** A new easy campaign, begun by mouse: the ark's first mod is picked, and it is then well equipped. */
async function beginEasyCampaign(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Campaign' }).click();
  await expect(page.locator('#campaign-panel')).toContainText('A new campaign');
  await page.locator('#campaign-difficulty').getByRole('button', { name: 'Easy' }).click();
  await page.locator('#btn-fight').click();
  expect(await page.evaluate(() => window.starMelee.campaign.run!.state.difficulty)).toBe('easy');
  await page.evaluate(() => window.starMelee.campaign.startNew(7)); // always the same galaxy
  // The ark's first mod is picked before anything else.
  const pick = page.locator('#mod-choices li button').first(),
    picked = await pick.locator('b').innerText();
  await pick.click();
  await expect(page.locator('#mods')).toContainText(picked);
  await expect(page.locator('#mod-choices')).toHaveCount(0);
  await page.locator('#map-ark-done').click();
  await page.evaluate((mods) => {
    window.starMelee.campaign.run!.state.mods = mods;
  }, WELL_EQUIPPED);
}

async function moveTheArkAndEndTheTurn(page: Page): Promise<void> {
  const start = await arkHex(page),
    to = { row: start.row, col: start.col + 1 };
  const { x, y } = await spot(page, to);
  await page.mouse.click(x, y);
  // While the player picks a way for a probe, a double click moves nothing.
  await page.locator('#map-aim').click();
  await page.mouse.dblclick(x, y);
  expect(await arkHex(page)).toEqual(start);
  await page.locator('#map-aim-off').click();
  await page.locator('#map-move').click();
  expect(await arkHex(page)).toEqual(to);
  await changeGame(page, (g) => {
    const run = g.campaign.run!;
    run.state.moved = run.ark.moves; // (all its moves, so that a click is enough)
  });
  await page.locator('#map-end').click();
}

/**
 * The button that was clicked doesn't take the Space that is meant for the map, and nothing scrolls by it: not the map either,
 * which Tab goes to where it is larger than its room.
 */
async function spaceGoesToTheMap(page: Page): Promise<void> {
  await page.evaluate(() =>
    addEventListener('keydown', (e) => {
      document.title += ` ${e.code} ${e.defaultPrevented}`;
    }),
  );
  await page.keyboard.press('Space');
  await page.locator('#map-room').evaluate((room) => {
    room.tabIndex = 0;
    room.focus();
  });
  await page.keyboard.press('Space');
  await expect(page).toHaveTitle(/ Space true Space true$/);
  expect(await turnOf(page)).toBe(2);
}

/** A ship that turns up under the mouse after a click, as one that caught the ark, shows its card only once the mouse moves. */
async function noCardUntilTheMouseMoves(page: Page): Promise<void> {
  const end = (await page.locator('#map-end').boundingBox())!,
    tip = page.locator('#ship-tip');
  await page.evaluate(({ x, y, width, height }) => {
    const ship = document.body.appendChild(document.createElement('div'));
    ship.dataset.tipShip = 'iron_swarm';
    ship.id = 'turned-up';
    ship.style.cssText = `position:fixed;z-index:99;left:${x}px;top:${y}px;width:${width}px;height:${height}px`;
  }, end);
  await mouseNoticed(page, middle(end));
  await expect(tip).toHaveCount(0);
  await page.mouse.move(end.x + end.width / 2 + 3, end.y + end.height / 2);
  await expect(tip).toContainText('Iron Swarm');
  await page.evaluate(() => document.querySelector('#turned-up')!.remove());
  await page.mouse.move(5, 5);
}

/** From now on the title says which docks move or light up, and from how far below. (With pictures at once: a ship without one doesn't fly.) */
async function recordDocks(page: Page): Promise<void> {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.evaluate(() => {
    const { animate } = Element.prototype,
      g = window.starMelee,
      canvas = document.createElement('canvas'),
      url = canvas.toDataURL();
    Object.assign(g.portraits, { ship: () => ({ canvas, url }) });
    document.title = 'Moved:';
    Element.prototype.animate = function (frames, how) {
      const dock = this.closest('#docks li'),
        up = /translate\(.*px, (\d+)/.exec(String((frames as Keyframe[])[0].transform))?.[1];
      document.title += ` ${up ? `up ${up}` : 'lit'} ${[...document.querySelectorAll('#docks li')].indexOf(dock!)}`;
      return animate.call(this, frames, how);
    };
  });
}

/** A second player at the keyboard picks a ship too, and no button sticks out. */
async function twoShareTheFleet(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Two fly' }).click();
  const third = await page.evaluate(() => window.starMelee.campaign.run!.state.fleet[2].id);
  const give = page.getByRole('button', { name: /^Player 2 flies the/ }).nth(2);
  await give.click();
  expect(await page.evaluate(() => window.starMelee.campaign.run!.state.fleet[1].id)).toBe(third);
  await give.click(); // back again, as the two have swapped
  expect(await buttonsStickingOut(page)).toBe(0);
  await page.getByRole('button', { name: 'One flies' }).click();
}
const buttonsStickingOut = (page: Page) =>
  page
    .locator('#fleet li button, #who-flies button')
    .evaluateAll(
      (all) =>
        all.filter(
          (b) =>
            b.getBoundingClientRect().right >
            (b.closest('li') ?? document.querySelector('#fleet li')!).getBoundingClientRect().right + 0.5,
        ).length,
    );

async function buildAShip(page: Page): Promise<void> {
  await page.locator('#map-build').click();
  const build = page.getByRole('button', { name: 'Build the Iron Swarm' });
  await build.dblclick(); // not enough
  expect(await fleetSize(page)).toBe(3);
  await build.focus(); // which the mouse takes away
  await hold(page, build);
  // It flies up from its row to the fourth of the six docks, which then lights up. Nothing flew as the list opened.
  await expect(page).toHaveTitle(/^Moved: up [1-9]\d+ 3 lit 3$/);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  expect(await docksAsAShipDocks(page), 'no flight with reduced motion').toBe('Moved: lit 4');
  await expect(page.locator('#docks li')).toHaveCount(6);
  await expect(page.locator('#docks li[title]')).toHaveCount(4);
}
/** What the docks do (see recordDocks) as one more ship comes to the fleet, and goes again. */
const docksAsAShipDocks = (page: Page) =>
  page.evaluate(() => {
    const g = window.starMelee,
      { fleet } = g.campaign.run!.state;
    document.title = 'Moved:';
    fleet.push({ id: 'iron_swarm', crew: 1 });
    g.render();
    fleet.pop();
    g.render();
    return document.title;
  });

/** What Tab goes to clears the docks, also when a window of another width wraps them. */
async function docksStayClearOfTheFocus(page: Page): Promise<void> {
  const clears = () =>
    page.evaluate(
      () =>
        parseFloat(document.querySelector<HTMLElement>('#map-panel')!.style.scrollPaddingTop) -
        document.querySelector<HTMLElement>('#docks')!.offsetHeight,
    );
  const { width, height } = page.viewportSize()!,
    tall = () => page.locator('#docks').evaluate((el) => el.clientHeight),
    rows = await tall();
  await changeGame(page, (g) => {
    g.campaign.run!.rules.ark.docks += 4;
  });
  await expect.poll(clears).toBe(4);
  expect(await tall()).toBeGreaterThan(rows);
  await page.setViewportSize({ width: 700, height });
  await expect.poll(tall).toBe(rows);
  await expect.poll(clears).toBe(4);
  await changeGame(page, (g) => {
    g.campaign.run!.rules.ark.docks -= 4;
  });
  await page.setViewportSize({ width, height });
}

/** No button moves from under the mouse when the ark runs out of people or metal, whatever font there is. */
async function buildButtonsStayPut(page: Page): Promise<void> {
  for (const letterSpacing of ['', '1.5px'])
    expect(await asTheArkRunsOut(page, letterSpacing)).toEqual({ moved: [0, 0, 0, 0], hidden: 0, inSight: true });
  await page.locator('#map-build-done').click();
  await expect(page.locator('#fleet li')).toHaveCount(4);
}
/**
 * In the list of ships to build, with all of them known, as the ark has less and less: how many buttons have `moved` each
 * time, how many are `hidden` under the docks as Tab goes back to them, and whether the docks stay `inSight`.
 */
const asTheArkRunsOut = (page: Page, letterSpacing: string) =>
  page.evaluate((letterSpacing) => {
    document.body.style.letterSpacing = letterSpacing;
    const g = window.starMelee,
      { state } = g.campaign.run!,
      { metal, crew, blueprints } = state;
    const tops = (has: { metal: number; crew: number }) => {
      Object.assign(state, has);
      g.render();
      return [...document.querySelectorAll('[aria-label^="Build the"]')].map((b) => b.getBoundingClientRect().top);
    };
    state.blueprints = g.config.ships.map((s) => s.id);
    const before = tops({ metal: 500, crew: 500 }),
      after = [
        { metal: 500, crew: 14 },
        { metal: 40, crew: 5 },
        { metal: 20, crew: 0 },
        { metal: 0, crew: 0 },
      ].map(tops);
    tops({ metal: 500, crew: 500 });
    // The docks stay in sight, and never over the button that Tab goes back to.
    const buttons = [...document.querySelectorAll<HTMLElement>('[aria-label^="Build the"]')],
      docks = document.querySelector('#docks')!,
      panel = document.querySelector('#map-panel')!;
    const hidden = buttons.reverse().filter((b) => {
      b.focus();
      return b.getBoundingClientRect().top < docks.getBoundingClientRect().bottom;
    });
    panel.scrollTop = 9999;
    const away = docks.getBoundingClientRect().top - panel.getBoundingClientRect().top;
    panel.scrollTop = 0;
    state.blueprints = blueprints;
    tops({ metal, crew });
    document.body.style.letterSpacing = '';
    return {
      moved: after.map((now) => now.filter((top, i) => Math.abs(top - before[i]) > 1).length),
      hidden: hidden.length,
      inSight: Math.abs(away) < 20,
    };
  }, letterSpacing);

async function leadAndCrew(page: Page): Promise<void> {
  await page.locator('#fleet li').nth(1).getByRole('button', { name: 'Lead' }).click();
  await expect(page.locator('#fleet li').first()).toContainText('Chrome Raider');

  await changeGame(page, (g) => {
    for (const f of g.campaign.run!.state.fleet.slice(0, 2)) f.crew -= 2;
    g.campaign.news = { metal: 5, crew: 0, blueprints: [], lost: [] };
  });
  const top = () =>
      page
        .locator('#fleet li')
        .first()
        .evaluate((el) => el.getBoundingClientRect().top),
    before = await top();
  await page.getByRole('button', { name: 'Crew all +4' }).click();
  expect(await top(), 'the news above stays').toBe(before);
  expect(
    await page.evaluate(() => {
      const c = window.starMelee.campaign.run!;
      return c.state.fleet.map((f) => c.shortOf(f));
    }),
  ).toEqual([0, 0, 0, 0]);
}

/** The ark is at a planet that is not yet taken, and nobody comes by. */
const arriveAtAPlanet = (page: Page) =>
  page.evaluate(() => {
    const g = window.starMelee,
      c = g.campaign.run!,
      { row, col } = c.state.places.filter((p) => c.kindOf(p).look === 'planet').sort((p, q) => q.col - p.col)[0]; // (far enough along for all its guards to fight at once)
    c.state.ark = { row, col };
    c.state.seen.push(row * c.rules.map.width + col);
    c.state.places = c.state.places.filter((p) => !c.kindOf(p).moves);
    c.state.noticed = [];
    g.keys.clearPressed(); // (the Space of before)
    g.campaign.pointAt({ row, col });
  });
/** Whether the fleet has done something this turn: with nothing else left to do, a click then ends it. */
const setActed = (page: Page, acted: boolean) =>
  page.evaluate((acted) => {
    const g = window.starMelee;
    g.campaign.run!.state.acted = acted;
    g.render();
  }, acted);

/** With the planet still to take, a click on "End turn" is not enough. */
async function aClickDoesNotEndTheTurn(page: Page): Promise<void> {
  const now = await turnOf(page);
  await page.locator('#map-end').click();
  await frames(page, 70);
  expect(await turnOf(page)).toBe(now);
  await hold(page, page.locator('#map-end'));
  expect(await turnOf(page)).toBe(now + 1);
}

/** So with the keyboard's focus on it, which it keeps when a press is enough and when it isn't any more: no Space gets past it to the map. */
async function endTurnKeepsTheSpace(page: Page): Promise<void> {
  const end = page.locator('#map-end'),
    now = await turnOf(page);
  await end.focus();
  await hold(page, end);
  expect(await turnOf(page)).toBe(now + 1);
  await setActed(page, true);
  await end.focus();
  await page.keyboard.press('Space');
  expect(await turnOf(page)).toBe(now + 2);
  await expect(end).toBeFocused();
  await page.keyboard.press('Space');
  await frames(page, 60);
  expect(await page.evaluate(() => window.starMelee.state)).toBe('between');
}

/** Letting go of it once it has done its work is no click, if by then a click would be enough. */
async function lettingGoIsNoClick(page: Page): Promise<void> {
  const end = page.locator('#map-end');
  for (const [press, letGo] of [
    [() => page.mouse.down(), () => page.mouse.up()],
    [() => page.keyboard.down('Space'), () => page.keyboard.up('Space')],
  ]) {
    const was = await turnOf(page);
    await end.hover();
    await end.focus();
    await press();
    await frames(page, 70);
    await setActed(page, true);
    await letGo();
    expect(await turnOf(page)).toBe(was + 1);
    await setActed(page, false);
  }
}

/** The fight counts down, and the word that launches the fleet flies out of the ship. */
async function launchIntoFight(page: Page): Promise<void> {
  await page.locator('#map-option-0').click();
  expect(await page.evaluate(() => window.starMelee.state)).toBe('playing');
  await expect(page.locator('#countdown [data-number]')).toHaveText('3');
  await frames(page, 190);
  await expect(page.locator('#countdown [data-number]')).toHaveText('Go!');
  const ship = await page.evaluate(() => window.starMelee.launchSpot(0)!),
    from = await page
      .locator('[data-launch]')
      .evaluate((el: HTMLElement) => ['--dx', '--dy'].map((name) => parseFloat(el.style.getPropertyValue(name))));
  const rest = (await page.locator('#countdown .launched').boundingBox())!; // (motion is reduced here: it is where it comes to rest)
  expect(
    Math.hypot(rest.x + rest.width / 2 + from[0] - ship.x, rest.y + rest.height / 2 + from[1] - ship.y),
    'it comes out of the ship, which has hardly moved since',
  ).toBeLessThan(20);
  await expect(page.locator('#countdown .launched')).toHaveText('Go!');
}

async function countdownFitsSmallWindows(page: Page): Promise<void> {
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: 640, height: 480 });
  const card = (await page.locator('#hud .p2').boundingBox())!,
    below = "below the ships' cards in a small window";
  const numberTop = async () => (await page.locator('#countdown [data-number]').boundingBox())!.y;
  expect(await numberTop(), below).toBeGreaterThan(card.y + card.height);
  await page.setViewportSize({ width: 560, height: 340 });
  expect(await numberTop(), below).toBeGreaterThan(card.y + card.height);
  await page.setViewportSize({ width: 800, height: 300 });
  const low = (await page.locator('#countdown [data-number]').boundingBox())!;
  expect(low.y + low.height, 'and all of it in a very low one').toBeLessThanOrEqual(300);
  await page.setViewportSize(size);
}

/** The ark helps once, by mouse: its buttons take no focus, which Space and Enter would press in the fight. */
async function callTheArkInAFightWithAClock(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Call the ark' }).click();
  // (As if it were a fight in which the ark's ships have to hold out, with its clock.)
  await changeGame(page, (g) => {
    Object.assign(g.world!, { holdOut: { side: 0, seconds: g.world!.time + 80 } });
  });
  await expect(page.locator('#hold-clock')).toHaveText('Hold out: 80 s');
  await frames(page, 120);
  await expect(page.locator('#hold-clock')).toHaveText(/^Hold out: 7[89] s$/);
}

/** What of `what` lies over something that it should keep clear of, or sticks out of the window. */
const coveringSomething = (page: Page, what: string) =>
  page.evaluate((what) => {
    const box = (el: Element) => el.getBoundingClientRect(),
      others = [...document.querySelectorAll('#hud [data-keep-clear], #sound-toggle, #ark-bar button, #hold-clock')],
      over = (a: DOMRect, b: DOMRect) =>
        a.width > 0 && b.width > 0 && b.left < a.right && b.right > a.left && b.top < a.bottom && b.bottom > a.top;
    return [...document.querySelectorAll(what)].flatMap((e) => {
      const b = box(e),
        under = others.filter((o) => o !== e && !o.contains(e) && over(box(o), b));
      return b.left < 0 || b.right > innerWidth || under.length
        ? [`${e.id || e.textContent} over ${under.map((o) => o.id || o.className)}`]
        : [];
    });
  }, what);
/** In windows of these sizes (width, height, whether it is a touch screen), `what` lies over nothing. */
async function expectClear(
  page: Page,
  sizes: (readonly [number, number, boolean])[],
  what = '#ark-bar button, #hold-clock',
): Promise<void> {
  for (const [width, height, touch] of sizes) {
    await page.setViewportSize({ width, height });
    await setTouchUi(page, touch);
    expect(await coveringSomething(page, what), `${what} lie over nothing at ${width}x${height}`).toEqual([]);
  }
}

async function theArkBarIsClear(page: Page): Promise<void> {
  await expectClear(page, [
    [500, 700, false],
    [640, 480, false],
    [744, 560, true],
  ]);
}

async function takingOverIsClear(page: Page): Promise<void> {
  // (As if they had lost their ship and got another.)
  await changeGame(page, (g) => {
    g.campaign.takeOvers = [{ player: 0, from: 0, seat: 0, since: 0, until: 999 }];
  });
  await expectClear(
    page,
    [
      [640, 480, false],
      [680, 500, false],
      [760, 700, false],
      [850, 700, false],
      [1024, 768, true],
      [744, 600, true],
      [1280, 720, false],
    ],
    '#taking-over > *',
  );
  await changeGame(page, (g) => {
    g.campaign.takeOvers = [];
  });
}

/** A rebel who has joined in has a box only where there is room for up to seven of them, which end at about 430 px, and the clock below those. */
async function aRebelHasABoxWhereThereIsRoom(page: Page): Promise<void> {
  for (const [width, height, shown] of [
    [640, 590, false],
    [1280, 720, true],
  ] as const) {
    await page.setViewportSize({ width, height });
    await changeGame(page, (g) => {
      Object.assign(g.world!.seats[1], { joins: 1 });
    });
    expect(await page.locator('#hud .p1').isVisible(), `${width}x${height}`).toBe(shown);
  }
  await changeGame(page, (g) => {
    Object.assign(g.world!.seats[1], { joins: undefined });
  });
}

/** The camera goes, for a moment, to where it would be with every ship at this spot. */
const cameraAsWithShipsAt = (page: Page, x: number, y: number) =>
  page.evaluate(
    ([x, y]) => {
      const g = window.starMelee,
        { ships } = g.world!,
        were = ships.map(({ x, y }) => ({ x, y }));
      for (const s of ships) Object.assign(s, { x, y });
      g.renderer.updateCamera(g.world!, 'at once');
      g.hud.updatePointers();
      ships.forEach((s, i) => Object.assign(s, were[i]));
    },
    [x, y] as const,
  );

/** After a convoy, with the longest that the clock says, and the way to a transport that is out of view. */
async function aConvoyIsClear(page: Page): Promise<void> {
  await showConvoy(page, { holdOut: undefined });
  await showTransport(page);
  await expect(page.locator('#hold-clock')).toHaveText('1 to stop, 1 stopped, 1 got away');
  await expectClear(page, [
    [900, 600, false],
    [1280, 720, false],
    [667, 375, true],
  ]);
  await expectClear(page, [[568, 320, true]], '#hold-clock');
  await setTouchUi(page, false);
  await cameraAsWithShipsAt(page, 2300, 100);
  await expect(page.locator('#transport-pointer')).toContainText('Transport');
}

/** As ours are leaving the convoy, with an arrow to the gate too. */
async function theWayOutIsPointedTo(page: Page): Promise<void> {
  await showWayOut(page);
  await lookAway(page);
  await expect(page.locator('#hold-clock')).toHaveText(/^Into the gate: \d to go\s1 to stop, 1 stopped, 1 got away$/);
  await expect(page.locator('#gate-pointer')).toContainText('Gate');
  await changeGame(page, (g) => {
    Object.assign(g.world!, { convoys: [], transports: [], leaving: null, gates: [] });
  });
}

/** Over a wreck, with the longest that the clock says, and the way to it. */
async function aWreckIsClear(page: Page): Promise<void> {
  await showWreck(page, { towedBy: 2 });
  await lookAway(page);
  await expect(page.locator('#hold-clock')).toHaveText(
    /^They have the wreck: stop them$|^Your side tows it: cover them$/,
  );
  await expect(page.locator('#wreck-pointer')).toContainText('Wreck');
  await expectClear(page, [
    [900, 600, false],
    [667, 375, true],
  ]);
  await page.evaluate(() => {
    Object.assign(window.starMelee.world!, { tug: undefined, wrecks: [] });
  });
}

async function sendingInTakesNoFocus(page: Page): Promise<void> {
  await page.getByRole('button', { name: /^Send in / }).click();
  await expect(page.getByRole('button', { name: /^Send in / })).toHaveCount(0);
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
}

/** The other side's ships are all shot down, ours unharmed, and the fight's result comes up. */
async function winTheFight(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window.starMelee.world!;
    w.ships.forEach((s, i) => {
      if (w.sides[i]) w.damageShip(s, 999);
      else s.invuln = 99;
    });
  });
  await frames(page, 240);
}

async function theFightIsWonAndKept(page: Page): Promise<void> {
  await winTheFight(page);
  await page.getByRole('button', { name: 'To the map' }).click();
  expect(await page.evaluate(() => window.starMelee.campaign.mapCursor)).toBeNull();
  await expect(page.locator('#hex-info')).toContainText('Yours.');
  await page.locator('#btn-map-menu').click();
  await page.reload();
  await waitForGame(page);
  await expect(page.locator('#campaign-panel')).toContainText('1 place held');
}

test('a campaign by mouse: set off, move over the map, build a ship, fly a fight and go on after a reload', async ({
  page,
}) => {
  await noPixels(page);
  await openGame(page, { countdown: true });
  await beginEasyCampaign(page);
  await test.step('the ark moves, but not while a probe is aimed', () => moveTheArkAndEndTheTurn(page));
  await test.step("Space is the map's after a click", () => spaceGoesToTheMap(page));
  await test.step('a ship under a resting mouse shows no card', () => noCardUntilTheMouseMoves(page));
  await recordDocks(page);
  await test.step('two can share the fleet', () => twoShareTheFleet(page));
  await test.step('a built ship flies to its dock', () => buildAShip(page));
  await test.step('the docks stay clear of the focus', () => docksStayClearOfTheFocus(page));
  await test.step('no button moves as the ark runs out', () => buildButtonsStayPut(page));
  await test.step('lead and crew the fleet', () => leadAndCrew(page));

  await arriveAtAPlanet(page);
  await test.step('with work left, ending the turn takes a hold', () => aClickDoesNotEndTheTurn(page));
  await test.step('"End turn" keeps Space from the map', () => endTurnKeepsTheSpace(page));
  await test.step('letting go of it is no click', () => lettingGoIsNoClick(page));

  const size = page.viewportSize()!;
  await test.step('the fight counts down from the ship', () => launchIntoFight(page));
  await test.step('the countdown fits small windows', () => countdownFitsSmallWindows(page));
  await test.step('the ark is called', () => callTheArkInAFightWithAClock(page));
  await test.step("the ark's bar covers nothing", () => theArkBarIsClear(page));
  await test.step('a take over covers nothing', () => takingOverIsClear(page));
  await test.step('a rebel has a box where there is room', () => aRebelHasABoxWhereThereIsRoom(page));
  await test.step('a convoy covers nothing', () => aConvoyIsClear(page));
  await test.step('the way out is pointed to', () => theWayOutIsPointedTo(page));
  await test.step('a wreck covers nothing', () => aWreckIsClear(page));

  await setTouchUi(page, false);
  await page.setViewportSize(size);
  await changeGame(page, (g) => {
    Object.assign(g.world!, { holdOut: undefined });
  });
  await test.step('sending in a ship takes no focus', () => sendingInTakesNoFocus(page));
  await test.step('the fight is won, and kept over a reload', () => theFightIsWonAndKept(page));
});

/**
 * The ark is at a market with a deal (5 metal for 7 crew) and three things in its shop, with 40 metal, 60 crew and eight
 * blueprints: enough for the shop to come up under the last ones as the list of them closes.
 */
const arriveAtAMarket = (page: Page) =>
  page.evaluate(() => {
    const g = window.starMelee,
      c = g.campaign.run!,
      kind = c.rules.places.find((p) => p.id === 'market')!,
      place = c.state.places.find((p) => !c.kindOf(p).moves)!;
    // (Any place will do, as not every map has a market.)
    Object.assign(place, { kind: kind.id, name: kind.names[0], guards: [[]] });
    const { row, col } = place;
    c.state.blueprints = [
      'iron_swarm',
      'chrome_raider',
      'starwing_brawler',
      'kharr_raptor',
      'tomb_scythe',
      'dominion_wedge',
      'bastion_carrier',
      'talon_interceptor',
    ];
    Object.assign(c.state, {
      ark: c.freeHexes.find((h) => h.row === row && Math.abs(h.col - col) === 1)!,
      from: { row, col },
      terrain: [],
    });
    g.campaign.onMap((x) => x.move({ row, col }));
    Object.assign(place.market!, {
      deal: { takes: { metal: 5 }, gives: { crew: 7 } },
      shop: [
        { takes: { metal: 6 }, gives: { crew: 3 } },
        { takes: { metal: 1 }, gives: { crew: 1 } },
        { takes: { metal: 1 }, gives: { crew: 1 } },
      ],
    });
    Object.assign(c.state, { metal: 40, crew: 60 });
    g.render();
  });
const metalAndCrew = (page: Page) =>
  page.evaluate(() => {
    const { metal, crew } = window.starMelee.campaign.run!.state;
    return [metal, crew];
  });
/** The sounds of what the player does from here on. */
async function actionsHeard(page: Page) {
  const cues = await page.evaluateHandle(() => {
    const heard: string[] = [];
    window.starMelee.sound.acted = (cue) => void heard.push(cue);
    return heard;
  });
  return () => cues.jsonValue();
}
const blueprintsOwned = (page: Page) => page.evaluate(() => window.starMelee.campaign.run!.state.blueprints.join());

test("the smugglers' market by mouse: a deal, a swap, a blueprint for another, and the shop", async ({ page }) => {
  await noPixels(page);
  await openGame(page);
  await setOut(page);
  await arriveAtAMarket(page);
  const said = page.locator('#market-said'),
    heard = await actionsHeard(page);
  await page.locator('#map-trade').click();
  await page.locator('#market-deal').dblclick();
  expect(await metalAndCrew(page)).toEqual([35, 67]);
  await expect(said, 'the second click takes nothing back').toHaveText('You got 7 crew.');
  await expect(page.locator('#market-deal')).toHaveText('Sold');
  await page.locator('#market-swap-1').click();
  expect(await metalAndCrew(page)).toEqual([45, 52]);
  // A blueprint by keyboard, which keeps its place.
  const first = page.locator('[id^="market-plans-"]').first();
  await first.press('Enter');
  await page.locator('[id^="market-give-"]').first().press('Enter');
  await expect(first).toHaveText('Swapped');
  await expect(first).toBeFocused();
  // One by mouse.
  const plans = page.locator('[id^="market-plans-"]').last(),
    had = await blueprintsOwned(page);
  await plans.click();
  await page.locator('[id^="market-give-"]').last().click();
  await expect(plans).toHaveText('Swapped');
  expect(await blueprintsOwned(page)).not.toBe(had);
  expect(await metalAndCrew(page)).toEqual([45, 52]);
  await page.locator('#market-buy-0').click();
  expect(await metalAndCrew(page)).toEqual([39, 55]);
  expect(await heard(), 'a sound for each').toEqual(Array(5).fill('bought'));
  await page.locator('#map-market-done').click();
  await expect(page.locator('#map-trade')).toBeVisible();
  // By keyboard the focus goes in and comes back.
  await page.locator('#map-trade').press('Enter');
  await expect(page.locator('#map-market-done')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#map-trade')).toBeFocused();
});

/** The ark is beside a rival captain, Magpie, who would trade ships. */
const besideARivalCaptain = (page: Page) =>
  page.evaluate(() => {
    const g = window.starMelee,
      c = g.campaign.run!,
      place = c.state.places.find((p) => !c.kindOf(p).moves)!;
    // (Any place will do, as not every map has a captain.)
    Object.assign(place, { kind: 'rival', name: 'Magpie', guards: [[], [], ['kharr_raptor']], visited: true });
    c.state.ark = { row: place.row, col: place.col };
    c.uncover(place);
    g.campaign.pointAt(place);
  });
const fleetNames = (page: Page) =>
  page.evaluate(() => window.starMelee.campaign.run!.state.fleet.map((f) => f.name ?? f.id));

test('a rival captain by mouse: a ship of the fleet for theirs', async ({ page }) => {
  await noPixels(page);
  await openGame(page);
  await setOut(page);
  await besideARivalCaptain(page);
  // By keyboard the focus goes in and comes back.
  await page.locator('#map-trade-ships').press('Enter');
  await expect(page.locator('#map-trade-off')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#map-trade-ships')).toBeFocused();
  await page.locator('#map-trade-ships').click();
  await page.locator('#trade-ship-0').click();
  expect(await fleetNames(page)).toEqual(['Magpie', 'chrome_raider', 'starwing_brawler']);
  await expect(page.locator('#map-news')).toContainText('Magpie flies for you now');
});

/** Each list takes the focus as it opens, and gives it back to the button that opened it: by its own button or by Esc. */
async function listsGiveTheFocusBack(page: Page): Promise<void> {
  await changeGame(page, (g) => {
    const c = g.campaign.run!;
    c.state.offers = [['engine', 'gyros', 'mass']];
    Object.assign(c.state.fleet[0], { name: 'Old Grudge', perks: ['gyros', 'engine', 'bunks'] });
    Object.assign(c.state.factions![0], { trust: 4, step: 1 });
  });
  for (const [openerId, doneId] of [
    ['map-build', 'map-build-done'],
    ['map-ark', 'map-ark-done'],
    ['map-ace', 'map-ace-later'],
    ['map-pick', 'map-pick-later'],
    ['map-improve', 'map-improve-later'],
  ]) {
    const opener = page.locator(`#${openerId}`),
      done = page.locator(`#${doneId}`);
    await opener.press('Enter');
    await expect(done).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(opener).toBeFocused();
    await page.keyboard.press('Space');
    await expect(done).toBeFocused();
    await page.keyboard.press('Escape');
    await frames(page, 1);
    await expect(opener).toBeFocused();
  }
}

/** "Lead" keeps the focus, for the ship that has taken the place of the one that leads now. */
async function leadKeepsTheFocus(page: Page): Promise<void> {
  const lead = page.locator('#fleet').getByRole('button', { name: 'Lead' }).last();
  await lead.press('Enter');
  await expect(lead).toBeFocused();
}

/** Choosing a ship from a faction goes to "Build ships", as there is no other to choose. */
async function choosingFromAFactionMovesTheFocusOn(page: Page): Promise<void> {
  await page.locator('#map-pick').press('Enter');
  await page.locator('[id^="pick-"]').first().press('Enter');
  await expect(page.locator('#map-build')).toBeFocused();
  await expect(page.locator('#map-news')).toHaveText(/You can now build the /);
}

/** Picking an improvement goes back too, and to "Build ships" with nothing left to choose. A step on the way stays in the list. */
async function improvingMovesTheFocusOn(page: Page): Promise<void> {
  await changeGame(page, (g) => {
    g.campaign.run!.state.offers = [
      ['engine', 'gyros', 'mass'],
      ['engine', 'gyros', 'mass'],
    ];
  });
  await page.locator('#map-improve').press('Enter');
  for (const next of ['map-improve-later', 'map-build']) {
    await page.locator('#improve-engine').press('Enter');
    await page.locator('#improve-ships button:enabled').first().press('Enter');
    await expect(page.locator(`#${next}`)).toBeFocused();
  }
}

/** A probe that is kept gives the focus back too, but takes none: the Space that sends it is not for a button. */
async function aProbeTakesNoFocus(page: Page): Promise<void> {
  const aim = page.locator('#map-aim'),
    off = page.locator('#map-aim-off');
  await aim.press('Enter');
  expect(await focused(page)).toBe('BODY');
  await off.press('Enter');
  await expect(aim).toBeFocused();
  await aim.press('Enter');
  await page.keyboard.press('Escape');
  await frames(page, 1);
  await expect(aim).toBeFocused();
  // Not to who goes on by mouse, nor once Space has sent it: that key may still be down, and would press the button.
  await aim.press('Enter');
  await off.click();
  expect(await focused(page)).toBe('BODY');
  await aim.press('Enter');
  await page.keyboard.down('Space');
  await frames(page, 1);
  await page.keyboard.down('Space');
  await page.keyboard.up('Space');
  expect(
    await page.evaluate(() => {
      const { probing, run } = window.starMelee.campaign;
      return [probing, run!.probes.left];
    }),
  ).toEqual([false, 1]);
}

/** By mouse nothing takes the focus, or Space and Enter would press it. */
async function theMouseTakesNoFocus(page: Page): Promise<void> {
  await page.locator('#map-build').click();
  await page.locator('#map-build-done').click();
  expect(await focused(page)).toBe('BODY');
}

/** "Move here" goes as it is pressed: a second Enter opens the list of ships, and doesn't end the turn. */
async function aSecondEnterOnMoveEndsNoTurn(page: Page): Promise<void> {
  const before = await turnOf(page);
  await changeGame(page, (g) => {
    const c = g.campaign.run!,
      { row, col } = c.state.ark;
    Object.assign(c.state, { moved: c.ark.moves - 1, acted: false });
    g.campaign.pointAt(
      [
        { row, col: col + 1 },
        { row, col: col - 1 },
        { row: row + 1, col },
        { row: row - 1, col },
      ].find((h) => c.canMove(h) && !c.placeAt(h))!,
    );
  });
  await page.locator('#map-move').press('Enter');
  await expect(page.locator('#map-build')).toBeFocused();
  await page.keyboard.press('Enter');
  await frames(page, 2);
  await expect(page.locator('#map-build-done')).toBeFocused();
  await page.keyboard.press('Enter');
  expect(await turnOf(page)).toBe(before);
}

/** Nor does the focus go astray when the ark ends on another hex than the one it was sent to, as something unseen was in its way. */
async function aMoveCutShortKeepsTheFocus(page: Page): Promise<void> {
  await changeGame(page, (g) => {
    const c = g.campaign.run!,
      { row } = c.state.ark,
      col = c.state.ark.col;
    c.state.moved = 0;
    c.state.places = c.state.places.filter((p) => p.row !== row || Math.abs(p.col - col) > 3);
    c.state.terrain = [{ kind: 'star', hexes: [{ row, col: col + 2 }] }];
    c.state.seen = c.state.seen.filter((i) => i !== c.hexes.findIndex((h) => h.row === row && h.col === col + 2));
    g.campaign.pointAt({ row, col: col + 2 });
  });
  await page.locator('#map-move').press('Enter');
  await expect(page.locator('#map-news')).toContainText("in the ark's way");
  await expect(page.locator('#map-build')).toBeFocused();
}

/** But whoever goes on to another hex by the map's keys goes on with those: Space is for that hex, and not for a button. */
async function theMapsKeysDropTheFocus(page: Page): Promise<void> {
  await changeGame(page, (g) => {
    const c = g.campaign.run!,
      { row, col } = c.state.ark;
    c.state.moved = 0;
    g.campaign.pointAt(
      [
        { row, col: col + 1 },
        { row, col: col - 1 },
      ].find((h) => c.canMove(h))!,
    );
  });
  await page.locator('#map-move').focus();
  await changeGame(page, (g) => {
    const { row, col } = g.campaign.run!.state.ark;
    g.campaign.pointAt({ row, col });
  });
  expect(await focused(page)).toBe('BODY');
}

/** A second Enter on a button that sends crew ends no turn, whether the ship is full by then or the ark has nobody left. */
async function crewingByKeyboardEndsNoTurn(page: Page): Promise<void> {
  const now = await turnOf(page);
  await changeGame(page, (g) => {
    const s = g.campaign.run!.state;
    s.acted = true;
    s.crew = 50;
    for (const f of s.fleet) f.crew -= 2;
  });
  const small = (ship: number) => page.locator('#fleet li').nth(ship).getByRole('button').first(),
    crewAll = page.locator('#map-crew-all');
  for (const [button, says] of [
    [small(0), 'Full'],
    [crewAll, 'Full'],
  ] as const) {
    await button.press('Enter');
    await expect(button).toHaveText(says);
    await expect(button).toBeFocused();
    await expect(button).not.toHaveAttribute('title');
    await loseAndRegainFocus(button);
    await frames(page, 2);
    await page.keyboard.press('Enter');
    await frames(page, 2);
  }
  await expect(page.locator('#fleet').getByText('Full')).toHaveCount(1); // (the first one went as the focus left it)
  await page.keyboard.press('Tab');
  await expect(page.locator('#fleet').getByText('Full')).toHaveCount(0);
  await changeGame(page, (g) => {
    const s = g.campaign.run!.state;
    s.crew = 1;
    s.fleet[1].crew -= 2;
  });
  await small(1).press('Enter');
  await page.keyboard.press('Enter');
  await frames(page, 2);
  await expect(small(1)).toHaveText('Crew +0');
  await expect(small(1)).toBeFocused();
  // With one ship left short, "Crew all" doesn't say that all are full.
  await changeGame(page, (g) => {
    const s = g.campaign.run!.state;
    s.crew = 4;
    for (const f of s.fleet) f.crew = g.campaign.run!.builtAs(f).crew - 2;
  });
  await crewAll.press('Enter');
  await expect(crewAll).toHaveText('Crew all +0');
  // By mouse the button goes at once.
  await changeGame(page, (g) => {
    g.campaign.run!.state.crew = 50;
  });
  await page
    .locator('#fleet li')
    .nth(2)
    .getByRole('button', { name: /^Crew \+2,/ })
    .click();
  await expect(page.locator('#fleet').getByText(/Full|Crew/)).toHaveCount(0);
  expect(await turnOf(page)).toBe(now);
}
/** As when the window loses the focus, which stays with the button for when it is back. */
const loseAndRegainFocus = (button: Locator) =>
  button.evaluate((b) => {
    for (const type of ['blur', 'focusout']) b.dispatchEvent(new FocusEvent(type, { bubbles: type === 'focusout' }));
  });

test('by keyboard on the map, a button that goes leaves the focus somewhere useful', async ({ page }) => {
  await noPixels(page);
  await openGame(page);
  await setOut(page);
  await test.step('each list gives the focus back', () => listsGiveTheFocusBack(page));
  await test.step('"Lead" keeps it', () => leadKeepsTheFocus(page));
  await test.step('choosing from a faction', () => choosingFromAFactionMovesTheFocusOn(page));
  await test.step('picking an improvement', () => improvingMovesTheFocusOn(page));
  await test.step('aiming a probe', () => aProbeTakesNoFocus(page));
  await test.step('by mouse', () => theMouseTakesNoFocus(page));
  await test.step('"Move here" and a second Enter', () => aSecondEnterOnMoveEndsNoTurn(page));
  await test.step('a move cut short', () => aMoveCutShortKeepsTheFocus(page));
  await test.step("on to another hex by the map's keys", () => theMapsKeysDropTheFocus(page));
  await test.step('crewing by keyboard', () => crewingByKeyboardEndsNoTurn(page));
});

/** The ark is in the middle of an open galaxy without a place in it, all of it seen, and the next hex is pointed at. */
async function inOpenSpace(page: Page): Promise<void> {
  await later(page); // (what is clicked now is no second click of one before)
  await setOut(page);
  await page.evaluate(() => {
    const g = window.starMelee,
      { state, rules } = g.campaign.run!,
      ark = { row: 4, col: 6 };
    Object.assign(state, {
      terrain: [],
      places: [],
      ark,
      from: ark,
      noticed: [],
      seen: Array.from({ length: rules.map.width * rules.map.height }, (_, i) => i),
    });
    g.campaign.pointAt({ row: 4, col: 7 });
  });
}

/** A hex by the edge of the room: the first click scrolls the map to show all of it, and the ark still goes to that one. */
async function doubleClickByTheEdge(page: Page): Promise<void> {
  await inOpenSpace(page);
  const room = page.locator('#map-room'),
    to = { row: 6, col: 6 };
  await scrollTo(room, 0);
  const { x, y } = await spot(page, to);
  await page.mouse.dblclick(x, y);
  expect(await scrollTop(room)).toBeGreaterThan(20);
  expect(await arkHex(page)).toEqual(to);
}

/** A quick click on one hex and a double one on the next, close by, are for two hexes. */
async function clickThenDoubleClickOnTheNextHex(page: Page): Promise<void> {
  await inOpenSpace(page);
  const [a, b] = [await spot(page, { row: 4, col: 7 }), await spot(page, { row: 4, col: 8 })],
    edge = (a.x + b.x) / 2;
  await page.mouse.click(edge - 6, a.y);
  await page.mouse.dblclick(edge + 6, a.y);
  expect(await arkHex(page)).toEqual({ row: 4, col: 8 });
}

/** For another hex the panel starts at its top, where that one's buttons are, however far it was scrolled down. */
async function anotherHexShowsFromTheTop(page: Page): Promise<void> {
  await inOpenSpace(page);
  const panel = page.locator('#map-panel');
  await scrollToEnd(panel);
  expect(await scrollTop(panel)).toBeGreaterThan(50);
  await later(page);
  const other = await spot(page, { row: 4, col: 5 });
  await page.mouse.click(other.x, other.y);
  await expect(page.locator('#map-move')).toBeInViewport({ ratio: 1 });
  expect(await scrollTop(panel)).toBe(0);
  // What changes nothing about that leaves it where it is.
  await scrollToEnd(panel);
  const far = await scrollTop(panel);
  await page.locator('#who-flies button').last().click();
  expect(await scrollTop(panel)).toBe(far);
}

test('a double click on a hex by the edge goes there though the map scrolls, and the panel shows another hex from its top', async ({
  page,
}) => {
  await noPixels(page);
  await page.setViewportSize({ width: 700, height: 500 }); // where the map is larger than its room
  await openGame(page);
  await test.step('a hex by the edge', () => doubleClickByTheEdge(page));
  await test.step('a click, then a double click on the next hex', () => clickThenDoubleClickOnTheNextHex(page));
  await test.step('the panel for another hex', () => anotherHexShowsFromTheTop(page));
});

/** The list of the ark's mods is up with two picks to make, scrolled to its end in a low panel. */
async function choosingModsScrolledDown(page: Page): Promise<void> {
  await setOut(page);
  await page.evaluate(() => {
    const g = window.starMelee;
    Object.assign(g.campaign.run!.state, {
      mods: [],
      modOffers: [
        ['bays', 'stealth', 'crates'],
        ['sensors', 'sickbay', 'guns'],
      ],
    });
    g.campaign.showList('ark');
  });
  await page.locator('#map-panel').evaluate((p) => {
    p.style.maxHeight = '200px';
    p.scrollTop = 9999;
  });
}

test('after picking a mod for the ark the next ones to pick from start at the top of the panel', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 650 });
  await openGame(page);
  await choosingModsScrolledDown(page);
  const panel = page.locator('#map-panel');
  expect(await scrollTop(panel)).toBeGreaterThan(50);
  await page.evaluate(() => window.starMelee.campaign.pickMod('crates'));
  await expect(page.locator('#mod-pick-sensors')).toBeAttached();
  expect(await scrollTop(panel)).toBe(0);
});

/** How bright the brightest spot is near the middle of a hex, or `right` and `up` of it. */
const brightness = (page: Page, h: Hex, { right = 0, up = 0 } = {}) =>
  spot(page, h).then(({ x, y }) =>
    page.evaluate(
      ([x, y]) => {
        const canvas = document.querySelector<HTMLCanvasElement>('#map')!,
          box = canvas.getBoundingClientRect(),
          k = canvas.width / box.width;
        const { data } = canvas
          .getContext('2d')!
          .getImageData((x - box.left - 8) * k, (y - box.top - 8) * k, 16 * k, 16 * k);
        return data.reduce((most, v, i) => (i % 4 === 3 ? most : Math.max(most, v)), 0);
      },
      [x + right, y - up] as const,
    ),
  );
/** How much more green than red there is in the middle of a hex. */
const greenness = (page: Page, h: Hex) =>
  spot(page, h).then((at) =>
    page.evaluate(
      ([x, y]) => {
        const canvas = document.querySelector<HTMLCanvasElement>('#map')!,
          box = canvas.getBoundingClientRect(),
          k = canvas.width / box.width;
        const [r, g] = canvas.getContext('2d')!.getImageData((x - box.left) * k, (y - box.top) * k, 1, 1).data;
        return g - r;
      },
      [at.x, at.y] as const,
    ),
  );
/** Play on until the hex is drawn brighter than this. */
const untilBrighter = (page: Page, h: Hex, than: number) =>
  tickUntil(page, async () => (await brightness(page, h)) > than);
/** The player has seen this hex. */
const uncover = (page: Page, h: Hex) =>
  page.evaluate(({ row, col }) => {
    const g = window.starMelee,
      { state, rules } = g.campaign.run!;
    state.seen.push(row * rules.map.width + col);
    g.render();
  }, h);

async function unexploredHexesAreDark(page: Page): Promise<void> {
  const { ark, flagship } = await page.evaluate(() => window.starMelee.campaign.run!.state);
  for (const h of [ark, flagship]) await untilBrighter(page, h, 90);
  expect(await brightness(page, { row: 8, col: 7 })).toBeLessThan(60); // unexplored
}

/** How bright it is on the way of a patrol that is headed four hexes left, with the patrol in sight or not. */
async function brightnessOnAPatrolsWay(page: Page, inSight: boolean): Promise<number> {
  await page.evaluate((inSight) => {
    const g = window.starMelee,
      {
        state,
        rules: {
          map: { width },
        },
      } = g.campaign.run!,
      [patrol] = g.campaign.run!.patrols;
    state.terrain = []; // (nothing that they go round)
    state.places = [Object.assign(patrol, { row: 8, col: 8, goal: { row: 8, col: 4 } })];
    state.seen = state.seen.filter((i) => i < 8 * width).concat(inSight ? [8 * width + 8] : []);
    g.render();
  }, inSight);
  await drawn(page);
  return brightness(page, { row: 8, col: 6 });
}

/** Dots lead from ships of the Dominion that are in sight to where they are headed, and give nobody away who isn't. */
async function dotsShowWhereASeenPatrolIsHeaded(page: Page): Promise<void> {
  await expect.poll(() => brightnessOnAPatrolsWay(page, true), { timeout: 30_000 }).toBeGreaterThan(90);
  await expect.poll(() => brightnessOnAPatrolsWay(page, false), { timeout: 30_000 }).toBeLessThan(60);
}

/** A faction's space has its colour, as far as it is uncovered. */
async function aFactionsSpaceHasItsColour(page: Page): Promise<void> {
  await changeGame(page, (g) => {
    g.campaign.run!.state.factions = [{ id: 'brood', home: { row: 8, col: 6 }, trust: 0, step: 0 }];
  });
  await uncover(page, { row: 8, col: 7 });
  await tickUntil(page, async () => (await greenness(page, { row: 8, col: 7 })) > 20);
  expect(await greenness(page, { row: 8, col: 5 })).toBeLessThan(10);
}

async function aResearchStationHasAPicture(page: Page): Promise<void> {
  await changeGame(page, (g) => {
    const { state } = g.campaign.run!;
    state.places = [{ ...state.places[0], kind: 'station', name: '', row: 8, col: 4, goal: undefined, guards: [[]] }];
  });
  await uncover(page, { row: 8, col: 4 });
  await untilBrighter(page, { row: 8, col: 4 }, 120);
}

/** So have a call for help, and the hex that a quest is to be done at, whoever is there out of sight. */
async function callsAndQuestsHaveMarks(page: Page): Promise<void> {
  await changeGame(page, (g) => {
    const { state } = g.campaign.run!;
    state.places = [
      { ...state.places[0], kind: 'call' },
      { row: 2, col: 9, kind: 'patrol', name: 'Patrol', guards: [['iron_swarm']], ours: false },
    ];
    state.quests = [{ id: 'lifeboat', step: 0, at: { row: 2, col: 9 }, until: 9 }];
  });
  for (const h of [
    { row: 8, col: 4 },
    { row: 2, col: 9 },
  ])
    await untilBrighter(page, h, 120);
}

/** A tap on an element while another finger rests on the screen, which browsers send no click for. */
const tapBesideARestingFinger = (button: Locator) =>
  button.evaluate((b) => {
    const { x, y } = b.getBoundingClientRect(),
      touch = (identifier: number, target: Element) =>
        new Touch({ identifier, target, clientX: x + 9, clientY: y + 9 });
    const rests = touch(1, document.body),
      tap = touch(2, b);
    b.dispatchEvent(
      new TouchEvent('touchstart', { bubbles: true, cancelable: true, touches: [rests, tap], changedTouches: [tap] }),
    );
    b.dispatchEvent(
      new TouchEvent('touchend', { bubbles: true, cancelable: true, touches: [rests], changedTouches: [tap] }),
    );
  });

/** A quest that is only a matter of time has no mark, and pressing it shows the ark. */
async function aQuestWithoutAPlaceShowsTheArk(page: Page, ark: Hex): Promise<void> {
  await changeGame(page, (g) => {
    g.campaign.run!.state.quests = [
      { id: 'improbable-cargo', ship: 'golden_improbability', step: 0, at: { row: 2, col: 9 }, until: 9, keepUntil: 9 },
    ];
  });
  await tickUntil(page, async () => (await brightness(page, { row: 2, col: 9 })) < 90);
  await page.locator('#quests button').click();
  expect(
    await page.evaluate(() => {
      const g = window.starMelee;
      return [g.campaign.mapCursor, g.campaign.run!.state.ark].map((h) => `${h!.row},${h!.col}`);
    }),
  ).toEqual(Array(2).fill(`${ark.row},${ark.col}`));
}

/** The hexes that a signal could come from are lit, and a reading has its number beside it. */
async function aSignalAndItsReadingsShow(page: Page): Promise<void> {
  const signal = { row: 2, col: 9 },
    reading = { row: 2, col: 5 },
    atTheNumber = () => brightness(page, reading, { right: 22, up: 18 });
  const dark = [await brightness(page, signal), await atTheNumber()];
  await changeGame(page, (g) => {
    g.campaign.run!.state.quests = [
      {
        id: 'ghost-signal',
        step: 0,
        at: { row: 2, col: 5 },
        until: 9,
        signal: { row: 2, col: 9 },
        readings: [{ row: 2, col: 5, away: 4 }],
        tried: [],
      },
    ];
  });
  await untilBrighter(page, signal, dark[0] + 25);
  expect(await atTheNumber()).toBeGreaterThan(Math.max(180, dark[1] + 25));
  await changeGame(page, (g) => {
    g.campaign.run!.state.quests = [];
  });
}

const boxesOf = (page: Page, ...selectors: string[]) =>
  Promise.all(selectors.map(async (q) => (await page.locator(q).boundingBox())!));
const leftOfOrAbove = (a: Box, b: Box) => a.x + a.width <= b.x || a.y + a.height <= b.y;

async function theMapAndItsPanelFit(page: Page): Promise<void> {
  for (const [width, height] of [
    [1280, 720],
    [844, 390],
    [640, 800],
  ]) {
    await page.setViewportSize({ width, height });
    const [room, panel] = await boxesOf(page, '#map-room', '#map-panel');
    for (const box of [room, panel])
      expect(box.x >= 0 && box.y >= 0 && box.x + box.width <= width && box.y + box.height <= height, `${width}`).toBe(
        true,
      );
    expect(panel.x >= room.x + room.width - 1 || panel.y >= room.y + room.height - 1, `${width}`).toBe(true);
    // A ship's card opens over the map, clear of the ships in the panel.
    await page.locator('#fleet li').first().hover();
    const [tip] = await boxesOf(page, '#ship-tip');
    expect(tip.x >= 0 && tip.y >= 0 && leftOfOrAbove(tip, panel), `${width}: the card`).toBe(true);
    await page.mouse.move(1, 1);
  }
}

/** Also those of the ships to build, in small windows: shorter or narrower ones. */
async function cardsOfShipsToBuildFit(page: Page): Promise<void> {
  for (const [width, height] of [
    [1280, 720],
    [700, 500],
    [650, 700],
  ]) {
    await page.setViewportSize({ width, height });
    await page.evaluate(() => {
      const g = window.starMelee;
      g.campaign.run!.state.blueprints = ['iron_swarm', 'psion_arbiter', 'nova_ascendant'];
      g.campaign.showList('ships');
    });
    for (const i of [0, 1, 2]) {
      await page.locator('#map-panel [data-tip-ship]').nth(i).hover();
      const [tip, panel] = await boxesOf(page, '#ship-tip', '#map-panel');
      expect(
        tip.x >= 0 && tip.y >= 0 && tip.y + tip.height <= height && leftOfOrAbove(tip, panel),
        `${width}: ship ${i}`,
      ).toBe(true);
      await page.mouse.move(1, 1);
    }
  }
}

/** One that is too tall for a low window keeps to the numbers, and is whole again in a higher one. */
async function aTallCardIsCutToItsNumbers(page: Page): Promise<void> {
  await page.evaluate(() => window.starMelee.campaign.showList(null));
  for (const [height, about] of [
    [340, false],
    [720, true],
  ] as const) {
    await page.setViewportSize({ width: 844, height });
    await page.locator('#fleet li').first().hover();
    await expect(page.locator('#ship-tip .about')).toBeVisible({ visible: about });
    expect((await spill(page.locator('#ship-tip'))).down).toBe(0);
    await page.mouse.move(1, 1);
  }
}

/** On a phone the improvements to choose from keep their height when the blueprints are listed below them. */
async function improveOnAPhone(page: Page): Promise<void> {
  await page.setViewportSize({ width: 844, height: 390 });
  await page.evaluate(() => {
    const g = window.starMelee;
    g.campaign.run!.state.offers = [['engine', 'gyros', 'mass']];
    g.campaign.showImprovements('');
  });
  await page.locator('#improve-engine').click();
  await expect(page.locator('#improve-engine')).toBeInViewport({ ratio: 1 });
  await page.locator('#improve-ships button').first().click();
  await expect(page.locator('#fleet')).toContainText('Bigger engine');
}

/** With seven ships, all full and then all short of crew: whether "Crew all" is there, and how high the first ship is. */
const topOfAFullFleet = (page: Page) =>
  page.evaluate(() => {
    const g = window.starMelee,
      { state } = g.campaign.run!,
      own = state.fleet,
      top = () => document.querySelector('#fleet li')!.getBoundingClientRect().top;
    const shown = (lost: number) => {
      state.fleet = [...own, ...own, ...own].slice(0, 7).map((f) => ({ ...f, crew: f.crew - lost }));
      g.render();
      return [!!document.querySelector('#map-crew-all'), top()];
    };
    const both = [shown(0), shown(5)];
    state.fleet = own;
    g.render();
    return both;
  });

/** The button that crews the whole fleet fits beside the longest heading: the ships don't move when it comes. */
async function crewAllMovesNoShip(page: Page): Promise<void> {
  const tops = await topOfAFullFleet(page);
  expect(tops).toEqual([
    [false, tops[0][1]],
    [true, tops[0][1]],
  ]);
}

/** Icons of improvements leave a ship its name, and its card tells what it is with them. */
async function improvementsShowOnAShip(page: Page): Promise<void> {
  const names = page.locator('#fleet li .truncate'),
    cut = () => names.evaluateAll((els) => els.map((el) => el.scrollWidth - el.clientWidth));
  const before = await cut();
  await changeGame(page, (g) => {
    g.campaign.run!.state.improved = Object.fromEntries(
      g.campaign.run!.state.fleet.map((s) => [s.id, ['engine', 'gyros', 'focus']]),
    );
  });
  expect(await cut()).toEqual(before);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.locator('#fleet li').first().hover();
  await expect(page.locator('#ship-tip')).toContainText('Bigger engine, Gyros, Efficient weapons');
  await expect(page.locator('#ship-tip')).toContainText(/Turn\s*300/);
}

/** An ace's card says what kind of ship it is, on the map and in the menu. */
async function anAcesCardSaysItsKind(page: Page): Promise<void> {
  await page.evaluate(() => {
    const g = window.starMelee,
      s = g.campaign.run!.state;
    s.improved = {};
    s.offers = [];
    Object.assign(s.fleet[0], { name: 'Old Grudge', perk: 'reactor' });
    g.campaign.showImprovements(null);
  });
  await page.mouse.move(1, 1);
  await page.locator('#fleet li').first().hover();
  await expect(page.locator('#ship-tip')).toContainText('Iron Swarm, Tuned reactor');
  await expect(page.locator('#ship-tip')).toContainText('Old Grudge');
}

/** With many wins to an ace, how many there are is a number: stars would run over the crew. */
async function manyWinsAreANumber(page: Page): Promise<void> {
  const overflow = async () => (await spill(page.locator('#fleet li [title$="then it is an ace"]').first())).across;
  await changeGame(page, (g) => {
    g.campaign.run!.state.fleet[1].wins = 2;
  });
  expect(await overflow()).toBeLessThanOrEqual(0);
  await changeGame(page, (g) => {
    (g.campaign.run!.rules.aces as { wins: number }).wins = 12;
    g.campaign.run!.state.fleet[1].wins = 11;
  });
  await expect(page.locator('#fleet')).toContainText('11/12');
  expect(await overflow()).toBeLessThanOrEqual(0);
}

/** Raising a mod to its highest level with the keyboard leaves the focus where it is. */
async function raisingAModKeepsTheFocus(page: Page): Promise<void> {
  await page.evaluate(() => {
    const g = window.starMelee,
      { state } = g.campaign.run!;
    state.metal = 99;
    state.mods = [{ id: 'docks', level: 2 }];
    g.campaign.showList('ark');
  });
  await page.locator('#mod-raise-docks').press('Enter');
  await expect(page.locator('#mod-raise-docks')).toHaveText('Highest level');
  await expect(page.locator('#mod-raise-docks')).toBeFocused();
}

/** The menu's cards of the fleet: an ace's, and that of a larger ship, which says so, with the crew it has in the campaign. */
async function theMenusCardsTellOfTheShips(page: Page): Promise<void> {
  await page.evaluate(() => {
    const g = window.starMelee;
    Object.assign(g.campaign.run!.state.fleet[0], { name: 'iron_swarm', perk: 'gyros' });
    g.showMenu();
  });
  const first = page.locator('#campaign-panel li').first();
  await expect(first).toHaveAttribute('title', 'iron_swarm, Iron Swarm');
  await first.hover();
  await expect(page.locator('#ship-tip')).toContainText('Iron Swarm, Gyros');
  const crew = await page.evaluate(() => {
    const g = window.starMelee,
      c = (g.campaign.run ?? g.campaign.kept)!;
    Object.assign(c.state.fleet[0], { id: 'hive_kraken', name: undefined, perk: undefined });
    g.render();
    return c.builtOf('hive_kraken').crew;
  });
  await page.mouse.move(1, 1);
  await first.hover();
  await expect(page.locator('#ship-tip')).toContainText('Great ship');
  await expect(page.locator('#ship-tip')).toContainText(new RegExp(`Crew\\s*${crew}`));
}

/** From now on the canvas of the result's map notes the words painted on it, in its `data-words`. */
const noteWordsOnTheResultsMap = (page: Page) =>
  page.evaluate(() => {
    const write = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (...what) {
      if (this.canvas.id === 'final-map' && what[0] !== '?' /* (a place not seen) */)
        this.canvas.dataset.words = what[0];
      write.apply(this, what);
    };
  });
const loseACampaign = (page: Page) =>
  page.evaluate(() => {
    const g = window.starMelee;
    window.setOut(7);
    g.portraits.clear(); // (as after a fight that began at once in a page just opened)
    g.campaign.onMap((c) => {
      c.state.over = 'lost';
    });
  });
/** How many of the numbers of a canvas's colours are bright. */
const brightColours = (canvas: Locator) =>
  canvas.evaluate((canvas: HTMLCanvasElement) => {
    const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
    return data.filter((v, i) => i % 4 !== 3 && v > 120).length;
  });

/** Once it is over, the result has a small map of its own, painted in full but without words. */
async function theResultHasASmallMap(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1280, height: 720 });
  await noteWordsOnTheResultsMap(page);
  await loseACampaign(page);
  await tickUntil(page, () =>
    page.evaluate(() => {
      const g = window.starMelee;
      return !!g.portraits.ship(g.campaign.run!.flagship);
    }),
  );
  await expect.poll(() => brightColours(page.locator('#final-map'))).toBeGreaterThan(500);
  expect(await page.locator('#final-map').getAttribute('data-words')).toBeNull();
}

/** The result of a fight with the flagship, lost, with a time core to take it back with. */
const loseToTheFlagshipWithATimeCore = (page: Page) =>
  page.evaluate(() => {
    const g = window.starMelee;
    window.setOut(7);
    const { state } = g.campaign.run!;
    state.ark = { ...state.flagship };
    g.campaign.onMap((c) => c.attackFlagship());
    Object.assign(state, { before: structuredClone(state), fight: null, mods: [{ id: 'time', level: 1 }] });
    g.showResult();
  });

/** With a time core, the button on the result of a lost fight begins that again. */
async function aTimeCoreBeginsTheFightAgain(page: Page): Promise<void> {
  await loseToTheFlagshipWithATimeCore(page);
  await page.locator('#btn-take-back').click();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const g = window.starMelee;
        return [g.state, g.campaign.run!.state.fight];
      }),
    )
    .toEqual(['playing', 'flagship']);
}

test('the map shows its ships and places, and fits beside its panel on a computer and a phone', async ({ page }) => {
  test.setTimeout(90_000);
  await plainPictures(page);
  await openGame(page, { query: '?quality=low' });
  await setOut(page);
  await tickUntil(page, async () => (await page.locator('#fleet img').count()) === 3, { timeout: 60_000 });
  const { ark } = await page.evaluate(() => window.starMelee.campaign.run!.state);
  await test.step('unexplored hexes are dark', () => unexploredHexesAreDark(page));
  await test.step('dots show where a seen patrol is headed', () => dotsShowWhereASeenPatrolIsHeaded(page));
  await test.step("a faction's space has its colour", () => aFactionsSpaceHasItsColour(page));
  await test.step('a research station has a picture', () => aResearchStationHasAPicture(page));
  await test.step('calls for help and quests have marks', () => callsAndQuestsHaveMarks(page));
  await tapBesideARestingFinger(page.locator('#quests button'));
  await expect(page.locator('#hex-info')).toContainText('Reach the liner');
  await test.step('a quest without a place shows the ark', () => aQuestWithoutAPlaceShowsTheArk(page, ark));
  await test.step('a signal and its readings', () => aSignalAndItsReadingsShow(page));
  await test.step('the map and its panel fit', () => theMapAndItsPanelFit(page));
  await test.step('cards of ships to build fit', () => cardsOfShipsToBuildFit(page));
  await test.step('a tall card in a low window', () => aTallCardIsCutToItsNumbers(page));
  await test.step('improving on a phone', () => improveOnAPhone(page));
  await test.step('"Crew all" moves no ship', () => crewAllMovesNoShip(page));
  await test.step('improvements on a ship', () => improvementsShowOnAShip(page));
  await test.step("an ace's card", () => anAcesCardSaysItsKind(page));
  await test.step('many wins are a number', () => manyWinsAreANumber(page));
  await test.step('raising a mod by keyboard', () => raisingAModKeepsTheFocus(page));
  await test.step("the menu's cards", () => theMenusCardsTellOfTheShips(page));
  await test.step("the result's small map", () => theResultHasASmallMap(page));
  await test.step('a time core', () => aTimeCoreBeginsTheFightAgain(page));
});

/** Where "End turn" is with this on the map's panel, over the map just begun. */
async function endTurnSpots(page: Page): Promise<string[]> {
  await noPixels(page);
  await openGame(page);
  await setOut(page);
  const at = async () => JSON.stringify(await page.locator('#map-end').boundingBox()),
    spots = [await at()];
  const then = async (change: () => void) => {
    await page.evaluate(change);
    spots.push(await at());
  };
  await then(() => {
    const { campaign } = window.starMelee,
      { row, col } = campaign.run!.state.ark;
    campaign.pointAt({ row, col: col + 1 });
  });
  await then(() => {
    const g = window.starMelee,
      run = g.campaign.run!;
    run.state.moved = run.ark.moves;
    run.state.places = [];
    g.campaign.pointAt(run.state.ark);
    g.render();
  }); // (nothing left to do)
  await then(() => {
    const g = window.starMelee,
      { fleet } = g.campaign.run!.state;
    while (fleet.length < 24) fleet.push({ ...fleet[0] });
    g.render();
  });
  await then(() => {
    document.querySelector('#map-panel')!.scrollTop = 9999;
  });
  await then(() => window.starMelee.campaign.showList('ships'));
  await then(() => {
    const { campaign } = window.starMelee;
    campaign.showList(null);
    campaign.aimProbe(true);
  });
  return spots;
}

test('"End turn" stays in one spot, whatever the map\'s panel shows', async ({ page }) => {
  const spots = await endTurnSpots(page);
  expect(spots).toEqual(spots.map(() => spots[0]));
  const end = (await page.locator('#map-end').boundingBox())!,
    side = (await page.locator('#map-side').boundingBox())!;
  expect(side.y + side.height - end.y - end.height, 'at the bottom').toBeLessThan(20);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 667, height: 311 }, hasTouch: true, isMobile: true });

  test('the buttons of the difficulty stay where they are as one is pressed', async ({ page }) => {
    await noPixels(page);
    await page.setViewportSize({ width: 756, height: 308 });
    await page.addInitScript(() => localStorage.setItem('starMelee.campaignStarts', '{"wins":{"first":{"easy":100}}}'));
    await openGame(page);
    await page.evaluate(() => window.starMelee.setMode('campaign'));
    const easy = page.locator('#campaign-difficulty').getByRole('button', { name: 'Easy' }),
      top = async () => (await easy.boundingBox())!.y,
      was = await top();
    await easy.tap();
    await expect(page.locator('#campaign-difficulty')).toContainText('Won in 100 turns');
    expect(await top()).toBe(was);
  });

  test('a tap on a ship of the start that is picked opens its card', async ({ page }) => {
    await noPixels(page);
    await openGame(page);
    await page.evaluate(() => window.starMelee.setMode('campaign'));
    await page.locator('#campaign-start [data-tip-ship]').filter({ visible: true }).first().tap();
    await expect(page.locator('#ship-tip')).toBeVisible();
  });

  test('"End turn" stays in one spot there too', async ({ page }) => {
    const spots = await endTurnSpots(page);
    expect(spots).toEqual(spots.map(() => spots[0]));
  });
});
