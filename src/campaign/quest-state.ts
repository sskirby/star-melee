// The quests that somebody calls for and those that the player has taken on, as the campaign keeps them. What becomes of them: src/campaign/quests.ts.

import type { Campaign, FleetShip } from './campaign.ts';
import type { Hex } from '../maths/hex.ts';

/** The quests that the player has on hand. */
export const questsOf = (c: Campaign): readonly QuestState[] => c.state.quests ?? [];

/** A quest that somebody calls for. */
export interface Call {
  /** Which of the config's quests it is. */
  id: string;
  /** The ship (id) that it is about. */
  ship?: string;
  /** The place that it is about. */
  target?: Hex;
}

/** A quest that the player has taken on. */
export interface QuestState extends Call {
  /** Which of its steps is next. */
  step: number;
  /** Where that step is done. */
  at: Hex;
  /** The faction (id) in whose space it was called for. */
  from?: string;
  /** The turn in which it was taken on. (Campaigns kept by older releases don't have it.) */
  taken?: number;
  /** The last turn for it. */
  until: number;
  /** The crew that this ship has, if it isn't all. */
  crew?: number;
  /** The ships (ids) to beat in the step that is next. */
  guards?: string[];
  /** The ship that is lent, and the turn in which it comes back. */
  lent?: FleetShip & { back: number };
  /** How many rounds of this step's fight have been won, and the ship that is in it: not in the fleet between rounds, so that nobody can mend it. */
  won?: number;
  entered?: FleetShip;
  /** The hex to track down, how far it was from where the ark has taken readings, and where else the ark has been without finding it. */
  signal?: Hex;
  readings?: Reading[];
  tried?: Hex[];
  /** The turn until which what was found has to be kept. */
  keepUntil?: number;
}

/** How many hexes away a signal comes from, as heard from this hex. */
export interface Reading extends Hex {
  away: number;
}
