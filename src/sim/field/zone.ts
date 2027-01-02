// Zones: areas that linger for a while. Psionic storms, flak clouds and fire hurt or shred what is in them, a tear slows it down, and a way back is where a ship can teleport to again.

import { hullId } from '../world/bodies.ts';
import type { HitBy, Zone } from '../world/entities.ts';
import type { World } from '../world/world.ts';
import { flakHits, targetsIn } from '../projectile/payloads.ts';

/** Zones run down, and do their harm to what is in them. */
export function advanceZones(world: World): void {
  for (const z of world.zones) {
    z.t -= world.dt;
    if (z.t <= 0 || (z.look === 'wayBack' && !z.owner.alive)) {
      z.alive = false;
      continue;
    }
    if (z.look === 'fire') {
      scorch(world, z);
      continue;
    }
    if (z.damage || z.shredsProjectiles) flakHits(world, z);
    if (z.dps) wearDown(world, z);
  }
  world.zones = world.zones.filter((z) => z.alive);
}

/** A zone's damage per second, done to all in it a whole point at a time: `acc` keeps the rest for each. */
function wearDown(world: World, z: Zone): void {
  for (const t of targetsIn(world, z)) {
    const id = hullId(t)!,
      acc = (z.acc[id] ?? 0) + z.dps * world.dt;
    const whole = Math.floor(acc);
    z.acc[id] = acc - whole;
    if (whole > 0) world.damage(t, whole, { from: z.owner });
  }
}

/** Seconds between two burns of a ship that stays in fire, however much of it there is. */
const BURN_EVERY = 0.3;

/** The fire a hot exhaust left: it burns the enemy ships in it again and again, and each drone once. */
export function scorch(world: World, z: Zone): void {
  for (const t of targetsIn(world, z)) {
    const s = t.kind === 'part' ? t.owner : t;
    if (s.kind === 'ship') {
      if (s.burnCooldown) continue;
      s.burnCooldown = BURN_EVERY;
    } else if (z.hit[t.id]) continue;
    z.hit[t.id] = true;
    world.damage(t, z.damage, { by: FIRE, from: z.owner });
  }
}

export const FIRE: HitBy = { look: 'flame', kinetic: false };
