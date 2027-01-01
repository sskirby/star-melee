// Arenas with asteroids, for the tests of them.
import assert from 'node:assert/strict';
import { Fight } from '../../../../src/sim/fight.ts';
import type { Asteroid } from '../../../../src/sim/world/entities.ts';
import { courseOf } from '../../../../src/sim/space/motion.ts';
import { newSight, outOfSight } from '../../../../src/sim/world/framing.ts';
import { ships, game, put } from '../arena.ts';
import { normAngle } from '../../../../src/maths/angles.ts';

/** A world with the given asteroid layout and nothing else going on. */
export function field(
  layout: 'belt' | 'shower',
  seed: number,
  { count = [20, 20] as [number, number], respawn = true } = {},
) {
  const w = new Fight(
    { ...game, asteroids: { ...game.asteroids, layout, count, respawn, splitMinRadius: 999 } },
    [ships[0], ships[1]],
    { seed },
  );
  for (const s of w.ships) {
    s.alive = false;
    s.x = 5000;
  }
  return w;
}

/** Both ships back in the field side by side at `at`, as players watching it: the camera frames them, so some of the arena is out of sight. */
const WATCH_SPOT = { x: -1100, y: 500 };

export function watched(w: Fight, at = WATCH_SPOT): Fight {
  w.ships.forEach((s, i) => put(s, at.x + i * 150, at.y, { alive: true }));
  w.sight = newSight(w.arena, w.ships, w.camera); // the cameras start on them, as at a match's start
  return w;
}

/** Step, keeping the watching ships where they are and unharmed. */
export function stepWatched(w: Fight): void {
  const at = w.ships.map((s) => [s.x, s.y] as const);
  w.step([]);
  w.ships.forEach((s, i) => {
    [s.x, s.y] = at[i];
    s.vx = s.vy = 0;
    s.crew = s.crewMax;
    s.alive = true;
  });
}

/** A match with a belt, and where that is. */
export function belted(seed: number) {
  const w = field('belt', seed),
    f = w.theme.asteroidField;
  assert.ok(f.layout === 'belt');
  return { w, f };
}

/** A watched shower, and how far off its heading something flies. */
export function showered(seed: number, options: Parameters<typeof field>[2] = {}) {
  const w = watched(field('shower', seed, options)),
    f = w.theme.asteroidField;
  assert.ok(f.layout === 'shower');
  const offCourse = (a: { vx: number; vy: number }) => Math.abs(normAngle(courseOf(a) - f.heading));
  return { w, heading: f.heading, offCourse };
}

/** Whether an asteroid is out of sight of both ships on every screen shape. */
export const unseen = (w: Fight, a: Asteroid): boolean => outOfSight(w.arena, w.sight, a);
