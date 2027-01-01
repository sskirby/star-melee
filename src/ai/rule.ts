// What the computer pilot (src/ai/ai.ts) asks about an ability: whether to press its key, and when not to. Each type of ability
// has its answers in a file here, src/ai/<type>.ts, and src/ai/rules.ts lists them.

import type { Ship } from '../sim/world/world.ts';
import type { Ability, Slot } from '../config/types.ts';
import type { Situation } from './situation.ts';
import type { AIPilot } from './ai.ts';

/** A key at the moment that the pilot thinks about pressing it, or holding it. */
export interface Press {
  slot: Slot;
  /** The ship's other ability. */
  other: Ability | undefined;
  /** Is there the energy for it, with enough left for the main weapon, and is it ready to be used again? */
  affordable: boolean;
}

/** An enemy that nothing can hurt for the moment, or that the light of a beam passes through. */
export interface Shielded {
  slot: Slot;
  enemy: Ship;
  /** For how many seconds yet. */
  guard: number;
  /** The space between their hull and ours. */
  gap: number;
  /** Does the light of a beam pass through it? */
  passes: boolean;
  /** Are we aiming at it, and not at its decoy? */
  aimed: boolean;
}

/** The rules for one type of ability, asked in this order. (Undefined: that decides nothing, so go on.) */
export interface AbilityRules<A extends Ability> {
  /** Another use of its key, which costs nothing, or that has nothing to do with the enemy. */
  first?(pilot: AIPilot, ab: A, sit: Situation, press: Press): boolean | undefined;
  /**
   * Would this only hit the enemy's shield (or a moment when nothing hurts it, as after a blink), because it gets there before that ends?
   * What does something through a shield is never wasted: a tether, a gravity well, a leech, a push, a web or a tractor. Nor is a light
   * wall, which waits, or a shot at a decoy.
   */
  wasted?(pilot: AIPilot, ab: A, sit: Situation, shielded: Shielded): boolean;
  /** Against a transport of a convoy, or a rock on its way to a ship that we protect, which has no crew to board, can't be held or switched off, and shoots at nobody. What is no use against one may be for what its escort sends at us. */
  atTransport?(pilot: AIPilot, ab: A, press: Press): boolean | undefined;
  /** Should we press (or keep holding) its key right now? */
  want(pilot: AIPilot, ab: A, sit: Situation, press: Press): boolean;
}
