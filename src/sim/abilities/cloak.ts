// Putting on a cloak.

import type { CloakAbility } from '../../config/types.ts';
import type { Ship } from '../world/entities.ts';
import type { World } from '../world/world.ts';
import { endSalvos } from '../ship/status.ts';

export function cloak(world: World, s: Ship, ab: CloakAbility): void {
  endSalvos(s);
  s.cloak = ab.duration;
  world.emit({ type: 'cloak', id: s.id, x: s.x, y: s.y, color: ab.color });
}
