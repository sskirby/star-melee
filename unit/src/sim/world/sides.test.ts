// Ships that fight on the same side (Ship.side): who counts as an enemy, and when a fight is over.
// Everywhere else in the tests each player is a side of their own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Fight } from '../../../../src/sim/fight.ts';
import type { Ship } from '../../../../src/sim/world/entities.ts';
import { loadWorld, saveWorld } from '../../../../src/sim/netstate.ts';
import { collideWalls } from '../../../../src/sim/field/wall.ts';
import { shootDown } from '../../../../src/sim/projectile/hits.ts';
import { radians } from '../../../../src/maths/angles.ts';
import type { Input } from '../../../../src/config/types.ts';
import { ability } from '../../../support/helpers.ts';
import { byId, calm, crewLost, destroy, put, run, ships, wallAt, weightless, seated, sendWorld } from '../arena.ts';
import { allies, launched } from './sides.set-up.ts';
import { NO_SIDE, OURS, ownSide, type Side, sideNumber, THEIRS } from '../../../../src/sim/world/sides.ts';
import { shipNumber } from '../../../../src/sim/world/seats.ts';

const FIRE: Partial<Input> = { primary: true, secondary: true };

/** This ship and two Bastion Carriers without gravity, on these sides and not yet placed. */
const threeShips = (id: string, sides: readonly Side[]) =>
  new Fight(weightless, seated([id, 'bastion_carrier', 'bastion_carrier'].map(byId), { sides }), { seed: 2 });
/** A fight of one Talon Interceptor for each of these sides. */
const talons = (sides: Side[]) =>
  new Fight(
    calm,
    seated(
      sides.map(() => byId('talon_interceptor')),
      { sides },
    ),
    { seed: 1 },
  );
/**
 * Fires all that ship 0 has at its ally for four seconds, letting go now and then, with the two of them held where they are, in
 * each other's reach.
 */
function fireAtAlly(w: Fight, s: Ship, ally: Ship) {
  for (let i = 0; i < 4 / w.dt; i++) {
    s.energy = s.cfg.energy.max;
    // Held for a second, then let go for a moment, so that what fires on release does.
    w.step([(i * w.dt) % 1.2 < 1 ? FIRE : {}]);
    for (const well of w.wells) well.r = 0; // (a singularity is a body, not a weapon: like the central body it hurts whoever flies into it)
    put(s, 0, 800, { angle: radians(0) });
    put(ally, 250, 800);
  }
}

test('without sides, every player is a side of their own', () => {
  const w = new Fight(calm, [byId('talon_interceptor'), byId('talon_interceptor'), byId('talon_interceptor')], {
    seed: 1,
  });
  assert.deepEqual(
    w.ships.map((s) => s.side),
    [0, 1, 2].map(shipNumber).map(ownSide),
  );
});

test('no ship can hurt an ally with its weapons, whatever they are', () => {
  let hurtAsEnemy = 0;
  for (const { id } of ships) {
    for (const sides of [
      [OURS, OURS, THEIRS],
      [OURS, THEIRS, THEIRS],
    ]) {
      const { w, s, ally } = allies(id, sides);
      fireAtAlly(w, s, ally);
      if (sides[1] === OURS) assert.equal(ally.crew, ally.crewMax, `${id} leaves its ally alone`);
      else if (ally.crew < ally.crewMax) hurtAsEnemy++;
    }
  }
  // The same shots do hurt an enemy in that place, for most ships.
  assert.ok(hurtAsEnemy > ships.length * 0.7, `${hurtAsEnemy} of ${ships.length} hurt an enemy there`);
});

/** A Basilica rams the ship beside it, with sides like these: what that ship lost, next to what the ram does. */
function rammed(sides: readonly Side[]) {
  const w = threeShips('basilica_dreadnought', sides),
    [s, other, far] = w.ships;
  put(s, 0, 800, { angle: radians(0) });
  put(other, s.r + other.r + 20, 800);
  put(far, -1500, 800);
  w.step([{ secondary: true }]);
  assert.ok(s.buff?.ab.ramDamage, 'ready to ram');
  Object.assign(s, { vx: 300, vy: 0 });
  Object.assign(other, { vx: 0, vy: 0 });
  run(w, 0.3);
  assert.ok(other.vx > 0, 'they met');
  const { ramDamage } = ability(s.cfg, 'secondary', 'buff');
  return { s, lost: crewLost(other), ramDamage: ramDamage! };
}

