// The days of the daily gauntlet, as the game, the leaderboard's service and the job that checks its runs count them.
// It needs no DOM and imports only the old ids of ships.

import { shipIdOfNow } from '../config/old-ship-ids.ts';

const DAY_MS = 24 * 60 * 60_000;
/** When a day begins, everywhere at the same moment: midnight in Toronto, or an hour later while its clocks are on summer time. */
const BEGINS_MS = 5 * 60 * 60_000;

/** The runs of so many days are kept, today's among them. */
export const DAYS_KEPT = 7;

/** The day it is at this moment (ms since 1970), counted from 1970. */
export const dayAt = (ms: number): number => Math.floor((ms - BEGINS_MS) / DAY_MS);
/** When the day is over (ms since 1970). */
export const endOf = (day: number): number => (day + 1) * DAY_MS + BEGINS_MS;
/** The first day whose runs are still kept. */
export const firstKept = (today: number): number => today - DAYS_KEPT + 1;
/** The day as people call it: "Dec 24". */
export const dayName = (day: number): string =>
  new Date(day * DAY_MS).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

/** What everyone flies on a day: the leaderboard's service draws it once, so that a release halfway through the day changes nobody's opponents. */
export interface DayRun {
  day: number;
  /** Of its fights and its offers. */
  seed: number;
  /** The ids of the ship, and of the ships that come. */
  ship: string;
  opponents: string[];
  /** In the day's run of two, which is another one: player 2's ship. Two opponents then come to each fight. */
  partner?: string;
}

/** The run of a day with the ships' ids of now: it may have been drawn before a ship was renamed. */
export const withShipsOfNow = (run: DayRun): DayRun => ({
  ...run,
  ship: shipIdOfNow(run.ship),
  opponents: run.opponents.map(shipIdOfNow),
  ...(run.partner && { partner: shipIdOfNow(run.partner) }),
});
