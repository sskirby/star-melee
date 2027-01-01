// Drones: flying, fighting, latching on, coming home and docking.

import { QUARTER_TURN, angleOf, normAngle, times, toRadians, turned, turnIn, type Radians } from '../maths/angles.ts';
import { aimAgainstDrift, courseOf, setCourse, speedOf, speedToward, turnToward } from './motion.ts';
import { LATCHING, afterTurns, isCloaked, isExposed, isLoose, isNew } from './common.ts';
import { paceOf } from './fields.ts';
import { spawnProjectile } from './projectiles.ts';
import { damageShip, isGuarded } from './damage.ts';
import { partsOf, touchesHull } from './flagship.ts';
import { cos, hypot, sin } from '../maths/trig.ts';
import { clamp } from '../maths/util.ts';
import type { World } from './world.ts';
import type { Drone, Limpet, Part, Point, Projectile, Ship, SolidBody, Target } from './entities.ts';

/** How fast a fighter's bolt leaves it, on top of the fighter's own speed. */
const FIGHTER_BOLT_SPEED = 600;
/** How long that bolt lasts, in seconds. */
const FIGHTER_BOLT_LIFETIME = 0.6;
/** Room that a fighter on guard leaves between itself and the central body as it turns away from it. */
const TURN_AWAY_ROOM = 12;
/** A fighter shoots at a target nearer than this, if the bolt can reach it. */
const FIGHTER_RANGE = 320;
/** What flies home to its mothership, or round it, does this many times its speed, if that is faster than its own. */
const HOME_SPEED = 1.3;
/** To whoever chooses a target, a decoy is this many times as far away as it really is. */
const DECOY_LOUDNESS = 0.5;
/** How big a limpet looks as it is destroyed on a hull: as big as any other drone. */
const LOST_LIMPET_SIZE = 20;
/** Room a drone leaves between itself and the central body when it flies round it on its way home: little enough to touch a ship right beside the body as it passes. */
const ROUND_BODY_ROOM = 25;

/**
 * The enemy that somebody who only looks would aim at, a pilot or a shot as it banks: the enemy ship, or transport of a convoy,
 * nearest to `from`, unless a decoy is louder. Decoys count as half their real distance away.
 * (What steers itself is fooled more easily: see `quarryOf`.)
 */
export function lureOf(world: World, owner: Ship, from: Point = owner): Target | null {
  let best: Target | null = world.enemyOf(owner, from);
  let bestD = best && !isCloaked(best) ? world.arena.distance(from, best) : Infinity;
  for (const d of world.drones) {
    if (!d.alive || d.type !== 'decoy' || d.owner.side === owner.side || isNew(world, d)) continue; // (one launched in these very turns, the ship that comes first would not see, and the next would)
    const dd = world.arena.distance(from, d) * DECOY_LOUDNESS;
    if (dd < bestD) {
      bestD = dd;
      best = d;
    }
  }
  // (A platform is no lure: it is not what the fight is about.)
  for (const t of world.transports) {
    const d = world.arena.distance(from, t);
    if (t.alive && t.side !== owner.side && d < bestD) {
      bestD = d;
      best = t;
    }
  }
  return best;
}

/**
 * The enemy that something which steers itself (a homing shot, a mine that chases, a drone) goes for: as `lureOf`, but never a
 * ship that has a decoy out, however far off that is. (The choice is among the decoys and the ships without one, so that another
 * enemy close by still counts, and nothing turns back and forth between two ships whose decoys are elsewhere.)
 * `shipsOnly` is for what does nothing to the transports of a convoy.
 */
