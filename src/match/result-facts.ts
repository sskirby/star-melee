// What a result screen says of the ships and the task, in any kind of fight. It is read off the world once, as the result comes up: the
// world goes on behind that screen, where ships may still be lost and transports get away. What a campaign settles a fight by, and takes its
// headline from, is another thing: `FightResult` (src/campaign/fight-result.ts).

import { resultOf } from '../fight-setup/teams.ts';
import { goalResult } from '../melee/goals.ts';
import { wardLost } from '../sim/tasks/ward.ts';
import { areLost } from '../sim/world/fleets.ts';
import { shipNumber } from '../sim/world/seats.ts';
import type { World } from '../sim/world/world.ts';

export interface ResultFacts {
  /** Each ship's crew, boarders still flying home included. */
  crewLeft: readonly number[];
  /** By player and place in their fleet: whether that ship is lost. */
  isLost: readonly (readonly boolean[])[];
  /** Why it ended as it did, if it was the goal of two teams that decided it. */
  goalResult: string | null;
  /** The ship to protect was destroyed. */
  wardLost: boolean;
}

export const resultFactsOf = (world: World): ResultFacts => ({
  crewLeft: resultOf(world).crew,
  isLost: world.fleets.map((_, i) => areLost(world, shipNumber(i))),
  goalResult: goalResult(world),
  wardLost: wardLost(world),
});
