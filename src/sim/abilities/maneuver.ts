// Abilities that change the ship's course at once.

import type { ManeuverAbility } from '../../config/types.ts';
import { degrees, normAngle, toRadians } from '../../maths/angles.ts';
import type { Radians } from '../../maths/angles.ts';
import { turnCourse } from '../space/motion.ts';
import type { Ship } from '../world/entities.ts';
import type { World } from '../world/world.ts';
import { tearOpen } from '../field/tear.ts';

/** An instant turn of the ship, and what becomes of its course (`velocity`): on as before, round with the ship, back the way it came or none. */
export function maneuver(world: World, s: Ship, ab: ManeuverAbility): void {
  const turn = toRadians(ab.rotate ?? degrees(180));
  s.angle = normAngle(s.angle + turn);
  changeCourse(s, ab.velocity, turn);
  if (ab.tear) tearOpen(world, s, ab.tear);
  world.emit({ type: 'impact', x: s.x, y: s.y, color: ab.color });
}

/** What a maneuver that turns the ship by `turn` does to its course. */
function changeCourse(s: Ship, velocity: ManeuverAbility['velocity'], turn: Radians): void {
  if (velocity === 'stop') {
    s.vx = 0;
    s.vy = 0;
  } else if (velocity === 'reverse') {
    s.vx = -s.vx;
    s.vy = -s.vy;
  } else if (velocity === 'rotate') turnCourse(s, turn);
}