export function quarryOf(world: World, owner: Ship, from: Point, shipsOnly = false): Target | null {
  const decoys = world.drones.filter(
    (d) => d.alive && d.type === 'decoy' && d.owner.side !== owner.side && !isNew(world, d),
  );
  if (!decoys.length) return shipsOnly ? world.enemyOf(owner, from) : lureOf(world, owner, from);
  let best: Target = decoys[0],
    bestD = Infinity;
  const consider = (t: Target, distance: number) => {
    if (distance < bestD) {
      bestD = distance;
      best = t;
    }
  };
  for (const d of decoys) consider(d, world.arena.distance(from, d) * DECOY_LOUDNESS);
  for (const s of world.ships) {
    if (s.alive && s.side !== owner.side && !isCloaked(s) && !decoys.some((d) => d.owner === s))
      consider(s, world.arena.distance(from, s));
  }
  if (!shipsOnly)
    for (const t of world.transports) if (t.alive && t.side !== owner.side) consider(t, world.arena.distance(from, t));
  return best;
}

/** What quarryOf finds, unless that is cloaked. */
export function visibleQuarry(world: World, owner: Ship, from: Point, shipsOnly = false): Target | null {
  const quarry = quarryOf(world, owner, from, shipsOnly);
  return quarry && !isCloaked(quarry) ? quarry : null;
}

/** Can a decoy draw this drone off? Not one that has latched on already, is on its way home, or is a decoy itself. */
export function chasesDecoys(d: Drone): boolean {
  return !d.returning && !d.attached && d.type !== 'decoy';
}

/** One step in the life of a drone. */
export function advanceDrone(world: World, d: Drone): void {
  const dt = world.dt;
  if (d.type !== 'leech' || !d.attached) d.life -= dt; // (a leech stays on until it has had its fill)
  if (!d.owner.alive) {
    killDrone(world, d, false);
    return;
  }
  if (d.life <= 0) {
    // Crewed drones fly home when their time is up; the rest just expire.
    if (!d.ab.crewFromShip) {
      killDrone(world, d, false, LATCHING.has(d.type) && !d.attached && !d.returning);
      return;
    }
    if (d.attached) goHome(world, d, d.attached);
    d.returning = true;
  }
  if (d.returning) {
    flyHome(world, d);
    return;
  }
  if (d.type === 'decoy') {
    // A decoy just coasts, falling like a ship would, for enemy seekers to chase.
    world.integrate(d, true);
    return;
  }
  if (d.attached && (d.type === 'boarder' || d.type === 'leech')) {
    if (d.type === 'boarder') board(world, d, d.attached);
    else if (!d.attached.alive) killDrone(world, d, false);
    else ride(world, d, d.attached);
    return;
  }
  fly(world, d);
}

/** How far in from where it touched the hull a drone latches on, as a share of the way out from the middle of what it touched. */
const LATCHED_AT = 0.8;
/** Where on the hull something that touches it here holds on, in the ship's own frame: a little way in towards the middle of the ship, or of the part of a flagship that it touched. */
function holdOn(world: World, d: Point & { r: number }, s: Ship): [number, number] {
  const { arena } = world,
    on = touchedPart(world, d, s);
  return rotated(
    arena.dx(s, on) + arena.dx(on, d) * LATCHED_AT,
    arena.dy(s, on) + arena.dy(on, d) * LATCHED_AT,
    s.angle,
    -1,
  );
}

/** The part of a flagship that this touches, the one whose middle it is furthest into for its size; the ship itself if it touches none. */
function touchedPart(world: World, d: Point & { r: number }, s: Ship): Ship | Part {
  const { arena } = world,
    touched = s.flagship ? partsOf(world, s).filter((p) => arena.touching(d, p)) : [];
  return touched.reduce<Ship | Part>(
    (best, p) => (best === s || arena.distance(d, p) / p.r < arena.distance(d, best) / best.r ? p : best),
    s,
  );
}

/** Latch on to the hull here. */
export function latchTo(world: World, d: Drone, s: Ship): void {
  [d.offX, d.offY] = holdOn(world, d, s);
}

