// A campaign in a browser, from the menu through a fight and a reload: its buttons, clicks and layout. (The same screens without a browser:
// integration/campaign/; its rules: unit/src/campaign/.) The map: campaign.map.spec.ts.
import {
  test,
  expect,
  frames,
  hold,
  middle,
  mouseNoticed,
  noPixels,
  openGame,
  waitForGame,
  WELL_EQUIPPED,
  setTouchUi,
} from '../support/fixtures.ts';
import { lookAway, showConvoy, showTransport, showWayOut, showWreck } from '../support/missions.ts';
import type { Page } from '@playwright/test';
import { arkHex, changeGame, endTurnSpots, spot, turnOf } from './campaign.set-up.ts';
import type { PlayerNumber } from '../../src/config/players.ts';
import type { ShipNumber } from '../../src/sim/world/seats.ts';
import { shortOf } from '../../src/campaign/fleet.ts';

const fleetSize = (page: Page) => page.evaluate(() => window.starMelee.campaign.run!.state.fleet.length);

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
      return c.state.fleet.map((f) => shortOf(c, f));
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
  const ship = await page.evaluate(() => window.starMelee.launchSpot(0 as ShipNumber)!),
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
    g.campaign.takeOvers = [
      { player: 0 as PlayerNumber, from: 0 as ShipNumber, seat: 0 as ShipNumber, since: 0, until: 999 },
    ];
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
