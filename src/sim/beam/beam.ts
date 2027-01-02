// Hit-scan beams: what a beam hits along its line, where it bounces on to, and what it does there.

import { goesOff } from '../projectile/bomb.ts';
import { abilitiesOfType } from '../../config/abilities/index.ts';
import type { BeamAbility } from '../../config/types.ts';
import type { Radians } from '../../maths/angles.ts';
import { cos, sin } from '../../maths/trig.ts';
import { beamHalfWidth } from '../space/beam-shape.ts';
import type { Point } from '../space/motion.ts';
import { Ray } from '../space/ray.ts';
import { canBeHitBy, hullId, isExposed, isLoose, isSolidBody } from '../world/bodies.ts';
import type {
  Asteroid,
  BeamLine,
  Drone,
  HitBy,
  Mine,
  Part,
  Platform,
  Projectile,
  Ship,
  SolidBody,
  Target,
  Transport,
} from '../world/entities.ts';
import { onceAllHaveActed, isNew, together } from '../world/turns.ts';
import type { World } from '../world/world.ts';
import { damageAsteroid } from '../asteroid/breaking.ts';
import { bankCourse, hardnessOf } from '../ship/gear.ts';
import { evades, isGuarded, isSoaked } from '../ship/hull.ts';
import { applyStatus } from '../ship/status.ts';
import { shootDown } from '../projectile/hits.ts';
import { destroyDrone } from '../drone/drone.ts';
import { chainArc } from './arcs.ts';
import type { Side } from '../world/sides.ts';

type OnBounce = (angle: Radians, length: number, on: number | null) => void;
type OnStop = (on: number | null) => void;

/** Something in a beam's way, and how far down the beam it is met. */
export interface BeamHit {
  t: BeamTarget;
  at: number;
}

/** One straight stretch of a beam: how it is fired (see fireBeam), and what it has met on the way. */
export interface Stretch {
  ray: Ray;
  angle: Radians;
  /** What a bank shot bounced off to make it, 'platform' for a platform's beam (src/sim/hazards/platform.ts), else null. */
  off: Asteroid | SolidBody | 'platform' | null;
  /** Damage multiplier. */
  mult: number;
  /** How wide it is drawn. */
  width: number;
  visualDuration: number | null;
  emit: boolean;
  onBounce?: OnBounce;
  onStop?: OnStop;
  /** What it has hit or been dodged by, which it doesn't hit again once it has bounced. */
  met: Set<number>;
  /** Ships that had dodged when the beam was fired: it goes past them. */
  passes: Set<number>;
  /** Ships that dodged this beam, or one it goes with, which its arcs can't hit either. */
  dodged: Set<number>;
}

/** What a stretch ran into: the thing it ends on, if it doesn't go its whole range, and the first that it hit, where a chain beam arcs on from. */
interface Traced {
  end?: BeamHit;
  first?: ArcSource;
}

/** The enemy projectiles a beam can hit. */
export const hostileProjectiles = (world: World, s: { side: Side }): Projectile[] =>
  world.projectiles.filter((p) => !isNew(world, p) && canBeHitBy(p, s.side));

/**
 * Hit-scan along `angle`; returns how far the beam reached.
 * opts: hitSet (a sweeping beam hits each target once), visualDuration,
 * mult (damage multiplier), width, emit (false for held beams, drawn by the renderer),
 * dodged (ships that dodge it are added; it passes those already there),
 * onBounce (told which way a bank shot went on, how far and what it ended on; a held beam bounces only if it is given),
 * onStop (told the id of what the beam ended on, null for nothing or the central body).
 */
