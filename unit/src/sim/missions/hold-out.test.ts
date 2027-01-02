// Fights that are won by lasting (src/sim/missions/hold-out.ts): ships that keep coming in through gates, the clock, and who has won.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NO_SIDE, OURS, starters, THEIRS } from '../../../../src/sim/world/sides.ts';
import { Fight } from '../../../../src/sim/fight.ts';
import { byId, eventsOf, run, seated, unhurt, weightless, lose, playOut } from '../arena.ts';
import { near } from '../../../support/helpers.ts';
import { fight, lastMoments, timeUp, heldOut, wayOutOpen } from './hold-out.set-up.ts';
const A = byId('iron_swarm'),
  B = byId('chrome_raider'),
  C = byId('talon_interceptor');

const alive = (w: Fight) => w.ships.map((s) => s.alive);
const STILL_TO_COME = [0, 0, 3, 6];

test('a ship that is to arrive later is not there at the start', () => {
  assert.deepEqual(alive(fight({ arrivals: STILL_TO_COME })), [true, true, false, false]);
});

test('a side whose ships are all still to come is still in the fight', () => {
  assert.deepEqual(fight({ arrivals: STILL_TO_COME }).sidesLeft(), [OURS, THEIRS]);
});

/** Runs the fight up to `until` seconds, and says when each of these seats' ships was first there (to a tenth of a second). */
function arrivalTimes(w: Fight, seats: number[], until: number): number[] {
  const came = seats.map(() => 0);
  while (w.time < until) {
    run(w, 0.1);
    seats.forEach((i, k) => {
      if (w.ships[i].alive) came[k] ||= w.time;
    });
  }
  return came;
}

test('ships come in through gates, each at its own time', () => {
  const w = fight({ arrivals: STILL_TO_COME });
  arrivalTimes(w, [2, 3], 9).forEach((t, k) => near(t, [3, 6][k], 0.2, `${k}`));
  assert.deepEqual(
    w.ships.slice(2).map((s) => [s.cfg.id, s.nth]),
    [
      [B.id, 0],
      [C.id, 1],
    ],
  );
});

/**
 * Three against three, and `extra` ships of theirs that are left over, with their first one beaten after a second: when more of
 * theirs were there than ever before, and how many.
 */
function reinforcements(extra: number): [number, number][] {
  const SIX = [OURS, OURS, OURS, THEIRS, THEIRS, THEIRS],
    arrivals = [0, 0, 0, 0, 6, 12],
    teamFleets = [[A, A, A], [A, B, C, A].slice(0, 3 + extra)],
    came: [number, number][] = [];
  const w = new Fight(weightless, seated(starters(teamFleets, SIX), { sides: SIX, arrivals }), {
    seed: 2,
    teamFleets,
    holdOut: { side: OURS, seconds: 30 },
  });
  unhurt(w.ships);
  run(w, 1);
  lose(w, 3);
  for (let there = 0; w.time < 20; ) {
    run(w, 0.1);
    const now = w.ships.filter((s) => s.side === THEIRS && s.alive).length;
    if (now > there) came.push([Math.round(w.time), now]);
    there = now;
  }
  return came;
}

test('beating one early brings none of the others early', () => {
  assert.deepEqual(reinforcements(0), [
    [6, 1],
    [12, 2],
  ]);
});

test('a ship that is left over takes the place of one that is beaten', () => {
  assert.deepEqual(reinforcements(1), [
    [1 + weightless.match.gate.waitSeconds, 1],
    [6, 2],
    [12, 3],
  ]);
});

test('until the time is up everybody is still fighting', () => {
  const w = lastMoments();
  assert.deepEqual([w.decided, alive(w)], [false, [true, true, true, true]]);
});

test('once the time is up the enemies who are left fly off', () => {
  const w = timeUp();
  assert.deepEqual(
    [w.decided, alive(w), w.ships.map((s) => !!s.flewOff)],
    [true, [true, true, false, false], [false, false, true, true]],
  );
});

