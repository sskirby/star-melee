// Where a finished gauntlet run would stand on the shared list (src/leaderboard/standing.ts).
import '../../support/no-network.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ordinal, standingOf, type Standing } from '../../../src/leaderboard/standing.ts';
import type { ShownRun } from '../../../src/leaderboard/sent-run.ts';

const entry = (points: number, name = `P${points}`, ship = 'talon_interceptor'): ShownRun => ({
  id: points,
  name,
  ship,
  points,
  won: 3,
  of: 8,
  upgrades: [],
  repairs: 0,
  at: 0,
  balance: null,
});
const run = { ship: 'red_marlin', points: 500, won: 4 };
const stands = (runs: ShownRun[], daily = false, name = ''): Standing => standingOf(runs, run, daily, name);
/** ...of a run that does get a place. */
const placed = (...args: Parameters<typeof stands>) => stands(...args) as Extract<Standing, { place: number }>;
/** So many runs of 1,000 points and up. */
const above = (n: number) => Array.from({ length: n }, (_, i) => entry(1000 + n - i));

test('the run stands between those just above and below it', () => {
  assert.deepEqual(stands([entry(900), entry(700), entry(300)]), {
    place: 3,
    rows: [
      { place: 2, name: 'P700', ship: 'talon_interceptor', points: 700, mine: false },
      { place: 3, name: '', ship: 'red_marlin', points: 500, mine: true },
      { place: 4, name: 'P300', ship: 'talon_interceptor', points: 300, mine: false },
    ],
  });
});

test('a neighbour with a computer as wingman has its level behind the name', () => {
  const partner = { ship: 'talon_interceptor', upgrades: [], repairs: 0, computer: 'hard' as const };
  assert.equal(placed([{ ...entry(700), partner }]).rows[0].name, 'P700 + Hard AI');
});

test('of two runs with the same points the one that came first stands higher', () => {
  assert.equal(placed([entry(500)]).place, 2);
});

test('on an empty list it is first', () => {
  assert.equal(placed([]).place, 1);
});

test('the last place on the list is the hundredth, with nothing shown below it', () => {
  const at = placed([...above(99), entry(100)]);
  assert.deepEqual([at.place, at.rows.length], [100, 2]);
});

test('a run that would not get on the list is told how many points more it takes', () => {
  assert.deepEqual(stands(above(100)), { short: 1001 + 1 - 500 });
});

test('an earlier run with the same points and ship still stands above this one', () => {
  assert.equal(placed([entry(500, 'Sean', 'red_marlin')], false, 'Sean').place, 2);
});

test("on a day's list, a better run of the same name stays where it is", () => {
  assert.deepEqual(stands([entry(900), entry(600, 'sean')], true, 'Sean'), { earlier: 2, points: 600 });
});

test("on a day's list, an earlier run of the same name with as many points stays where it is", () => {
  assert.deepEqual(stands([entry(500, 'Sean')], true, 'Sean'), { earlier: 1, points: 500 });
});

test("on a day's list, a run under another name is another player's", () => {
  assert.equal(placed([entry(900, 'Kid')], true, 'Sean').place, 2);
});

test("on a day's list, a player with no name yet has no earlier runs", () => {
  assert.equal(placed([entry(900, '')], true).place, 2);
});

test("on a day's list, names differ by the case of letters outside ASCII, as the service has it", () => {
  assert.equal(placed([entry(900, 'Émile')], true, 'émile').place, 2);
});

test("on a day's list, a worse run of the same name makes way", () => {
  assert.deepEqual(
    placed([entry(900), entry(400, 'Sean')], true, 'Sean').rows.map((r) => r.points),
    [900, 500],
  );
});

test("on the list of a season, a player's earlier runs count like any other", () => {
  assert.equal(placed([entry(900, 'Sean')], false, 'Sean').place, 2);
});

for (const [n, said] of [
  [1, '1st'],
  [2, '2nd'],
  [3, '3rd'],
  [4, '4th'],
  [10, '10th'],
  [11, '11th'],
  [12, '12th'],
  [13, '13th'],
  [14, '14th'],
  [21, '21st'],
  [100, '100th'],
] as const) {
  test(`place ${n} is called ${said}`, () => assert.equal(ordinal(n), said));
}