/** A limpet's work is done as it touches a hull: it becomes a part of that ship, whatever happens to the one that sent it, until a flare or a jet burns it off or a rock hits it. A shield, or a hull that is full of them, throws it off. */
export function clampOn(world: World, d: Drone, s: Ship): void {
  const does = d.ab.limpet,
    on = s.limpets ?? [];
  if (!does || isGuarded(s) || on.length >= does.most) {
    killDrone(world, d, false);
    return;
  }
  const [x, y] = holdOn(world, d, s);
  s.limpets = [
    ...on,
    { id: d.id, does, x, y, r: d.r, player: d.owner.player, hull: (d.launcher ?? d.owner).cfg.model.color },
  ];
  d.alive = false;
  world.emit({ type: 'impact', id: s.id, x: d.x, y: d.y, color: d.color });
}

/** Where a place in the ship's own frame is in the arena. */
function placeOnHull(world: World, s: Ship, ownX: number, ownY: number): Point {
  const [x, y] = rotated(ownX, ownY, s.angle);
  return world.arena.pointFrom(s, angleOf(x, y), hypot(x, y));
}

/** Where a limpet on this hull is in the arena. */
export const limpetPlace = (world: World, s: Ship, l: Limpet): Point & { r: number } => ({
  ...placeOnHull(world, s, l.x, l.y),
  r: l.r,
});

/** At the end of a step: what sat on the parts that flagships have lost in it holds on to what is left of them. (Once all are gone, so that it doesn't matter which went first.) */
export function regrip(world: World): void {
  for (const s of world.ships) if (s.alive && world.parts.some((p) => !p.alive && p.owner === s)) regripOn(world, s);
}

/** Whatever touches nothing of this flagship's hull holds on to the edge of the part, or the middle, that is nearest to it. */
function regripOn(world: World, s: Ship): void {
  const { arena } = world;
  const moved = (x: number, y: number, r: number): [number, number] | null => {
    const at = { ...placeOnHull(world, s, x, y), r };
    if (touchesHull(world, at, s)) return null;
    const near = nearestPart(world, at, s);
    return holdOn(world, { ...arena.pointFrom(near, arena.bearing(near, at), near.r), r }, s);
  };
  for (const d of world.drones)
    if (d.alive && d.attached === s) [d.offX, d.offY] = moved(d.offX!, d.offY!, d.r) ?? [d.offX, d.offY];
  if (s.limpets)
    s.limpets = s.limpets.map((l) => {
      const to = moved(l.x, l.y, l.r);
      return to ? { ...l, x: to[0], y: to[1] } : l;
    });
}

/** The part of a flagship, or its middle, whose edge is nearest to here. */
function nearestPart(world: World, at: Point, s: Ship): Ship | Part {
  const { arena } = world;
  return partsOf(world, s).reduce<Ship | Part>(
    (best, p) => (arena.distance(at, p) - p.r < arena.distance(at, best) - best.r ? p : best),
    s,
  );
}

/** Destroy the limpets on this hull that are caught in something, and say whether there were any. The others stay on. */
export function dropLimpets(world: World, s: Ship, caught: (b: Point & { r: number }) => boolean): boolean {
  if (!s.limpets) return false;
  const on = s.limpets.length;
  const left = s.limpets.filter((l) => {
    const at = limpetPlace(world, s, l);
    if (!caught(at)) return true;
    blowUpLimpet(world, l, at);
    return false;
  });
  if (left.length) s.limpets = left;
  else s.limpets = undefined;
  return left.length < on;
}

function blowUpLimpet(world: World, l: Limpet, at: Point): void {
  world.emit({
    type: 'explosion',
    id: l.id,
    x: at.x,
    y: at.y,
    size: LOST_LIMPET_SIZE,
    color: l.hull,
    debris: true,
    what: 'drone',
  });
}

/** Turned by an angle, or back by it (`way` -1). */
const rotated = (x: number, y: number, angle: Radians, way = 1): [number, number] => {
  const c = cos(angle),
    n = sin(angle) * way;
  return [x * c - y * n, x * n + y * c];
};

