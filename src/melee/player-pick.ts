// What one player has picked on the menu, whatever the mode. MatchFlow has everyone's, as `picks`.

import type { Skill } from '../config/types.ts';
import type { ShipSort } from './ship-sort.ts';
import type { Fleet } from './fleets.ts';
import type { Side } from '../sim/world/sides.ts';

/** None of these players is ready any more. Online that is only for this browser to know: OnlineSession.sendPick tells the others. */
export const clearReady = (picks: Iterable<PlayerPick>): void => {
  for (const p of picks) p.ready = false;
};

/** One player's column of the menu. */
export interface PlayerPick extends Fleet {
  ship: string; // a ship id, or RANDOM_SHIP
  human: boolean;
  /** Player 2 is a target to practise on in a duel (MatchFlow.practising): it only drifts. Then `human` is false, and player 1 is a person. */
  target?: boolean;
  skill: Skill; // how well the computer flies, when it does
  /** The budget this player chose at this keyboard; without one theirs is the usual one, however that is tweaked. `budget` is this within the limits. Never sent online. */
  chosen?: number;
  /** Melees between two teams: which one this player is in (src/sim/world/sides.ts). They fly its ships then (MeleeSeating.fleets), not those of `team`. */
  side?: Side;
  /** ...and which one that was before everyone was on one team with a mission, for when there are two again. Never sent online. */
  sideBefore?: Side;
  /** Melees: the row of the column that this player's keys are on: 0 the budget, 1 the first ship, ... (teamRow). Never sent online. */
  row?: number;
  /** Melees: what they call themselves, whether their page is out of sight, and whether the computer flies for them meanwhile. */
  name?: string;
  away?: boolean;
  covered?: boolean;
  /** Online: this player waits for the match to start. (A local one starts at once, for everyone.) */
  ready?: boolean;
  /** How this column's ship list is sorted, and what was typed to filter it. Only this browser's view of it: never sent online. */
  sort: ShipSort;
  filter: string;
}
