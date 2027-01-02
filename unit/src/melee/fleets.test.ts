// The two teams of a melee before they fight (src/melee/fleets.ts): who is on which side, and the ships and budget of each.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  checkFleets,
  rollFleet,
  fitFleets,
  keptOf,
  sideBudget,
  sideSizes,
  takeSides,
  toggleKept,
  type SideFleet,
} from '../../../src/melee/fleets.ts';
import { teamFits } from '../../../src/fight-setup/teams.ts';
import { ships } from '../sim/arena.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { readJson } from '../../support/helpers.ts';
import { BLUE_TEAM, ORANGE_TEAM, type Side } from '../../../src/sim/world/sides.ts';

const shipped = loadConfig(readJson),
  rules = shipped.teams,
  usual = rules.defaultBudget;
const person = (side?: Side) => ({ human: true, side }),
  computer = (side?: Side) => ({ human: false, side });
const sided = (together: boolean, ...crowd: { human: boolean; side?: Side }[]) => {
  takeSides(crowd, together);
  return crowd.map((p) => p.side);
};

test('at one keyboard people start as partners, against the computers', () => {
  assert.deepEqual(sided(true, person(), person(), computer(), computer()), [
    BLUE_TEAM,
    BLUE_TEAM,
    ORANGE_TEAM,
    ORANGE_TEAM,
  ]);
  assert.deepEqual(sided(true, person(), computer(), computer()), [BLUE_TEAM, ORANGE_TEAM, BLUE_TEAM]);
  assert.deepEqual(sided(true, person(), person()), [BLUE_TEAM, ORANGE_TEAM], 'but not with nobody to fight');
  assert.deepEqual(
    sided(true, person(ORANGE_TEAM), person(), computer(BLUE_TEAM)),
    [ORANGE_TEAM, ORANGE_TEAM, BLUE_TEAM],
    'the second comes to the first, wherever they are',
  );
});

test('online whoever comes joins the smaller team', () => {
  assert.deepEqual(sided(false, person(), person(), person(), person()), [
    BLUE_TEAM,
    ORANGE_TEAM,
    BLUE_TEAM,
    ORANGE_TEAM,
  ]);
  assert.deepEqual(sided(false, person(ORANGE_TEAM), person(ORANGE_TEAM), person()), [
    ORANGE_TEAM,
    ORANGE_TEAM,
    BLUE_TEAM,
  ]);
});

test('sides that people chose stay as they are, however uneven, unless one is empty', () => {
  assert.deepEqual(sided(false, person(BLUE_TEAM), person(BLUE_TEAM), person(BLUE_TEAM), computer(ORANGE_TEAM)), [
    BLUE_TEAM,
    BLUE_TEAM,
    BLUE_TEAM,
    ORANGE_TEAM,
  ]);
  assert.deepEqual(
    sided(true, person(ORANGE_TEAM), computer(ORANGE_TEAM), computer(ORANGE_TEAM)),
    [ORANGE_TEAM, ORANGE_TEAM, BLUE_TEAM],
    'a computer goes',
  );
  assert.deepEqual(
    sided(false, person(ORANGE_TEAM), person(ORANGE_TEAM)),
    [ORANGE_TEAM, BLUE_TEAM],
    'or the last to come',
  );
  assert.deepEqual(sided(false, person(ORANGE_TEAM)), [ORANGE_TEAM], 'nobody goes with nobody else there');
});

test('a computer makes way when a second person at the keyboard leaves its team two short', () => {
  assert.deepEqual(sided(true, person(BLUE_TEAM), person(), computer(BLUE_TEAM), computer(ORANGE_TEAM)), [
    BLUE_TEAM,
    BLUE_TEAM,
    ORANGE_TEAM,
    ORANGE_TEAM,
  ]);
});

test('both teams have what the larger one would have without teams', () => {
  const crowd = [person(BLUE_TEAM), computer(ORANGE_TEAM), computer(ORANGE_TEAM), computer(ORANGE_TEAM)];
  assert.deepEqual(
    [BLUE_TEAM, ORANGE_TEAM].map((side) => sideBudget(crowd, side, 0, rules)),
    [Math.min(rules.maxBudget, 3 * usual), Math.min(rules.maxBudget, 3 * usual)],
  );
});

