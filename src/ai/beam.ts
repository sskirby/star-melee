// When the computer pilot fires a beam, or charges and holds one.

import { autoTargets } from '../sim/beam/targets.ts';
import { degrees, toRadians } from '../maths/angles.ts';
import type { Projectile, Ship, Target } from '../sim/world/world.ts';
import type { BeamAbility } from '../config/types.ts';
import { beamHalfWidth } from '../sim/space/beam-shape.ts';
import { isExposed, isLoose } from '../sim/world/bodies.ts';
import { arcGap } from '../sim/beam/arcs.ts';
import { arcsOnTo, behindSolidBody, stopsOnSolidBody } from '../sim/beam/targets.ts';
import { lightPasses } from '../sim/beam/beam.ts';
import { isNeutral } from '../sim/hazards/platform.ts';
import type { AbilityRules } from './rule.ts';
import type { Situation } from './situation.ts';
import { CHARGE_START_RANGES, CHARGE_START_AIM, guardLeft, abilityRange } from './weapons.ts';
import { incoming } from './threats.ts';
import type { AIPilot } from './ai.ts';

/** Beams that shoot down every shot in range at once wait until one is this many seconds from hitting, so that they catch more of them. */
const EVERY_SHOT_WARNING = 0.3;

export const beam: AbilityRules<BeamAbility> = {
  wasted: (pilot, ab, _, { enemy, guard, passes, aimed }) => {
    const s = pilot.ship;
    if (ab.firesOnRelease && s.charging?.ab === ab) return false; // see wantHeldBeam
    if (!passes && ab.chain && arcsOnFrom(pilot, enemy, ab.chain.range)) return false;
    return (passes || guard > ab.chargeTime) && (ab.autoAim ? autoTargets(pilot.world, s, ab)[0] === enemy : aimed);
  },
  want: (pilot, ab, sit, { affordable }) => wantBeam(pilot, ab, sit, affordable),
};

/** Fire a beam? */
function wantBeam(pilot: AIPilot, ab: BeamAbility, sit: Situation, affordable: boolean): boolean {
  if (ab.firesOnRelease) return wantHeldBeam(pilot, ab, sit, affordable);
  if (!affordable) return false;
  const { enemy, target } = sit;
  if (ab.autoAim) return wantAutoBeam(pilot, ab, enemy);
  if (!enemy || !target || !hasSuperweaponEnergy(pilot, ab)) return false;
  if (wouldHit(pilot, ab, sit, target)) return true;
  // Lightning gets to it as well from a rock, a drone, a shot or the central body, which is no use while it is shielded.
  return guardLeft(enemy) <= 0 && arcsOnTo(pilot.world, pilot.ship, enemy, ab, pilot.ship.angle, ab.width);
}

/** Is what a beam that aims itself would go for worth its energy? */
function wantAutoBeam(pilot: AIPilot, ab: BeamAbility, enemy: Ship | null): boolean {
  const targets = worthwhileTargets(pilot, ab, enemy);
  if (!ab.everyShot || targets[0]?.kind !== 'projectile') return targets.length > 0;
  const shots = targets.filter((t) => t.kind === 'projectile');
  return shotsCantWait(pilot, ab, shots);
}

/**
 * What a beam that aims itself would hit now and is worth the energy. Asteroids aren't: one that we would hit is for avoidAsteroids, which
 * fires only at one ahead. (The one to keep off a ship that we protect is: that is our `enemy` then.) A mine that would catch us
 * in its blast isn't, nor is a platform that is nobody's: it fires at the enemy too.
 */
function worthwhileTargets(pilot: AIPilot, ab: BeamAbility, enemy: Ship | null): ReturnType<typeof autoTargets> {
  const w = pilot.world,
    s = pilot.ship;
  return autoTargets(w, s, ab).filter(
    (t) =>
      (t.kind !== 'asteroid' || t.id === enemy?.id) &&
      !(t.kind === 'platform' && isNeutral(t)) &&
      !(t.kind === 'mine' && w.arena.distance(s, t) <= t.spec.blast + s.r) &&
      !stopsOnSolidBody(w, s, t, ab.range, w.arena.bearing(s, t)),
  );
}

/**
 * Beams for every shot cost the same for one as for ten, so they wait until a shot is about to hit, or is nearly close enough for its blast to.
 * Not for a mine, which may never come nearer, nor with a drone about: either way, the shots in range keep them off the enemy.
 */
function shotsCantWait(pilot: AIPilot, ab: BeamAbility, shots: readonly Projectile[]): boolean {
  const w = pilot.world,
    s = pilot.ship;
  return (
    incoming(pilot, EVERY_SHOT_WARNING, shots) ||
    shots.some((p) => p.triggerRadius > 0) ||
    w.drones.some((d) => isExposed(d) && d.owner.side !== s.side && w.arena.distance(s, d) - d.r <= ab.range)
  );
}

/** A battery-draining superweapon waits for a full-ish battery. */
function hasSuperweaponEnergy(pilot: AIPilot, ab: BeamAbility): boolean {
  return !ab.scalesWithEnergy || pilot.ship.energy >= pilot.ship.cfg.energy.max * pilot.cfg.superweaponCharge;
}

/** Start charging, or go on holding, a beam that fires when its key is let go? */
function wantHeldBeam(pilot: AIPilot, ab: BeamAbility, sit: Situation, affordable: boolean): boolean {
  const { charging } = pilot.ship,
    { enemy, target, distance } = sit;
  // Once it is charged, hold it until it would hit, and not a shield.
  if (charging?.ab === ab)
    return (
      charging.t > 0 ||
      !enemy ||
      !target ||
      (target === enemy && (guardLeft(enemy) > 0 || lightPasses(enemy))) ||
      !wouldHit(pilot, ab, sit, target)
    );
  return (
    affordable &&
    !!enemy &&
    hasSuperweaponEnergy(pilot, ab) &&
    distance < ab.range * CHARGE_START_RANGES &&
    sit.aimedWithin(CHARGE_START_AIM)
  );
}

/** Would this beam, fired now, hit our target? */
function wouldHit(pilot: AIPilot, ab: BeamAbility, sit: Situation, target: Target): boolean {
  const w = pilot.world,
    s = pilot.ship,
    { distance } = sit;
  const halfWidth = beamHalfWidth(ab.look, ab.width ?? 3, distance - s.r, ab.range); // a tendril's writhing band is wider than its line
  const tolerance = ab.sweepArc
    ? toRadians(degrees(ab.sweepArc / 2))
    : sit.hitTolerance(pilot.minimumAim.beam, sit.enemy!.r + halfWidth);
  const hidden = ab.sweepArc
    ? behindSolidBody(w, s, target, ab.range)
    : stopsOnSolidBody(w, s, target, ab.range, s.angle);
  return distance < abilityRange(pilot.ship, ab) + sit.enemy!.r && sit.aimedWithin(tolerance) && !hidden;
}

/** Does this enemy have a drone or a shot near enough for lightning to arc on to from it? */
function arcsOnFrom(pilot: AIPilot, enemy: Ship, range: number): boolean {
  const w = pilot.world,
    s = pilot.ship;
  return [...w.drones.filter(isExposed), ...w.projectiles.filter(isLoose)].some(
    (e) => e.owner.side !== s.side && arcGap(w, enemy, e) < range,
  );
}
