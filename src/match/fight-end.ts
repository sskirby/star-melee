// How a fight ended, for its result screen to say. It is read off the world once, as the result comes up: the world goes on behind
// that screen, where ships may still be lost and transports get away.

import { resultOf } from '../fight-setup/teams.ts';
import { goalResult } from '../melee/goals.ts';
import { wardLost } from '../sim/tasks/ward.ts';
import { shipsLost } from '../sim/world/fleets.ts';
import { shipNumber } from '../sim/world/seats.ts';
import type { World } from '../sim/world/world.ts';

export interface FightEnd {
  /** Each ship's crew, boarders still flying home included. */
  crewLeft: readonly number[];
  /** Of each player's fleet, which of its ships are lost. */
  shipsLost: readonly (readonly boolean[])[];
  /** Why it ended as it did, if it was the goal of two teams that decided it. */
  goalResult: string | null;
  /** The ship to protect was destroyed. */
  wardLost: boolean;
}

export const fightEndOf = (world: World): FightEnd => ({
  crewLeft: resultOf(world).crew,
  shipsLost: world.fleets.map((_, i) => shipsLost(world, shipNumber(i))),
  goalResult: goalResult(world),
  wardLost: wardLost(world),
});
