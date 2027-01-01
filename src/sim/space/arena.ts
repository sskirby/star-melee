// The arena: a rectangle whose edges join up, so leaving one side brings you in
// at the opposite one (a torus). Everything about that wraparound lives here:
// the short way from one point to another, how far apart two things are, and
// folding a position back inside after a move. The simulation, the AI, the
// renderer and the sound all ask the same Arena, so none of them does the
// wrap sums itself.
//
// Positions run from -width/2 to width/2 and -height/2 to height/2, with the
// central body at the origin.

import { angleOf } from '../../maths/angles.ts';
import type { Radians } from '../../maths/angles.ts';
import { cos, hypot, sin } from '../../maths/trig.ts';
import { clamp } from '../../maths/util.ts';
import type { Point } from './motion.ts';

/** Anything round: a point with a radius. */
interface Round extends Point {
  r: number;
}

export class Arena {
  readonly width: number;
  readonly height: number;

  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
  }

  /** How far it is from a to b along x, the short way round (negative when b is to the left). */
  dx(a: Point, b: Point): number {
    return short(b.x - a.x, this.width);
  }

  /** How far it is from a to b along y, the short way round. */
  dy(a: Point, b: Point): number {
    return short(b.y - a.y, this.height);
  }

  /** How far apart two points are, the short way round. */
  distance(a: Point, b: Point): number {
    return hypot(this.dx(a, b), this.dy(a, b));
  }

  /** How far apart two points can be at most. */
  get farthest(): number {
    return hypot(this.width, this.height) / 2;
  }

  /** The direction from a to b, the short way round. */
  bearing(a: Point, b: Point): Radians {
    return angleOf(this.dx(a, b), this.dy(a, b));
  }

  /** Whether two round things overlap, or come within `slack` of it. */
  touching(a: Round, b: Round, slack = 0): boolean {
    const reach = a.r + b.r + slack,
      dx = short(b.x - a.x, this.width);
    if (dx >= reach || dx <= -reach) return false; // (most things are far apart: the rest of the sum can't bring them nearer)
    const dy = short(b.y - a.y, this.height);
    return dy < reach && dy > -reach && hypot(dx, dy) < reach;
  }

  /** How far `p` is from the nearest point of the line from `start` to `start + (lx, ly)`. */
  distanceToSegment(p: Point, start: Point, lx: number, ly: number): number {
    const rx = this.dx(start, p),
      ry = this.dy(start, p);
    const lengthSquared = lx * lx + ly * ly || 1;
    const k = clamp((rx * lx + ry * ly) / lengthSquared, 0, 1); // how far along the line the nearest point is
    return hypot(rx - lx * k, ry - ly * k);
  }

  /** The point of a line segment (from `start`, along (lx, ly)) that is nearest to a point, on the copy of the arena that the point is on. */
  nearestOnSegment(p: Point, start: Point, lx: number, ly: number): Point {
    const rx = this.dx(start, p),
      ry = this.dy(start, p);
    const k = clamp((rx * lx + ry * ly) / (lx * lx + ly * ly || 1), 0, 1);
    return { x: p.x - (rx - lx * k), y: p.y - (ry - ly * k) };
  }

  /** A difference in x made the short way round: into [-width/2, width/2]. */
  shortX(d: number): number {
    return short(d, this.width);
  }

  /** A difference in y made the short way round. */
  shortY(d: number): number {
    return short(d, this.height);
  }

  /** The ways to several points, each made the way round that has all the points closest together. The first stays as it is. */
  closest(ways: readonly Point[]): Point[] {
    const x = closest(
        ways.map((w) => w.x),
        this.width,
      ),
      y = closest(
        ways.map((w) => w.y),
        this.height,
      );
    return ways.map((_, i) => ({ x: x[i], y: y[i] }));
  }

  /** An x that may have left the arena, brought back in at the opposite edge. */
  wrapX(x: number): number {
    return wrap(x, this.width);
  }

  /** A y that may have left the arena, brought back in at the opposite edge. */
  wrapY(y: number): number {
    return wrap(y, this.height);
  }

  /** Put a point at (x, y), which may be outside the arena. */
  place(p: Point, x: number, y: number): void {
    p.x = this.wrapX(x);
    p.y = this.wrapY(y);
  }

  /** Move a point by (mx, my), coming back in at the opposite edge. */
  shift(p: Point, mx: number, my: number): void {
    p.x = this.wrapX(p.x + mx);
    p.y = this.wrapY(p.y + my);
  }

  /** Put a point `distance` away from `from` in the direction `angle`. `p` may be `from` itself. */
  placeFrom(p: Point, from: Point, angle: Radians, distance: number): void {
    const x = this.wrapX(from.x + cos(angle) * distance);
    p.y = this.wrapY(from.y + sin(angle) * distance);
    p.x = x;
  }

  /** Whether a move from `from` to `to` went over an edge (and so came back in at the opposite one). */
  crossedEdge(from: Point, to: Point): boolean {
    return Math.abs(to.x - from.x) > this.width / 2 || Math.abs(to.y - from.y) > this.height / 2;
  }

  /** The point a share `u` of the way across the arena and `v` of the way up (each 0 to 1). */
  pointAt(u: number, v: number): Point {
    return { x: (u - 0.5) * this.width, y: (v - 0.5) * this.height };
  }

  /**
   * A point just inside the edge that something moving at (vx, vy) comes in
   * through. `pick` (0 to 1) chooses a side or the top or bottom, in proportion
   * to how much of the traffic each takes, and `along` (0 to 1) where on it.
   */
  entryPoint(vx: number, vy: number, pick: number, along: number): Point {
    const across = Math.abs(vx) * this.height,
      upDown = Math.abs(vy) * this.width;
    const inset = 1;
    if (pick * (across + upDown) < across) {
      return { x: vx > 0 ? -this.width / 2 + inset : this.width / 2 - inset, y: (along - 0.5) * this.height };
    }
    return { x: (along - 0.5) * this.width, y: vy > 0 ? -this.height / 2 + inset : this.height / 2 - inset };
  }

  /** How far it is from `from` (inside the arena) to the arena's edge in the direction `angle`. */
  toEdge(from: Point, angle: Radians): number {
    return Math.min(toEdgeAlong(from.x, this.width / 2, cos(angle)), toEdgeAlong(from.y, this.height / 2, sin(angle)));
  }

  /** The point `distance` away from `from` in the direction `angle` (behind it when negative). */
  pointFrom(from: Point, angle: Radians, distance: number): Point {
    return { x: this.wrapX(from.x + cos(angle) * distance), y: this.wrapY(from.y + sin(angle) * distance) };
  }
}

