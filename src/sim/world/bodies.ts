// What anyone may ask of a thing in the world: is it whole, solid, loose, in the open, cloaked, whose is it? And how two bodies bounce off each other.

import type { Ability } from '../../config/types.ts';
import { hypot } from '../../maths/trig.ts';
import { inverseMass, kick, moveApart, speedAlong } from '../space/motion.ts';
import type { Moving, Point } from '../space/motion.ts';
import type { Ray } from '../space/ray.ts';
import type {
  Asteroid,
  Body,
  Convoy,
  Drone,
  Mine,
  Part,
  Platform,
  Projectile,
  Ship,
  SolidBody,
  Target,
  Transport,
} from './entities.ts';
import { lastFlown } from './fleets.ts';
import type { World } from './world.ts';
import type { Side } from './sides.ts';

/** Can an enemy's weapon touch this drone? Not once it has latched on to a hull: what is fired at it from then on hits the ship, or nothing. (Only a flare, a jet or an asteroid still gets it off.) */
export const isExposed = (d: Drone): boolean => d.alive && !d.attached;

/** Is this the central body, or a singularity? */
export const isSolidBody = (t: { kind: string }): t is SolidBody => t.kind === 'centralBody' || t.kind === 'well';

/** How far along this line, up to `range`, before the central body or a singularity stops what goes along it. */
export const clearLength = (world: World, line: Ray, range: number): number =>
  Math.min(range, ...world.solidBodies().map((b) => line.entry(b, b.r, range) ?? range));

/**
 * Whether a projectile or drone is one the ship launched itself with this ability. Its owner and ability
 * alone don't say so: two ships of a kind share the ability, and a subverter changes the owner.
 */
export const isOwn = (e: Projectile | Drone, s: Ship, ab: Ability) =>
  e.owner === s && (e.launcher ?? s) === s && (e.kind === 'drone' ? e.ab : e.ability) === ab;

/** How many of the projectiles and drones it launched with an ability a ship has out, for maxActive. Subverted ones don't count. */
export function countActive(world: World, s: Ship, ab: Ability): number {
  let n = 0;
  for (const p of world.projectiles) if (p.alive && isOwn(p, s, ab)) n++;
  for (const d of world.drones) if (d.alive && isOwn(d, s, ab)) n++;
  return n;
}

/** Whether a projectile flies free: nothing touches a claw that holds on to a ship. */
export const isLoose = (p: Projectile): boolean => p.alive && !p.grip;

/** Is this a projectile or drone that a weapon of this side can hit: an enemy's, and not holding on to a ship? */
export const canBeHitBy = (e: Projectile | Drone, side: Side): boolean =>
  e.owner.side !== side && (e.kind === 'drone' ? isExposed(e) : isLoose(e));

/** Does this projectile still circle the ship that launched it, and not fly anywhere yet? */
export const circlesItsShip = (p: Projectile): boolean => !!p.orbit && !p.launched;

/** Is something all there, and not on its way in or out? Nothing touches it until then. */
export const isWhole = ({ presence }: { presence: number }): boolean => presence >= 1;

/** Can an asteroid be hit and bumped into: alive, and not still growing in or shrinking away (those are drawn smaller, so they can't be touched until they're whole)? */
export const isSolidAsteroid = (a: Asteroid): boolean => a.alive && isWhole(a);

/** The things of a list that are still there: the list itself while all of them are, which is so in nearly every step. */
export const living = <T extends { alive: boolean }>(list: T[]): T[] =>
  list.every((e) => e.alive) ? list : list.filter((e) => e.alive);

export const isCloaked = (t: { kind: string } & Partial<Pick<Ship, 'cloak'>>) =>
  t.kind === 'ship' && (t.cloak ?? 0) > 0;

/** Bounce two bodies apart; returns the closing speed along the normal (0 if not touching). */
export function bounce(world: World, a: Body, b: Body | SolidBody, restitution: number): number {
  const minD = a.r + b.r;
  // Most pairs are far apart on one axis: skip them before the full distance (same result, much faster).
  const dx = world.arena.dx(a, b);
  if (dx >= minD || dx <= -minD) return 0;
  const dy = world.arena.dy(a, b);
  if (dy >= minD || dy <= -minD) return 0;
  const d = hypot(dx, dy);
  if (d >= minD || d === 0) return 0;
  const nx = dx / d,
    ny = dy / d;
  const ima = inverseMass(a),
    imb = b.kind === 'centralBody' || b.kind === 'well' ? 0 : inverseMass(b);
  const total = ima + imb;
  if (total === 0) return 0;
  // Push apart so they no longer overlap, the lighter one further.
  const overlap = minD - d;
  moveApart(world.arena, a, b, nx * overlap, ny * overlap, [ima / total, imb / total]);
  const closing = speedAlong(a, b, nx, ny);
  if (closing <= 0) return 0;
  // Then each bounces back along the line between them, the lighter one faster.
  const impulse = ((1 + restitution) * closing) / total;
  kick(a, nx, ny, -impulse * ima);
  kick(b, nx, ny, impulse * imb);
  return closing;
}

