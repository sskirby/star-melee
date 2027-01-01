// Singularities that end.

import { living } from '../world/bodies.ts';
import type { World } from '../world/world.ts';

/** Singularities whose time is up collapse. */
export function collapseSpentWells(world: World): void {
  for (const w of world.wells) {
    w.t -= world.dt;
    if (w.t <= 0) {
      w.alive = false;
      world.emit({ type: 'collapse', x: w.x, y: w.y, color: w.color });
    }
  }
  world.wells = living(world.wells);
}
