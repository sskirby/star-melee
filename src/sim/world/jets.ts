// A black hole's ion jets as what is near them feels them: where they are, and how hard they push. When they fire: src/sim/hazards/flare-and-jets.ts.

import type { IonJetConfig } from '../../config/types.ts';
import { HALF_TURN, turned } from '../../maths/angles.ts';
import type { Point } from '../space/motion.ts';
import { Ray } from '../space/ray.ts';
import type { Hazard } from './entities.ts';
import type { World } from './world.ts';

/**
 * How far a hazard really reaches: its configured reach, but never past the
 * arena's nearer edges. Beyond them distances are measured the short way
 * round, back toward the body, so a jet would push a ship back across the
 * edge it was pushed over, and a flare would miss what it is drawn over.
 */
export function reachIn(arena: { width: number; height: number }, reach: number): number {
  return Math.min(reach, Math.min(arena.width, arena.height) / 2);
}

export function jetConfig(world: World): IonJetConfig {
  return world.game.centralBody.ionJets!;
}

/** The two jets, out from the black hole's centre both ways along their axis. */
export function jetRays(world: World, h: Hazard): Ray[] {
  return [new Ray(world.arena, h.x, h.y, h.angle), new Ray(world.arena, h.x, h.y, turned(h.angle, HALF_TURN))];
}

/**
 * Add the push of any firing jets at `p` to the acceleration (ax, ay): away
 * from the black hole along the jet, strongest at its base and falling in a
 * straight line to nothing at its far end.
 */
export function addJetPush(world: World, p: Point, acc: { ax: number; ay: number }): void {
  for (const h of world.hazards) {
    if (h.type !== 'jets' || h.phase !== 'firing') continue;
    const j = jetConfig(world),
      reach = reachIn(world.arena, j.reach);
    for (const ray of jetRays(world, h)) {
      const along = ray.along(p);
      if (along <= 0 || along >= reach || ray.aside(p) > j.width / 2) continue;
      const push = j.push * (1 - along / reach);
      acc.ax += ray.dirX * push;
      acc.ay += ray.dirY * push;
    }
  }
}