export function fireBeam(
  world: World,
  s: Ship,
  ab: BeamSpec,
  angle: Radians,
  {
    hitSet = null,
    visualDuration = null,
    mult = 1,
    width = null,
    emit = true,
    dodged = new Set(),
    onBounce,
    onStop,
  }: {
    hitSet?: Set<number> | null;
    visualDuration?: number | null;
    mult?: number;
    width?: number | null;
    emit?: boolean;
    dodged?: Set<number>;
    onBounce?: OnBounce;
    onStop?: OnStop;
  } = {},
): number {
  return shine(world, s, ab, {
    ray: fromNose(world, s, angle),
    angle,
    off: null,
    mult,
    width: width ?? drawnWidth(ab),
    visualDuration,
    emit,
    onBounce,
    onStop,
    met: hitSet ?? new Set<number>(),
    passes: new Set(dodged),
    dodged,
  });
}

/** How wide a beam is drawn, unless it is told otherwise. */
const drawnWidth = (ab: BeamSpec): number => ab.width ?? 3;

/** One stretch of a beam: what it hurts, how it shows, and where it arcs and bounces on to. Returns how far it reached. */
function shine(world: World, s: Gunner, ab: BeamSpec, stretch: Stretch): number {
  const { end, first } = traceBeam(world, s, ab, stretch);
  const length = end?.at ?? ab.range;
  const on = end && !isSolidBody(end.t) ? end.t : null;
  const bank = bounceOf(world, s, stretch, end);
  // (One that bounces turns at the edge of what it hit, so it isn't drawn any further.)
  if (stretch.emit) showBeam(world, s, bank ? null : on, ab, stretch, length);
  stretch.onStop?.(on?.id ?? null);
  if (stretch.off) return length;
  const dmg = ab.damage * stretch.mult * (bank?.harder ?? 1); // (the arcs hit harder too: whom they hit, the bounce passes over)
  if (ab.chain && first && dmg > 0 && s.kind === 'ship') chainArc(world, s, first, ab, dmg, stretch);
  if (bank) bounceOn(world, s, ab, stretch, bank);
  return length;
}

/** How a bank shot goes on: from where, which way, off what, and how many times as hard. */
interface Bank {
  from: Point;
  way: Radians;
  off: Asteroid | SolidBody;
  harder: number;
}

/** The bounce of a stretch that ends on a body, for a ship with a bank shot. (It bounces only once.) */
function bounceOf(world: World, s: Gunner, stretch: Stretch, end: BeamHit | undefined): Bank | null {
  if (stretch.off || s.kind !== 'ship' || !(stretch.emit || stretch.onBounce)) return null;
  const bank = s.cfg.gear?.bankShot;
  if (!bank || !end || !(isSolidBody(end.t) || end.t.kind === 'asteroid')) return null;
  const from = stretch.ray.pointAt(end.at),
    way = bankCourse(world, s, from, end.t);
  return way === null ? null : { from, way, off: end.t, harder: hardnessOf(bank) };
}

/** The beam goes on along its bounce. What it has met counts for the whole beam, and so does who dodges it there. */
function bounceOn(world: World, s: Gunner, ab: BeamSpec, stretch: Stretch, { from, way, off, harder }: Bank): void {
  const dodged = new Set(stretch.passes); // (grows on the way, while `passes` stays as it was when the beam was fired)
  let struck: number | null = null;
  const length = shine(world, s, ab, {
    ...stretch,
    ray: new Ray(world.arena, from.x, from.y, way),
    angle: way,
    off,
    mult: stretch.mult * harder,
    onBounce: undefined,
    onStop: (id) => {
      struck = id;
    },
    dodged,
  });
  for (const id of dodged) stretch.dodged.add(id);
  stretch.onBounce?.(way, length, struck);
}

