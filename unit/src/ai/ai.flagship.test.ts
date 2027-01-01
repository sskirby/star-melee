// How the pilot of the Dominion's flagship flies it (src/ai/).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AIPilot } from '../../../src/ai/ai.ts';
import { normAngle, radians } from '../../../src/maths/angles.ts';
import { Fight } from '../../../src/sim/fight.ts';
import { type Point } from '../../../src/sim/entities.ts';
import { byId, put, weightless, seated } from '../sim/arena.ts';
import { bigShip, beat } from '../sim/flagship.set-up.ts';

const shipped = bigShip();

/**
 * Our ship, the flagship and its escort, all at rest, with the flagship at the right of the planet, pointing right, in this
 * phase of its fight: 1 behind its escort, 2 open, 3 desperate.
 */
function flagshipInPhase(phase: 1 | 2 | 3) {
  const w = new Fight(
      weightless,
      seated([byId('concord_explorer'), shipped, byId('chrome_raider')], { sides: [0, 1, 1] }),
      { seed: 2 },
    ),
    [s, b, escort] = w.ships,
    pilot = new AIPilot(w, b, 'hard');
  for (const ship of w.ships) {
    ship.vx = ship.vy = 0;
    ship.invuln = 0;
  }
  w.step([{}]);
  if (phase > 1) beat(w, escort);
  if (phase > 2) b.crew = 10;
  w.step([{}]);
  b.shield = phase === 1 ? 1 : 0;
  put(b, 700, 0, { angle: radians(0) });
  return { w, s, b, pilot };
}

/**
 * The pilot flies the flagship for so many steps, its battery kept full, with our ship whole and at rest wherever `place` has
 * it at each. How often it fired and burned, how near its nose came to our ship, and how far from it the flagship ended.
 */
function flown({ w, s, b, pilot }: ReturnType<typeof flagshipInPhase>, steps: number, place: () => Point) {
  let fired = 0,
    thrust = 0,
    nearestOff = Infinity;
  for (let i = 0; i < steps; i++) {
    const { x, y } = place();
    put(s, x, y, { crew: s.cfg.crew });
    const input = pilot.update();
    if (input.primary || input.secondary) fired++;
    if (input.thrust) thrust++;
    w.step([{}, input]);
    b.energy = b.cfg.energy.max;
    nearestOff = Math.min(nearestOff, Math.abs(normAngle(w.arena.bearing(b, s) - b.angle)));
  }
  return { fired, thrust, nearestOff, distance: w.arena.distance(b, s) };
}

/** Three seconds of the flagship with our ship kept right in front of its nose. */
function withEnemyAhead(phase: 1 | 2 | 3) {
  const at = flagshipInPhase(phase);
  return flown(at, 180, () => at.w.arena.pointFrom(at.b, at.b.angle, 345));
}

test('behind its escorts, the flagship pilot holds its fire with an enemy right in front of it', () => {
  assert.equal(withEnemyAhead(1).fired, 0);
});

test('with its escorts beaten and its shield down, the flagship pilot fires on an enemy in front of it', () => {
  assert.ok(withEnemyAhead(2).fired > 0);
});

test('only once it is desperate does the flagship pilot go for the enemy at full thrust', () => {
  const [behind, open, desperate] = [withEnemyAhead(1), withEnemyAhead(2), withEnemyAhead(3)];
  assert.ok(desperate.thrust > 150, `full thrust at it: ${desperate.thrust}`);
  assert.ok(
    open.thrust < desperate.thrust && behind.thrust < desperate.thrust,
    `${behind.thrust} ${open.thrust} ${desperate.thrust}`,
  );
});

test('a desperate flagship pilot turns round to an enemy behind it, and comes at it', () => {
  const { nearestOff, distance } = flown(flagshipInPhase(3), 360, () => ({ x: 355, y: 0 }));
  assert.ok(nearestOff < 0.1, `its nose came within ${nearestOff.toFixed(2)} of it`);
  assert.ok(distance < 300, `it started 345 away and ended ${distance.toFixed(0)}`);
});
