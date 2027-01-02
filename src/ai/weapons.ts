// What the computer pilot needs to know of ships' weapons and shields: what counts as one, what it costs and how far it reaches.
// Also how fast a ship can fly as it is now, and from how far off it likes to fight.

import { fromDegrees } from '../maths/angles.ts';
import type { Ship, Projectile } from '../sim/world/world.ts';
import type { Ability, BeamAbility, ChannelAbility, ProjectileAbility } from '../config/types.ts';
import type { SolidBody } from '../sim/world/entities.ts';
import { SLOTS } from '../config/abilities/index.ts';
import { proximityOf } from '../config/abilities/projectile.ts';
import { projectileLifetime } from '../sim/projectile/volley.ts';
import { statMultiplier } from '../sim/ship/engine.ts';
import { DEFAULT_PREFERRED_RANGE } from './situation.ts';

/** A burn of this many seconds with a held beam counts as one shot (`shotCost`). */
const SHORT_BURN = 0.5;
/** Change to the dogfighting form within this many times the distance we like to fight at. */
const DOGFIGHT_RANGES = 1.5;
/** Start charging a shot or beam that is let go of later a little out of range and well off the aim (we close in and turn meanwhile): this many times its range... */
export const CHARGE_START_RANGES = 1.3;
/** ...and within this angle. */
export const CHARGE_START_AIM = fromDegrees(60);
/** How much of the way a plain shot could fly in its lifetime we count as its range: at the very end a target has had time to move. */
const SHOT_RANGE_SHARE = 0.85;
/** Nor do we fire a plain shot from further than this, however far it flies: about 3 in 100 would hit, and the energy is missed when the fight gets close. */
const PLAIN_SHOT_REACH = 1200;
/** A homing or returning shot is worth firing from this many times as far as it flies (a returning one, before it turns back). */
const LONG_SHOT_RANGES = 1.3;

/** Will this body still be there in `t` seconds? A singularity collapses. */
export const lasts = (b: SolidBody, t: number): boolean => b.kind !== 'well' || t < b.t;

/** For how many seconds yet nothing can hurt this ship: a shield of its own or from a power-up, or the moment after a blink or a rewind. */
export function guardLeft(s: Ship): number {
  return Math.max(s.shield, s.invuln);
}

/** From how far off an enemy sets this shot off: the trigger of a mine or of a bomb, 0 if it has to touch. */
export function tripsFrom(shot: ProjectileAbility | Projectile): number {
  return Math.max(shot.triggerRadius ?? 0, proximityOf(shot));
}

/** Is this beam charged, and waiting for its key to be let go? */
export function isHeldReady({ ab, t }: NonNullable<Ship['charging']>): boolean {
  return ab.firesOnRelease && t <= 0;
}

export function isWeapon(ab: Ability | undefined): ab is ProjectileAbility | BeamAbility | ChannelAbility {
  return !!ab && (ab.type === 'beam' || burns(ab) || (ab.type === 'projectile' && !ab.triggerRadius));
}

/** Is this a weapon that hits what is in front of the ship? Not one whose shots leave for the enemy, whatever is ahead. */
export const shootsAhead = (ab: Ability | undefined): ab is ProjectileAbility | BeamAbility | ChannelAbility =>
  isWeapon(ab) && !(ab.type === 'projectile' && ab.aimsItself);

/** This ship's storm, if it throws one. */
export function stormOf(s: Ship): ProjectileAbility | undefined {
  return SLOTS.map((slot) => s.cfg[slot]).find((ab): ab is ProjectileAbility => ab?.type === 'projectile' && !!ab.zone);
}

/**
 * A special that saves us (an effector turning shots around, a field that switches the enemy's ship off, a dead stop before a crash, a teleport away), so it is worth more
 * than keeping back a shot. Doing the same for the Basilica's ram wins it no more fights.
 */
export function isDefence(ab: Ability): boolean {
  return (
    (ab.type === 'area' && (!!ab.subvert || !!ab.status)) ||
    (ab.type === 'buff' && !!ab.zeroVelocity) ||
    (ab.type === 'teleport' && ab.destination !== 'behindEnemy')
  );
}

/** Is this a held beam that burns? */
export function burns(ab: Ability | undefined): ab is ChannelAbility {
  return ab?.type === 'channel' && ab.damagePerSecond > 0;
}

/** The energy one shot of this weapon takes, or a short burn with a held beam. */
export function shotCost(ab: Ability): number {
  return ab.type === 'channel' ? ab.drainPerSecond * SHORT_BURN : ab.energyCost;
}

export function isBeam(ab: Ability | undefined): ab is BeamAbility {
  return ab?.type === 'beam';
}

/** How fast this ship can fly under thrust, with all that makes it faster or slower now. */
export const topSpeed = (s: Ship): number => s.cfg.maxSpeed * statMultiplier(s, 'maxSpeedMultiplier');

/** The distance that this ship likes to fight at. */
export const preferredRange = (s: Ship): number => s.cfg.ai?.preferredRange ?? DEFAULT_PREFERRED_RANGE;

/** Within this, a ship that can change its mode changes to the one for dogfights. */
export const dogfightDistance = (s: Ship): number => preferredRange(s) * DOGFIGHT_RANGES;

/** From how far off this ship, in the mode it is in, uses an ability: as far as it reaches, or as it did before an upgrade if the ship saves its long shots. */
export const abilityRange = (s: Ship, ab: Ability | undefined): number =>
  abilityReach(s, ab, (ab === s.cfg.primary && s.cfg.ai?.savesLongShots && s.cfg.rangeGained) || 1);

/** How far this ship, in the mode it is in, reaches with an ability, or would if an upgrade had not had it reach this many times as far. */
export function abilityReach(s: Ship, ab: Ability | undefined, without = 1): number {
  if (!ab) return 0;
  if (ab.type === 'beam' || ab.type === 'channel') return ab.range / without;
  return ab.type === 'projectile' ? shotReach(s, ab, without) : 0;
}

/** From how far off a shot of this ship is worth firing. */
function shotReach(s: Ship, ab: ProjectileAbility, without: number): number {
  if (ab.returns) return ab.speed * (ab.returns.after / without) * LONG_SHOT_RANGES;
  const reach = ab.speed * (projectileLifetime(s, ab) / without);
  // A flak shell's cloud reaches past where the shell bursts.
  return (
    (ab.homing ? reach * LONG_SHOT_RANGES : Math.min(reach * SHOT_RANGE_SHARE, PLAIN_SHOT_REACH)) +
    (ab.flak?.radius ?? 0)
  );
}
