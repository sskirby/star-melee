// When the computer pilot holds a channelled ability: a light wall, a burn, a web or a tractor.

import { fromDegrees, normAngle, QUARTER_TURN, turned, within } from '../angles.ts';
import { speedToward } from '../motion.ts';
import type { Ship } from '../sim.ts';
import type { ChannelAbility } from '../types.ts';
import { stopsOnBody, trackedTarget } from '../sim/beams.ts';
import type { AbilityRules } from './rule.ts';
import type { Situation } from './situation.ts';
import { guardLeft } from './weapons.ts';
import type { AIPilot } from '../ai.ts';

/** Start holding an ability (web, tractor, held beam, light wall) with more energy than this, and then hold on until the battery is dry, or as said below. */
const HOLD_START_ENERGY = 4;
/** Web an enemy only while its nose is turned this far from us: slowing one that faces us only steadies its aim. */
const WEB_FACING_AWAY = fromDegrees(70);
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
/** Reel in an enemy that we don't get nearer to anyway once the battery is this full... */
const TRACTOR_START = 0.75;
/** ...and let go when no more than this is left, for the guns. */
const TRACTOR_STOP = 0.4;
/** Whatever is in the battery, pull an enemy into the central body when that is in between, or no further than this beside the way. */
const TRACTOR_BODY_ROOM = 40;

export const channel: AbilityRules<ChannelAbility> = {
  atTransport: (_, ab) => (!(ab.damagePerSecond > 0) && !ab.trail ? false : undefined),
  wasted: (pilot, ab, _, { aimed }) => ab.damagePerSecond > 0 && !ab.trail && aimed && !trackedTarget(pilot.world, pilot.ship, ab), // (see wantChannel for one that tracks somebody)
  want: wantChannel,
};

/** Hold a channelled ability (light wall, burn, web or tractor)? */
function wantChannel(pilot: AIPilot, ab: ChannelAbility, sit: Situation): boolean {
  const w = pilot.world, s = pilot.ship;
  const { enemy, target, distance } = sit;
  if (!enemy || !target || !canHold(pilot, ab)) return false;
  // A light wall goes up when the enemy is behind us.
  if (ab.trail) return distance < TRAIL_DISTANCE && sit.noseBeyond(TRAIL_ANGLE);
  if (ab.damagePerSecond > 0 && ab.trackArc > 0) {
    // It aims itself at what is in its arc. That may be a drone, which isn't worth the energy.
    const tracked = trackedTarget(w, s, ab);
    if (tracked) return (tracked.target.kind === 'ship' ? guardLeft(tracked.target) <= 0 : tracked.target.kind === 'transport' || (tracked.target.kind === 'drone' && tracked.target.type === 'decoy')) && !stopsOnBody(w, s, ab.range, turned(s.angle, tracked.aim), tracked.target);
    // With nothing to track (it can't see a cloaked ship, as we may close by) it goes straight ahead.
  }
  if (ab.damagePerSecond > 0) return distance < ab.range + enemy.r && sit.aimedWithin(sit.hitTolerance(pilot.minimumAim.burn, enemy.r)) && !stopsOnBody(w, s, ab.range, s.angle, target);
  if (enemy.cloak > 0) return false; // neither a web nor a tractor can grip a cloaked ship
  // Both grip the enemy itself, never the decoy we may be aiming at.
  const gap = pilot.world.arena.distance(s, enemy);
  // A web that reaches further than we like to fight leaves the energy for our guns until they are near.
  if (!ab.pullForce && gap > sit.preferredRange && s.energy < (s.cfg.primary?.energyCost ?? 0) * (s.channel === ab ? WEB_SHOTS_TO_KEEP : WEB_SHOTS_TO_SPARE)) return false;
  if (!ab.pullForce) return gap < ab.range && !within(normAngle(pilot.world.arena.bearing(enemy, s) - enemy.angle), WEB_FACING_AWAY);
  if (sit.fromBody()) return false; // the beam pulls us too, harder than a big ship's engine
  if (gap >= ab.range) return false;
  if (pullsIntoBody(pilot, enemy)) return true;
  // Otherwise it is for an enemy that keeps away, with energy that the guns can spare: it reels them in to where we like to fight, and no closer.
  const nearing = speedToward(s.vx - enemy.vx, s.vy - enemy.vy, w.arena.dx(s, enemy), w.arena.dy(s, enemy), gap);
  if (nearing > 0 || s.energy < s.cfg.energy.max * (s.channel === ab ? TRACTOR_STOP : TRACTOR_START)) return false;
  return gap > Math.max(s.r + enemy.r + TRACTOR_HULL_GAP, sit.preferredRange);
}

/** Would a pull toward us bring this enemy down on the central body? */
function pullsIntoBody({ world: { arena, centralBody: body }, ship: s }: AIPilot, enemy: Ship): boolean {
  if (!within(normAngle(arena.bearing(enemy, body) - arena.bearing(enemy, s)), QUARTER_TURN)) return false; // (away from it)
  return arena.distanceToSegment(body, s, arena.dx(s, enemy), arena.dy(s, enemy)) < body.r + enemy.r + TRACTOR_BODY_ROOM;
}

/** Is there the energy to start holding this ability, or are we holding it already? */
export function canHold(pilot: AIPilot, ab: ChannelAbility): boolean { return pilot.ship.channel === ab || pilot.ship.energy > HOLD_START_ENERGY; }