/** Runs a stretch of beam into what is in its way, hurting what it meets. */
function traceBeam(world: World, s: Gunner, ab: BeamSpec, stretch: Stretch): Traced {
  const { ray, angle, mult, met, passes, dodged } = stretch;
  const dmg = ab.damage * mult;
  let first: ArcSource | undefined;
  for (const h of beamHits(world, s, ab, ray, stretch.width)) {
    if (h.t === stretch.off) continue;
    if (isSolidBody(h.t)) {
      const body = idOfSolidBody(h.t);
      if (!met.has(body)) first ??= { ...ray.pointAt(h.at), r: 0 };
      met.add(body); // a sweep arcs on from it only once
      return { end: h, first };
    }
    const t = h.t;
    const id = hullId(t)!;
    if (met.has(id)) {
      if (ab.pierces || passes.has(id) || isDestroyedByBeams(t)) continue; // (it goes on past a projectile or drone that it has met)
      return { end: h, first };
    }
    const { x: hx, y: hy } = ray.pointAt(h.at);
    // A ship behind a mirage field may not be where the beam thinks it is.
    if (dmg > 0 && h.t.kind === 'ship' && evades(world, h.t, hx, hy)) {
      met.add(h.t.id);
      dodged.add(h.t.id);
      continue;
    }
    met.add(id);
    // (A held beam does no damage between its ticks, but still hits projectiles and drones.)
    const line = { x: ray.x, y: ray.y, angle, length: h.at, on: placeOf(t) };
    if (isDestroyedByBeams(t) || dmg > 0)
      onceAllHaveActed(world, () => strike(world, s, t, ab, { mult, at: { x: hx, y: hy }, line }));
    first ??= t;
    if (!ab.pierces) return { end: h, first };
  }
  return { first };
}

/** What a beam destroys even if it does no damage: enemy projectiles and drones. (A projectile with more `hitPoints` only loses one.) */
const isDestroyedByBeams = (t: BeamTarget): t is Projectile | Drone => t.kind === 'projectile' || t.kind === 'drone';

/** A stretch of beam is drawn, `length` long. `on`: what it ends on, if it doesn't bounce off that. */
function showBeam(
  world: World,
  s: Gunner,
  on: Exclude<BeamTarget, SolidBody> | null,
  ab: BeamSpec,
  { ray, angle, off, width, visualDuration }: Stretch,
  length: number,
): void {
  world.emit({
    type: 'beam',
    x: ray.x,
    y: ray.y,
    angle,
    length,
    color: ab.color,
    width,
    duration: visualDuration ?? ab.duration ?? 0.1,
    owner: s.id,
    look: ab.look,
    ...(on ? { on: placeOf(on) } : {}),
    ...(off ? { arc: true } : {}),
    ...(off === 'platform' ? { flash: true } : {}),
  });
}

/** A platform's beam, along this ray. */
export function shootAlong(world: World, s: Gunner, ab: BeamSpec, ray: Ray, angle: Radians): void {
  shine(world, s, ab, {
    ray,
    angle,
    off: 'platform',
    mult: 1,
    width: drawnWidth(ab),
    visualDuration: null,
    emit: true,
    met: new Set(),
    passes: new Set(),
    dodged: new Set(),
  });
}

/** Which thing it is, and where now. */
const placeOf = ({ id, x, y }: Exclude<BeamTarget, SolidBody>) => ({ id, x, y });

/** The line of a beam that leaves from the nose of a ship, a platform or a part, turned this way. */
export const fromNose = (world: World, { x, y, r }: Point & { r: number }, angle: Radians): Ray =>
  new Ray(world.arena, x + cos(angle) * r, y + sin(angle) * r, angle);

/** A beam along this `line` does to the thing it hit what it does, `mult` times as hard. */
function strike(
  world: World,
  s: Gunner,
  t: Exclude<BeamTarget, SolidBody>,
  ab: BeamSpec,
  { mult, at, line }: { mult: number; at: Point; line: BeamLine },
): void {
  const { x, y } = at,
    dmg = ab.damage * mult;
  if (t.kind === 'projectile') {
    shootDown(world, t, x, y);
    return;
  }
  if (t.kind === 'drone') {
    if (t.alive) destroyDrone(world, t);
    return;
  }
  if (t.kind === 'asteroid') {
    damageAsteroid(world, t, dmg);
    return;
  }
  const of = t.kind === 'part' ? t.owner : t; // (its parts are the flagship's too)
  const stopped = of.kind === 'ship' && isSoaked(world, of, dmg, x, y);
  world.damage(t, dmg, { at, by: { ...BEAM, beam: line }, from: s.kind === 'ship' ? s : undefined });
  if (!stopped) applyStatus(world, t, ab.status, ab.color);
  if (of.kind !== 'ship' || stopped || isGuarded(of)) return;
  if (ab.energyDrain) {
    of.energy = Math.max(0, of.energy - ab.energyDrain * mult);
    world.emit({ type: 'drain', id: of.id, x, y, color: ab.color });
  }
  if (ab.crewStolen && s.kind === 'ship') gainStolenCrew(world, s, ab.crewStolen, ab.color);
}