/** The side that is after the convoy. */
export const huntersOf = (world: World, { side }: Convoy): Side | undefined => world.sides.find((s) => s !== side);

/** What share of its speed a body moves at: less than 1 for a ship, projectile or drone in an enemy's tear. Two tears in one place slow it no more than the slower. */
export function paceOf(world: World, e: Moving & { kind?: string }): number {
  let pace = 1;
  if (!world.zones.length) return pace;
  if (e.kind !== 'ship' && e.kind !== 'projectile' && e.kind !== 'drone') return pace;
  const side = e.kind === 'ship' ? (e as Ship).side : (e as Projectile | Drone).owner?.side;
  if (side === undefined) return pace; // a forecast's stand-in
  for (const z of world.zones)
    if (z.pace !== undefined && z.pace < pace && z.owner.side !== side && world.arena.distance(z, e) <= z.radius)
      pace = z.pace;
  return pace;
}

/** Is this the flagship, behind its shield for as long as it has escorts? */
export const isBehindEscorts = (s: Ship): boolean => s.flagship?.phase === 1;

/** How many ships of its side still fight or have yet to come, but for itself. */
export function escortsLeft(world: World, s: Ship): number {
  const side = world.ships.filter((o) => o.side === s.side);
  if (side.length < 2) return 0; // (no seat for them while it flies)
  return (
    side.filter((o) => o !== s && o.alive).length + Math.max(0, world.fleets[s.player].length - 1 - lastFlown(side))
  );
}

/** Which hull a thing belongs to, by its id: a part to its flagship. Whatever hits an area, pierces or arcs hurts a hull once, however many parts it has. */
export const hullId = (t: { kind?: string; id?: number }): number | undefined =>
  t.kind === 'part' ? (t as Part).owner.id : t.id;

/** These things without those of a flagship's middle and parts that something at `at` is further from than another: it hits the nearest. */
export function oncePerHull<T extends Target>(world: World, at: Point, things: T[]): T[] {
  if (!world.parts.length) return things;
  const far = (t: T) => world.arena.distance(at, t) - t.r;
  return things.filter(
    (t) =>
      !things.some(
        (o) => o !== t && hullId(o) === hullId(t) && (far(o) < far(t) || (far(o) === far(t) && o.id < t.id)),
      ),
  );
}

/** Those that are all there: not rising or falling (src/sim/hazards/new-body.ts). */
const whole = <T extends Platform | Mine>(world: World, list: T[]): T[] =>
  world.bodiesSoFar > 1 ? list.filter(isWhole) : list;

/** All that has armour and a way of its own, which nothing moves it off: platforms, the transports of a convoy (src/sim/tasks/convoy.ts) and the parts of a flagship (src/sim/ship/flagship-hull.ts). */
export const solidStructures = (world: World): (Platform | Transport | Part)[] =>
  world.transports.length || world.parts.length
    ? [...whole(world, world.platforms), ...world.transports, ...world.parts]
    : whole(world, world.platforms);
/** Those, and the mines of a minefield (src/sim/hazards/mine.ts), which can be shot too but that nothing bounces off. */
export const structures = (world: World): (Platform | Transport | Part | Mine)[] =>
  world.mines.length ? [...solidStructures(world), ...whole(world, world.mines)] : solidStructures(world);

/** The velocity of a power-up that circles the central body from `at`, the way round that the ships start on. */
export function orbitVelocity(world: World, at: Point): { vx: number; vy: number } {
  const { arena, centralBody } = world;
  const dx = arena.dx(centralBody, at),
    dy = arena.dy(centralBody, at),
    d = hypot(dx, dy);
  const v = d > 0 ? Math.sqrt(world.GM / d) * world.game.powerUps.orbitSpeedMultiplier : 0;
  return d > 0 ? { vx: (-dy / d) * v, vy: (dx / d) * v } : { vx: 0, vy: 0 };
}