/** Where it is on the hull, from the ship's middle. It goes round with the ship as that turns. */
const placeOn = (d: Drone, t: Ship): [number, number] => rotated(d.offX!, d.offY!, t.angle);

/** Stay where it latched on to the hull, nose to it, moving and turning with the ship. */
function ride(world: World, d: Drone, t: Ship): void {
  const [x, y] = placeOn(d, t);
  world.arena.place(d, t.x + x, t.y + y);
  d.vx = t.vx;
  d.vy = t.vy;
  d.angle = angleOf(-x, -y);
}

/** A latched boarder fights through the enemy's decks, then goes home with whoever is left (at once, if the ship blows up), and with those it took captive. */
function board(world: World, d: Drone, t: Ship): void {
  if (!t.alive) {
    goHome(world, d, t);
    return;
  }
  ride(world, d, t);
  killCrew(world, d, t);
  d.drain -= world.dt;
  if (d.drain <= 0) goHome(world, d, t);
}

/** The boarders kill the crew a whole one at a time, and take them captive if that is what they came for. */
function killCrew(world: World, d: Drone, t: Ship): void {
  d.acc += d.ab.crewPerSecond * world.dt;
  const whole = Math.floor(d.acc);
  if (whole > 0) {
    const before = t.crew;
    d.acc -= whole;
    damageShip(world, t, whole, d.x, d.y, null, undefined, true, d.owner);
    if (d.ab.captives && t.crew < before) d.captives = (d.captives ?? 0) + before - t.crew;
  }
}

function goHome(world: World, d: Drone, t: Ship): void {
  letGo(world, d, t);
  d.returning = true;
}

/** Come off the hull it latched on to, and push clear so it isn't still touching it. */
function letGo(world: World, d: Drone, t: Ship): void {
  d.attached = null;
  const [x, y] = placeOn(d, t);
  let away = angleOf(x, y);
  world.arena.placeFrom(d, t, away, clearOfHull(world, d, t, away));
  // With the central body or a singularity nearer than the drone's turning circle is wide, off the side away from it instead.
  const circle = (2 * d.ab.speed) / Math.max(1e-6, toRadians(d.ab.turnRate)),
    near = nearestFirst(world, d).filter((b) => world.arena.touching(d, b, circle));
  if (near.length) {
    away = wayOffBodies(world, d, t, near);
    world.arena.placeFrom(d, t, away, clearOfHull(world, d, t, away));
  }
  setCourse(d, away, d.ab.speed);
}

/** How far from the ship's middle a drone is clear of the hull, this way. (A flagship's parts stick out further than its middle does.) */
function clearOfHull(world: World, d: Drone, t: Ship, way: Radians): number {
  let off = t.r + d.r + 6;
  while (t.flagship && touchesHull(world, { ...world.arena.pointFrom(t, way, off), r: d.r }, t)) off += d.r;
  return off;
}

/** Which way off the hull leaves a drone the most room from the bodies `near` it. */
function wayOffBodies(world: World, d: Drone, t: Ship, near: SolidBody[]): Radians {
  // (Between two of them, off whichever side has the most room: straight away from one can be straight into the other. Where that is about the same, on the side nearer home.)
  const ways = near.map((b) => world.arena.bearing(b, t));
  if (near.length > 1) ways.push(turned(ways[0], QUARTER_TURN), turned(ways[0], times(QUARTER_TURN, -1)));
  const home = world.arena.bearing(t, d.owner),
    fromHome = (way: Radians) => Math.abs(normAngle(way - home));
  const room = (way: Radians) => {
    const at = world.arena.pointFrom(t, way, clearOfHull(world, d, t, way));
    return Math.min(...near.map((b) => world.arena.distance(at, b) - b.r));
  };
  return ways
    .sort((a, b) => fromHome(a) - fromHome(b))
    .reduce((best, way) => (room(way) > room(best) + d.r ? way : best));
}

