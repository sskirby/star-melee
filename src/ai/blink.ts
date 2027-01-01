// When the computer pilot blinks.

import { angleOf, fromDegrees, normAngle, within } from '../maths/angles.ts';
import type { Ability, BlinkAbility } from '../config/types.ts';
import type { AbilityRules } from './rule.ts';
import type { Situation } from './situation.ts';
import { guardLeft } from './weapons.ts';
import { JUMP_WARNING, incoming } from './threats.ts';
import type { AIPilot } from './ai.ts';

/** Dive through an enemy only when dead on for this share of its radius, not just its edge. */
const DIVE_TARGET_SHARE = 0.8;
/** Blink away from the central body when pointing this near to straight away from it. */
const BLINK_ESCAPE_CONE = fromDegrees(60);
/** Blink to close in when the enemy is this much further off than the jump, so that we don't land on top of it... */
const BLINK_CLOSE_IN_ROOM = 120;
/** ...and we are pointing this near the aim. */
const BLINK_CLOSE_IN_AIM = fromDegrees(10);
/** Don't blink to within this much of the central body's safe distance: the jump leaves no time to turn away. */
const BLINK_LANDING_ROOM = 60;

export const blink: AbilityRules<BlinkAbility> = {
  want: (pilot, ab, sit, { affordable, other }) => affordable && wantBlink(pilot, ab, sit, other),
};

/** Jump ahead, with the energy for it: through an enemy, out of trouble or to close in? `other` is our other ability. */
function wantBlink(pilot: AIPilot, ab: BlinkAbility, sit: Situation, other: Ability | undefined): boolean {
  const s = pilot.ship;
  const { enemy, distance, danger } = sit;
  if (!safeLanding(pilot, ab, sit)) return false;
  // A damaging dive goes straight through an enemy dead ahead.
  if (
    ab.pathDamage &&
    enemy &&
    !(sit.target === enemy && guardLeft(enemy) > 0) &&
    !danger &&
    distance < ab.distance - enemy.r &&
    sit.noseWithin(sit.hitTolerance(pilot.minimumAim.dive, enemy.r * DIVE_TARGET_SHARE))
  )
    return true;
  // In danger from the central body: jump if we are pointing roughly away from it.
  if (sit.fromBody()) return within(normAngle(angleOf(-sit.bodyDx, -sit.bodyDy) - s.angle), BLINK_ESCAPE_CONE);
  if (!enemy) return false;
  if (incoming(pilot, JUMP_WARNING)) return true;
  return (
    distance > ab.distance + BLINK_CLOSE_IN_ROOM &&
    sit.aimedWithin(BLINK_CLOSE_IN_AIM) &&
    s.cd.primary <= 0 &&
    s.energy > ab.energyCost + (other?.energyCost ?? 0)
  );
}

/**
 * Would a blink leave us clear of the central body? If we are already falling
 * into it, anywhere will do: wantBlink then only jumps when pointed away from it. (A blink that would end
 * inside the body comes out right beside it, so that is no safer.)
 */
function safeLanding(pilot: AIPilot, ab: BlinkAbility, sit: Situation): boolean {
  const w = pilot.world,
    s = pilot.ship;
  const landing = w.arena.pointFrom(s, s.angle, ab.distance);
  return w
    .solidBodies()
    .every(
      (b) =>
        (b === sit.body && sit.fromBody()) ||
        w.arena.distance(landing, b) >= pilot.safeDistance(b) + BLINK_LANDING_ROOM,
    );
}
