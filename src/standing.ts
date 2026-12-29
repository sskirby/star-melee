// Where a finished gauntlet run would stand on the shared leaderboard, from the list as it was when the run ended. The
// run itself is not on it yet: it has to be checked first.

import { LISTED, type ShownRun } from './sent-run.ts';

/** A line of the list around the place: `mine` is the run that was just finished. */
export interface Neighbour { place: number; name: string; ship: string; points: number; mine: boolean }

export type Standing =
  /** It would be on the list, between these. */
  | { place: number; rows: Neighbour[] }
  /** It would not: it takes this many points more. */
  | { short: number }
  /** On a day's list, where each name stands once: an earlier run of this player is as good or better. */
  | { earlier: number; points: number };

/**
 * `runs`: the list, best first. `run`: the one just finished. `mine`: tells whether an entry was sent from this browser.
 * `daily`: a day's list, on which only a name's best run stands; `name`: this player's, or ''.
 */
export function standingOf(runs: readonly ShownRun[], run: { ship: string; points: number; won: number }, mine: (r: ShownRun) => boolean, daily: boolean, name: string): Standing {
  const own = (r: ShownRun) => (!!name && r.name.toLowerCase() === name.toLowerCase()) || mine(r);
  // (It may have been checked and listed by now.)
  const itself = runs.find((r) => mine(r) && r.ship === run.ship && r.points === run.points && r.won === run.won);
  let others = runs.filter((r) => r !== itself);
  if (daily) {
    const best = others.findIndex(own);
    if (best >= 0 && others[best].points >= run.points) return { earlier: best + 1, points: others[best].points };
    others = others.filter((r) => !own(r));
  }
  // (Of equals, the one that came first stands higher.)
  const above = others.filter((r) => r.points >= run.points).length, place = above + 1;
  if (place > LISTED) return { short: others[LISTED - 1].points + 1 - run.points };
  const row = (r: ShownRun, at: number): Neighbour => ({ place: at, name: r.name, ship: r.ship, points: r.points, mine: false });
  return { place, rows: [
    ...(above ? [row(others[above - 1], above)] : []),
    { place, name, ship: run.ship, points: run.points, mine: true },
    ...(others[above] && place < LISTED ? [row(others[above], place + 1)] : []),
  ] };
}

/** 1st, 2nd, 3rd, 4th... */
export function ordinal(n: number): string {
  const tens = n % 100, ones = n % 10;
  return `${n}${tens > 10 && tens < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][ones] ?? 'th'}`;
}
