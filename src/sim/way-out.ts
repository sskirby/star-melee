// Leaving a fight (WorldOptions.wayOut): a side calls for a gate, which opens some way off and then stands open for as long as
// the fight goes on. Its ships that reach it are away, with the crew they have. Those that don't may still be lost, or win.
// Once it is called, none of its others come in. Computer pilots fly to it by themselves (src/ai/ai.ts).

import { FULL_TURN, radians, type Radians } from '../maths/angles.ts';
import { cos, sin } from '../maths/trig.ts';
import { endAll } from './damage.ts';
import { structures } from './platforms.ts';
import type { World } from './sim.ts';
import type { Gate, Point, Ship } from './entities.ts';
import type { WayOutConfig } from '../config/types.ts';

/** How many ways to try from the ship, all round. */
const WAYS = 32;
/** The room it keeps from the edge of a rock, and from a mine's trigger. */
const FROM_THINGS = 60;
/** The room there should be between the central body and the straight way to it. */
const PAST_BODY = 120;

/** The gate that this side leaves through, once it is called for. */
export const wayOutOf = (world: Pick<World, 'gates' | 'sides'>, side: number): Gate | undefined =>
  world.gates.find((g) => g.exit && world.sides[g.player] === side);

/** The first ship of its own that this side has in the fight. (One that came over leaves nobody a way home.) */
const firstOf = (world: World, side: number): Ship | undefined =>
  world.ships.find((s) => s.alive && s.side === side && !world.seats[s.player].turncoat);

/** Can this side call for a way out now? Once in a fight, while it has a ship there and nothing is decided. */
export const canLeave = (world: World, side: number): boolean =>
  !!world.wayOut && world.leaving === null && world.endTimer === null && !!firstOf(world, side);

/** This side calls for a way out. Returns whether it could. */
export function callWayOut(world: World, side: number): boolean {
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
    foes = world.ships.filter((s) => s.alive && s.side !== from.side);
  // (Mines circle the central body: outside of their belt, none of them ever comes by.)
  const least =
    Math.max(body.r + away / 4, ...world.mines.map((m) => arena.distance(body, m) + m.spec.trigger + FROM_THINGS)) +
    radius;
  const rate = (way: Radians) => {
    const at = arena.pointFrom(from, way, away),
      passes = arena.distanceToSegment(body, from, cos(way) * away, sin(way) * away) > body.r + PAST_BODY;
    const clear =
      arena.distance(at, body) > least &&
      [...world.asteroids, ...structures(world)].every((a) => arena.distance(at, a) > a.r + radius + FROM_THINGS);
    const apart = world.gates.every((g) => !g.goal || arena.distance(at, g) > g.r + radius + FROM_THINGS); // (two gates in one place are hard to tell apart)
    const alone = Math.min(arena.width, ...foes.map((s) => arena.distance(s, at)));
    // (`away` can go round the back of a small arena, and come out near the ship again.)
    return {
      at,
      worth: alone + 2 * arena.distance(from, at) + (clear && apart ? 2 * arena.width : 0) + (passes ? arena.width : 0),
    };
  };
  return Array.from({ length: WAYS }, (_, i) => rate(radians((i / WAYS) * FULL_TURN))).reduce((best, one) =>
    one.worth > best.worth ? one : best,
  ).at;
}

/** Ships that reach their way out while it is open are away. */
export function updateWayOut(world: World): void {
  const gate = world.leaving === null || world.endTimer !== null ? undefined : wayOutOf(world, world.leaving);
  if (!gate || gate.t > 0) return;
  for (const s of world.ships)
    if (s.alive && s.side === world.leaving && world.arena.touching(s, gate)) leave(world, s);
}

function leave(world: World, s: Ship): void {
  // (Its people who are out in drones come along: they would be lost with the ship's place in the fight.)
  for (const d of world.drones) {
    if (!d.alive || d.owner !== s || !d.ab.crewFromShip) continue;
    s.crew = Math.min(s.crewMax, s.crew + Math.max(0, Math.round(d.crew)));
    d.alive = false;
  }
  s.alive = false;
  endAll(s);
  s.left = true;
  world.emit({ type: 'gate', player: s.player, x: s.x, y: s.y });
}

/** How many ships of the side that is leaving are still in the fight. */
export const stillHere = (world: World): number =>
  world.ships.filter((s) => s.alive && s.side === world.leaving).length;