/** Crew stolen, from a ship it destroys too, comes too late to save the thief from a projectile, beam or bomb in the same step. */
function gainStolenCrew(world: World, thief: Ship, crew: number, color: string): void {
  onceAllHaveActed(
    world,
    () => {
      if (!thief.alive || thief.crew >= thief.crewMax) return;
      thief.crew = Math.min(thief.crewMax, thief.crew + crew);
      world.emit({ type: 'heal', id: thief.id, x: thief.x, y: thief.y, color });
    },
    2,
  );
}

/** Do beams go through this ship, cloaked as it is (beamsPass)? */
export const lightPasses = (s: Ship): boolean =>
  s.cloak > 0 && abilitiesOfType(s.cfg, 'cloak').some((ab) => ab.beamsPass);

/** Everything in the beam's way, nearest first, with how far down the beam each is met. */
export function beamHits(world: World, s: { side: Side }, ab: BeamSpec, ray: Ray, drawn: number): BeamHit[] {
  const hits: BeamHit[] = [];
  const targets: BeamTarget[] = [
    ...world.solidBodies(),
    ...world.hostileTargets(s),
    ...world.solidAsteroids().filter((a) => a.carried?.side !== s.side),
    ...hostileProjectiles(world, s),
  ];
  for (const t of targets) {
    if (!isSolidBody(t) && (!t.alive || (t.kind === 'ship' && lightPasses(t)))) continue;
    if (!touches(ray, t, ab, drawn)) continue;
    // It stops where its line meets the target, or level with one it only grazes, not at the edge of its glow.
    const at = ray.entry(t, t.r, ab.range) ?? Math.max(0, Math.min(ab.range, ray.along(t)));
    hits.push({ t, at });
  }
  return hits.sort((a, b) => a.at - b.at);
}

/** Does this beam, `drawn` this wide, reach that? It hurts whatever the bright part of its drawn band touches; only its line stops on the central body or a singularity. */
export function touches(ray: Ray, t: BeamTarget, ab: Pick<BeamSpec, 'look' | 'range'>, drawn: number): boolean {
  const halfWidth = isSolidBody(t) ? 0 : beamHalfWidth(ab.look, drawn, ray.along(t), ab.range);
  return ray.entry(t, t.r + halfWidth, ab.range) !== null;
}

/** What an arc leaves from: a thing that lightning struck, or the place where it struck the central body or a singularity. */
export type ArcSource = Point & { id?: number; kind?: string; r: number };

/** Stands for the central body, which has no id, among the ids of what a beam has hit. */
const CENTRAL_BODY = -1;

/** What the central body or a singularity goes by among those ids. */
const idOfSolidBody = (body: SolidBody): number => (body.kind === 'well' ? body.id : CENTRAL_BODY);

/** Is the central body or a singularity in the way of an arc from one to the other? */
export function solidBodyBetween(world: World, from: Point, to: Point): boolean {
  const { arena } = world,
    line = new Ray(arena, from.x, from.y, arena.bearing(from, to)),
    length = arena.distance(from, to);
  return world.solidBodies().some((body) => {
    const along = line.along(body);
    return along > 0 && along < length && line.aside(body) < body.r;
  });
}

/** Whose side this is on: an asteroid's is that of the claw that holds it, if any. */
export function sideOf(t: Projectile | Target | Asteroid): Side | undefined {
  if (t.kind === 'asteroid') return t.carried?.side;
  return 'side' in t ? t.side : t.owner.side;
}

