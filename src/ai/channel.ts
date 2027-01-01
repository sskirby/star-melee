// When the computer pilot holds a channelled ability: a light wall, a burn, a web or a tractor.

import { fromDegrees, normAngle, turned, within } from '../maths/angles.ts';
import { speedToward } from '../sim/space/motion.ts';
import type { ChannelAbility } from '../config/types.ts';
import type { Ship, Target } from '../sim/world/world.ts';
import { stopsOnSolidBody, trackedTarget } from '../sim/beam/targets.ts';
import type { AbilityRules } from './rule.ts';
import type { Situation } from './situation.ts';
import { guardLeft } from './weapons.ts';
import type { AIPilot } from './ai.ts';

/** Start holding an ability (web, tractor, held beam, light wall) with more energy than this, and then hold on until the battery is dry, or as said below. */
const HOLD_START_ENERGY = 4;
/** Web an enemy only while its nose is turned this far from us: slowing one that faces us only steadies its aim. */
const WEB_FACING_AWAY = fromDegrees(45);
/** Web one that is further off than we like to fight only with the energy for this many shots of the main weapon to spare. */
const WEB_SHOTS_TO_SPARE = 3;
/** ...and hold it until only that of so many is left, or the web would flicker. */
const WEB_SHOTS_TO_KEEP = 2;
/** Put a light wall up behind us when an enemy within this distance... */
const TRAIL_DISTANCE = 650;
/** ...is this far round from our nose. */
const TRAIL_ANGLE = fromDegrees(100);
/** Stop reeling an enemy in when the gap between our hulls is this small, however near we like to fight. */
const TRACTOR_HULL_GAP = 60;
/** Start to reel in an enemy that we don't get nearer to anyway once the battery is this full... */
const TRACTOR_START = 0.75;
/** ...and let go when no more than this is left, for the guns. */
const TRACTOR_STOP = 0.4;

export const channel: AbilityRules<ChannelAbility> = {
  atTransport: (_, ab) => (!(ab.damagePerSecond > 0) && !ab.trail ? false : undefined),
  wasted: (pilot, ab, _, { aimed }) =>
    ab.damagePerSecond > 0 && !ab.trail && aimed && !trackedTarget(pilot.world, pilot.ship, ab), // (see wantChannel for one that tracks somebody)
  want: wantChannel,
};

/** Hold a channelled ability (light wall, burn, web or tractor)? */
function wantChannel(pilot: AIPilot, ab: ChannelAbility, sit: Situation): boolean {
  const { enemy, target, distance } = sit;
  if (!enemy || !target || !canHold(pilot, ab)) return false;
  // A light wall goes up when the enemy is behind us.
  if (ab.trail) return distance < TRAIL_DISTANCE && sit.noseBeyond(TRAIL_ANGLE);
  if (ab.damagePerSecond > 0) return wantBurn(pilot, ab, enemy, target, sit);
  if (enemy.cloak > 0) return false; // neither a web nor a tractor can grip a cloaked ship
  if (pilot.world.enemyOf(pilot.ship) !== enemy) return false; // both grip the nearest enemy, and that isn't always the one we fight
  return ab.pullForce ? wantTractor(pilot, ab, enemy, sit) : wantWeb(pilot, ab, enemy, sit);
}

/** Would a held beam burn what we are after? */
function wantBurn(pilot: AIPilot, ab: ChannelAbility, enemy: Ship, target: Target, sit: Situation): boolean {
  const w = pilot.world,
    s = pilot.ship,
    tracked = ab.trackArc > 0 ? trackedTarget(w, s, ab) : null;
  // It aims itself at what is in its arc. That may be a drone, which isn't worth the energy.
  if (tracked)
    return (
      isWorthBurning(tracked.target) && !stopsOnSolidBody(w, s, tracked.target, ab.range, turned(s.angle, tracked.aim))
    );
  // With nothing to track (it can't see a cloaked ship, as we may close by) it goes straight ahead.
  return (
    sit.distance < ab.range + enemy.r &&
    sit.aimedWithin(sit.hitTolerance(pilot.minimumAim.burn, enemy.r)) &&
    !stopsOnSolidBody(w, s, target, ab.range, s.angle)
  );
}

/** A ship without a shield up, its decoy or a transport. */
const isWorthBurning = (t: Target): boolean =>
  t.kind === 'ship' ? guardLeft(t) <= 0 : t.kind === 'transport' || (t.kind === 'drone' && t.type === 'decoy');

/** Hold a web on this enemy, while its nose is turned away from us? (On the ship itself, never the decoy that we may be aiming at.) */
function wantWeb(pilot: AIPilot, ab: ChannelAbility, enemy: Ship, sit: Situation): boolean {
  const s = pilot.ship,
    { arena } = pilot.world,
    gap = arena.distance(s, enemy);
  // A web that reaches further than we like to fight leaves the energy for our guns until they are near.
  const shots = s.channel === ab ? WEB_SHOTS_TO_KEEP : WEB_SHOTS_TO_SPARE;
  if (gap > sit.preferredRange && s.energy < (s.cfg.primary?.energyCost ?? 0) * shots) return false;
  return gap < ab.range && !within(normAngle(arena.bearing(enemy, s) - enemy.angle), WEB_FACING_AWAY);
}

/** A tractor is for an enemy that keeps away, with energy that the guns can spare: it reels them in to where we like to fight, and no closer. */
function wantTractor(pilot: AIPilot, ab: ChannelAbility, enemy: Ship, sit: Situation): boolean {
  if (sit.fromBody()) return false; // the beam pulls us too, harder than a big ship's engine
  const s = pilot.ship,
    { arena } = pilot.world,
    gap = arena.distance(s, enemy);
  const held = s.channel === ab,
    nearing = speedToward(s.vx - enemy.vx, s.vy - enemy.vy, arena.dx(s, enemy), arena.dy(s, enemy), gap);
  if (s.energy < s.cfg.energy.max * (held ? TRACTOR_STOP : TRACTOR_START) || (nearing > 0 && !held)) return false;
  return gap < ab.range && gap > Math.max(s.r + enemy.r + TRACTOR_HULL_GAP, sit.preferredRange);
}

/** Is there the energy to start holding this ability, or are we holding it already? */
export function canHold(pilot: AIPilot, ab: ChannelAbility): boolean {
  return pilot.ship.channel === ab || pilot.ship.energy > HOLD_START_ENERGY;
}
