// What anyone may ask of a thing in the world.
import test from 'node:test';
import assert from 'node:assert/strict';
import { canBeHitBy, circlesItsShip } from '../../../../src/sim/world/bodies.ts';
import { OURS, THEIRS } from '../../../../src/sim/world/sides.ts';
import type { Drone, Projectile } from '../../../../src/sim/world/entities.ts';
import '../../../support/chance.ts';
import '../../../support/no-network.ts';

const owner = { side: THEIRS };
const projectile = (more: object = {}): Projectile =>
  ({ kind: 'projectile', alive: true, owner, grip: null, ...more }) as unknown as Projectile;
const drone = (more: object = {}): Drone =>
  ({ kind: 'drone', alive: true, owner, attached: false, ...more }) as unknown as Drone;

test("a weapon can hit an enemy's projectiles and drones, not those of its own side", () => {
  for (const e of [projectile(), drone()])
    assert.deepEqual([canBeHitBy(e, OURS), canBeHitBy(e, THEIRS)], [true, false]);
});

for (const [what, e] of [
  ['a projectile that is gone', projectile({ alive: false })],
  ['a claw that holds on to a ship', projectile({ grip: {} })],
  ['a drone that is gone', drone({ alive: false })],
  ['a drone that has latched on to a hull', drone({ attached: true })],
] as const) {
  test(`no weapon can hit ${what}`, () => {
    assert.equal(canBeHitBy(e, OURS), false);
  });
}

test('a projectile with an orbit circles its ship until it is launched', () => {
  const orbit = { radius: 50 };
  assert.deepEqual(
    [{ orbit, launched: false }, { orbit, launched: true }, { orbit: null }].map((p) => circlesItsShip(projectile(p))),
    [true, false, false],
  );
});
