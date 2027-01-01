// Damage to any kind of target: each goes to the file that knows what that does to it. Everyone else calls `world.damage`.

import type { HitBy, Ship, Target } from '../world/entities.ts';
import type { World } from '../world/world.ts';
import { damagePart, isPartGuarded } from '../ship/flagship-hull.ts';
import { damageShip } from '../ship/hull.ts';
import { destroyDrone } from '../drone/drone.ts';
import { damageMine } from '../hazards/mine.ts';
import { damagePlatform } from '../hazards/platform.ts';
import { damageTransport } from '../missions/convoy.ts';

/** Damage a ship, drone, platform, transport, mine or part of a flagship. */
export function damage(
  world: World,
  t: Target,
  amount: number,
  x?: number,
  y?: number,
  source?: Ship,
  by?: HitBy,
  past = false,
): void {
  if (t.kind === 'drone') {
    if (!t.alive) return;
    t.crew -= amount;
    world.emit({ type: 'impact', x: x ?? t.x, y: y ?? t.y, color: '#ffffff', by });
    if (t.crew <= 0) destroyDrone(world, t, true);
  } else if (t.kind === 'part') {
    if (!t.alive) return;
    if (isPartGuarded(t)) {
      world.emit({ type: 'deflect', id: t.owner.id, x: x ?? t.x, y: y ?? t.y, by });
      return;
    }
    world.emit({ type: 'impact', x: x ?? t.x, y: y ?? t.y, color: '#ffffff', by });
    damagePart(world, t, amount, source);
  } else if (t.kind === 'mine') {
    damageMine(world, t, amount);
  } else if (t.kind === 'platform' || t.kind === 'transport') {
    if (t.alive) world.emit({ type: 'impact', x: x ?? t.x, y: y ?? t.y, color: '#ffffff', by });
    if (t.kind === 'platform') damagePlatform(world, t, amount);
    else damageTransport(world, t, amount);
  } else {
    damageShip(world, t, amount, x, y, null, by, past, source);
  }
}
