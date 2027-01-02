// Going back to where the ship was a moment ago.

import type { RewindAbility } from '../../config/types.ts';
import type { Ship } from '../world/entities.ts';
import type { World } from '../world/world.ts';
import { TRAIL_STEP } from '../ship/new-ship.ts';
import { teleportTo } from './teleport.ts';

/** Teleport back to where the ship was `seconds` ago: place, speed and heading. Crew and energy stay as they are. */
export function rewind(world: World, s: Ship, ab: RewindAbility): void {
  if (!s.trail?.length) return;
  const back = Math.round(ab.seconds / TRAIL_STEP);
  const idx = Math.max(0, s.trail.length - 1 - back);
  const from = { x: s.x, y: s.y };
  const [x, y, vx, vy, angle] = s.trail[idx];
  teleportTo(s, { x, y });
  s.vx = vx;
  s.vy = vy;
  s.angle = angle;
  s.trail.length = idx; // that stretch of history never happened
  if (ab.invulnerableTime) s.invuln = ab.invulnerableTime;
  world.emit({ type: 'teleport', id: s.id, fromX: from.x, fromY: from.y, x: s.x, y: s.y, color: ab.color, by: ab });
}
