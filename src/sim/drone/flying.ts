// How drones fly: after something, round something, and clear of solid bodies and hulls.

import { QUARTER_TURN, angleOf, normAngle, times, toRadians, turnIn, turned } from '../../maths/angles.ts';
import type { Radians } from '../../maths/angles.ts';
import { cos, hypot, sin } from '../../maths/trig.ts';
import { clamp } from '../../maths/util.ts';
import { courseOf, setCourse, turnToward } from '../space/motion.ts';
import type { Drone, Ship, SolidBody, Target } from '../world/entities.ts';
import type { World } from '../world/world.ts';
import { touchesHull } from '../ship/flagship-hull.ts';
import { visibleHomingTarget } from '../ship/targets.ts';
import { LATCHING } from './drone.ts';
import { guard, nearestFirst, shootAt } from './fighting.ts';

/** Room that a fighter on guard leaves between itself and a solid body as it turns away from it. */
const TURN_AWAY_ROOM = 12;

/** Room a drone leaves between itself and a solid body when it flies round it on its way home: little enough to touch a ship right beside the body as it passes. */
const ROUND_SOLID_BODY_ROOM = 25;

/** How far from the ship's middle a drone is clear of the hull, this way. (A flagship's parts stick out further than its middle does.) */
export function clearOfHull(world: World, d: Drone, t: Ship, way: Radians): number {
  let off = t.r + d.r + 6;
  while (t.flagship && touchesHull(world, t, { ...world.arena.pointFrom(t, way, off), r: d.r })) off += d.r;
  return off;
}

/** Which way off the hull leaves a drone the most room from the bodies `near` it. */
export function wayOffSolidBodies(world: World, d: Drone, t: Ship, near: SolidBody[]): Radians {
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

/** Free flight: steer for the target (a fighter circles it and shoots), at the drone's own speed. */
export function fly(world: World, d: Drone): void {
  const dt = world.dt;
  if (d.type === 'fighter' && d.owner.recalled) {
    guard(world, d);
    return;
  }
  const target = visibleHomingTarget(world, d.owner, d, LATCHING.has(d.type) && d.type !== 'swarmer');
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
  world.integrate(d, { gravity: false });
}

/** Which way a fighter flies round what is (tx, ty) away: it circles it at a short distance rather than ramming it. */
export function circling(d: Drone, round: Target, tx: number, ty: number): [number, number] {
  return hypot(tx, ty) < (110 + round.r) * 1.5 ? [-ty * d.orbitWay, tx * d.orbitWay] : [tx, ty];
}

/** The way to turn, away from the central body or a singularity, if this is the last moment at which that keeps the drone clear of it. Null if there is no hurry yet. */
export function turnAwayFromSolidBody(world: World, d: Drone, speed: number): Radians | null {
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

/** Which way to fly to something (tx, ty) away: straight there, or past the edge of the central body or a singularity if that is in between. */
export function roundSolidBodies(world: World, d: Drone, tx: number, ty: number): Radians {
  const straight = angleOf(tx, ty),
    bodies = nearestFirst(world, d).map((body) => edgesOf(world, d, body, tx, ty));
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
function edgesOf(world: World, d: Drone, body: SolidBody, tx: number, ty: number) {
  const bx = world.arena.dx(d, body),
    by = world.arena.dy(d, body);
  const along = clamp((bx * tx + by * ty) / Math.max(1e-6, tx * tx + ty * ty), 0, 1);
  const room = body.r + d.r + ROUND_SOLID_BODY_ROOM;
  // (At along 0 it is behind us.)
  const between = along > 0 && hypot(bx - tx * along, by - ty * along) < room,
    beyond = hypot(bx, by) - room > hypot(tx, ty);
  // Along the line that just touches a circle of that size round the body, on the side the way there passes.
  const middle = angleOf(bx, by),
    aside = angleOf(Math.sqrt(Math.max(0, bx * bx + by * by - room * room)), room);
  return { between, beyond, middle, aside, past: turned(middle, times(aside, bx * ty - by * tx >= 0 ? 1 : -1)) };
}