/** The middle of a charging beam's glow is this many hull radii ahead of the ship's. */
export const GLOW_AT = 1.1;
/** A glow that destroys things starts at this share of its radius. */
const GLOW_START = 0.5;

/** How far a charging beam has got, from 0 to 1. */
export const chargedShare = ({ ab, t }: NonNullable<Ship['charging']>): number =>
  ab.chargeTime > 0 ? 1 - t / ab.chargeTime : 1;

/** How far the glow of the beam this ship is charging destroys things (glowRadius) by now: 0 if it has none. */
export const glowReach = ({ charging }: Ship): number =>
  charging ? charging.ab.glowRadius * (GLOW_START + (1 - GLOW_START) * chargedShare(charging)) : 0;

/**
 * The glow of a charging beam (glowRadius) destroys the enemy projectiles and drones that touch it, for as long as the ship has the energy
 * (glowCost), which a ship behind a shield keeps. Bombs go off.
 */
export function chargingGlowsDestroy(world: World): void {
  const glowing = world.ships.filter((s) => s.alive && glowReach(s) > 0);
  if (!glowing.length) return;
  together(world, () => {
    // (All pay before anything is gone: two whose glows touch the same projectile, allies too, both pay, whichever comes first.)
    const stopped = glowing.flatMap((s) => payToDestroy(world, s));
    for (const e of stopped) {
      if (e.kind === 'projectile') shootDown(world, e);
      else if (e.alive) destroyDrone(world, e);
    }
  });
}

/** The projectiles and drones that the glow of this ship's charging beam stops now, each paid for with its energy. */
function payToDestroy(world: World, s: Ship): (Projectile | Drone)[] {
  const reach = glowReach(s),
    glowCost = isGuarded(s) ? 0 : s.charging!.ab.glowCost,
    at = world.arena.pointFrom(s, s.angle, GLOW_AT * s.r);
  return [...world.projectiles.filter(isLoose), ...world.drones.filter(isExposed)].filter((e) => {
    if (!e.alive || e.owner.side === s.side || world.arena.distance(at, e) > reach + e.r) return false;
    const price = priceToStop(e, glowCost);
    if (price > s.energy) return false;
    if (price > 0) world.useEnergy(s, price);
    return true;
  });
}

/**
 * The energy a glow takes to stop this projectile or drone (glowCost, for each crew saved). A bomb or a flak shell costs nothing, as it
 * isn't stopped: it goes off there. A projectile that takes several hits (hitPoints) costs this for each.
 */
const priceToStop = (e: Projectile | Drone, glowCost: number): number =>
  e.kind === 'projectile' && goesOff(e) ? 0 : glowCost * crewSaved(e);

/** The crew that stopping this projectile or drone saves the ship: what its hit would have cost, a drone's own crew unless it is a swarmer, and at least 1. */
function crewSaved(e: Projectile | Drone): number {
  if (e.kind === 'drone') return Math.max(1, e.type === 'swarmer' ? e.ab.damage : e.crew);
  return Math.max(1, Math.round(e.damage) + (e.corrode ? Math.round(e.corrode.damage * e.mult) * e.corrode.ticks : 0));
}

/** What fireBeam needs: a beam ability, or a held channel beam. */
export type BeamSpec = Pick<BeamAbility, 'range' | 'damage' | 'color'> & Partial<Omit<BeamAbility, 'type'>>;

/** Who fires a beam: a ship, or a platform, which has none of a ship's gear or crew. */
type Gunner = Ship | Platform;

/**
 * Anything a beam can stop on or hurt: enemy ships and platforms (both hurt by
 * `damage`), asteroids, projectiles and drones, which it destroys, and the central body and singularities, which only block it.
 */
export type BeamTarget = SolidBody | Ship | Drone | Asteroid | Projectile | Platform | Transport | Mine | Part;

export const BEAM: HitBy = { look: 'beam', kinetic: false };