/**
 * The same places on a line that wraps round every `size`, each on the lap that has them closest together: the short way from
 * the first one to each can go left to one and right to another, when all of them are nearer to one another round the back.
 */
function closest(places: number[], size: number): number[] {
  const inOrder = [...places].sort((p, q) => p - q);
  // (the gap round the back: a tie leaves them as they are)
  let gap = inOrder[0] + size - inOrder.at(-1)!,
    start = inOrder[0];
  for (let i = 1; i < inOrder.length; i++) {
    if (inOrder[i] - inOrder[i - 1] > gap) {
      gap = inOrder[i] - inOrder[i - 1];
      start = inOrder[i];
    }
  }
  // The box starts after the widest gap. The first place stays where it is.
  const back = places[0] < start ? size : 0;
  return places.map((p) => (p < start ? p + size : p) - back);
}

/** A difference made the short way round. (Nearly always it is that already, and then there is nothing to divide or round.) */
function short(d: number, size: number): number {
  const half = size / 2;
  return d < half && d > -half ? d + 0 /* (-0 becomes 0, as it does in the sum) */ : d - size * Math.round(d / size);
}

/** Wrap a coordinate into [-size/2, size/2). */
function wrap(c: number, size: number): number {
  const half = size / 2,
    from = c + half,
    on = from + size;
  // Nearly always it is inside already. (There and back by the size, as the full sum goes too, so that both round alike.)
  if (from >= 0 && on < size + size) return on - size - half;
  return (((from % size) + size) % size) - half;
}

/** How long the way is from `at` on one axis to the arena's edge across it, `half` from the middle. `share`: how much of each step goes along that axis, -1 to 1. */
function toEdgeAlong(at: number, half: number, share: number): number {
  if (share === 0) return Infinity;
  return ((share > 0 ? half : -half) - at) / share;
}
