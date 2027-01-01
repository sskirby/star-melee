// Hit-scan beams: what a beam hits along its line, chain arcs, and auto-aim.

import {
  afterTurns,
  clearLength,
  isCloaked,
  isExposed,
  isLoose,
  isNew,
  isSolidBody,
  type BeamSpec,
  type BeamTarget,
  type Gunner,
} from './common.ts';
import { abilitiesOfType } from '../config/abilities/index.ts';
import { beamReach } from './beam-shape.ts';
import { applyStatus } from './ships.ts';
import { shootDown } from './projectiles.ts';
import { hullId, isShieldedHull } from './flagship.ts';
import { killDrone } from './drones.ts';
import { evades, damageAsteroid, isGuarded, isSoaked, BEAM } from './damage.ts';
import { together } from './turns.ts';
import { bankCourse, hardnessOf } from './gear.ts';
import { structures } from './platforms.ts';
import { angleOf, angularRadius, normAngle, radians, times, toRadians, turned, type Radians } from '../maths/angles.ts';
import { clamp } from '../maths/util.ts';
import { Ray } from './ray.ts';
import { cos, hypot, sin } from '../maths/trig.ts';
import type { World } from './world.ts';
import type { BeamAbility, ChannelAbility } from '../config/types.ts';
import type { Asteroid, BeamLine, Drone, Point, Projectile, Ship, SolidBody, Target } from './entities.ts';

type OnBounce = (angle: Radians, length: number, on: number | null) => void;
type OnStop = (on: number | null) => void;

/** Something in a beam's way, and how far down the beam it is met. */
interface BeamHit {
  t: BeamTarget;
  at: number;
}

/** One straight stretch of a beam: how it is fired (see fireBeam), and what it has met on the way. */
interface Stretch {
  ray: Ray;
  angle: Radians;
  /** What a bank shot bounced off to make it, 'platform' for a platform's beam (src/sim/platforms.ts), else null. */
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

/** What every beam destroys at a touch, whatever is left of it: enemy shots and drones. */
const burnsUp = (t: BeamTarget): t is Projectile | Drone => t.kind === 'projectile' || t.kind === 'drone';

/** The enemy shots a beam can hit. */
const hostileShots = (world: World, s: { side: number }): Projectile[] =>
  world.projectiles.filter((p) => !isNew(world, p) && isLoose(p) && p.owner.side !== s.side);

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
  if (stretch.emit) showBeam(world, s, ab, stretch, length, bank ? null : on);
  stretch.onStop?.(on?.id ?? null);
  if (stretch.off) return length;
  const dmg = ab.damage * stretch.mult * (bank?.harder ?? 1); // (the arcs hit harder too: whom they hit, the bounce passes over)
  if (ab.chain && first && dmg > 0 && s.kind === 'ship')
    chainArc(world, s, ab, first, dmg, stretch.met, stretch.dodged);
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
      const body = idOfBody(h.t);
      if (!met.has(body)) first ??= { ...ray.pointAt(h.at), r: 0 };
      met.add(body); // a sweep arcs on from it only once
      return { end: h, first };
    }
    const t = h.t;
    const id = hullId(t)!;
    if (met.has(id)) {
      if (ab.pierces || passes.has(id) || burnsUp(t)) continue; // (a shot or drone that it met is gone)
      return { end: h, first };
    }
    const { x: hx, y: hy } = ray.pointAt(h.at);
    // A ship behind a holo-field may not be where the beam thinks it is.
    if (dmg > 0 && h.t.kind === 'ship' && evades(world, h.t, hx, hy)) {
      met.add(h.t.id);
      dodged.add(h.t.id);
      continue;
    }
    met.add(id);
    // (A held beam does no damage between its ticks, but still destroys what it burns up.)
    const line = { x: ray.x, y: ray.y, angle, length: h.at, on: placeOf(t) };
    if (burnsUp(t) || dmg > 0) afterTurns(world, () => beamHit(world, s, ab, t, dmg, mult, hx, hy, line));
    first ??= t;
    if (!ab.pierces) return { end: h, first };
  }
  return { first };
}

