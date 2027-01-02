// When the computer pilot blinks.

import { angleOf, fromDegrees, normAngle, within } from '../maths/angles.ts';
import type { Ship } from '../sim/world/world.ts';
import type { Ability, BlinkAbility } from '../config/types.ts';
import type { AbilityRules } from './rule.ts';
import type { Situation } from './situation.ts';
import { guardLeft } from './weapons.ts';
import { TELEPORT_WARNING, incoming } from './threats.ts';
import type { AIPilot } from './ai.ts';

/** Dive through an enemy only when dead on for this share of its radius, not just its edge. */
const DIVE_TARGET_SHARE = 0.8;
/** Blink away from the central body when pointing this near to straight away from it. */
const BLINK_ESCAPE_CONE = fromDegrees(60);
/** Blink to close in when the enemy is this much further off than the teleport, so that we don't land on top of it... */
const BLINK_CLOSE_IN_ROOM = 120;
/** ...and we are pointing this near the aim. */
const BLINK_CLOSE_IN_AIM = fromDegrees(10);
/** Don't blink to within this much of the central body's safe distance: the teleport leaves no time to turn away. */
const BLINK_LANDING_ROOM = 60;

export const blink: AbilityRules<BlinkAbility> = {
  want: (pilot, ab, sit, { affordable, other }) => affordable && wantBlink(pilot, ab, sit, other),
};

/** Teleport ahead, with the energy for it: through an enemy, out of trouble or to close in? `other` is our other ability. */
function wantBlink(pilot: AIPilot, ab: BlinkAbility, sit: Situation, other: Ability | undefined): boolean {
  const { enemy } = sit;
  if (!safeLanding(pilot, ab, sit)) return false;
  if (ab.pathDamage && enemy && divesThrough(pilot, ab, enemy, sit)) return true;
  if (sit.fromBody()) return pointsAwayFromBody(pilot, sit);
  return !!enemy && (incoming(pilot, TELEPORT_WARNING) || closesIn(pilot, ab, sit, other));
}

/** Would a damaging dive go straight through this enemy, dead ahead and with no shield up? */
const divesThrough = (pilot: AIPilot, ab: BlinkAbility, enemy: Ship, sit: Situation): boolean =>
  !(sit.target === enemy && guardLeft(enemy) > 0) &&
  !sit.danger &&
  sit.distance < ab.distance - enemy.r &&
  sit.noseWithin(sit.hitTolerance(pilot.minimumAim.dive, enemy.r * DIVE_TARGET_SHARE));

/** Are we pointing roughly away from the body that we are about to hit? */
const pointsAwayFromBody = ({ ship }: AIPilot, { bodyDx, bodyDy }: Situation): boolean =>
  within(normAngle(angleOf(-bodyDx, -bodyDy) - ship.angle), BLINK_ESCAPE_CONE);

/** Would it bring us nearer to an enemy far ahead, with a shot of the `other` ability ready there, and the energy for it? */
const closesIn = ({ ship: s }: AIPilot, ab: BlinkAbility, sit: Situation, other: Ability | undefined): boolean =>
  sit.distance > ab.distance + BLINK_CLOSE_IN_ROOM &&
  sit.aimedWithin(BLINK_CLOSE_IN_AIM) &&
  s.cd.primary <= 0 &&
  s.energy > ab.energyCost + (other?.energyCost ?? 0);

/**
 * Would a blink leave us clear of the central body? If we are already falling
 * into it, anywhere will do: wantBlink then only teleports when pointed away from it. (A blink that would end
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
