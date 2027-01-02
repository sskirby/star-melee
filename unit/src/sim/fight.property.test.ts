// Fights between any two ships at the press of any keys: the rules that no step may break. These
// find what nobody thought of; a rule about one ability needs a test of its own (weapons, fields...).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fc from 'fast-check';
import { check } from '../../support/property.ts';
import { byId, calm, config, put, ships } from './arena.ts';
import { Fight } from '../../../src/sim/fight.ts';
import type { Ship } from '../../../src/sim/world/entities.ts';
import { radians } from '../../../src/maths/angles.ts';
import type { Ability, Slot } from '../../../src/config/types.ts';

const SLOTS: Slot[] = ['primary', 'secondary'];

/** Checks where a ship is that has just teleported with this ability: in the arena, clear of the central body and of the enemy. */
function assertLanding(w: Fight, s: Ship, enemy: Ship, ab: Ability) {
  const body = w.centralBody;
  assert.ok(
    Math.abs(s.x) <= w.arena.width / 2 && Math.abs(s.y) <= w.arena.height / 2,
    `outside the arena at ${s.x},${s.y}`,
  );
  assert.ok(w.arena.distance(s, body) >= body.r + s.r, 'in the central body');
  // (Nothing is left to keep away from if the enemy has crashed into the body meanwhile.)
  if (ab.type === 'teleport' && ab.destination === 'random' && enemy.alive)
    assert.ok(
      w.arena.distance(s, enemy) >= (ab.minDistanceFromEnemy ?? 0),
      `${Math.round(w.arena.distance(s, enemy))} from the enemy`,
    );
}

/** The first ship presses `slot`, and the fight goes on until it has teleported or is lost. Whether it landed, when `onLanding` was called. */
function teleportAndLand(w: Fight, slot: Slot, onLanding: () => void): boolean {
  const [s] = w.ships;
  let landed = false;
  w.onEvent = (e) => {
    if (e.type !== 'teleport' || e.id !== s.id || landed) return;
    landed = true;
    onLanding();
  };
  for (let i = 0; i < 400 && !landed && s.alive; i++) w.step([{ [slot]: i === 0 }]);
  return landed;
}

test('teleports: none lands in the central body, outside the arena, or near an enemy it was to escape', () => {
  const teleporters = ships.flatMap((s) =>
    SLOTS.filter((slot) => s[slot]?.type === 'blink' || s[slot]?.type === 'teleport').map((slot) => ({
      id: s.id,
      slot,
    })),
  );
  const place = (x: number, y: number) =>
    fc.record({
      x: fc.integer({ min: -x, max: x }),
      y: fc.integer({ min: -y, max: y }),
      angle: fc.integer({ min: -31, max: 31 }).map((n) => radians(n / 10)),
    });
  // Often near the central body, where a landing can go wrong.
  const spot = fc.oneof(place(config.arena.width / 2 - 1, config.arena.height / 2 - 1), place(600, 600));
  // (A random teleport seldom lands near the body, so this can miss one that goes wrong there: unit/src/sim/abilities/use.movement.test.ts tests that.)
  return check(
    fc.record({ teleporter: fc.constantFrom(...teleporters), seed: fc.nat(1e6), from: spot, enemy: spot }),
    ({ teleporter, seed, from, enemy }) => {
      const w = new Fight({ ...calm, variety: config.variety }, [byId(teleporter.id), ships[0]], { seed });
      const [s, t] = w.ships,
        body = w.centralBody;
      put(s, from.x, from.y, { angle: from.angle });
      put(t, enemy.x, enemy.y, { angle: enemy.angle });
      fc.pre([s, t].every((e) => w.arena.distance(e, body) > body.r + e.r));
      const ab = s.cfg[teleporter.slot]!;
      const landed = teleportAndLand(w, teleporter.slot, () => assertLanding(w, s, t, ab));
      assert.ok(landed || !s.alive, 'never teleported');
    },
    { runs: 3000 },
  );
});
