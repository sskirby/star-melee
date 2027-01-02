// How the pilot of the Dominion's flagship flies it (src/ai/).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AIPilot } from '../../../src/ai/ai.ts';
import { normAngle, radians } from '../../../src/maths/angles.ts';
import { Fight } from '../../../src/sim/fight.ts';
import { type Point } from '../../../src/sim/space/motion.ts';
import { byId, put, weightless, seated } from '../sim/arena.ts';
import { bigShip, beat } from '../sim/turn/flagship.set-up.ts';
import { OURS, THEIRS } from '../../../src/sim/world/sides.ts';

const shipped = bigShip();

/** Our ship, the flagship and its escort, all at rest, as the fight starts. */
function fightStarts() {
  const w = new Fight(
      weightless,
      seated([byId('concord_explorer'), shipped, byId('chrome_raider')], { sides: [OURS, THEIRS, THEIRS] }),
      { seed: 2 },
    ),
    [s, b, escort] = w.ships;
  for (const ship of w.ships) {
    ship.vx = ship.vy = 0;
    ship.invuln = 0;
  }
  w.step([{}]);
  return { w, s, b, escort, pilot: new AIPilot(w, b, 'hard') };
}

type FlagshipFight = ReturnType<typeof fightStarts>;

function escortBeaten(): FlagshipFight {
  const at = fightStarts();
  beat(at.w, at.escort);
  return at;
}

/** Plays a step on, and puts the flagship at the right of the planet, pointing right, with this much of its shield. */
function inPlace(at: FlagshipFight, shield: number): FlagshipFight {
  at.w.step([{}]);
  put(at.b, 700, 0, { angle: radians(0), shield });
  return at;
}

/** The three phases of the flagship's fight. */
const behindItsEscort = () => inPlace(fightStarts(), 1);
const open = () => inPlace(escortBeaten(), 0);
function desperate(): FlagshipFight {
  const at = escortBeaten();
  at.b.crew = 10;
  return inPlace(at, 0);
}

/**
 * The pilot flies the flagship for so many steps, its battery kept full, with our ship whole and at rest wherever `place` has
 * it at each. How often it fired and burned, how near its nose came to our ship, and how far from it the flagship ended.
 */
function flown({ w, s, b, pilot }: FlagshipFight, steps: number, place: () => Point) {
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
function withEnemyAhead(at: FlagshipFight) {
  return flown(at, 180, () => at.w.arena.pointFrom(at.b, at.b.angle, 345));
}

test('behind its escorts, the flagship pilot holds its fire with an enemy right in front of it', () => {
  assert.equal(withEnemyAhead(behindItsEscort()).fired, 0);
});

test('with its escorts beaten and its shield down, the flagship pilot fires on an enemy in front of it', () => {
  assert.ok(withEnemyAhead(open()).fired > 0);
});

test('only once it is desperate does the flagship pilot go for the enemy at full thrust', () => {
  const behind = withEnemyAhead(behindItsEscort()).thrust,
    inTheOpen = withEnemyAhead(open()).thrust,
    atTheEnd = withEnemyAhead(desperate()).thrust;
  assert.ok(atTheEnd > 150, `full thrust at it: ${atTheEnd}`);
  assert.ok(inTheOpen < atTheEnd && behind < atTheEnd, `${behind} ${inTheOpen} ${atTheEnd}`);
});

test('a desperate flagship pilot turns round to an enemy behind it, and comes at it', () => {
  const { nearestOff, distance } = flown(desperate(), 360, () => ({ x: 355, y: 0 }));
  assert.ok(nearestOff < 0.1, `its nose came within ${nearestOff.toFixed(2)} of it`);
  assert.ok(distance < 300, `it started 345 away and ended ${distance.toFixed(0)}`);
});
