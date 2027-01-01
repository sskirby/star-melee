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
import { evades, damage, damageAsteroid, isGuarded, isSoaked, together, BEAM } from './damage.ts';
import { bankCourse, hardnessOf } from './gear.ts';
import { structures } from './platforms.ts';
import { angleOf, angularRadius, normAngle, radians, times, toRadians, turned, type Radians } from '../maths/angles.ts';
import { clamp } from '../maths/util.ts';
import { Ray } from './ray.ts';
import { cos, hypot, sin } from '../maths/trig.ts';
import type { World } from './sim.ts';
import type { BeamAbility, ChannelAbility } from '../config/types.ts';
import type { Asteroid, BeamLine, Drone, Point, Projectile, Ship, SolidBody, Target } from './entities.ts';

type OnBounce = (angle: Radians, length: number, on: number | null) => void;
type OnStop = (on: number | null) => void;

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
  return shine(
    world,
    s,
    ab,
    fromNose(world, s, angle),
    angle,
    { hitSet, visualDuration, mult, width, emit, onBounce, onStop },
    dodged,
  );
}

/** A beam along `ray`, from the nose or, for a bank shot, from the body it bounced `off` (or from a platform: src/sim/platforms.ts). */
function shine(
  world: World,
  s: Gunner,
  ab: BeamSpec,
  ray: Ray,
  angle: Radians,
  {
    hitSet,
    visualDuration,
    mult,
    width,
    emit,
    onBounce,
    onStop,
  }: {
    hitSet: Set<number> | null;
    visualDuration: number | null;
    mult: number;
    width: number | null;
    emit: boolean;
    onBounce?: OnBounce;
    onStop?: OnStop;
  },
  dodged: Set<number>, // ships that dodged this beam, or one it goes with, which its arcs can't hit either
  off: Asteroid | SolidBody | 'platform' | null = null,
): number {
  let stopped: Asteroid | SolidBody | null = null; // the body it ended on, which a bank shot bounces off
  const drawn = width ?? ab.width ?? 3;
  let stopT = ab.range;
  let on: Exclude<BeamTarget, SolidBody> | null = null; // what it ended on
  let first: ArcSource | null = null; // the first thing the beam hit, where a chain beam arcs on from
  const passes = new Set(dodged);
  const met = hitSet ?? new Set<number>(); // what it has hit or been dodged by, which it doesn't hit again once it has bounced
  const dmg = ab.damage * mult;
  for (const h of beamHits(world, s, ab, ray, drawn)) {
    if (h.at > stopT) break;
    if (h.t === off) continue;
    if (isSolidBody(h.t)) {
      const body = h.t.kind === 'well' ? h.t.id : CENTRAL_BODY;
      stopT = h.at;
      stopped = h.t;
      if (!met.has(body)) first ??= { ...ray.pointAt(h.at), r: 0 };
      met.add(body); // a sweep arcs on from it only once
      break;
    }
    const t = h.t;
    const id = hullId(t)!;
    if (met.has(id)) {
      if (ab.pierces || passes.has(id) || burnsUp(t)) continue; // (a shot or drone that it met is gone)
      stopT = h.at;
      on = t;
      if (t.kind === 'asteroid') stopped = t;
      break;
    }
    const { x: hx, y: hy } = ray.pointAt(h.at);
    // A ship behind a holo-field may not be where the beam thinks it is.
    if (dmg > 0 && h.t.kind === 'ship' && evades(world, h.t, hx, hy)) {
      met.add(h.t.id);
      dodged.add(h.t.id);
      continue;
    }
    if (!ab.pierces) {
      stopT = h.at;
      on = t;
      if (t.kind === 'asteroid') stopped = t;
    }
    met.add(id);
    // (A held beam does no damage between its ticks, but still destroys what it burns up.)
    const line = { x: ray.x, y: ray.y, angle, length: h.at, on: placeOf(t) };
    if (burnsUp(t) || dmg > 0) afterTurns(world, () => beamHit(world, s, ab, t, dmg, mult, hx, hy, line));
    first ??= t;
    if (!ab.pierces) break;
  }
  // Which way a bank shot goes on. (It bounces only once.)
  const at = ray.pointAt(stopT),
    bank = !off && s.kind === 'ship' ? s.cfg.gear?.bankShot : undefined,
    way = bank && stopped && (emit || onBounce) && s.kind === 'ship' ? bankCourse(world, s, at, stopped) : null;
  // (One that bounces turns at the edge of what it hit, so it isn't drawn any further.)
  if (emit)
    world.emit({
      type: 'beam',
      x: ray.x,
      y: ray.y,
      angle,
      length: stopT,
      color: ab.color,
      width: drawn,
      duration: visualDuration ?? ab.duration ?? 0.1,
      owner: s.id,
      look: ab.look,
      ...(on && way === null ? { on: placeOf(on) } : {}),
      ...(off ? { arc: true } : {}),
      ...(off === 'platform' ? { flash: true } : {}),
    });
  onStop?.(on?.id ?? null);
  if (off) return stopT;
  const harder = bank && way !== null ? hardnessOf(bank) : 1; // (its arcs too: whom they hit, the bounce passes over)
  if (ab.chain && first && dmg > 0 && s.kind === 'ship') chainArc(world, s, ab, first, dmg * harder, met, dodged);
  if (bank && stopped && way !== null) {
    const missed = new Set(passes);
    let end: number | null = null;
    const length = shine(
      world,
      s,
      ab,
      new Ray(world.arena, at.x, at.y, way),
      way,
      {
        hitSet: met,
        visualDuration,
        mult: mult * harder,
        width,
        emit,
        onStop: (id) => {
          end = id;
        },
      },
      missed,
      stopped,
    );
    for (const id of missed) dodged.add(id);
    onBounce?.(way, length, end);
  }
  return stopT;
}

