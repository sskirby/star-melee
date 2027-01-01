// When the computer pilot flips its ship round, or reverses its course.

import { fromDegrees } from '../maths/angles.ts';
import type { ManeuverAbility } from '../config/types.ts';
import { speedToward } from '../sim/space/motion.ts';
import type { TearConfig } from '../config/abilities/maneuver.ts';
import type { AbilityRules } from './rule.ts';
import type { Situation } from './situation.ts';
import type { AIPilot } from './ai.ts';

/** Reverse course (a flip that keeps the nose) when closing faster than this share of top speed... */
const REVERSE_SPEED = 0.6;
/** ...while already nearer than this share of our preferred range... */
const REVERSE_TOO_CLOSE = 0.6;
/** ...or when falling toward the central body inside this share of the safe distance. */
const REVERSE_FALL_SHARE = 0.8;
/** A pilot turns back and leaves a tear when it is nearer to the enemy than this many times the tear's radius, and flies at it at this speed at least. */
const TEAR_REACH = 4;
const TEAR_CLOSING_SPEED = 60;
/** Flip round (a turn on the spot) to face an enemy at least this far behind our aim... */
const FLIP_ANGLE = fromDegrees(140);
/** ...and within this distance: with more room there is time to turn. */
const FLIP_DISTANCE = 450;

export const maneuver: AbilityRules<ManeuverAbility> = {
  want: (pilot, ab, sit, { affordable }) => {
    if (ab.velocity === 'reverse' && !ab.rotate)
      return affordable && (wantReverse(pilot, sit) || (!!ab.tear && wantTear(pilot, ab.tear, sit)));
    return affordable && !!sit.enemy && sit.aimedBeyond(FLIP_ANGLE) && sit.distance < FLIP_DISTANCE;
  },
};

/**
 * Reverse course without turning? Yes when it throws us clear of the central body,
 * or stops us flying into an enemy we are already close to while the guns
 * keep pointing at it. (Reversing to win back an enemy we are drifting away
 * from lost more fights than it won in the balance sim.)
 */
function wantReverse(pilot: AIPilot, sit: Situation): boolean {
  const s = pilot.ship;
  if (sit.fallingIntoBody(REVERSE_FALL_SHARE))
    return speedToward(s.vx, s.vy, sit.bodyDx, sit.bodyDy, Math.max(sit.bodyDistance, 1)) > 0;
  if (!sit.enemy || sit.danger) return false;
  const fast = s.cfg.maxSpeed * REVERSE_SPEED;
  return sit.distance < sit.preferredRange * REVERSE_TOO_CLOSE && sit.closingSpeed > fast;
}

/** Is this the moment to turn back and leave a tear between us and the enemy, with none of ours round here yet? */
function wantTear(pilot: AIPilot, tear: TearConfig, sit: Situation): boolean {
  const w = pilot.world,
    s = pilot.ship;
  if (
    !sit.enemy ||
    pilot.isTransport(sit.enemy) /* (tears don't slow them) */ ||
    sit.danger ||
    sit.closingSpeed < TEAR_CLOSING_SPEED ||
    sit.distance > tear.radius * TEAR_REACH
  )
    return false;
  return !w.zones.some((z) => z.pace !== undefined && z.owner === s && w.arena.distance(z, s) < 2 * z.radius);
}
