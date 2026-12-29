// What this browser keeps of each ship in the gauntlet (src/ship-records.ts), and what the menu says of it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame } from './bare-game.ts';
import { inALine } from './helpers.ts';
import { mergedRecords, parseShipRecords, withRuns } from '../src/ship-records.ts';

const TALON = 'talon_interceptor', KEY = 'kirbyMelee.gauntletShips';
const run = (points: number, won = 2) => ({ ship: TALON, points, won, of: 8 });

test('a ship keeps the best points of its runs', () => {
  assert.equal(withRuns({}, [run(300), run(900), run(500)])[TALON].points, 900);
});

test('a ship stays cleared after a later run that was not', () => {
  assert.equal(withRuns(withRuns({}, [run(900, 8)]), [run(1200)])[TALON].cleared, true);
});

test('of two records of a ship the better of each is kept', () => {
  assert.deepEqual(mergedRecords({ [TALON]: { points: 900, cleared: false } }, { [TALON]: { points: 300, cleared: true } })[TALON], { points: 900, cleared: true });
});

test('a saved record that makes no sense is left out', () => {
  assert.deepEqual(parseShipRecords(JSON.stringify({ a: { points: -1 }, b: null, c: { points: 4 } })), { c: { points: 4, cleared: false } });
});

for (const [what, text] of [['nothing', null], ['no JSON', '{'], ['a list', '[1]']] as const) {
  test(`${what} saved means no records`, () => assert.deepEqual(parseShipRecords(text), {}));
}

/** The gauntlet's menu, with these records saved. */
async function menu(records: object) {
  const p = await openGame({ saved: { [KEY]: JSON.stringify(records) } });
  p.game.setMode('gauntlet');
  return p;
}
const CLEARED = { [TALON]: { points: 1240, cleared: true }, red_marlin: { points: 300, cleared: false } };

test('a ship\'s card shows its best points, and that it got past every stop', async () => {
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

test('the duel\'s cards say nothing of the gauntlet', async () => {
  const p = await menu(CLEARED);
  p.game.setMode('duel');
  p.assertNeverSays('players', 'Best 1,240');
});

test('the menu of a gauntlet for two says nothing of them', async () => {
  const p = await menu(CLEARED);
  p.game.coop.setTogether(true);
  p.assertNeverSays('players', 'Best 1,240');
});

test('a lost run is kept for its ship', async () => {
  const p = await menu({});
  inALine(p.game.config);
  p.game.choose(0, TALON);
  p.game.startMatch({ seed: 5 });
  p.destroy(1);
  p.game.gauntlet.choose(0);
  p.destroy(0);
  assert.equal(p.game.gauntlet.shipRecords[TALON].points, p.game.gauntlet.run!.points);
});

test('a run from before the records were kept counts', async () => {
  const p = await openGame({ saved: { 'kirbyMelee.gauntlet': JSON.stringify([{ at: 1, ship: TALON, points: 800, won: 8, of: 8, upgrades: [], repairs: 0 }]) } });
  assert.deepEqual(p.game.gauntlet.shipRecords[TALON], { points: 800, cleared: true });
});