test("a team's budget is raised or lowered by hand within the limits, which leave enough for a ship each", () => {
  const two = [person(BLUE_TEAM), computer(ORANGE_TEAM), computer(ORANGE_TEAM)];
  assert.equal(sideBudget(two, BLUE_TEAM, 10, rules), 2 * usual + 10);
  assert.equal(sideBudget(two, BLUE_TEAM, 1e6, rules), rules.maxBudget);
  assert.deepEqual(
    [BLUE_TEAM, ORANGE_TEAM].map((side) => sideBudget(two, side, -1e6, rules)),
    [rules.minBudget, 2 * rules.minBudget],
  );
});

/** Three against one, with the fleets that the teams are first given. */
function threeAgainstOne() {
  const crowd = [person(BLUE_TEAM), computer(BLUE_TEAM), computer(BLUE_TEAM), computer(ORANGE_TEAM)],
    none = [0, 1].map((): SideFleet => ({ team: [], budget: NaN, extra: 0 }));
  return { crowd, start: fitFleets(none, crowd, ships, rules) };
}

test('a team has a ship for each of its players', () => {
  const { crowd, start } = threeAgainstOne();
  assert.deepEqual(sideSizes(crowd), [3, 1]);
  start.forEach((f, side) => assert.ok(teamFits(f.team, f.budget, ships, rules, sideSizes(crowd)[side])));
});

test('a team stays as it is while it fits', () => {
  const { crowd, start } = threeAgainstOne();
  assert.deepEqual(
    fitFleets(start, crowd, ships, rules).map((f, i) => f === start[i]),
    [true, true],
  );
});

test('a team that has too few ships for its players gets more', () => {
  const { crowd, start } = threeAgainstOne();
  const short: SideFleet = { ...start[0], team: start[0].team.slice(0, 2) };
  assert.ok(fitFleets([short, start[1]], crowd, ships, rules)[0].team.length >= 3);
});

/** A drawn fleet, of which the first two ships are then kept. */
function twoKept(): SideFleet {
  const fleet: SideFleet = { budget: 2 * usual, team: [], extra: 0 };
  rollFleet(fleet, ships, rules, 2);
  toggleKept(fleet, 1);
  toggleKept(fleet, 0);
  return fleet;
}

test('a new draw leaves the ships that are kept, until they are let go', () => {
  const fleet = twoKept();
  const [first, second] = fleet.team;
  for (let i = 0; i < 10; i++) rollFleet(fleet, ships, rules, 2);
  assert.deepEqual(fleet.team.slice(0, 2), [first, second]);
  assert.deepEqual(keptOf(fleet), [0, 1]);
  toggleKept(fleet, 0);
  assert.deepEqual(keptOf(fleet), [1]);
});

test('what was kept of other ships keeps nothing', () => {
  const fleet = twoKept();
  fleet.team = fleet.team.toReversed().concat(fleet.team[0]);
  assert.deepEqual(keptOf(fleet), []);
});

test('fleets kept over a reload are read back as they were', () => {
  const fleets: SideFleet[] = [
    { budget: 120, extra: 10, team: ['a', 'b'], keep: { of: 'a,b', places: [1] } },
    { budget: 110, extra: 0, team: ['c'] },
  ];
  assert.deepEqual(checkFleets(JSON.parse(JSON.stringify(fleets))), fleets);
});

test('nonsense that was kept for fleets is refused', () => {
  const fleet = { budget: 120, extra: 0, team: ['a'] };
  for (const odd of [
    undefined,
    null,
    'x',
    [null],
    [{}],
    [{ ...fleet, budget: '120' }],
    [{ ...fleet, extra: null }],
    [{ ...fleet, team: [5] }],
    [fleet, fleet, fleet],
  ])
    assert.equal(checkFleets(odd), null, JSON.stringify(odd));
});
