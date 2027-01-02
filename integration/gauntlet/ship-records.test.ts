// What this browser keeps of each ship in the gauntlet (src/gauntlet/ship-records.ts), and what the menu says of it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame } from '../support/bare-game.ts';
import { readJson } from '../../unit/support/read-json.ts';
import { inALine } from '../../unit/support/helpers.ts';
import { mergedRecords, parseShipRecords, withRuns } from '../../src/gauntlet/ship-records.ts';
import { saveShipRecord } from '../../src/match/choices.ts';
import { PLAYER_1 } from '../../src/config/players.ts';

const TALON = 'talon_interceptor',
  KEY = 'starMelee.gauntletShips';
const run = (points: number, won = 2) => ({ ship: TALON, points, won, of: 8 });
/** A run as the list of best runs keeps it, with nothing picked in it. */
const listed = (points: number, won: number) => ({ at: 1, ...run(points, won), upgrades: [], repairs: 0 });

test('a ship keeps the best points of its runs', () => {
  assert.equal(withRuns({}, [run(300), run(900), run(500)])[TALON].points, 900);
});

test('a run that fell short leaves its ship uncleared', () => {
  assert.equal(withRuns({}, [run(900, 7)])[TALON].cleared, false);
});

test('a ship stays cleared after a later run that was not', () => {
  assert.equal(withRuns(withRuns({}, [run(900, 8)]), [run(1200)])[TALON].cleared, true);
});

test('of two records of a ship the better of each is kept', () => {
  assert.deepEqual(
    mergedRecords({ [TALON]: { points: 900, cleared: false } }, { [TALON]: { points: 300, cleared: true } })[TALON],
    { points: 900, cleared: true },
  );
});

test('a saved record that makes no sense is left out', () => {
  assert.deepEqual(parseShipRecords(JSON.stringify({ a: { points: -1 }, b: null, c: { points: 4 } })), {
    c: { points: 4, cleared: false },
  });
});

for (const [what, text] of [
  ['nothing', null],
  ['no JSON', '{'],
  ['a list', '[1]'],
] as const) {
  test(`${what} saved means no records`, () => assert.deepEqual(parseShipRecords(text), {}));
}

/** The gauntlet's menu, with these records saved. */
async function menu(records: object) {
  const p = await openGame({ saved: { [KEY]: JSON.stringify(records) } });
  p.game.setMode('gauntlet');
  return p;
}
const CLEARED = { [TALON]: { points: 1240, cleared: true }, red_marlin: { points: 300, cleared: false } };

/** The gauntlet's menu of a player who has made a ship whose id is the name of something that every object has. */
async function menuWithOddShip() {
  const p = await openGame({ tweaks: ODD_SHIP, saved: { [KEY]: JSON.stringify(CLEARED) } });
  p.game.setMode('gauntlet');
  return p;
}
const ODD_SHIP = {
  'config/ships/index.json': { ships: [TALON, 'constructor'] },
  'config/ships/constructor.json': { ...readJson(`config/ships/${TALON}.json`), id: 'constructor', name: 'Builder' },
};

test('a ship called "constructor" has no record before its first run', async () => {
  const p = await menuWithOddShip();
  p.assertSays('players', 'Builder');
  p.assertNeverSays('players', 'Best NaN', 'undefined');
});

test('a ship called "constructor" is not counted as cleared', async () => {
  const p = await menuWithOddShip();
  p.assertSays('menu', '1 of 2 cleared');
});

test("a ship's card shows its best points, and that it got past every stop", async () => {
  const p = await menu(CLEARED);
  p.assertSays('players', '✓ Cleared · Best 1,240');
});

test('the menu counts the ships that have cleared the gauntlet', async () => {
  const p = await menu(CLEARED);
  p.assertSays('players', `1 of ${p.game.config.ships.length} cleared`);
});

test('a player with no runs is told of no ships', async () => {
  const p = await menu({});
  p.assertNeverSays('players', 'cleared');
});

test("the duel's cards say nothing of the gauntlet", async () => {
  const p = await menu(CLEARED);
  p.game.setMode('duel');
  p.assertNeverSays('players', 'Best 1,240');
});

test('the menu of a gauntlet for two says nothing of them', async () => {
  const p = await menu(CLEARED);
  p.game.coop.setTogether(true);
  p.assertNeverSays('players', 'Best 1,240');
});

/** The first fight of a run is won, with these records saved before it. `stops`: how many the run has, if not as many as ever. */
async function firstWin(records: object, stops?: number) {
  const p = await menu(records),
    { fights } = p.game.config.gauntlet;
  inALine(p.game.config);
  if (stops) fights.length = stops;
  p.game.choose(PLAYER_1, TALON);
  p.game.startMatch({ seed: 5 });
  p.destroy(1);
  return p;
}
/** A run that was lost after one win, with these records saved before it. */
async function lostRun(records: object = {}) {
  const p = await firstWin(records);
  p.game.gauntlet.choose(0);
  p.destroy(0);
  return p;
}
const saved = () => JSON.parse(localStorage.getItem(KEY)!) as Record<string, { points: number; cleared: boolean }>;

test('a lost run is saved for its ship, which is not cleared by it', async () => {
  const p = await lostRun();
  assert.deepEqual(saved()[TALON], { points: p.game.gauntlet.run!.points, cleared: false });
});

test('a run that got past every stop clears its ship on the menu at once', async () => {
  const p = await firstWin({}, 1);
  p.game.showMenu();
  p.assertSays('players', '✓ Cleared · Best');
});

test('what another tab saved in the meantime is kept', async () => {
  const p = await menu({});
  localStorage.setItem(KEY, JSON.stringify({ red_marlin: { points: 70, cleared: true } }));
  saveShipRecord(listed(5, 1), p.game.gauntlet.shipRecords);
  assert.deepEqual(saved().red_marlin, { points: 70, cleared: true });
});

test('what the page knows is kept where the browser has lost it', async () => {
  await menu({});
  saveShipRecord(listed(5, 1), CLEARED);
  assert.deepEqual(saved().red_marlin, { points: 300, cleared: false });
});

test('a daily run from before the records were kept counts', async () => {
  const p = await openGame({
    saved: { 'starMelee.dayRuns': JSON.stringify([{ day: 1, runs: [listed(800, 8)] }]) },
  });
  assert.deepEqual(p.game.gauntlet.shipRecords[TALON], { points: 800, cleared: true });
});

test('the count of cleared ships stands over the best runs too', async () => {
  const p = (await menu(CLEARED)).board();
  p.assertSays('own-runs', 'cleared');
});

test('the best runs of two have no count of cleared ships, which only one player clears', async () => {
  const p = (await menu(CLEARED)).board();
  p.game.gauntlet.showBoard({ two: true });
  p.assertNeverSays('own-runs', 'cleared');
});

test('a run from before the records were kept counts', async () => {
  const p = await openGame({ saved: { 'starMelee.gauntlet': JSON.stringify([listed(800, 8)]) } });
  assert.deepEqual(p.game.gauntlet.shipRecords[TALON], { points: 800, cleared: true });
});
