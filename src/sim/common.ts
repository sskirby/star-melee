// Small pieces shared by the simulation's systems (src/sim/*.ts).

import type { Radians } from '../maths/angles.ts';
import type { Ability, BeamAbility, DroneType, Input, ProjectileAbility, TeleportAbility } from '../config/types.ts';
import type { World } from './world.ts';
import type { Ray } from './ray.ts';
import type {
  Asteroid,
  Drone,
  Mine,
  Part,
  Platform,
  Projectile,
  Ship,
  ShotSpec,
  SolidBody,
  Transport,
} from './entities.ts';

export const EMPTY_INPUT: Readonly<Input> = Object.freeze({
  thrust: false,
  left: false,
  right: false,
  primary: false,
  secondary: false,
});
/** The side of what belongs to no player (a mine, a neutral platform), so it is everybody's enemy. */
export const NOBODY = -1;
export const TRAIL_STEP = 0.05; // seconds between the position samples a rewind jumps back to
/** Can an enemy's weapon touch this drone? Not once it has latched on to a hull: what is fired at it from then on hits the ship, or nothing. (Only a flare, a jet or a rock still gets it off.) */
export const isExposed = (d: Drone): boolean => d.alive && !d.attached;
export const LATCHING = new Set<DroneType>(['leech', 'swarmer', 'boarder', 'limpet']); // drones that go for the hull itself

/** How a shot is launched (see spawnProjectile). */
export interface ShotLaunch {
  x: number;
  y: number;
  angle: Radians;
  ab: ShotSpec;
  ability?: ProjectileAbility;
  speed?: number;
  vx?: number;
  vy?: number;
  size?: number;
  damage?: number;
  mult?: number;
  /** How long it lasts, if not as long as `ab` says. */
  lifetime?: number;
  theta?: Radians;
  noFriendly?: boolean;
}

/** What fireBeam needs: a beam ability, or a held channel beam. */
export type BeamSpec = Pick<BeamAbility, 'range' | 'damage' | 'color'> & Partial<Omit<BeamAbility, 'type'>>;

/** Where a jump goes (a jump drive, or an improbable jump). */
export type JumpSpec = Pick<TeleportAbility, 'destination' | 'color'> & Partial<Omit<TeleportAbility, 'type'>>;

/** Who fires a beam: a ship, or a platform, which has none of a ship's gear or crew. */
export type Gunner = Ship | Platform;

/**
 * Anything a beam can stop on or hurt: enemy ships and platforms (both hurt by
 * `damage`), asteroids, shots and drones, which it destroys, and the central body and singularities, which only block it.
 */
export type BeamTarget = SolidBody | Ship | Drone | Asteroid | Projectile | Platform | Transport | Mine | Part;

/** Is this the central body, or a singularity? */
export const isSolidBody = (t: { kind: string }): t is SolidBody => t.kind === 'centralBody' || t.kind === 'well';

/** How far along this line, up to `range`, before the central body or a singularity stops what goes along it. */
export const clearLength = (world: World, line: Ray, range: number): number =>
  Math.min(range, ...world.solidBodies().map((b) => line.entry(b, b.r, range) ?? range));

/**
 * Whether a shot or drone is one the ship launched itself with this ability. Its owner and ability
 * alone don't say so: two ships of a kind share the ability, and an effector changes the owner.
 */
export const isOwn = (e: Projectile | Drone, s: Ship, ab: Ability) =>
  e.owner === s && (e.launcher ?? s) === s && (e.kind === 'drone' ? e.ab : e.ability) === ab;

/**
 * Do something at once or, while the ships take their turns, when every ship has done this part of its own. It waits
 * `rounds` rounds, so that nothing hangs on which of two things in the same round comes first. From an attack, they are:
 * 1. hits, pushes and recoil; 2. bombs shot down going off, pulses; 3. effectors turning shots, crew stolen; 4. a ship
 * uses what waited for its own shot; 5. that takes effect; 6. what such a dive meets; 7. an improbable swap; 8. what else an improbability does to others.
 */
export function afterTurns(world: World, act: () => void, rounds = 1): void {
  if (!world.turns) act();
  else world.turns.after.push(rounds > 1 ? () => afterTurns(world, act, rounds - 1) : act);
}

/** Do something that hits others, for an ability that is switched on: as the ships start to attack or, if it waited for them, next. */
export function withAttacks(world: World, act: () => void): void {
  if (world.turns?.strikes) world.turns.strikes.push(act);
  else afterTurns(world, act);
}

/** Whether a shot or drone was launched in the turns the ships are taking. No beam aims at or hits it: the ship that comes later would see it, and the first not. */
export const isNew = (world: World, e: { id: number }) => !!world.turns && e.id >= world.turns.firstNew;

/** Whether a shot flies free: nothing touches a claw that holds on to a ship. */
export const isLoose = (p: Projectile): boolean => p.alive && !p.grip;

/** Is something all there, and not on its way in or out? Nothing touches it until then. */
export const isWhole = ({ presence }: { presence: number }): boolean => presence >= 1;

/** Can a rock be hit and bumped into: alive, and not still growing in or shrinking away (those are drawn smaller, so they can't be touched until they're whole)? */
export const isSolidRock = (a: Asteroid): boolean => a.alive && isWhole(a);

/** The things of a list that are still there: the list itself while all of them are, which is so in nearly every step. */
export const living = <T extends { alive: boolean }>(list: T[]): T[] =>
  list.every((e) => e.alive) ? list : list.filter((e) => e.alive);

export const isCloaked = (t: { kind: string } & Partial<Pick<Ship, 'cloak'>>) =>
  t.kind === 'ship' && (t.cloak ?? 0) > 0;