/**
 * Latched leeches drain the enemy's energy until each has had all it came for, however long that takes on an empty battery.
 * Those on one hull share what there is, so that it doesn't matter which of them is first in the list.
 */
export function leechesDrain(world: World): void {
  for (const t of world.ships) {
    const on = world.drones.filter((d) => d.alive && d.type === 'leech' && d.attached === t);
    if (!on.length) continue;
    const wants = (d: Drone) => Math.min(d.drain, d.ab.drainPerSecond * world.dt),
      all = on.reduce((sum, d) => sum + wants(d), 0);
    const share = all > t.energy ? t.energy / all : 1;
    for (const d of on) {
      d.drain -= wants(d) * share;
      if (d.drain <= 0) killDrone(world, d, false);
    }
    t.energy = Math.max(0, t.energy - all);
  }
}

/** Free flight: steer for the target (a fighter circles it and shoots), at the drone's own speed. */
function fly(world: World, d: Drone): void {
  const dt = world.dt;
  if (d.type === 'fighter' && d.owner.recalled) {
    guard(world, d);
    return;
  }
  const target = visibleQuarry(world, d.owner, d, LATCHING.has(d.type) && d.type !== 'swarmer');
  let heading = courseOf(d);
  if (target) {
    let tx = world.arena.dx(d, target),
      ty = world.arena.dy(d, target);
    if (d.type === 'fighter') [tx, ty] = circling(d, target, tx, ty);
    heading = turnToward(heading, angleOf(tx, ty), turnIn(d.ab.turnRate, dt));

    if (d.type === 'fighter') {
      d.fireCd -= dt;
      shootAt(world, d, target);
    }
  }
  setCourse(d, heading, d.ab.speed);
  d.angle = heading;
  world.integrate(d, false);
}

/** Which way a fighter flies round what is (tx, ty) away: it circles it at a short distance rather than ramming it. */
function circling(d: Drone, round: Target, tx: number, ty: number): [number, number] {
  return hypot(tx, ty) < (110 + round.r) * 1.5 ? [-ty * d.orbitWay, tx * d.orbitWay] : [tx, ty];
}

/** Fire a fighter's bolt at a target in range, if its gun is ready. `lead`: ahead of the target, to where it will be. */
function shootAt(world: World, d: Drone, target: Target | Projectile, lead = false): void {
  const ax = world.arena.dx(d, target),
    ay = world.arena.dy(d, target);
  const pace = paceOf(world, target),
    vx = target.vx * pace,
    vy = target.vy * pace;
  const angle = lead
    ? aimAgainstDrift(ax, ay, d.vx - vx, d.vy - vy, FIGHTER_BOLT_SPEED)
    : aimAgainstDrift(ax, ay, d.vx, d.vy, FIGHTER_BOLT_SPEED);
  if (d.fireCd > 0 || !boltReaches(d, { r: target.r, vx, vy }, ax, ay, angle)) return;
  d.fireCd = d.ab.fireCooldown;
  fireBolt(world, d, angle);
}

function fireBolt(world: World, d: Drone, angle: Radians): void {
  spawnProjectile(world, d.owner, {
    x: d.x,
    y: d.y,
    angle,
    speed: FIGHTER_BOLT_SPEED,
    vx: d.vx,
    vy: d.vy,
    ab: {
      damage: d.ab.damage,
      radius: 2.5,
      lifetime: FIGHTER_BOLT_LIFETIME,
      color: d.ab.color,
      look: 'bolt',
      gravity: false,
      mass: 0,
    },
    noFriendly: true,
  });
}

