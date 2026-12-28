// The running score of those who play matches in a row, shown on the result screen (a "tally", as a ship's score is
// something else): two players of a duel, everyone in a melee, or its two teams. Pure TypeScript, so the tests run it in Node.
import { isInt } from './protocol.ts';

/** Matches won by each contender and drawn, and who they are. Never changed: each result makes a new one. */
export interface Tally {
  readonly wins: readonly number[];
  readonly draws: number;
  /** Each player, or each team by its players, under any names that tell them apart. */
  readonly who: readonly string[];
}

export const NO_TALLY: Tally = { wins: [], draws: 0, who: [] };

/** How many matches it counts. */
export const matchesIn = ({ wins, draws }: Tally): number => wins.reduce((sum, n) => sum + n, draws);

/** The tally to go on with as a match begins between these: from nothing if they aren't the same ones, in the same places. */
export const forThese = (tally: Tally, who: readonly string[]): Tally =>
  (JSON.stringify(who) === JSON.stringify(tally.who) ? tally : { wins: who.map(() => 0), draws: 0, who });

/** The tally after another match. `winner`: the place of who won it, or -1 for a draw. */
export const withResult = ({ wins, draws, who }: Tally, winner: number): Tally =>
  ({ wins: wins.map((n, i) => n + (i === winner ? 1 : 0)), draws: draws + (winner < 0 ? 1 : 0), who });

/** The numbers of a tally, as they travel online: each contender's wins, then the draws. */
export const packTally = ({ wins, draws }: Tally): number[] => [...wins, draws];

/** The tally another browser sent, between these; null if it is none. */
export function unpackTally(sent: unknown, who: readonly string[]): Tally | null {
  if (!Array.isArray(sent) || sent.length !== who.length + 1 || !sent.every((n) => isInt(n) && n >= 0)) return null;
  return { wins: sent.slice(0, -1), draws: sent.at(-1), who };
}
