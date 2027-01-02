// Leaving a fight (WorldOptions.wayOut): a side calls for a gate, which opens some way off and then stands open for as long as
// the fight goes on. Its ships that reach it are away, with the crew they have. Those that don't may still be lost, or win.
// Once it is called, none of its others come in. Computer pilots fly to it by themselves (src/ai/ai.ts).

import type { WayOutConfig } from '../../config/mission-types.ts';
import { FULL_TURN, radians } from '../../maths/angles.ts';
import type { Radians } from '../../maths/angles.ts';
import { cos, sin } from '../../maths/trig.ts';
import type { Point } from '../space/motion.ts';
import { structures } from '../world/bodies.ts';
import type { Gate, Ship } from '../world/entities.ts';
import type { World } from '../world/world.ts';
import { endAll } from '../ship/hull.ts';
import type { Side } from '../world/sides.ts';

/** How many ways to try from the ship, all round. */
const WAYS = 32;
/** The room it keeps from the edge of an asteroid, and from a mine's trigger. */
const FROM_THINGS = 60;
/** The room there should be between the central body and the straight way to it. */
const PAST_BODY = 120;

/** The gate that this side leaves through, once it is called for. */
export const wayOutOf = (world: Pick<World, 'gates' | 'sides'>, side: Side): Gate | undefined =>
  world.gates.find((g) => g.exit && world.sides[g.player] === side);

/** The first ship of its own that this side has in the fight. (One that came over leaves nobody a way home.) */
const firstOf = (world: World, side: Side): Ship | undefined =>
  world.ships.find((s) => s.alive && s.side === side && !world.seats[s.player].turncoat);

/** Can this side call for a way out now? Once in a fight, while it has a ship there and nothing is decided. */
export const canLeave = (world: World, side: Side): boolean =>
  !!world.wayOut && world.leaving === null && world.endTimer === null && !!firstOf(world, side);

/** This side calls for a way out. Returns whether it could. */
export function callWayOut(world: World, side: Side): boolean {
  if (!canLeave(world, side)) return false;
  const first = firstOf(world, side)!,
    { radius, openSeconds } = world.wayOut!;
  world.leaving = side;
  world.add(world.gates, {
    id: world.nextId++,
    kind: 'gate',
    exit: true,
    player: first.player,
    ...placeFor(world, first, world.wayOut!),
    r: radius,
    t: openSeconds,
    open: openSeconds,
  });
  return true;
}

/** Somewhere that far from the ship: clear, with nothing big in the way there, and then as far from the enemies as can be. */
function placeFor(world: World, from: Ship, { away, radius }: WayOutConfig): Point {
  const { arena, centralBody: body } = world,
    enemies = world.ships.filter((s) => s.alive && s.side !== from.side);
  const least = pastTheMines(world, away, radius);
  const rate = (way: Radians) => {
    const at = arena.pointFrom(from, way, away),
      passes = arena.distanceToSegment(body, from, cos(way) * away, sin(way) * away) > body.r + PAST_BODY;
    const roomy = hasRoom(world, at, radius, least);
    const alone = Math.min(arena.width, ...enemies.map((s) => arena.distance(s, at)));
    // (`away` can go round the back of a small arena, and come out near the ship again.)
    return {
      at,
      worth: alone + 2 * arena.distance(from, at) + (roomy ? 2 * arena.width : 0) + (passes ? arena.width : 0),
    };
  };
  return Array.from({ length: WAYS }, (_, i) => rate(radians((i / WAYS) * FULL_TURN))).reduce((best, one) =>
    one.worth > best.worth ? one : best,
  ).at;
}

/** How far from the central body's middle a way out has to be at least. */
function pastTheMines(world: World, away: number, radius: number): number {
  const { arena, centralBody: body } = world;
  // (Mines circle the central body: outside of their belt, none of them ever comes by.)
  const belt = world.mines.map((m) => arena.distance(body, m) + m.spec.trigger + FROM_THINGS);
  return Math.max(body.r + away / 4, ...belt) + radius;
}

/** Is there room for a way out here: far enough from the central body, and clear of asteroids, structures and the gates that wrecks are towed to? */
function hasRoom(world: World, at: Point, radius: number, least: number): boolean {
  const { arena } = world;
  return (
    arena.distance(at, world.centralBody) > least &&
    [...world.asteroids, ...structures(world)].every((a) => arena.distance(at, a) > a.r + radius + FROM_THINGS) &&
    // (two gates in one place are hard to tell apart)
    world.gates.every((g) => !g.goal || arena.distance(at, g) > g.r + radius + FROM_THINGS)
  );
}

/** Ships that reach their way out while it is open are away. */
export function leaveByWayOut(world: World): void {
  const gate = world.leaving === null || world.endTimer !== null ? undefined : wayOutOf(world, world.leaving);
  if (!gate || gate.t > 0) return;
  for (const s of world.ships)
    if (s.alive && s.side === world.leaving && world.arena.touching(s, gate)) leave(world, s);
}

function leave(world: World, s: Ship): void {
  takeCrewAlong(world, s);
  s.alive = false;
  endAll(s);
  s.flewOff = true;
  world.emit({ type: 'gate', player: s.player, x: s.x, y: s.y });
}

/** Its people who are out in drones come along: they would be lost with the ship's place in the fight. */
function takeCrewAlong(world: World, s: Ship): void {
  for (const d of world.drones) {
    if (!d.alive || d.owner !== s || !d.ab.crewFromShip) continue;
    s.crew = Math.min(s.crewMax, s.crew + Math.max(0, Math.round(d.crew)));
    d.alive = false;
  }
}

/** How many ships of the side that is leaving are still in the fight. */
export const stillHere = (world: World): number =>
  world.ships.filter((s) => s.alive && s.side === world.leaving).length;
