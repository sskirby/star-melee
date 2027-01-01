// Where a finished gauntlet run would stand on the shared leaderboard, from the list as it was when the run ended. The
// run itself is not on it yet: it has to be checked first.

import { besideAI, LISTED, type ShownRun } from './sent-run.ts';

/** A line of the list around the place: `mine` is the run that was just finished. */
export interface Neighbour {
  place: number;
  name: string;
  ship: string;
  /** Of a run of two: player 2's. */
  partner?: string;
  points: number;
  mine: boolean;
}

export type Standing =
  /** It would be on the list, between these. */
  | { place: number; rows: Neighbour[] }
  /** It would not: it takes this many points more. */
  | { short: number }
  /** On a day's list, where each name stands once: an earlier run of this player is as good or better. */
  | { earlier: number; points: number };

/**
 * `runs`: the list as it was when the run ended, best first. `run`: the one just finished.
 * `daily`: a day's list, on which only a name's best run stands; `name`: this player's, or ''.
 */
export function standingOf(
  runs: readonly ShownRun[],
  run: { ship: string; partner?: string; points: number },
  daily: boolean,
  name: string,
): Standing {
  // (As the service tells players apart, whoever's browser a run came from.)
  const own = (r: ShownRun) => !!name && folded(r.name) === folded(name);
  let others = runs;
  if (daily) {
    const best = others.findIndex(own);
    if (best >= 0 && others[best].points >= run.points) return { earlier: best + 1, points: others[best].points };
    others = others.filter((r) => !own(r));
  }
  // (Of equals, the one that came first stands higher.)
  const place = others.filter((r) => r.points >= run.points).length + 1;
  if (place > LISTED) return { short: others[LISTED - 1].points + 1 - run.points };
  const { ship, partner, points } = run;
  return { place, rows: rowsAround(others, { place, name, ship, ...(partner && { partner }), points, mine: true }) };
}

/** A run of the list as it stands in this place. */
const neighbour = (r: ShownRun, place: number): Neighbour => ({
  place,
  name: r.name + besideAI(r.partner),
  ship: r.ship,
  ...(r.partner && { partner: r.partner.ship }),
  points: r.points,
  mine: false,
});

/** The line of the finished run, with those of `others`, the list without it, just above and below. */
function rowsAround(others: readonly ShownRun[], mine: Neighbour): Neighbour[] {
  const above = others[mine.place - 2],
    below = others[mine.place - 1];
  return [
    ...(above ? [neighbour(above, mine.place - 1)] : []),
    mine,
    ...(below && mine.place < LISTED ? [neighbour(below, mine.place + 1)] : []),
  ];
}

/** A name as the service's database compares them: it takes only the ASCII letters for the same in either case. */
const folded = (name: string): string => name.replace(/[A-Z]+/g, (letters) => letters.toLowerCase());

/** 1st, 2nd, 3rd, 4th... */
export function ordinal(n: number): string {
  const tens = n % 100,
    ones = n % 10;
  return `${n}${tens > 10 && tens < 14 ? 'th' : (['th', 'st', 'nd', 'rd'][ones] ?? 'th')}`;
}
