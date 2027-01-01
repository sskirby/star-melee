// How fights of the campaign end, in the tests.
import type { Campaign, Outcome } from '../../../src/campaign/campaign.ts';

/** The crew of each of the ark's ships. */
export const crews = (c: Campaign): number[] => c.state.fleet.map((s) => s.crew);

/** How a fight ended. What is left out is as it is for `Campaign.settle`. */
interface FightEnd {
  /** The crew left in each of the ark's ships that flew: all they had, if left out. */
  ours?: readonly number[];
  /** The crew left in each of the other side's. */
  theirs: readonly number[];
  /** How many of ours came in. */
  flew?: number;
  /** Whether those who held out, escorted or stopped something did it. */
  held?: boolean;
  /** How many transports were stopped. */
  stopped?: number;
  /** The ids of the rebels' ships that are left: all of them, if left out. */
  rebels?: string[];
  /** Whether the other side towed the wreck away. */
  taken?: boolean;
}

/** The fight that is on ends like this. */
export const endFight = (
  c: Campaign,
  { ours = crews(c), theirs, flew, held, stopped, rebels, taken }: FightEnd,
): Outcome => c.settle([ours, theirs], flew, held, stopped, rebels, taken);

/** The other side of the fight that is on, each ship of it with this much crew. */
export const foesWith = (c: Campaign, crew: number): number[] => c.fight!.teamFleets[1].map(() => crew);
/** As many of the ark's ships as there are, with nobody left on any. */
export const noneLeft = (c: Campaign): number[] => c.state.fleet.map(() => 0);