/** A stretch of beam is drawn, `length` long. `on`: what it ends on, if it doesn't bounce off that. */
function showBeam(
  world: World,
  s: Gunner,
  ab: BeamSpec,
  { ray, angle, off, width, visualDuration }: Stretch,
  length: number,
  on: Exclude<BeamTarget, SolidBody> | null,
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

/** The line of a beam that leaves from the ship's nose, turned this way. */
const fromNose = (world: World, s: Ship, angle: Radians): Ray =>
  new Ray(world.arena, s.x + cos(angle) * s.r, s.y + sin(angle) * s.r, angle);

/** What a beam along this `line` does to the thing it hit at (x, y). */
function beamHit(
  world: World,
  s: Gunner,
  ab: BeamSpec,
  t: Exclude<BeamTarget, SolidBody>,
  dmg: number,
  mult: number,
  x: number,
  y: number,
  line: BeamLine,
): void {
  if (t.kind === 'projectile') {
    shootDown(world, t, x, y);
    return;
  }
  if (t.kind === 'drone') {
    if (t.alive) killDrone(world, t, true);
    return;
  }
  if (t.kind === 'asteroid') {
    damageAsteroid(world, t, dmg);
    return;
  }
  const of = t.kind === 'part' ? t.owner : t; // (its parts are the flagship's too)
  const stopped = of.kind === 'ship' && isSoaked(world, of, dmg, x, y);
  world.damage(t, dmg, x, y, s.kind === 'ship' ? s : undefined, { ...BEAM, beam: line });
  if (!stopped) applyStatus(world, t, ab.status, ab.color);
  if (of.kind !== 'ship' || stopped || isGuarded(of)) return;
  if (ab.energyDrain) {
    of.energy = Math.max(0, of.energy - ab.energyDrain * mult);
    world.emit({ type: 'drain', id: of.id, x, y, color: ab.color });
  }
  if (ab.crewStolen && s.kind === 'ship') stealCrew(world, s, ab.crewStolen, ab.color);
}

/** Crew stolen, from a ship it destroys too, comes too late to save the thief from a shot, beam or bomb in the same step. */
function stealCrew(world: World, thief: Ship, crew: number, color: string): void {
  afterTurns(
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
function beamHits(world: World, s: { side: number }, ab: BeamSpec, ray: Ray, drawn: number): BeamHit[] {
  const hits: BeamHit[] = [];
  const targets: BeamTarget[] = [
    ...world.solidBodies(),
    ...world.hostileTargets(s),
    ...world.solidAsteroids().filter((a) => a.held?.side !== s.side),
    ...hostileShots(world, s),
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
function touches(ray: Ray, t: BeamTarget, ab: Pick<BeamSpec, 'look' | 'range'>, drawn: number): boolean {
  const reach = isSolidBody(t) ? 0 : beamReach(ab.look, drawn, ray.along(t), ab.range);
  return ray.entry(t, t.r + reach, ab.range) !== null;
}

/** What an arc leaves from: a thing that lightning struck, or the place where it struck the central body or a singularity. */
type ArcSource = Point & { id?: number; kind?: string; r: number };

/** Stands for the central body, which has no id, among the ids of what a beam has hit. */
const CENTRAL_BODY = -1;

/** What the central body or a singularity goes by among those ids. */
const idOfBody = (body: SolidBody): number => (body.kind === 'well' ? body.id : CENTRAL_BODY);

/** Is the central body or a singularity in the way of an arc from one to the other? */
function bodyBetween(world: World, from: Point, to: Point): boolean {
  const { arena } = world,
    line = new Ray(arena, from.x, from.y, arena.bearing(from, to)),
    length = arena.distance(from, to);
  return world.solidBodies().some((body) => {
    const along = line.along(body);
    return along > 0 && along < length && line.aside(body) < body.r;
  });
}

/** How far lightning leaps from one thing to another: from hull to hull. */
export const arcGap = (world: World, from: Point & { r: number }, to: Point & { r: number }): number =>
  world.arena.distance(from, to) - from.r - to.r;

/**
 * A chain beam (chain {jumps, range, rangeFactor}) arcs on from the first thing it hit to the
 * nearest other enemy ship, drone, shot or asteroid, `jumps` times,
 * passing over what the beam itself `met` and the ships that `dodged` it.
 */
export function chainArc(
  world: World,
  s: Ship,
  ab: BeamSpec,
  from: ArcSource,
  dmg: number,
  met: Set<number>,
  dodged: ReadonlySet<number>,
): void {
  let last: Point = from;
  for (const next of arcs(world, s, ab.chain!, from, [...dodged, ...met])) {
    met.add(hullId(next)!);
    showArc(world, s, ab, last, next);
    // An arc can miss a ship behind a holo-field too, and leaps on from there all the same.
    if (next.kind !== 'ship' || !evades(world, next, next.x, next.y)) strikeByArc(world, s, ab, next, dmg);
    last = next;
  }
}

/** The lightning of an arc, drawn from one thing to the next. */
function showArc(world: World, s: Ship, ab: BeamSpec, from: Point, to: Point): void {
  const dx = world.arena.dx(from, to),
    dy = world.arena.dy(from, to);
  world.emit({
    type: 'beam',
    x: from.x,
    y: from.y,
    angle: angleOf(dx, dy),
    length: hypot(dx, dy),
    color: ab.color,
    width: (ab.width ?? 3) * 0.7,
    duration: ab.duration ?? 0.1,
    owner: s.id,
    arc: true,
    look: ab.look,
  });
}

/** What an arc does to what it leapt to. */
function strikeByArc(world: World, s: Ship, ab: BeamSpec, hit: Target | Asteroid | Projectile, dmg: number): void {
  const { x, y } = hit;
  afterTurns(world, () => {
    if (hit.kind === 'projectile') shootDown(world, hit, x, y);
    else if (hit.kind === 'drone') {
      if (hit.alive) killDrone(world, hit, true);
    } else if (hit.kind === 'asteroid') damageAsteroid(world, hit, dmg);
    else {
      world.damage(hit, dmg, x, y, s, BEAM);
      applyStatus(world, hit, ab.status, ab.color);
    }
  });
}

/** What a chain beam that hit `from` arcs on to, in turn: each time the nearest thing it hasn't hit yet, passing over these ids. */
function* arcs(
  world: World,
  s: Ship,
  chain: NonNullable<BeamAbility['chain']>,
  from: ArcSource,
  passOver: Iterable<number>,
): Generator<Target | Asteroid | Projectile> {
  const done = new Set<number | undefined>([hullId(from), ...passOver]);
  let last = from,
    reach = chain.range;
  for (let j = 0; j < chain.jumps; j++) {
    let next: Target | Asteroid | Projectile | null = null,
      nd = Infinity;
    const pool: (Target | Asteroid | Projectile)[] = [
      ...world.hostileTargets(s),
      ...world.solidAsteroids().filter((a) => a.held?.side !== s.side),
      ...hostileShots(world, s),
    ];
    for (const t of pool) {
      if (!t.alive || done.has(hullId(t)) || isCloaked(t)) continue;
      const d = arcGap(world, last, t);
      if (d < reach && d < nd && !bodyBetween(world, last, t)) {
        nd = d;
        next = t;
      }
    }
    if (!next) return;
    done.add(hullId(next));
    yield next;
    last = next;
    reach *= chain.rangeFactor ?? 1;
  }
}

/** Would a chain beam, fired now this way and `width` wide, arc on to `target` from whatever it hits first? It passes the shots that the beams it goes with have `hit`, and ends on an asteroid that they have. */
export function arcsOnTo(
  world: World,
  s: Ship,
  ab: BeamAbility,
  angle: Radians,
  width: number,
  target: Point & { id: number },
  hit: ReadonlySet<number> = new Set(),
): boolean {
  if (!ab.chain) return false;
  const ray = fromNose(world, s, angle),
    hits = beamHits(world, s, ab, ray, width).filter(({ t }) => stillInWay(t, hit, ab)),
    first = hits[0];
  const isTarget = (t: object) => 'id' in t && t.id === target.id; // (the pilot has a stand-in for a transport)
  if (!first || isTarget(first.t) || (!isSolidBody(first.t) && hit.has(hullId(first.t)!))) return false;
  const from = isSolidBody(first.t) ? { ...ray.pointAt(first.at), r: 0 } : first.t;
  const passed = passedOver(hits, hit, ab);
  for (const next of arcs(world, s, ab.chain, from, passed)) if (isTarget(next)) return true;
  return false;
}

/** Does a beam still meet this, when the beams it goes with have `hit` these? */
const stillInWay = (t: BeamTarget, hit: ReadonlySet<number>, ab: BeamAbility): boolean =>
  isSolidBody(t) || (t.kind === 'asteroid' && !ab.pierces) || !hit.has(hullId(t)!);

/** What no arc goes to: what the beam goes through itself (of the `hits` in its way), or another has `hit`. */
function passedOver(hits: BeamHit[], hit: ReadonlySet<number>, ab: BeamAbility): Set<number> {
  const passed = new Set(hit);
  if (ab.pierces)
    for (const { t } of hits) {
      if (isSolidBody(t)) break;
      passed.add(hullId(t)!);
    }
  return passed;
}

/**
 * Would the central body or a singularity stop a beam that leaves the nose this way before it gets to this target? Only those count:
 * a beam breaks most asteroids at once, so firing at one that is in the way clears it.
 */
export function stopsOnBody(
  world: World,
  s: Ship,
  range: number,
  angle: Radians,
  target: Point & { r: number },
): boolean {
  const ray = fromNose(world, s, angle),
    at = clearLength(world, ray, range);
  return at < range && at < (ray.entry(target, target.r, range) ?? ray.along(target)); // (level with one that it only grazes, as in beamHits)
}

/** Do the central body and singularities cover the whole of this target from the ship's beams, both edges of its hull as well as its middle? */
export function behindBody(world: World, s: Ship, range: number, target: Point & { r: number }): boolean {
  const { arena } = world,
    distance = arena.distance(s, target),
    toMiddle = arena.bearing(s, target);
  const toEdge = angularRadius(target.r, Math.sqrt(Math.max(0, distance * distance - target.r * target.r)));
  return [-1, 0, 1].every((side) => stopsOnBody(world, s, range, turned(toMiddle, times(toEdge, side)), target));
}

export function inRange(world: World, s: Ship, t: Target | null, range: number): boolean {
  return !!t && t.alive && !isCloaked(t) && world.arena.distance(s, t) <= range + t.r;
}

/**
 * What an auto-aimed laser fires at: the nearest enemy shot, else the nearest drone, else the nearest ship, else the nearest platform.
 * One with a beam for every shot (everyShot) fires at all the shots in range, nearest first. One with a beam for every asteroid
 * (everyAsteroid) fires at those as well, last (the computer pilot counts on that), but not at what a claw of its own side holds or one that a solid body would stop its beam short of.
 */
export function autoTargets(world: World, s: Ship, ab: BeamAbility): (Projectile | Target | Asteroid)[] {
  const inReach = <T extends Projectile | Target | Asteroid>(list: T[]): T[] => {
    const found: { t: T; d: number }[] = [];
    for (const t of list) {
      if (!t.alive || isNew(world, t) || sideOf(t) === s.side || isCloaked(t) || isShieldedHull(t)) continue;
      const d = world.arena.distance(s, t) - t.r;
      if (d <= ab.range) found.push({ t, d });
    }
    return found.sort((a, b) => a.d - b.d).map(({ t }) => t);
  };
  const shots = inReach(world.projectiles.filter(isLoose));
  const rocks = ab.everyAsteroid
    ? inReach(world.solidAsteroids()).filter((a) => !stopsOnBody(world, s, ab.range, world.arena.bearing(s, a), a))
    : [];
  if (ab.everyShot && shots.length) return [...shots, ...rocks];
  for (const list of [shots, inReach(world.drones.filter(isExposed)), inReach(world.ships), inReach(structures(world))])
    if (list.length) return [list[0], ...rocks];
  return rocks;
}

/** Whose side this is on: an asteroid's is that of the claw that holds it, if any. */
const sideOf = (t: Projectile | Target | Asteroid): number | undefined =>
  t.kind === 'asteroid' ? t.held?.side : 'side' in t ? t.side : t.owner.side;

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

/** The crew that stopping this shot or drone saves the ship: what its hit would have cost, a drone's own crew unless it is a swarmer, and at least 1. */
function crewSaved(e: Projectile | Drone): number {
  if (e.kind === 'drone') return Math.max(1, e.type === 'swarmer' ? e.ab.damage : e.crew);
  return Math.max(1, Math.round(e.damage) + (e.corrode ? Math.round(e.corrode.damage * e.mult) * e.corrode.ticks : 0));
}

/**
 * The energy a glow takes to stop this shot or drone (glowCost, for each crew saved). A bomb or a flak shell costs nothing, as it
 * isn't stopped: it goes off there. A shot that takes several hits (hitPoints) costs this for each.
 */
const priceToStop = (e: Projectile | Drone, glowCost: number): number =>
  e.kind === 'projectile' && (e.explode || e.flak) ? 0 : glowCost * crewSaved(e);

/** The shots and drones that the glow of this ship's charging beam stops now, each paid for with its energy. */
function payToBurn(world: World, s: Ship): (Projectile | Drone)[] {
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
 * The glow of a charging beam (glowRadius) destroys the enemy shots and drones that touch it, for as long as the ship has the energy
 * (glowCost), which a ship behind a shield keeps. Bombs go off.
 */
export function glowsBurn(world: World): void {
  const glowing = world.ships.filter((s) => s.alive && glowReach(s) > 0);
  if (!glowing.length) return;
  together(world, () => {
    // (All pay before anything is gone: two whose glows touch the same shot, allies too, both pay, whichever comes first.)
    const burnt = glowing.flatMap((s) => payToBurn(world, s));
    for (const e of burnt) {
      if (e.kind === 'projectile') shootDown(world, e);
      else if (e.alive) killDrone(world, e, true);
    }
  });
}

/** A held beam that burns is drawn as this unless its `look` says otherwise, so it hits as wide as one. */
export const HELD_LOOK = 'projector';

/** How far off the nose to point to be nearest to straight at this, going no more than `half` to either side. */
const aimWithin = (world: World, s: Ship, t: Point, half: Radians): Radians =>
  radians(clamp(normAngle(world.arena.bearing(s, t) - s.angle), -half, half));

/** Would the ship's held beam, pointed this far off its nose, touch that? */
const heldBeamTouches = (world: World, s: Ship, ab: ChannelAbility, t: Target, aim: Radians): boolean =>
  touches(fromNose(world, s, turned(s.angle, aim)), t, { look: ab.look ?? HELD_LOOK, range: ab.range }, ab.width);

/** A ship, or a decoy, which is taken for one. */
const passesForShip = (t: Target): boolean => t.kind === 'ship' || (t.kind === 'drone' && t.type === 'decoy');

/**
 * What a held beam that tracks (trackArc) stays on, and how far off the nose that has it point (`aim`): the nearest
 * enemy ship or decoy that it can touch without leaving the arc, else the nearest other drone. Null if there is none.
 * (Something in between may still stop it.)
 */
export function trackedTarget(world: World, s: Ship, ab: ChannelAbility): { target: Target; aim: Radians } | null {
  if (!(ab.trackArc > 0)) return null;
  const half = times(toRadians(ab.trackArc), 0.5);
  let best: { target: Target; aim: Radians } | null = null,
    bestShip = false,
    bestD = Infinity;
  for (const t of world.hostileTargets(s)) {
    if (isCloaked(t) || isShieldedHull(t)) continue;
    const d = world.arena.distance(s, t),
      aim = aimWithin(world, s, t, half);
    if (!heldBeamTouches(world, s, ab, t, aim)) continue;
    const ship = passesForShip(t);
    if (bestShip && !ship) continue;
    if (ship === bestShip && d >= bestD) continue;
    best = { target: t, aim };
    bestShip = ship;
    bestD = d;
  }
  return best;
}