/** The way to turn, away from the central body or a singularity, if this is the last moment at which that keeps the drone clear of it. Null if there is no hurry yet. */
function clearOfBody(world: World, d: Drone, speed: number): Radians | null {
  const { arena } = world,
    course = courseOf(d),
    circle = speed / Math.max(1e-6, toRadians(d.ab.turnRate));
  for (const body of nearestFirst(world, d)) {
    const bx = arena.dx(d, body),
      by = arena.dy(d, body);
    // The circle that it flies as it turns away as hard as it can: does that pass the body?
    const away = cos(course) * by - sin(course) * bx > 0 ? -1 : 1;
    const cx = -sin(course) * circle * away,
      cy = cos(course) * circle * away;
    if (hypot(bx - cx, by - cy) <= circle + body.r + d.r + TURN_AWAY_ROOM)
      return turned(course, times(turnIn(d.ab.turnRate, world.dt), away));
  }
  return null;
}

/** A fighter called back circles its mothership, and shoots at what comes near: missiles and drones before ships. */
function guard(world: World, d: Drone): void {
  const { arena } = world,
    home = d.owner;
  d.fireCd -= world.dt;
  const [tx, ty] = circling(d, home, arena.dx(d, home), arena.dy(d, home));
  // (Fast enough to keep up with its mothership.)
  const speed = Math.max(d.ab.speed, speedOf(home) * HOME_SPEED),
    turn = turnIn(d.ab.turnRate, world.dt);
  const heading = clearOfBody(world, d, speed) ?? turnToward(courseOf(d), roundBodies(world, d, tx, ty), turn);
  const threat = nearestThreat(world, d) ?? quarryOf(world, home, d);
  if (threat && !isCloaked(threat)) shootAt(world, d, threat, true);
  setCourse(d, heading, speed);
  d.angle = heading;
  world.integrate(d, false);
}

/** The enemy missile or drone nearest to this fighter, of those that it can shoot down and that are up to something. */
function nearestThreat(world: World, d: Drone): Target | Projectile | null {
  let best: Target | Projectile | null = null,
    bestD = FIGHTER_RANGE;
  const consider = (t: Drone | Projectile) => {
    const distance = world.arena.distance(d, t);
    if (t.owner.side !== d.owner.side && distance < bestD) {
      bestD = distance;
      best = t;
    }
  };
  for (const p of world.projectiles) if (isLoose(p) && (p.shootable || p.stoppedByShots)) consider(p);
  for (const e of world.drones) if (isExposed(e) && !e.returning && e.type !== 'decoy') consider(e);
  return best;
}

/** Is the target, (ax, ay) away, in range of a bolt fired at `angle`, and not drawing away too fast for it to get there in its lifetime? */
function boltReaches(
  d: Drone,
  target: Pick<Target, 'r' | 'vx' | 'vy'>,
  ax: number,
  ay: number,
  angle: Radians,
): boolean {
  const distance = hypot(ax, ay);
  if (distance >= FIGHTER_RANGE) return false;
  const vx = d.vx + cos(angle) * FIGHTER_BOLT_SPEED - target.vx,
    vy = d.vy + sin(angle) * FIGHTER_BOLT_SPEED - target.vy;
  return distance - target.r <= speedToward(vx, vy, ax, ay, Math.max(distance, 1)) * FIGHTER_BOLT_LIFETIME;
}

/** The central body and the singularities, the nearest first. */
const nearestFirst = (world: World, d: Drone): SolidBody[] =>
  world.solidBodies().sort((a, b) => world.arena.distance(d, a) - a.r - world.arena.distance(d, b) + b.r);

/** Which way to fly to something (tx, ty) away: straight there, or past the edge of the central body or a singularity if that is in between. */
function roundBodies(world: World, d: Drone, tx: number, ty: number): Radians {
  const straight = angleOf(tx, ty),
    bodies = nearestFirst(world, d).map((body) => edgesOf(world, d, tx, ty, body));
  const first = bodies.find((b) => b.between);
  if (!first) return straight;
  // Past the side of the first in the way that the way there passes, unless another is there: then past the edge nearest to it that is clear of them all.
  const off = (way: Radians, from: Radians) => Math.abs(normAngle(way - from));
  const clear = (way: Radians) => bodies.every((b) => b.beyond || off(way, b.middle) >= b.aside - 1e-6);
  const ways = [
    first.past,
    ...bodies
      .flatMap((b) => [turned(b.middle, b.aside), turned(b.middle, times(b.aside, -1))])
      .sort((a, b) => off(a, straight) - off(b, straight)),
  ];
  return ways.find(clear) ?? first.past;
}

