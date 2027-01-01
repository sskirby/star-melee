// How fights of the campaign end, in the tests.
import type { Campaign, Outcome } from '../../../src/campaign/campaign.ts';
import type { FightResult, TaskResult } from '../../../src/campaign/fight-result.ts';

/** The crew of each of the ark's ships. */
export const crews = (c: Campaign): number[] => c.state.fleet.map((s) => s.crew);

/** What a test says of the end of a fight that the campaign settles. */
interface Settled {
  /** The crew left in each of the ark's ships that flew: all they had, if left out. */
  ours?: readonly number[];
  /** The crew left in each of the other side's. */
  theirs: readonly number[];
  /** How many of ours came in: as many as start, if left out. */
  flew?: number;
  /** The rebels (ids) who are left: all of them, if left out. */
  rebels?: string[];
  /** What became of what there was to do besides beating the others: nothing, if left out. */
  task?: TaskResult;
}

/** The fight that is on ends like this. (What only its headline is about is left as it is.) */
export const endFight = (
  c: Campaign,
  { ours = crews(c), theirs, flew = c.launches, rebels = c.rebels, task }: Settled,
): Outcome => c.settle({ ...WON, crew: { ours, theirs }, flew, rebels, ...(task ? { task } : {}) });

/** We have beaten everybody, and there was nothing else to do: for the headline of a fight, with what is different in it. */
export const WON: FightResult = {
  crew: { ours: [], theirs: [] },
  flew: 1,
  rebels: [],
  winner: 'us',
  gotAway: false,
  task: { kind: 'none' },
};
export const LOST: FightResult = { ...WON, winner: 'them' };
export const DRAWN: FightResult = { ...WON, winner: 'nobody' };

/** A convoy is through, but for so many transports that were stopped. */
export const convoyOver = (stopped: number): TaskResult => ({ kind: 'convoy', stopped, over: true });
/** So many transports of a convoy were stopped before our last ship was lost. */
export const convoyLeft = (stopped: number): TaskResult => ({ kind: 'convoy', stopped, over: false });

/** The other side of the fight that is on, each ship of it with this much crew. */
export const foesWith = (c: Campaign, crew: number): number[] => c.fight!.teamFleets[1].map(() => crew);
/** As many of the ark's ships as there are, with nobody left on any. */
export const noneLeft = (c: Campaign): number[] => c.state.fleet.map(() => 0);
