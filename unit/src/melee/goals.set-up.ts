// What the tests of the goals share.
import { run } from '../sim/arena.ts';
import { goalOf } from '../../../src/sim/missions/tug.ts';
import { Fight } from '../../../src/sim/fight.ts';
import type { Side } from '../../../src/sim/world/sides.ts';
/** The wreck goes through the gate of this side. */
export function towIn(w: Fight, side: Side): void {
  const [h] = w.wrecks,
    g = goalOf(w, side)!;
  w.arena.place(h, g.x, g.y);
  run(w, 0.02);
}
/** The wreck comes down on the central body. */
export function burn(w: Fight): void {
  const [h] = w.wrecks;
  w.arena.place(h, w.centralBody.x, w.centralBody.y);
  run(w, 0.02);
}
