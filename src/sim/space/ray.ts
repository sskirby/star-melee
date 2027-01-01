// A straight line out from a point: what a beam or a diving ship travels
// along. It answers the questions those need about anything near the line:
// how far down the line it is, how far off to the side, and where the line
// first touches it. Distances to things are taken the short way round the
// arena, so a ray fired across an edge still finds its target.

import type { Radians } from '../../maths/angles.ts';
import { cos, sin } from '../../maths/trig.ts';
import type { Arena } from './arena.ts';
import type { Point } from './motion.ts';

export class Ray {
  readonly arena: Arena;
  /** Where the ray starts. */
  readonly x: number;
  readonly y: number;
  /** Which way it goes: one unit long. */
  readonly dirX: number;
  readonly dirY: number;

  constructor(arena: Arena, x: number, y: number, angle: Radians) {
    this.arena = arena;
    this.x = x;
    this.y = y;
    this.dirX = cos(angle);
    this.dirY = sin(angle);
  }

  /** How far down the ray `p` sits: negative when it is behind the start. */
  along(p: Point): number {
    return this.arena.dx(this, p) * this.dirX + this.arena.dy(this, p) * this.dirY;
  }

  /** How far `p` is off to the side of the ray's line. */
  aside(p: Point): number {
    return Math.abs(this.arena.dx(this, p) * this.dirY - this.arena.dy(this, p) * this.dirX);
  }

  /** The point `distance` down the ray. */
  pointAt(distance: number): Point {
    return { x: this.x + this.dirX * distance, y: this.y + this.dirY * distance };
  }

  /**
   * How far down the ray it first touches a circle of `radius` around `p`, for
   * a ray `length` long: 0 when it starts inside the circle, null when it
   * misses. A circle just past the far end, or just behind the start, still
   * counts if it reaches over the line's end, and only then.
   */
  entry(p: Point, radius: number, length: number): number | null {
    const along = this.along(p);
    if (along < -radius || along > length + radius) return null;
    const aside = this.aside(p);
    if (aside > radius) return null;
    // The stretch of the line inside the circle runs `half` either side of `along`.
    const half = Math.sqrt(radius * radius - aside * aside);
    if (along - half > length || along + half < 0) return null; // off a corner: near the end, but not touching it
    return Math.max(0, along - half);
  }
}
