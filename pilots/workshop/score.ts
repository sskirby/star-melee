// How well a pilot did in some fights, and how sure that is.

import type { Result } from '../bouts.ts';

/** The part of the points that somebody got, from 0 to 1, and how far the true one may be from it (with a chance of 95%). */
export interface Score {
  share: number;
  range: number;
}

export const seatOf = (r: Pick<Result, 'seats'>, who: number): number => r.seats.indexOf(who);
/** What this entrant got in a fight: 1, a half or 0. */
export const pointsOf = (r: Pick<Result, 'seats' | 'points'>, who: number): number =>
  seatOf(r, who) === 0 ? r.points : 1 - r.points;

/** The average, and its range. Give what belongs together, such as the fights in one arena, as one number: they go alike. */
export function scoreOf(each: readonly number[]): Score {
  const n = each.length,
    share = each.reduce((t, p) => t + p, 0) / n;
  const spread = each.reduce((t, p) => t + (p - share) ** 2, 0) / (n - 1);
  return { share, range: n > 1 ? Math.min(1, students(n - 1) * Math.sqrt(spread / n)) : 1 };
}

/** How many standard errors the true average may be away, by Student's t: more when there are few numbers to tell the spread from. */
const students = (degrees: number): number =>
  [12.71, 4.3, 3.18, 2.78, 2.57, 2.45, 2.36, 2.31, 2.26][degrees - 1] ?? 1.96 + 2.6 / degrees;

/** What somebody got in each arena, on average, by the arena's number. */
export function byArena(results: readonly Result[], who: number): Map<number, number> {
  return new Map(
    [...Map.groupBy(results, (r) => r.arena)].map(([arena, some]) => [
      arena,
      some.reduce((t, r) => t + pointsOf(r, who), 0) / some.length,
    ]),
  );
}

export const percent = (share: number): string => `${Math.round(share * 100)}%`;
export const inWords = ({ share, range }: Score): string => `${percent(share)} ± ${Math.round(range * 100)}`;

/** A difference between two scores: whether it is more than luck explains, and in points in a hundred. */
export const beyondLuck = ({ share, range }: Score): boolean => Math.abs(share) > range;
export const gapInWords = ({ share, range }: Score): string =>
  `${share >= 0 ? '+' : ''}${(share * 100).toFixed(1)} ± ${(range * 100).toFixed(1)}`;