test('each enemy who flies off goes through a gate, which can be heard', () => {
  const w = timeUp();
  assert.equal(w.gates.length, 2, 'each through a gate that closes behind it');
  assert.deepEqual(
    eventsOf(w, 'gate').map((e) => e.player),
    [2, 3],
  );
});

test('a fight that lasted until the time was up is won', () => {
  const w = heldOut();
  assert.deepEqual([w.over, w.winner], [true, OURS]);
});

test("either side can be the one that has to last, with more ships of the other's still to come", () => {
  const w = new Fight(weightless, seated([A, A], { reserves: [[A], []] }), {
    seed: 2,
    holdOut: { side: THEIRS, seconds: 2 },
  });
  unhurt(w.ships);
  run(w, 2.1);
  playOut(w);
  assert.deepEqual([w.over, w.decided, w.winner], [true, true, THEIRS]);
});

for (const [toTheEnd, rule] of [
  [false, 'beating them all before the time is up wins too'],
  [true, 'a fight that goes on to the end is not won before the time is up, though they are all beaten'],
] as const)
  test(rule, () => {
    const w = fight({ arrivals: [0, 0, 0, 0], toTheEnd });
    run(w, 1);
    lose(w, 2, 3);
    playOut(w);
    assert.deepEqual([w.over, w.decided], [!toTheEnd, false]);
    run(w, 10);
    assert.deepEqual([w.over, w.decided, w.winner], [true, toTheEnd, OURS]);
  });

test('nobody of the side that has lasted is lost in the last moments', () => {
  const w = fight();
  run(w, 10.1);
  assert.ok(w.decided && !w.over);
  lose(w, 0, 1);
  playOut(w);
  assert.deepEqual([w.winner, alive(w).slice(0, 2)], [OURS, [true, true]]);
});

/** The fight, one step before the time runs out. */
function oneStepLeft() {
  const w = fight();
  while (w.time + w.dt < 10) w.step([]);
  return w;
}

test('a last ship that is lost in the very step the time runs out has not lasted', () => {
  const w = oneStepLeft();
  assert.equal(w.decided, false);
  lose(w, 0, 1);
  w.step([]);
  assert.ok(w.time >= 10);
  playOut(w);
  assert.deepEqual([w.over, w.decided, w.winner], [true, false, THEIRS]);
});

test('beating those who are there is not enough while more are to come', () => {
  const w = fight({ arrivals: [0, 0, 0, 8] });
  run(w, 1);
  lose(w, 2);
  playOut(w);
  assert.equal(w.over, false);
});

for (const toTheEnd of [false, true])
  test(`whoever has to last loses with their last ship, however long the clock still runs, in a fight that ${toTheEnd ? 'goes on to the end' : 'can be won early'}`, () => {
    const w = fight({ toTheEnd });
    run(w, 1);
    lose(w, 0, 1);
    run(w, 11 + w.game.match.endDelay);
    assert.deepEqual([w.over, w.decided, w.winner], [true, false, THEIRS]);
  });

test('a last ship that is lost with the last enemy is no win, though it had to go on to the end', () => {
  const w = fight({ arrivals: [0, 0, 0, 0], toTheEnd: true });
  run(w, 1);
  lose(w, 0, 1, 2, 3);
  playOut(w);
  assert.deepEqual([w.over, w.decided, w.winner], [true, false, NO_SIDE]);
});

test('with a way out to reach, the enemies stay when the time is up, and a gate opens', () => {
  const w = wayOutOpen();
  assert.deepEqual(alive(w), [true, true, true, true]);
  assert.deepEqual([w.gates.filter((g) => g.exit).length, w.endTimer], [1, null]);
});

test('whoever is beaten before the way out has lost, though they lasted', () => {
  const w = wayOutOpen();
  lose(w, 0, 1);
  playOut(w);
  assert.deepEqual([w.over, w.winner], [true, THEIRS]);
});
