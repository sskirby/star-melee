// The signature Flak charge: a charge that goes off beside its own ship with no enemy in range.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runOut } from '../../../../src/sim/projectile/projectile.ts';
import { run } from '../arena.ts';
import { Fight } from '../../../../src/sim/fight.ts';
import { useAbility } from '../../../../src/sim/abilities/use.ts';
import { newTurns, settle } from '../../../../src/sim/world/turns.ts';
import { onceAllHaveActed } from '../../../../src/sim/world/turns.ts';
import { signed, both, shot, besieged, boarded, withMineLayer } from './signatures.set-up.ts';

/** An Ark's charge set off with no enemy in range: what is still there, the energy it cost, and whether a shot was fired. */
function chargeAlone(aCfg: ReturnType<typeof signed>) {
  const { w, s, drone, near: close, far } = besieged(aCfg),
    before = s.energy;
  run(w, 0.02, [{ secondary: true }]);
  return {
    there: [drone.alive, close.alive, far.alive],
    spent: Math.round(before - s.energy),
    fired: w.projectiles.some((p) => p.owner === s),
  };
}

test('Flak charge: with no enemy in range it clears what is near', () => {
  assert.deepEqual(
    both('ragnarok_ark', (cfg) => chargeAlone(cfg).there),
    [
      [true, true, true],
      [false, false, true],
    ],
  );
});

test('Flak charge: with no enemy in range it goes off beside the Ark, at a cost in energy', () => {
  const [plain, flak] = both('ragnarok_ark', chargeAlone);
  assert.deepEqual([plain.spent, plain.fired, flak.spent, flak.fired], [0, false, 12, false]);
});

test('Flak charge: with an enemy in range it is beamed over as ever', () => {
  const close = besieged(signed('ragnarok_ark'), 500);
  run(close.w, 0.02, [{ secondary: true }]);
  assert.deepEqual([close.near.alive, close.w.projectiles.some((p) => p.owner === close.s)], [true, true]);
});

/** The secondary key is let go and pressed. */
function pressAgain(w: Fight) {
  run(w, 0.02);
  run(w, 0.02, [{ secondary: true }]);
}

/** A besieged Ark whose secondary key has been down since its enemy was in range. */
function keyStillDown() {
  const at = besieged(signed('ragnarok_ark'));
  at.s.prev = { secondary: true };
  run(at.w, 0.3, [{ secondary: true }]);
  return at;
}

test('Flak charge: a key held since the enemy was in range wastes nothing', () => {
  assert.ok(keyStillDown().near.alive);
});

test('Flak charge: a new press without the energy for it sets nothing off', () => {
  const { w, s, near: close } = keyStillDown();
  s.energy = 5;
  pressAgain(w);
  assert.ok(close.alive);
});

test('Flak charge: a new press sets it off', () => {
  const { w, s, near: close } = keyStillDown();
  s.energy = 32;
  pressAgain(w);
  assert.equal(close.alive, false);
});

test('Flak charge: the drones of its own side stay', () => {
  const { w, s, drone } = besieged(signed('ragnarok_ark'));
  drone.owner = s;
  run(w, 0.02, [{ secondary: true }]);
  assert.ok(drone.alive);
});

test('Flak charge: boarders on the hull stay', () => {
  const { w, near: close, boarder } = boarded(signed('ragnarok_ark'));
  run(w, 0.02, [{ secondary: true }]);
  assert.deepEqual([close.alive, boarder.alive], [false, true]);
});

/**
 * An Ark's charge set off by a Mine layer, in the same step as a crystal beside it bursts, with the near shot made a claw.
 */
function chargeInACrowdedStep() {
  const { w, s, t, near: claw } = besieged(withMineLayer(signed('ragnarok_ark')));
  Object.assign(claw, { tether: { range: 1 } });
  const crystal = Object.assign(shot(w, t, 'primary', { x: s.x + 100, y: s.y, vx: 0, vy: 0 }), {
    lifetime: 99,
    burst: { count: 4, speed: 1, damage: 1, radius: 3, lifetime: 5 },
  });
  w.turns = newTurns(w);
  useAbility(w, s, 'secondary');
  onceAllHaveActed(w, () => runOut(w, crystal)); // (its key is let go in the same step)
  settle(w.turns);
  w.turns = null;
  return { w, s, t, claw };
}

test('Flak charge: it leaves a claw alone', () => {
  assert.ok(chargeInACrowdedStep().claw.alive);
});

test('Flak charge: it takes what bursts in the same step', () => {
  const { w, s, t, claw } = chargeInACrowdedStep();
  const shards = w.projectiles.filter((p) => p.alive && p.owner === t && w.arena.distance(p, s) < 150 && p !== claw);
  assert.equal(shards.length, 0);
});

test('Flak charge: with the Mine layer it leaves a mine', () => {
  const { w, s } = chargeInACrowdedStep();
  assert.equal(w.projectiles.filter((p) => p.alive && p.owner === s && p.look === 'mine').length, 1);
});
