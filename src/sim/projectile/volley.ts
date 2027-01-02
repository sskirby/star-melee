// How a gun lays out the projectiles it fires at once: side by side, fanned out, in a ring, round its ship.

import { volleyGroups } from '../../config/abilities/projectile.ts';
import type { ProjectileAbility } from '../../config/types.ts';
import {
  FULL_TURN,
  HALF_TURN,
  degrees,
  normAngle,
  radians,
  times,
  toRadians,
  turned,
  within,
} from '../../maths/angles.ts';
import type { Radians } from '../../maths/angles.ts';
import { cos, sin } from '../../maths/trig.ts';
import { kick, pointAheadAndLeft } from '../space/motion.ts';
import type { Point } from '../space/motion.ts';
import { countActive } from '../world/bodies.ts';
import type { Projectile, Ship } from '../world/entities.ts';
import { onceAllHaveActed } from '../world/turns.ts';
import type { World } from '../world/world.ts';
import { swing } from '../ship/gear.ts';
import { visibleHomingTarget } from '../ship/targets.ts';
import { spawnProjectile } from './projectile.ts';
import type { ProjectileLaunch } from './projectile.ts';

/** How the projectiles of a volley differ from what the ability says. */
interface Volley {
  /** Damage multiplier. */
  mult: number;
  /** How many times as big as usual. */
  size: number;
  /** Seconds they fly. */
  lifetime: number;
  /** How many volleys of its salvo came before this one. */
  volleysBefore: number;
}

/** Fire one volley. */
export function fireProjectiles(world: World, s: Ship, ab: ProjectileAbility, how: Partial<Volley> = {}): void {
  const volley: Volley = { mult: 1, size: 1, lifetime: projectileLifetime(s, ab), volleysBefore: 0, ...how };
  if (ab.spawnAt === 'enemy') {
    beamIn(world, s, ab, volley.mult, volley.lifetime);
    return;
  }
  if (ab.orbit) {
    sendCircling(world, s, ab, volley.mult, volley.lifetime);
    return;
  }
  const projectiles: Projectile[] = [];
  for (const launch of layOutVolley(world, s, ab, volley)) projectiles.push(spawnProjectile(world, s, launch));
  if (ab.recoil && ab.mass) recoil(world, s, projectiles, ab);
}

/** A new knife missile starts to circle its ship. */
function sendCircling(world: World, s: Ship, ab: ProjectileAbility, mult: number, lifetime: number): void {
  spawnProjectile(world, s, {
    x: s.x,
    y: s.y,
    angle: s.angle,
    vx: s.vx,
    vy: s.vy,
    ab,
    ability: ab,
    mult,
    lifetime,
    theta: freeOrbitPlace(world, s, ab),
  });
}

/**
 * Where round the ship a new knife missile goes: the first empty one of maxActive evenly
 * spaced places, counted from the oldest knife still circling, or behind the ship if none is.
 * Knives from both slots that keep to the same circle share its places, once both have some out.
 */
function freeOrbitPlace(world: World, s: Ship, ab: ProjectileAbility): Radians {
  const circling = world.projectiles.filter(
    (p) =>
      p.alive &&
      p.owner === s &&
      !p.launched &&
      p.orbit?.radius === ab.orbit!.radius &&
      p.orbit.degPerSecond === ab.orbit!.degPerSecond,
  );
  if (!circling.length) return turned(s.angle, HALF_TURN);
  const sharing = new Set([ab, ...circling.map((p) => p.ability)]);
  let places = 0;
  for (const from of sharing) places += from?.maxActive || 6;
  const gap = times(FULL_TURN, 1 / places);
  const place = (n: number) => turned(circling[0].theta, times(gap, n));
  for (let n = 1; n < places; n++) {
    if (!circling.some((p) => within(normAngle(p.theta - place(n)), gap / 2))) return place(n);
  }
  if (circling.length >= places) return place(circling.length); // every place is taken: with no maxActive, they double up
  return middleOfWidestGap(circling); // (those thrown before the other slot's came out are between places, and can be in the way of two)
}

/** The middle of the widest gap between these knives round their ship. */
function middleOfWidestGap(circling: readonly Projectile[]): Radians {
  let widest = 0,
    middle = circling[0].theta;
  for (const p of circling) {
    const toNext = Math.min(
      FULL_TURN,
      ...circling.map((q) => normAngle(q.theta - p.theta - HALF_TURN) + HALF_TURN).filter((by) => by > 1e-9),
    );
    if (toNext > widest) {
      widest = toNext;
      middle = turned(p.theta, radians(toNext / 2));
    }
  }
  return middle;
}

/**
 * Where each projectile of a volley starts and which way it flies: from every muzzle on every side (`sides` fires the same volley
 * in several directions: 90 and -90 are broadsides), a group of them fanned out, side by side or all round the ship.
 * One at a time, so that a volley of far too many stops where the world is full.
 */
