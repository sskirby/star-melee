// The running score of those who play matches in a row, shown on the result screen (a "tally", as a ship's score is
// something else): two players of a duel, everyone in a melee, or its two teams. Pure TypeScript, so the tests run it in Node.

import { isInt } from '../maths/util.ts';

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

/** The tally to go on with as a match begins between these: from nothing if they aren't the same ones. In other places (somebody lost online is back in the last one), they take their wins along. */
export function forThese(tally: Tally, who: readonly string[]): Tally {
  const left = tally.who.map((id, i) => ({ id, wins: tally.wins[i] }));
  const wins = who.map((id) => {
    const at = left.findIndex((them) => them.id === id); // (of several computers under one name the first, so they keep their order)
    return at < 0 ? null : left.splice(at, 1)[0].wins;
  });
  if (left.length || !wins.every((n) => n !== null)) return { wins: who.map(() => 0), draws: 0, who };
  return { wins, draws: tally.draws, who };
}

/** The tally after another match. `winner`: the place of who won it, or -1 for a draw. */
export const withResult = ({ wins, draws, who }: Tally, winner: number): Tally => ({
  wins: wins.map((n, i) => n + (i === winner ? 1 : 0)),
  draws: draws + (winner < 0 ? 1 : 0),
  who,
});

/** The numbers of a tally, as they travel online: each contender's wins, then the draws. */
export const packTally = ({ wins, draws }: Tally): number[] => [...wins, draws];

/** The tally another browser sent, between these; null if it is none. */
export function unpackTally(sent: unknown, who: readonly string[]): Tally | null {
  if (!Array.isArray(sent) || sent.length !== who.length + 1 || !sent.every((n) => isInt(n) && n >= 0)) return null;
  return { wins: sent.slice(0, -1), draws: sent.at(-1), who };
}

/** The tally that this page kept over a reload; none if it makes no sense. */
export function checkTally(saved: unknown): Tally {
  const { wins, draws, who } = (saved ?? {}) as { [K in keyof Tally]?: unknown };
  if (!Array.isArray(wins) || !Array.isArray(who) || !who.every((id) => typeof id === 'string')) return NO_TALLY;
  return unpackTally([...(wins as unknown[]), draws], who) ?? NO_TALLY;
}
