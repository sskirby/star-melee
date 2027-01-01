// Asteroids that are hit, and break up into smaller ones.

import { FULL_TURN, radians } from '../../maths/angles.ts';
import { cos, sin } from '../../maths/trig.ts';
import type { Asteroid } from '../world/entities.ts';
import type { World } from '../world/world.ts';
import { spawnAsteroid } from './supply.ts';

export function damageAsteroid(world: World, a: Asteroid, amount: number): void {
  if (!a.alive) return;
  a.hp -= amount;
  if (a.hp <= 0) destroyAsteroid(world, a, { canSplit: true });
}

export function destroyAsteroid(world: World, a: Asteroid, { canSplit }: { canSplit: boolean }): void {
  a.alive = false;
  world.turns?.destroyed.add(a);
  const pieces: number[] = [];
  world.emit({
    type: 'explosion',
    x: a.x,
    y: a.y,
    size: a.r * 1.5,
    color: '#c8b8a0',
    id: a.id,
    debris: true,
    what: 'asteroid',
    pieces,
    vx: a.vx,
    vy: a.vy,
  });
  const cfg = world.game.asteroids;
  if (canSplit && a.r >= cfg.splitMinRadius && cfg.fragments > 0) breakUp(world, a, pieces);
}

/** An asteroid flies apart into smaller ones, all round, and their ids go into `pieces`. */
function breakUp(world: World, a: Asteroid, pieces: number[]): void {
  const n = world.game.asteroids.fragments;
  const r = a.r * Math.sqrt(1 / n) * 0.9;
  const base = world.rng() * FULL_TURN;
  for (let i = 0; i < n; i++) {
    const th = radians(base + (i * FULL_TURN) / n);
    const kick = 40 + world.rng() * 40;
    const piece = spawnAsteroid(world, {
      r,
      ...world.arena.pointFrom(a, th, r),
      vx: a.vx + cos(th) * kick,
      vy: a.vy + sin(th) * kick,
    });
    if (a.sent) piece.sent = true;
    if (a.bending) piece.bending = true;
    pieces.push(piece.id);
  }
}
