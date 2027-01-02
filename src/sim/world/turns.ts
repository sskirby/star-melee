// What happens together in a step: every ship takes its turn, all projectiles move, all zones burn. Nothing may hang on which of them
// comes first, so what one does to anything the others could notice waits until all have done the same part (`onceAllHaveActed`, `Turns`).
// This only keeps the order. What waits is handed in by the files that know what it does: this one knows no kind of thing.

import type { Turns } from './entities.ts';
import type { World } from './world.ts';

/** The turns that begin now. */
export const newTurns = (world: World, strikes: Turns['strikes'] = null): Turns => ({
  after: [],
  strikes,
  dying: new Map(),
  firstNew: world.nextId,
  destroyed: new Set(),
  chains: [],
  spreadChains: null,
});

/** Every ship has done this part of its turn: do what waited for that (onceAllHaveActed), and then what waited for that in turn. */
export function settle(turns: Turns): void {
  do {
    const now = turns.after;
    turns.after = [];
    for (const act of now) act();
    turns.spreadChains?.(); // last, so that all else in this round that breaks an asteroid or shoots a missile down has
    for (const blowUp of turns.dying.values()) blowUp();
    turns.dying.clear();
  } while (turns.after.length);
}

/**
 * Do this for everything of a kind (all zones burn, all projectiles move, all drones move, all projectiles hit), so that nothing hangs on which comes first: a ship
 * they destroy still counts as there until all have had their go, as in the ships' own turns.
 */
export function together(world: World, act: () => void): void {
  const turns = newTurns(world);
  world.turns = turns;
  act();
  settle(turns);
  world.turns = null;
}

/**
 * Do something at once or, while the ships take their turns, when every ship has done this part of its own. It waits
 * `rounds` rounds, so that nothing hangs on which of two things in the same round comes first. From an attack, they are:
 * 1. hits, pushes and recoil; 2. bombs shot down going off, pulses; 3. subverters subverting projectiles, crew stolen; 4. a ship
 * uses what waited for its own shot; 5. that takes effect; 6. what such a dive meets; 7. an improbable swap; 8. what else an improbability does to others.
 */
export function onceAllHaveActed(world: World, act: () => void, rounds = 1): void {
  if (world.turns) world.turns.after.push(rounds > 1 ? () => onceAllHaveActed(world, act, rounds - 1) : act);
  else act();
}

/** Do something that hits others, for an ability that is switched on: as the ships start to attack or, if it waited for them, next. */
export function withAttacks(world: World, act: () => void): void {
  if (world.turns?.strikes) world.turns.strikes.push(act);
  else onceAllHaveActed(world, act);
}

/** Whether a projectile or drone was launched in the turns the ships are taking. No beam aims at or hits it: the ship that comes later would see it, and the first not. */
export const isNew = (world: World, e: { id: number }) => !!world.turns && e.id >= world.turns.firstNew;
