// Changing into the ship's other mode.

import type { TransformAbility } from '../../config/types.ts';
import type { Ship } from '../world/entities.ts';
import type { World } from '../world/world.ts';

/** Change to the ship's other mode, or back. */
export function transform(world: World, s: Ship, ab: TransformAbility): void {
  s.mode = s.mode ? 0 : 1;
  s.modeAb = ab;
  if (ab.sideShield) s.sideShield = s.mode ? ab.sideShield.soaks : 0;
  world.emit({ type: 'transform', id: s.id, x: s.x, y: s.y, mode: s.mode, color: ab.color });
}