function* layOutVolley(
  world: World,
  s: Ship,
  ab: ProjectileAbility,
  { mult, size, lifetime, volleysBefore }: Volley,
): Generator<ProjectileLaunch> {
  const swivel = swivelled(s, ab, volleysBefore);
  const ahead = ab.aimsItself ? toEnemy(world, s) : s.angle;
  const ring = isRing(ab),
    fromHull = s.r + ab.radius + 2;
  const share = ab.inheritFraction ?? 1; // (of the ship's velocity)
  const groups = volleyGroups(ab),
    count = volleySize(world, s, ab, groups);
  let group = 0;
  for (const sideDegrees of ab.sides?.length ? ab.sides : [degrees(0)]) {
    const side = toRadians(sideDegrees);
    for (const muzzle of muzzlesOn(s, ab, side)) {
      const many = groupSize(count, groups, group++);
      for (let i = 0; i < many; i++) {
        const angle = turned(radians(ahead + side + (fannedOut(ab, i, many) + jitter(world, ab))), swivel);
        const abreast = besideOthers(s, ab, i, many);
        const at = pointAheadAndLeft(
          s,
          ahead,
          ring ? 0 : muzzle.x - sin(side) * abreast,
          muzzle.y + cos(side) * abreast,
        );
        if (ring) {
          at.x += cos(angle) * fromHull;
          at.y += sin(angle) * fromHull;
        }
        yield {
          x: at.x,
          y: at.y,
          angle,
          vx: ab.inheritVelocity ? s.vx * share : 0,
          vy: ab.inheritVelocity ? s.vy * share : 0,
          ab,
          ability: ab,
          mult,
          size,
          lifetime,
        };
      }
    }
  }
}

/** The way to what a projectile that aims itself goes for: straight ahead, if there is nobody to see. */
function toEnemy(world: World, s: Ship): Radians {
  const t = visibleHomingTarget(world, s, s);
  return t ? world.arena.bearing(s, t) : s.angle;
}

/**
 * How many projectiles a volley has: no more than the ship may have out, shared among the sides and muzzles. (One is always let go:
 * a charged projectile is paid for before one that an enemy subverted, and the ship subverted back, may take the last place.)
 */
function volleySize(world: World, s: Ship, ab: ProjectileAbility, groups: number): number {
  const full = (ab.count ?? 1) * groups;
  return ab.maxActive ? Math.min(full, Math.max(1, ab.maxActive - countActive(world, s, ab))) : full;
}

/** How many projectiles of a volley the group of this number (from 0) gets: the first ones get what is left over. */
const groupSize = (count: number, groups: number, group: number): number =>
  Math.floor(count / groups) + (group < count % groups ? 1 : 0);

/** How far the guns have swung round where they stand, those of a salvo with `turn` a step for each volley before this one. */
const swivelled = (s: Ship, ab: ProjectileAbility, volleysBefore: number): Radians =>
  radians(swing(s, ab) + toRadians(times(ab.salvo?.turn ?? degrees(0), volleysBefore)));

/** The muzzles that fire on this side: its own ones, one after another with alternateMuzzles, or a single one on the hull. */
function muzzlesOn(s: Ship, ab: ProjectileAbility, side: Radians): readonly Point[] {
  const muzzles = ab.muzzles?.length ? ab.muzzles : [{ x: s.r * cos(side), y: s.r * sin(side) }];
  return ab.alternateMuzzles ? [muzzles[s.muzzleIndex++ % muzzles.length]] : muzzles;
}

/** Do the projectiles go off all round the ship? */
const isRing = (ab: ProjectileAbility): boolean => toRadians(ab.spread ?? degrees(0)) >= FULL_TURN - 1e-6;

/** How far to the side of its muzzle's aim the `i`th of so many projectiles flies: spread evenly over the ability's `spread`. */
function fannedOut(ab: ProjectileAbility, i: number, many: number): Radians {
  const spread = toRadians(ab.spread ?? degrees(0));
  if (many === 1 || spread <= 0) return radians(0);
  return radians(isRing(ab) ? (i * FULL_TURN) / many : -spread / 2 + (spread * i) / (many - 1));
}

/** How far from the middle of its group the `i`th of so many projectiles starts: those that don't fan out line up across the firing direction. */
function besideOthers(s: Ship, ab: ProjectileAbility, i: number, many: number): number {
  if (many === 1 || toRadians(ab.spread ?? degrees(0)) > 0) return 0;
  return (i - (many - 1) / 2) * (ab.spacing ?? Math.min(10, s.r * 0.5));
}

/** How far off its aim a gun that isn't exact sends this projectile, by chance. */
const jitter = (world: World, ab: ProjectileAbility): Radians =>
  ab.jitter ? toRadians(times(ab.jitter, world.rng() * 2 - 1)) : radians(0);

/** Momentum goes both ways: the push that a volley of heavy projectiles gets shoves the ship backwards. */
function recoil(world: World, s: Ship, projectiles: readonly Projectile[], ab: ProjectileAbility): void {
  let x = 0,
    y = 0;
  for (const { angle } of projectiles) {
    x += cos(angle);
    y += sin(angle);
  }
  const push = (ab.recoil! * ab.mass! * ab.speed) / s.mass;
  onceAllHaveActed(world, () => kick(s, x, y, -push));
}

/** Transporter: the projectile appears right next to the enemy, drifting along with it. */
export function beamIn(world: World, s: Ship, ab: ProjectileAbility, mult: number, lifetime: number): void {
  const t = world.enemyOf(s);
  if (!t) return;
  const a = radians(world.rng() * FULL_TURN);
  const off = t.r + ab.radius + (ab.spawnOffset ?? 10);
  const p = spawnProjectile(world, s, {
    x: t.x + cos(a) * off,
    y: t.y + sin(a) * off,
    angle: a,
    speed: 0,
    vx: t.vx,
    vy: t.vy,
    ab,
    ability: ab,
    mult,
    lifetime,
    noFriendly: true,
  });
  world.emit({ type: 'teleport', id: s.id, fromX: s.x, fromY: s.y, x: p.x, y: p.y, color: ab.color, by: ab });
}

/** How long a projectile of this ability lasts if the ship fires it now (0 = until something destroys it): a transformed mode can change that. */
export function projectileLifetime(s: Ship, ab: ProjectileAbility): number {
  return s.mode && s.modeAb ? ab.lifetime * s.modeAb.lifetimeMultiplier : ab.lifetime;
}
