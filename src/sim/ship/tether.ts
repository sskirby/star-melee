// The line between a ship and what it has hooked: a claw's chain, a grapple.

import type { TetherConfig } from '../../config/types.ts';
import { hypot } from '../../maths/trig.ts';
import { inverseMass, kick, moveApart, speedAlong } from '../space/motion.ts';
import type { Body, Ship } from '../world/entities.ts';
import type { World } from '../world/world.ts';

/** A grapple line from `owner` to `target`, reeled in over time. */
export function attachTether(world: World, owner: Ship, target: Ship, cfg: TetherConfig): void {
  if (owner.tether) return; // a second claw can't renew a hold that is still on
  owner.tether = {
    target,
    t: cfg.duration,
    reel: cfg.reelSpeed ?? 0,
    minLength: cfg.minLength ?? 0,
    length: Math.max(cfg.minLength ?? 0, world.arena.distance(owner, target)),
  };
  world.emit({ type: 'tether', id: owner.id, x: target.x, y: target.y });
}

/** The line can't stretch: when taut it stops the two drifting apart and reels them together. */
export function reelTether(world: World, s: Ship): void {
  const T = s.tether!,
    t = T.target;
  T.t -= world.dt;
  if (T.t <= 0 || !s.alive || !t.alive) {
    s.tether = null;
    world.emit({ type: 'snap', id: s.id, x: s.x, y: s.y });
    return;
  }
  T.length = Math.max(T.minLength, T.length - T.reel * world.dt);
  tighten(world, s, t, T.length, T.length > T.minLength ? -T.reel : 0);
}

/** A line of that length between two things: once taut, it pulls them together, and has them part no faster than `want` (closing in, if that is below 0). */
export function tighten(world: World, s: Body, t: Body, length: number, want: number): void {
  const dx = world.arena.dx(s, t),
    dy = world.arena.dy(s, t);
  const d = hypot(dx, dy);
  if (d <= length || d === 0) return;
  const nx = dx / d,
    ny = dy / d;
  const ia = inverseMass(s),
    ib = inverseMass(t),
    tot = ia + ib;
  const over = (d - length) * 0.5; // ease back to length over a few steps
  moveApart(world.arena, s, t, nx * -over, ny * -over, [ia / tot, ib / tot]);
  // Relative speed along the line: positive means drifting apart. Reeling wants them closing.
  const sep = speedAlong(t, s, nx, ny);
  if (sep <= want) return;
  const impulse = (sep - want) / tot;
  kick(s, nx, ny, impulse * ia);
  kick(t, nx, ny, -impulse * ib);
}
