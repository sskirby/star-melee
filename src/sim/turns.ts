// What happens together in a step: every ship takes its turn, all shots move, all fields burn. Nothing may hang on which of them
// comes first, so what one does to anything the others could notice waits until all have done the same part (`afterTurns`, `Turns`).
// This only keeps the order. What waits is handed in by the files that know what it does: this one knows no kind of thing.

import type { Turns } from './entities.ts';
import type { World } from './world.ts';

/** The turns that begin now. */
export const newTurns = (world: World, strikes: Turns['strikes'] = null): Turns => ({
  after: [],
  strikes,
  dying: new Map(),
  firstNew: world.nextId,
  wrecks: new Set(),
  chains: [],
  spreadChains: null,
});

/** Every ship has done this part of its turn: do what waited for that (afterTurns), and then what waited for that in turn. */
export function settle(turns: Turns): void {
  do {
    const now = turns.after;
    turns.after = [];
    for (const act of now) act();
    turns.spreadChains?.(); // last, so that all else in this round that breaks a rock or shoots a missile down has
    for (const blowUp of turns.dying.values()) blowUp();
    turns.dying.clear();
  } while (turns.after.length);
}

/**
 * Do this for everything of a kind (all lingering fields burn, all shots move, all drones move, all shots hit), so that nothing hangs on which comes first: a ship
 * they destroy still counts as there until all have had their go, as in the ships' own turns.
 */
export function together(world: World, act: () => void): void {
  const turns = newTurns(world);
  world.turns = turns;
  act();
  settle(turns);
  world.turns = null;
}
