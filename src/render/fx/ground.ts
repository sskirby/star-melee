// The central body as sparks, smoke and wreckage meet it. They are for the eye
// only, so the simulation knows nothing of them, but they bounce off a planet
// (or a star, or a black hole) as ships do rather than fly through it.

import type { Arena } from '../../sim/space/arena.ts';
import type { Point } from '../../sim/space/motion.ts';

/** How much of its speed toward the surface a piece keeps when it bounces. */
const BOUNCE = 0.35;

export class Ground {
  arena: Arena;
  at: Point;
  /** The body's radius: 0 while there is none, and nothing to bounce off. */
  r = 0;

  constructor(arena: Arena, at: Point) {
    this.arena = arena;
    this.at = at;
  }

  /** Something `reach` in radius has moved to `p`, going at `going`: if that is inside the body, put it back on the surface and turn it away. */
  keepOut(p: Point, going: { vx: number; vy: number }, reach = 0): void {
    if (!this.r) return;
    const dx = this.arena.dx(this.at, p),
      dy = this.arena.dy(this.at, p),
      min = this.r + reach;
    const d2 = dx * dx + dy * dy;
    if (d2 >= min * min || !d2) return;
    const d = Math.sqrt(d2),
      nx = dx / d,
      ny = dy / d;
    p.x += nx * (min - d);
    p.y += ny * (min - d);
    const out = going.vx * nx + going.vy * ny;
    if (out >= 0) return;
    going.vx -= nx * out * (1 + BOUNCE);
    going.vy -= ny * out * (1 + BOUNCE);
  }
}
