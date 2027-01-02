// How a fight of the campaign ended, read off its world (src/campaign/fight-result.ts). The crew that is left: campaign.fights.test.ts and the tests of what brings ships back or takes them away.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crewLosses, fightResultOf, isTaskDone, type TaskResult } from '../../../src/campaign/fight-result.ts';
import type { FittedShip } from '../../../src/config/types.ts';
import type { Fight } from '../../../src/sim/fight.ts';
import { byId, decoyAt, duel, lose, outOfShips, playOut, unhurt, until } from '../sim/arena.ts';
import * as convoy from '../sim/missions/convoy.set-up.ts';
import * as holdOut from '../sim/missions/hold-out.set-up.ts';
import * as tug from '../sim/missions/tug.set-up.ts';
import * as ward from '../sim/missions/ward.set-up.ts';
import { fight as withWayOut, fightLeft, oneAway } from '../sim/gates/way-out.set-up.ts';
import { OURS, THEIRS } from '../../../src/sim/world/sides.ts';

/** A duel that is played out without the ships in these seats. */
function without(...seats: number[]): Fight {
  const { w } = duel('iron_swarm', 'chrome_raider');
  unhurt(w.ships);
  lose(w, ...seats);
  playOut(w);
  return w;
}

for (const [name, who, lost] of [
  ['we have won once their ship is lost', 'us', [1]],
  ['they have won once our ship is lost', 'them', [0]],
  ['nobody has won if both ships are lost', 'nobody', [0, 1]],
] as const) {
  test(name, () => {
    const { winner, task } = fightResultOf(without(...lost));
    assert.deepEqual([winner, task], [who, { kind: 'none' }]);
  });
}

test('ours lasted once the time is up', () => {
  assert.deepEqual(fightResultOf(holdOut.heldOut()).task, { kind: 'lasted' });
});

test('a convoy is over once every transport is stopped', () => {
  const w = convoy.firstIn(1);
  convoy.stop(w);
  until(w, () => w.decided);
  assert.deepEqual(fightResultOf(w).task, { kind: 'convoy', stopped: 1, over: true });
});

test('a convoy is not over while transports are still under way', () => {
  const w = convoy.firstIn(3);
  convoy.stop(w);
  assert.deepEqual(fightResultOf(w).task, { kind: 'convoy', stopped: 1, over: false });
});

for (const [name, towedBy, to] of [
  ['a wreck that our side towed away is ours', 0, 'us'],
  ['a wreck that the other side towed away is theirs', 1, 'them'],
  ["a wreck that burned up is nobody's", -1, 'nobody'],
] as const) {
  test(name, () => {
    const w = tug.fight();
    Object.assign(w, { towedBy, decided: true });
    assert.deepEqual(fightResultOf(w).task, { kind: 'wreck', to });
  });
}

test('ours who were lost before the time was up have not lasted', () => {
  const w = holdOut.fight();
  outOfShips(w, ...w.ships.filter((s) => s.side === OURS));
  playOut(w);
  assert.deepEqual([w.winner, fightResultOf(w).task], [THEIRS, { kind: 'none' }]);
});

test('a tug of war that is decided by who is left says nothing of the wreck', () => {
  const w = tug.fight();
  outOfShips(w, ...w.ships.filter((s) => s.side === THEIRS));
  playOut(w);
  assert.deepEqual([w.winner, fightResultOf(w).task], [OURS, { kind: 'none' }]);
});

test('a ship to protect that is still there when ours are lost is neither safe nor destroyed', () => {
  const w = ward.fight();
  lose(w, 0);
  playOut(w);
  assert.ok(w.over && w.wards.length);
  assert.deepEqual(fightResultOf(w).task, { kind: 'none' });
});

test('ours got away once one of them flew out', () => {
  assert.equal(fightResultOf(oneAway().w).gotAway, true);
});

test('ours did not get away while all are still there', () => {
  assert.equal(fightResultOf(withWayOut()).gotAway, false);
});

test('ships that were sent off once the task was done have not got away', () => {
  const w = Object.assign(fightLeft(), { decided: true });
  assert.equal(fightResultOf(w).gotAway, false);
});

/** Our ship, with 2 of its crew left aboard, has 3 more out in a boarder. */
function crewOut(): Fight {
  const { w, s } = duel('iron_swarm', 'chrome_raider'),
    boarder = decoyAt(w, s, { x: 50, y: 400 }, 3);
  s.crew = 2;
  Object.assign(boarder.ab, { crewFromShip: true });
  return w;
}

test('crew still out in drones fly home', () => {
  assert.deepEqual(fightResultOf(crewOut()).crew.ours, [5]);
});

test('crew out in a drone that was destroyed are lost', () => {
  const w = crewOut();
  w.drones[0].alive = false;
  assert.deepEqual(fightResultOf(w).crew.ours, [2]);
});

test('a drone that took no crew from its ship brings none back', () => {
  const w = crewOut();
  Object.assign(w.drones[0].ab, { crewFromShip: false });
  assert.deepEqual(fightResultOf(w).crew.ours, [2]);
});

test("the other side's crew out in drones don't come home to our ship", () => {
  const w = crewOut();
  w.drones[0].owner = w.ships[1];
  assert.deepEqual(fightResultOf(w).crew.ours, [2]);
});

const DONE: readonly (readonly [string, TaskResult, boolean])[] = [
  ['lasting until the time is up is', { kind: 'lasted' }, true],
  ['stopping some of a convoy is, once the rest is through,', { kind: 'convoy', stopped: 1, over: true }, true],
  ['stopping some of a convoy while the rest is under way is not', { kind: 'convoy', stopped: 1, over: false }, false],
  ['letting a whole convoy get away is not', { kind: 'convoy', stopped: 0, over: true }, false],
  ['towing a wreck away is', { kind: 'wreck', to: 'us' }, true],
  ['letting them tow a wreck away is not', { kind: 'wreck', to: 'them' }, false],
  ['letting a wreck burn up is not', { kind: 'wreck', to: 'nobody' }, false],
  ['keeping a ship safe is', { kind: 'ward', safe: true }, true],
  ['losing the ship to protect is not', { kind: 'ward', safe: false }, false],
  ['a fight that is decided without its task is not', { kind: 'none' }, false],
];
for (const [what, task, isDone] of DONE) {
  test(`${what} doing what there was to do`, () => {
    assert.equal(isTaskDone(task), isDone);
  });
}

/** A duel in which our ship came with 7 of its crew. */
function cameWithSeven(): Fight {
  const ours: FittedShip = { ...byId('chrome_raider'), aboard: 7 };
  return duel('chrome_raider', 'iron_swarm', { aCfg: ours }).w;
}

test('what a fight cost a ship in crew is counted from those it came with', () => {
  const w = cameWithSeven();
  w.ships[0].crew = 3;
  assert.deepEqual(crewLosses(w), [{ before: 7, after: 3 }]);
});

test('a fight cost no crew on a ship that has as many as it came with', () => {
  assert.deepEqual(crewLosses(cameWithSeven()), [null]);
});

test('a fight cost no crew on a ship that took some from others', () => {
  const w = cameWithSeven();
  w.ships[0].crew = 9;
  assert.deepEqual(crewLosses(w), [null]);
});

test('a ship that was lost itself is not counted among the losses of crew', () => {
  const w = cameWithSeven();
  lose(w, 0);
  assert.deepEqual(crewLosses(w), [null]);
});