test('a ram that meets an ally only bumps it, like any other ship, and is kept for an enemy', () => {
  const { s, lost, ramDamage } = rammed([OURS, OURS, THEIRS]);
  assert.ok(lost > 0 && lost < ramDamage, `lost ${lost}`);
  assert.equal(!!s.buff, true);
});

test('a ram that meets an enemy hurts it more than a bump, and is spent', () => {
  const { s, lost, ramDamage } = rammed([OURS, THEIRS, THEIRS]);
  assert.ok(lost > ramDamage, `lost ${lost}`);
  assert.equal(!!s.buff, false);
});

for (const [name, sides, moves] of [
  ['a pulse does not push an ally', [OURS, OURS, THEIRS], false],
  ['a pulse pushes an enemy away', [OURS, THEIRS, THEIRS], true],
] as const)
  test(name, () => {
    const w = threeShips('concord_explorer', sides),
      [s, other] = w.ships;
    put(s, 0, 800);
    put(other, 120, 800);
    w.step([{ secondary: true }]);
    assert.equal(other.vx > 0, moves);
  });

for (const [name, allied] of [
  ["a light wall lets an ally through, with the ally's drones and shots", true],
  ['a light wall stops an enemy, its drones and its shots', false],
] as const)
  test(name, () => {
    for (const what of ['other', 'drone', 'shot'] as const) {
      const all = launched('grid_lightjet', allied),
        { w, s } = all,
        body = all[what];
      put(body, 0, 700);
      const wall = wallAt(w, s, { x: -10, y: 700 }, { dx: 20, t: 1, duration: 1, damage: 100 });
      collideWalls(w);
      assert.deepEqual([body.alive, wall.alive], [allied, allied], what);
    }
  });

for (const [name, allied] of [
  ["a bomb spares an ally's drones", true],
  ["a bomb kills an enemy's drones", false],
] as const)
  test(name, () => {
    const { w, s, drone } = launched('ragnarok_ark', allied);
    Object.assign(w.ships[2], { x: s.x + 300, y: s.y }); // near enough to beam it over to
    w.useAbility(s, 'secondary');
    const bomb = w.projectiles.find((p) => p.owner === s)!;
    Object.assign(drone, { x: bomb.x, y: bomb.y });
    shootDown(w, bomb);
    assert.equal(drone.alive, allied);
  });

test('a fight goes on until one side is left, and that side wins, however many of it live', () => {
  const w = talons([OURS, THEIRS, OURS, THEIRS]);
  destroy(w, w.ships[1]);
  assert.deepEqual(w.sidesLeft(), [OURS, THEIRS]);
  run(w, 0.5);
  assert.equal(w.endTimer, null, 'three ships, two sides: it goes on');
  destroy(w, w.ships[3]);
  run(w, calm.match.endDelay + 0.1);
  assert.deepEqual([w.over, w.winner], [true, OURS]);
});

test('a fight that both sides lose at once is a draw', () => {
  const w = talons([OURS, OURS, THEIRS]);
  destroy(w, ...w.ships);
  run(w, calm.match.endDelay + 0.1);
  assert.deepEqual([w.over, w.winner], [true, NO_SIDE]);
});

test('a finished fight can be saved and loaded, whatever number the winning side has', () => {
  const sides = [7, 7, 8].map(sideNumber);
  const w = talons(sides),
    copy = talons(sides);
  destroy(w, w.ships[2]);
  run(w, calm.match.endDelay + 0.1);
  sendWorld(w, copy);
  assert.equal(copy.winner, 7);
});

/** A saved world of Talon Interceptors, two of ours and one of theirs, as it comes over the network. */
const savedAllies = () => JSON.parse(JSON.stringify(saveWorld(allies('talon_interceptor').w)));

test('a saved world keeps the sides', () => {
  const { w } = allies('talon_interceptor');
  loadWorld(w, savedAllies());
  assert.deepEqual(
    w.ships.map((s) => s.side),
    [OURS, OURS, THEIRS],
  );
});

test('a saved world with other sides is refused', () => {
  assert.throws(
    () => loadWorld(allies('talon_interceptor', [OURS, THEIRS, THEIRS]).w, savedAllies()),
    /other ships in it/,
  );
});
