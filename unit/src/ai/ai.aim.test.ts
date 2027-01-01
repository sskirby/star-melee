// Where the computer pilot points, and how exactly.
import { Fight } from '../../../src/sim/fight.ts';
import { byId, config, put, still } from '../sim/arena.ts';
import { AIPilot } from '../../../src/ai/ai.ts';
import { test } from 'node:test';
import {
  both,
  charge,
  decide,
  enemyAt,
  enemyRising,
  energy,
  exact,
  facing,
  scene,
  stormShortOfEnemyBy,
  type Setup,
} from './ai.set-up.ts';
import assert from 'node:assert/strict';
import { degrees, fromDegrees, radians } from '../../../src/maths/angles.ts';
import { ability } from '../../support/helpers.ts';

/** How far off a pilot aims, each of this many times that it thinks anew. */
function aimErrors(times: number): number[] {
  const w = new Fight(still, [byId('iron_swarm'), byId('dominion_wedge')], { seed: 2 });
  const shaky = new AIPilot(w, w.ships[0]);
  return Array.from({ length: times }, () => {
    shaky.thinkTimer = 0;
    shaky.update();
    return Math.abs(shaky.aimError);
  });
}

/** Where the pilot of a Psion Arbiter turns, its nose between an enemy that crosses, which is to its right, and where that one is going. */
function arbiterTurns(...setup: Setup[]) {
  const { left, right } = decide(both(enemyRising(200), facing(12), ...setup), byId('psion_arbiter'));
  return { left, right };
}
const AHEAD = { left: true, right: false },
  AT_IT = { left: false, right: true };

test('the computer Psion Arbiter aims its storm ahead of an enemy beyond the reach of its beam', () => {
  assert.deepEqual(arbiterTurns(enemyAt(600, 0)), AHEAD);
});

test('the computer Psion Arbiter aims its beam at an enemy in reach of it', () => {
  assert.deepEqual(arbiterTurns(enemyAt(300, 0)), AT_IT);
});

test('the computer Psion Arbiter aims no storm ahead that it has no energy for', () => {
  assert.deepEqual(arbiterTurns(enemyAt(600, 0), energy(11)), AT_IT);
});

test('the computer Psion Arbiter aims no storm ahead while its last one is still in flight', () => {
  assert.deepEqual(arbiterTurns(enemyAt(600, 0), stormShortOfEnemyBy(300)), AT_IT);
});

test('the computer Psion Arbiter aims no storm ahead while its beam is charging', () => {
  const chargingBeam: Setup = ({ s }) => charge(s, 0.5);
  assert.deepEqual(arbiterTurns(enemyAt(600, 0), chargingBeam), AT_IT);
});

test('the computer pilot aims ahead of a moving target', () => {
  assert.equal(decide(enemyAt(400)).left, false);
  assert.equal(decide(both(enemyAt(400), enemyRising(200))).left, true);
});

test('the computer pilot points a held beam, which goes straight ahead, right at an enemy in its range', () => {
  assert.equal(decide(both(enemyAt(350), enemyRising(100)), byId('zealot_lantern')).left, false);
});

test('the computer pilot leads with its torpedoes an enemy that is out of the range of its held beam', () => {
  assert.equal(decide(both(enemyAt(700), enemyRising(100)), byId('zealot_lantern')).left, true);
});

test('the computer pilot leads with its gun while it has not the energy for its beam', () => {
  assert.equal(decide(both(enemyAt(350), enemyRising(100), energy(3)), byId('zealot_lantern')).left, true);
});

test('the computer pilot sticks to a decision for its reaction time', () => {
  const at = scene(byId('starwing_brawler'));
  enemyAt(300)(at);
  const pilot = new AIPilot(at.w, at.s);
  assert.equal(pilot.update().primary, true);
  enemyAt(300, 90)(at);
  assert.equal(pilot.update().primary, true, 'has not noticed yet');
  for (let t = 0; t < still.ai.reactionTime; t += at.w.dt) pilot.update();
  assert.equal(pilot.update().primary, false);
});

test('the computer pilot aims a little off', () => {
  const errors = aimErrors(50);
  assert.ok(Math.max(...errors) > fromDegrees(still.ai.aimErrorDegrees * 0.8));
  assert.ok(Math.max(...errors) <= fromDegrees(still.ai.aimErrorDegrees));
});

test('how far off the computer pilot may aim and still fire is a setting', () => {
  /** Does Starwing Brawler's pilot fire its gun when aimed `off` degrees from a small ship 400 away? */
  const fires = (off: number, shot = config.ai.minimumAimToleranceDegrees.shot) => {
    const ai = {
      ...still.ai,
      aimErrorDegrees: degrees(0),
      minimumAimToleranceDegrees: { ...still.ai.minimumAimToleranceDegrees, shot },
    };
    const w = new Fight({ ...still, ai }, [byId('starwing_brawler'), byId('talon_interceptor')], { seed: 2 });
    const [s, t] = w.ships;
    put(s, 0, 400, { angle: fromDegrees(off) });
    put(t, 400, 400);
    return new AIPilot(w, s).update().primary;
  };
  // The floor ships as 6 degrees.
  assert.equal(fires(4), true);
  assert.equal(fires(9), false);
  assert.equal(fires(9, degrees(12)), true, 'a looser floor fires');
  assert.equal(fires(4, degrees(2)), false, 'a tighter one holds fire (the target itself spans under 3 degrees)');
});

/** A Dawnstar Battleship with its nose on an enemy that crosses ahead of it. */
function enemyCrossing() {
  const w = new Fight(exact, [byId('dawnstar_battleship'), byId('iron_swarm')], { seed: 2 });
  const [s, t] = w.ships;
  put(s, 0, 900, { angle: radians(0) });
  put(t, 600, 900, { vy: 200 });
  return { w, s };
}

test('the computer pilot leads a crossing enemy for the bolts of its main gun', () => {
  const { w, s } = enemyCrossing();
  const { left, right } = new AIPilot(w, s).think();
  assert.deepEqual({ left, right }, { left: true, right: false });
});

test('while a beam charges, the computer pilot keeps that beam right on a crossing enemy, and does not aim its main gun', () => {
  const { w, s } = enemyCrossing();
  s.charging = { ab: ability(s.cfg, 'secondary', 'beam'), slot: 'secondary', t: 1 };
  const { left, right } = new AIPilot(w, s).think();
  assert.deepEqual({ left, right }, { left: false, right: false });
});
