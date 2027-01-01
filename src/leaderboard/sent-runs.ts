// The secrets of the gauntlet runs that were sent to the shared leaderboard from this browser, kept in it
// (localStorage). There are no accounts: whoever has a run's secret can delete it. The service only has a hash of it
// (services/leaderboard/cloudflare/worker.ts), and each run has a secret of its own, so none says that two runs are the same player's.

import { cleanName } from '../settings/player-name.ts';
import { newId } from '../maths/util.ts';
import { parseList, SavedList } from '../browser/saved-list.ts';
import { isSecret, type SentRun } from './sent-run.ts';

/** What tells a run apart from others, as the service does (sameRun, src/leaderboard/unsent-runs.ts), and its secret. `arrived`: the leaderboard said that it has it. */
export interface SecretOfRun {
  ship: string;
  seed: number;
  secret: string;
  arrived?: true;
  /** When another browser shared it with this one: it can't be told here whether the run has arrived. */
  sharedAt?: number;
  /** The player has deleted it, but it may not have arrived by then: it is deleted again on later visits. */
  unwanted?: true;
  /** The day it is of, if it is a daily run. */
  day?: number;
  /** Who flew beside this player, in a run of two: their name is on the list too. */
  beside?: string;
  /** Theirs comes first there: they are player 1, and sent it. */
  besideFirst?: true;
  /** They flew at this keyboard, so that this browser can change their name too. */
  besideHere?: true;
}

export const parseSecrets = (text: string | null): SecretOfRun[] =>
  (parseList(text) as (Partial<SecretOfRun> | null)[]).flatMap((s) =>
    typeof s?.ship === 'string' && Number.isSafeInteger(s.seed) && isSecret(s.secret)
      ? [
          {
            ship: s.ship,
            seed: s.seed!,
            secret: s.secret,
            ...(s.arrived === true && { arrived: true as const }),
            ...(Number.isFinite(s.sharedAt) && { sharedAt: s.sharedAt }),
            ...(s.unwanted === true && { unwanted: true as const }),
            ...(Number.isSafeInteger(s.day) && { day: s.day }),
            ...(cleanName(s.beside) && { beside: cleanName(s.beside) }),
            ...(s.besideFirst === true && { besideFirst: true as const }),
            ...(s.besideHere === true && { besideHere: true as const }),
          },
        ]
      : [],
  );

type Beside = Pick<SecretOfRun, 'beside' | 'besideFirst' | 'besideHere'>;

/**
 * What the other player of a run of two is called on the list, which has it as `listed`. They may have changed it since it was sent, or the service
 * has left player 2's out, as it wasn't fit to show. As it was sent if `listed` doesn't tell.
 */
function besideNow({ beside, besideFirst }: Beside, listed: string | undefined): string | undefined {
  if (listed === undefined || (!beside && !besideFirst)) return beside;
  if (beside && (besideFirst ? listed.startsWith(`${beside} & `) : listed.endsWith(` & ${beside}`))) return beside;
  const parts = listed.split(' & ');
  if (parts.length > 2 && beside) return beside;
  return besideFirst ? parts.slice(0, Math.max(1, parts.length - 1)).join(' & ') : parts[1];
}

/**
 * The names that this run goes under, player 1's first, with `name` for this browser's player. `listed`: both, as the list has them now.
 * `partner`: what player 2 at this keyboard is called now, which counts for a run that two flew here.
 * Null if player 1's isn't known here: they had none as the run ended, and the list has a placeholder.
 */
export function namesIn(
  run: Beside | undefined,
  name: string,
  listed?: string,
  partner = '',
): [string, string?] | null {
  if (run?.besideHere && partner) return [name, partner];
  const beside = run && besideNow(run, listed);
  if (!run?.besideFirst) return [name, beside];
  return beside ? [beside, name] : null;
}

/** So long after a run was shared with this browser, it has arrived if it ever will: the leaderboard refuses older ones. */
const SHARED_MS = 8 * 24 * 60 * 60_000;

export class SentRuns extends SavedList<SecretOfRun> {
  constructor() {
    super('starMelee.sentRuns', parseSecrets, (a, b) => a.secret === b.secret);
  }

  /**
   * The secret to send a run with, kept from then on. The same each time: an earlier try may have arrived without our hearing of it.
   * `partner`: what player 2 was called, if two flew it at this keyboard.
   */
  secretOf({ ship, seed, day }: SentRun, partner = ''): SecretOfRun {
    const known = this.read().find((s) => s.ship === ship && s.seed === seed);
    if (known) return known;
    const made: SecretOfRun = {
      ship,
      seed,
      secret: newId(16),
      ...(day !== undefined && { day }),
      ...(partner && { beside: partner, besideHere: true }),
    };
    this.write([...this.all, made]);
    return made;
  }

  /** The run with this secret goes under the name of player 2 too. */
  nameBeside(secret: string, beside: string): void {
    this.write(
      this.read().map(({ besideFirst, ...s }) =>
        s.secret === secret ? { ...s, beside } : { ...s, ...(besideFirst && { besideFirst }) },
      ),
    );
  }

  /** A run that the other player of two sends: with its secret, this one may rename or delete it too. */
  addShared(shared: Omit<SecretOfRun, 'arrived' | 'sharedAt'>): void {
    this.write([...this.read().filter((s) => s.secret !== shared.secret), { ...shared, sharedAt: Date.now() }]);
  }

  /** The secrets of the runs that may yet arrive without this browser's hearing of it. */
  get mayYetArrive(): string[] {
    return this.all.filter((s) => s.sharedAt && Date.now() - s.sharedAt < SHARED_MS).map((s) => s.secret);
  }

  /** ...which the player doesn't want on the leaderboard any more. */
  rememberUnwanted(secrets: readonly string[]): void {
    this.write(this.read().map((s) => (secrets.includes(s.secret) ? { ...s, unwanted: true } : s)));
  }

  /**
   * The leaderboard has erased `had` of the runs with these secrets. They are forgotten, unless it had not got them all:
   * one may arrive yet, and is to be erased then.
   */
  forgetErased(secrets: readonly string[], had: number): void {
    const may = had < secrets.length ? this.mayYetArrive : [];
    this.forget(secrets.filter((s) => !may.includes(s)));
    if (may.length) this.rememberUnwanted(secrets.filter((s) => may.includes(s)));
  }

  /** The runs that the player knows of. */
  get wanted(): readonly SecretOfRun[] {
    return this.all.filter((s) => !s.unwanted);
  }

  /** Is this run's secret still kept? Not if another tab deleted the runs meanwhile. */
  has({ ship, seed }: Pick<SentRun, 'ship' | 'seed'>): boolean {
    return this.read().some((s) => s.ship === ship && s.seed === seed);
  }

  /** Is this run on the leaderboard, as far as this browser knows? */
  arrived({ ship, seed }: Pick<SentRun, 'ship' | 'seed'>): boolean {
    return this.read().some((s) => s.arrived && s.ship === ship && s.seed === seed);
  }

  /** This one has reached the leaderboard. */
  markArrived(secret: SecretOfRun): void {
    this.write([...this.read().filter((s) => s.secret !== secret.secret), { ...secret, arrived: true }]);
  }

  /** The runs of days before this one are gone from the leaderboard. */
  forgetBefore(day: number): void {
    if (this.read().some((s) => s.day !== undefined && s.day < day))
      this.write(this.all.filter((s) => s.day === undefined || s.day >= day));
  }

  /** Nothing can be deleted with these, or not any more. */
  forget(secrets: readonly string[]): void {
    const gone = new Set(secrets);
    this.write(this.read().filter((s) => !gone.has(s.secret)));
  }
}
