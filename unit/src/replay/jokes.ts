// The jokes about the ships that were lost in a world (not a test file itself).
import { joke, lossOf } from '../../../src/replay/joke.ts';
import type { World } from '../../../src/sim/sim.ts';
import type { JokesConfig } from '../../../src/config/types.ts';

/** The joke of each ship of this world that flew itself to death, in player order. */
export const jokes = (w: World, cfg: JokesConfig): string[] =>
  w.ships.flatMap((s) => (s.alive ? [] : (joke(lossOf(w, s), cfg, w.seed) ?? [])));
