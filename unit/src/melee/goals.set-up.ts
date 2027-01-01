// What the tests of the goals share.
import { run } from '../sim/arena.ts';
import { goalOf } from '../../../src/sim/tug.ts';
import { World } from '../../../src/sim/sim.ts';
/** The wreck goes through the gate of this side. */
export function towIn(w: World, side: number): void {
  const [h] = w.hulks,
    g = goalOf(w, side)!;
  w.arena.place(h, g.x, g.y);
  run(w, 0.02);
}
/** The wreck comes down on the central body. */
export function burn(w: World): void {
  const [h] = w.hulks;
  w.arena.place(h, w.centralBody.x, w.centralBody.y);
  run(w, 0.02);
}
