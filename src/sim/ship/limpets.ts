// What clings to a ship's hull (leeches, boarders, limpets), and where it holds on.

import { angleOf } from '../../maths/angles.ts';
import type { Radians } from '../../maths/angles.ts';
import { cos, hypot, sin } from '../../maths/trig.ts';
import type { Point } from '../space/motion.ts';
import type { Drone, Limpet, Part, Ship } from '../world/entities.ts';
import type { World } from '../world/world.ts';
import { partsOf, touchesHull } from './flagship-hull.ts';

/** How big a limpet looks as it is destroyed on a hull: as big as any other drone. */
const LOST_LIMPET_SIZE = 20;

/** How far in from where it touched the hull a drone latches on, as a share of the way out from the middle of what it touched. */
const LATCHED_AT = 0.8;
/** Where on the hull something that touches it here holds on, in the ship's own frame: a little way in towards the middle of the ship, or of the part of a flagship that it touched. */
export function holdOn(world: World, s: Ship, d: Point & { r: number }): [number, number] {
  const { arena } = world,
    on = touchedPart(world, s, d);
  return rotated(
    arena.dx(s, on) + arena.dx(on, d) * LATCHED_AT,
    arena.dy(s, on) + arena.dy(on, d) * LATCHED_AT,
    s.angle,
    -1,
  );
}

/** The part of a flagship that this touches, the one whose middle it is furthest into for its size; the ship itself if it touches none. */
function touchedPart(world: World, s: Ship, d: Point & { r: number }): Ship | Part {
  const { arena } = world,
    touched = s.flagship ? partsOf(world, s).filter((p) => arena.touching(d, p)) : [];
  return touched.reduce<Ship | Part>(
    (best, p) => (best === s || arena.distance(d, p) / p.r < arena.distance(d, best) / best.r ? p : best),
    s,
  );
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
    if (touchesHull(world, s, at)) return null;
    const near = nearestPart(world, s, at);
    return holdOn(world, s, { ...arena.pointFrom(near, arena.bearing(near, at), near.r), r });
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
function nearestPart(world: World, s: Ship, at: Point): Ship | Part {
  const { arena } = world;
  return partsOf(world, s).reduce<Ship | Part>(
    (best, p) => (arena.distance(at, p) - p.r < arena.distance(at, best) - best.r ? p : best),
    s,
  );
}

/** Destroy the limpets on this hull that are caught in something, and say whether there were any. The others stay on. */
export function destroyLimpets(world: World, s: Ship, caught: (b: Point & { r: number }) => boolean): boolean {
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
export const placeOn = (t: Ship, d: Drone): [number, number] => rotated(d.offX!, d.offY!, t.angle);