/** A platform's beam, along this ray. */
export function shootAlong(world: World, s: Gunner, ab: BeamSpec, ray: Ray, angle: Radians): void {
  shine(
    world,
    s,
    ab,
    ray,
    angle,
    { hitSet: null, visualDuration: null, mult: 1, width: null, emit: true },
    new Set(),
    'platform',
  );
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
  damage(world, t, dmg, x, y, s.kind === 'ship' ? s : undefined, { ...BEAM, beam: line });
  if (!stopped) applyStatus(world, t, ab.status, ab.color);
  if (of.kind !== 'ship' || stopped || isGuarded(of)) return;
  if (ab.energyDrain) {
    of.energy = Math.max(0, of.energy - ab.energyDrain * mult);
    world.emit({ type: 'drain', id: of.id, x, y, color: ab.color });
  }
  // Crew stolen, from a ship it destroys too, comes too late to save the thief from a shot, beam or bomb in the same step.
  if (ab.crewStolen && s.kind === 'ship')
    afterTurns(
      world,
      () => {
        if (!s.alive || s.crew >= s.crewMax) return;
        s.crew = Math.min(s.crewMax, s.crew + ab.crewStolen!);
        world.emit({ type: 'heal', id: s.id, x: s.x, y: s.y, color: ab.color });
      },
      2,
    );
}

/** Do beams go through this ship, cloaked as it is (beamsPass)? */
export const lightPasses = (s: Ship): boolean =>
  s.cloak > 0 && abilitiesOfType(s.cfg, 'cloak').some((ab) => ab.beamsPass);

/** Everything in the beam's way, nearest first, with how far down the beam each is met. */
function beamHits(
  world: World,
  s: { side: number },
  ab: BeamSpec,
  ray: Ray,
  drawn: number,
): { t: BeamTarget; at: number }[] {
  const hits: { t: BeamTarget; at: number }[] = [];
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
    const dx = world.arena.dx(last, next),
      dy = world.arena.dy(last, next);
    world.emit({
      type: 'beam',
      x: last.x,
      y: last.y,
      angle: angleOf(dx, dy),
      length: hypot(dx, dy),
      color: ab.color,
      width: (ab.width ?? 3) * 0.7,
      duration: ab.duration ?? 0.1,
      owner: s.id,
      arc: true,
      look: ab.look,
    });
    // An arc can miss a ship behind a holo-field too, and leaps on from there all the same.
    if (next.kind !== 'ship' || !evades(world, next, next.x, next.y)) {
      const hit = next,
        { x, y } = next;
      afterTurns(world, () => {
        if (hit.kind === 'projectile') shootDown(world, hit, x, y);
        else if (hit.kind === 'drone') {
          if (hit.alive) killDrone(world, hit, true);
        } else if (hit.kind === 'asteroid') damageAsteroid(world, hit, dmg);
        else {
          damage(world, hit, dmg, x, y, s, BEAM);
          applyStatus(world, hit, ab.status, ab.color);
        }
      });
    }
    last = next;
  }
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
    hits = beamHits(world, s, ab, ray, width).filter(
      ({ t }) => isSolidBody(t) || (t.kind === 'asteroid' && !ab.pierces) || !hit.has(hullId(t)!),
    ),
    first = hits[0];
  const isTarget = (t: object) => 'id' in t && t.id === target.id; // (the pilot has a stand-in for a transport)
  if (!first || isTarget(first.t) || (!isSolidBody(first.t) && hit.has(hullId(first.t)!))) return false;
  const from = isSolidBody(first.t) ? { ...ray.pointAt(first.at), r: 0 } : first.t;
  // What the beam goes through itself, or another has hit, no arc goes to.
  const pierced = new Set(hit);
  if (ab.pierces)
    for (const { t } of hits) {
      if (isSolidBody(t)) break;
      pierced.add(hullId(t)!);
    }
  for (const next of arcs(world, s, ab.chain, from, pierced)) if (isTarget(next)) return true;
  return false;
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

/**
 * The glow of a charging beam (glowRadius) destroys the enemy shots and drones that touch it, for as long as the ship has the energy
 * (glowCost), which a ship behind a shield keeps. Bombs go off.
 */
export function glowsBurn(world: World): void {
  const glowing = world.ships.filter((s) => s.alive && glowReach(s) > 0);
  if (!glowing.length) return;
  together(world, () => {
    // (All pay before anything is gone: two whose glows touch the same shot, allies too, both pay, whichever comes first.)
    const burnt = glowing.flatMap((s) => {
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
    });
    for (const e of burnt) {
      if (e.kind === 'projectile') shootDown(world, e);
      else if (e.alive) killDrone(world, e, true);
    }
  });
}

/** A held beam that burns is drawn as this unless its `look` says otherwise, so it hits as wide as one. */
export const HELD_LOOK = 'projector';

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
      off = normAngle(world.arena.bearing(s, t) - s.angle);
    const aim = radians(clamp(off, -half, half));
    if (
      !touches(fromNose(world, s, turned(s.angle, aim)), t, { look: ab.look ?? HELD_LOOK, range: ab.range }, ab.width)
    )
      continue;
    const ship = t.kind === 'ship' || (t.kind === 'drone' && t.type === 'decoy');
    if (bestShip && !ship) continue;
    if (ship === bestShip && d >= bestD) continue;
    best = { target: t, aim };
    bestShip = ship;
    bestD = d;
  }
  return best;
}
