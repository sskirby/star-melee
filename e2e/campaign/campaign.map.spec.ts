// The campaign's map in a browser: how it is drawn and scrolls, its panel, and the focus of the keyboard.
import { test, expect, frames, noPixels, openGame, spill, tickUntil, drawn, scrollTo } from '../support/fixtures.ts';
import { countAsLost } from '../support/campaign-result.ts';
import { plainPictures } from '../support/fakes/painter.ts';
import type { Locator, Page } from '@playwright/test';
import {
  type Hex,
  arkHex,
  changeGame,
  copyOfCampaign,
  endTurnSpots,
  pointAt,
  setOut,
  spot,
  turnOf,
} from './campaign.set-up.ts';
import { canMove } from '../../src/campaign/ark-moves.ts';
import { builtAs, builtOf } from '../../src/campaign/fleet.ts';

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
/** The id of what has the keyboard's focus, or the tag's name if it has none. */
const focused = (page: Page) => page.evaluate(() => document.activeElement!.id || document.activeElement!.tagName);
const scrollTop = (of: Locator) => of.evaluate((el) => el.scrollTop);
const scrollToEnd = (of: Locator) =>
  of.evaluate((el) => {
    el.scrollTop = 9999;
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
      return [probing, run!.state.probes!.left];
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
    const c = g.campaign.run!;
    Object.assign(c.state, { moved: c.ark.moves - 1, acted: false });
  });
  const c = await copyOfCampaign(page),
    { row, col } = c.state.ark;
  await pointAt(
    page,
    [
      { row, col: col + 1 },
      { row, col: col - 1 },
      { row: row + 1, col },
      { row: row - 1, col },
    ].find((h) => canMove(c, h) && !c.placeAt(h))!,
  );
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
    g.campaign.run!.state.moved = 0;
  });
  const c = await copyOfCampaign(page),
    { row, col } = c.state.ark;
  await pointAt(
    page,
    [
      { row, col: col + 1 },
      { row, col: col - 1 },
    ].find((h) => canMove(c, h))!,
  );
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
  const c = await copyOfCampaign(page);
  await page.evaluate(
    (crews) => {
      const g = window.starMelee,
        s = g.campaign.run!.state;
      s.crew = 4;
      for (const [i, f] of s.fleet.entries()) f.crew = crews[i] - 2;
      g.render();
    },
    c.state.fleet.map((f) => builtAs(c, f).crew),
  );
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
      { id: 'improbable-cargo', ship: 'golden_longshot', step: 0, at: { row: 2, col: 9 }, until: 9, keepUntil: 9 },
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
      g.campaign.run!.state.blueprints = ['iron_swarm', 'storm_herald', 'nova_ascendant'];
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
  await page.evaluate(() => {
    const g = window.starMelee,
      c = (g.campaign.run ?? g.campaign.kept)!;
    Object.assign(c.state.fleet[0], { id: 'hive_kraken', name: undefined, perk: undefined });
    g.render();
  });
  const { crew } = builtOf(await copyOfCampaign(page), 'hive_kraken');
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
const loseToTheFlagshipWithATimeCore = async (page: Page) => {
  await countAsLost(page);
  await page.evaluate(() => {
    const g = window.starMelee;
    window.setOut(7);
    const { state } = g.campaign.run!;
    state.ark = { ...state.flagship };
    g.campaign.onMap((c) => c.attackFlagship());
    Object.assign(state, { before: structuredClone(state), fight: null, mods: [{ id: 'time', level: 1 }] });
    g.showResult();
  });
};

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

test('"End turn" stays in one spot, whatever the map\'s panel shows', async ({ page }) => {
  const spots = await endTurnSpots(page);
  expect(spots).toEqual(spots.map(() => spots[0]));
  const end = (await page.locator('#map-end').boundingBox())!,
    side = (await page.locator('#map-side').boundingBox())!;
  expect(side.y + side.height - end.y - end.height, 'at the bottom').toBeLessThan(20);
});