/** How this body lies to a drone on its way to something (tx, ty) away: whether it is in between or beyond that, which way its middle is, how far aside of that its edge, and the way past the nearer edge. */
function edgesOf(world: World, d: Drone, tx: number, ty: number, body: SolidBody) {
  const bx = world.arena.dx(d, body),
    by = world.arena.dy(d, body);
  const along = clamp((bx * tx + by * ty) / Math.max(1e-6, tx * tx + ty * ty), 0, 1);
  const room = body.r + d.r + ROUND_BODY_ROOM;
  // (At along 0 it is behind us.)
  const between = along > 0 && hypot(bx - tx * along, by - ty * along) < room,
    beyond = hypot(bx, by) - room > hypot(tx, ty);
  // Along the line that just touches a circle of that size round the body, on the side the way there passes.
  const middle = angleOf(bx, by),
    aside = angleOf(Math.sqrt(Math.max(0, bx * bx + by * by - room * room)), room);
  return { between, beyond, middle, aside, past: turned(middle, times(aside, bx * ty - by * tx >= 0 ? 1 : -1)) };
}

/** Head back to the mothership and dock on contact, returning the crew that came off a ship. */
export function flyHome(world: World, d: Drone): void {
  const home = d.owner,
    dt = world.dt;
  const tx = world.arena.dx(d, home),
    ty = world.arena.dy(d, home);
  if (hypot(tx, ty) < d.r + home.r + 4) {
    // Too late for a ship that boarders destroy in the same step, whichever of them were launched first.
    afterTurns(
      world,
      () => {
        if (home.alive) dock(world, d);
      },
      2,
    );
    return;
  }
  // Fast enough to catch a mothership that is running away.
  const speed = Math.max(d.ab.speed, speedOf(home) * HOME_SPEED);
  // (One that was on guard may have been circling close by the central body.)
  const heading =
    (home.recalled ? clearOfBody(world, d, speed) : null) ??
    turnToward(courseOf(d), roundBodies(world, d, tx, ty), turnIn(d.ab.turnRate, dt));
  setCourse(d, heading, speed);
  d.angle = heading;
  world.integrate(d, false);
}

export function dock(world: World, d: Drone): void {
  const s = d.owner;
  const crew = (d.ab.crewFromShip ? Math.max(0, Math.round(d.crew)) : 0) + (d.captives ?? 0);
  s.crew = Math.min(s.crewMax, s.crew + crew);
  d.alive = false;
  world.emit({ type: 'dock', id: s.id, x: d.x, y: d.y, crew, color: d.color });
}

/** The drones that hold on to a ship of their own side, as it has just come over to them (src/sim/turncoat.ts), let go: boarders go home with their crew. */
export function dropFriends(world: World): void {
  for (const d of world.drones) {
    if (!d.alive || !d.attached || d.attached.side !== d.owner.side) continue;
    if (d.ab.crewFromShip) {
      goHome(world, d, d.attached);
      d.returning = true;
    } else killDrone(world, d, false);
  }
}

/** `spent`: its time ran out before it got to do anything. */
export function killDrone(world: World, d: Drone, violent: boolean, spent = false): void {
  d.alive = false;
  if (violent) world.turns?.wrecks.add(d);
  world.emit({
    type: violent ? 'explosion' : 'fizzle',
    id: d.id,
    x: d.x,
    y: d.y,
    size: 20,
    color: d.color,
    debris: true,
    what: 'drone',
    ...(spent && { spent }),
  });
}
