// A gauntlet run as a player sends it to the shared leaderboard, and what may be sent. The game, the leaderboard's
// service (services/leaderboard/cloudflare/worker.ts) and the job that checks runs (services/leaderboard/github-actions/runs.ts) share this, so it needs no DOM
// and imports only the names of the computer's levels.

import { isSkill, SKILL_NAMES } from '../config/skill.ts';
import type { Skill } from '../config/types.ts';

/**
 * Which list a run belongs on. Raise it when a change of the balance or of the points makes new runs unfair
 * to compare with old ones: a new list starts, and the old ones stay to look at. Then SEASON_NEWS needs new words too.
 */
export const SEASON = 2; // 2: signatures and the specials of beaten ships, and then the map, before anybody had a run on the list
/** What made that season's list start anew, for players who find it empty. */
export const SEASON_NEWS =
  'You now choose your way over a map with aces, missions and bosses, and can win signatures and the specials of the ships you beat.';

/** What a run can be played again from (src/leaderboard/gauntlet-replay.ts), and what it is said to have come to. */
export interface SentRun {
  /** The commit of the release it was played on (src/browser/release.ts): how fights go changes from one to the next. */
  release: string;
  /** The ship's id. */
  ship: string;
  /** Of the daily run, whose seed is the day's (DayRun, src/leaderboard/day.ts), any number that tells this try from others. */
  seed: number;
  /** What was picked each time there was something to pick, in order: an offer after a win (two after an ace or a boss), or a way on the map. */
  picks: number[];
  /** Every key pressed (KeyLog, src/replay/run-keys.ts). */
  keys: string;
  points: number;
  /** The day it is of, if it is a daily run. */
  day?: number;
  /** In a run of two (src/gauntlet/coop.ts), player 2's side of it. The ship, picks and keys above are then player 1's, and the points are of both. */
  partner?: SentPartner;
}
export interface SentPartner extends Pick<SentRun, 'ship' | 'picks' | 'keys'> {
  /** They played over the network, where the computers draw their chance apart from the fight's (pilotsApart, src/gauntlet/coop.ts). */
  online?: true;
  /** The computer flew it, as wingman, this well: `keys` is then empty. */
  computer?: Skill;
}

/** One line of the list, as the service gives it out. */
export interface ShownRun {
  id: number;
  name: string;
  ship: string;
  points: number;
  won: number;
  of: number;
  upgrades: string[];
  repairs: number;
  /** What player 2 flew and picked, in a run of two. */
  partner?: Pick<ShownRun, 'ship' | 'upgrades' | 'repairs'> & {
    /** The computer flew it, as wingman: how well. */
    computer?: Skill;
  };
  at: number;
  /** The first characters (MARK_LENGTH) of the hash (hashOf) of the secret it was sent with, by which the browser that sent it knows it again. */
  mark?: string | null;
  /** The balance version it was flown on (src/leaderboard/balance-version.ts), if that is known. */
  balance: number | null;
  /** Claude found the name rude that it was sent under, so `name` is a stand-in until its player chooses another. */
  standIn?: true;
  /** Its player has chosen another name, which Claude is still to judge. */
  renaming?: true;
}

/** What a run is called on the list: both names, if the other player of two gave one. */
export const namesOf = (name: string, beside?: string): string => (beside ? `${name} & ${beside}` : name);

/** What is said of a run with a computer as wingman, behind whose it is: a better one makes more points. */
export const besideAI = (partner?: { computer?: Skill }): string =>
  isSkill(partner?.computer) ? ` + ${SKILL_NAMES[partner.computer]} AI` : '';

/** How many runs the list shows. */
export const LISTED = 100;

/** Why the service did not take a run. */
export type Refusal = 'too-often' | 'not-a-run' | 'name' | 'sent-before' | 'full' | 'day-over';

/** The longest run that can be sent, in steps of the simulation: close to an hour of fighting. */
export const MAX_RUN_STEPS = 400_000;
/** The most text its keys may take. The computer's hard pilot, who presses more than people do, takes 0.15 characters a step, and 0.22 with the busiest ship. */
export const MAX_KEYS_LENGTH = 100_000;
/** The most choices a run may have. */
const MAX_PICKS = 50;

/** The most runs that can be deleted in one go. */
export const MAX_DELETED = 200;
/** Is this the secret of a run (src/leaderboard/sent-runs.ts), with which its player can delete it? */
export const isSecret = (s: unknown): s is string => typeof s === 'string' && /^[0-9a-f]{32}$/.test(s);

/** What is kept of a run's secret (the service's `secret_hash`): enough to know it again, and no help to anyone who sees it. */
export async function hashOf(secret: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret));
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
/** How much of that hash the list gives out with each run. Every run has a secret of its own, so marks don't say that two runs are one player's. */
export const MARK_LENGTH = 16;

const whole = (n: unknown, most: number): n is number =>
  Number.isInteger(n) && (n as number) >= 0 && (n as number) <= most;

/** The run in what somebody sent, without anything else that was in it, or null if it can't be one. */
export function asSentRun(sent: unknown): SentRun | null {
  const { release, seed, points, day, partner } = (sent ?? {}) as Partial<Record<keyof SentRun, unknown>>,
    own = asPart(sent),
    { online, computer } = (partner ?? {}) as Partial<SentPartner>,
    theirs = partner === undefined ? undefined : asPart(partner, computer !== undefined);
  if (!isCommit(release)) return null;
  if (!own || theirs === null || (computer !== undefined && !isSkill(computer))) return null;
  if (!whole(seed, 2 ** 32 - 1) || !whole(points, 1e9)) return null;
  if (day !== undefined && !whole(day, 1e6)) return null;
  return {
    release,
    ...own,
    seed,
    points,
    ...(day !== undefined && { day }),
    ...(theirs && { partner: { ...theirs, ...(computer ? { computer } : online === true && { online }) } }),
  };
}

/** One player's part in what somebody sent, or null if it can't be one. A `computer` presses no keys. */
function asPart(sent: unknown, computer = false): Pick<SentRun, 'ship' | 'picks' | 'keys'> | null {
  const { ship, picks, keys } = (sent ?? {}) as Partial<Record<keyof SentRun, unknown>>;
  if (!isShipId(ship) || !arePicks(picks)) return null;
  return (computer && keys === '') || (!computer && areKeys(keys)) ? { ship, picks: [...picks], keys } : null;
}

const isShipId = (s: unknown): s is string => typeof s === 'string' && /^[\w-]{1,60}$/.test(s);

const arePicks = (list: unknown): list is number[] =>
  Array.isArray(list) && list.length <= MAX_PICKS && list.every((p) => whole(p, 99));

/** Could this be what KeyLog makes of the keys of a run? */
const areKeys = (s: unknown): s is string =>
  typeof s === 'string' && s !== '' && s.length <= MAX_KEYS_LENGTH && /^[A-Za-z0-9+/]+={0,2}$/.test(s);

/** A release, by its commit. (A copy not built by GitHub is 'dev', which is none.) */
const isCommit = (s: unknown): s is string => typeof s === 'string' && /^[0-9a-f]{40}$/.test(s);
