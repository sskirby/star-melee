// The gauntlet runs that the player sent to the shared leaderboard and that haven't arrived yet, kept in this browser
// (localStorage) so that closing the page loses none. Leaderboard (src/leaderboard/leaderboard.ts) sends them.
//
// Another tab may send them too, so the list is read afresh before every change. If two tabs send the same
// run, the service takes it once.

import { cleanName } from '../settings/player-name.ts';
import { parseList, SavedList } from '../browser/saved-list.ts';
import { asSentRun, type SentRun } from './sent-run.ts';

export interface UnsentRun {
  run: SentRun;
  /** What to send it under. */
  name: string;
  /** When it was first sent. */
  at: number;
  /** How often sending it without being asked has failed. */
  tries: number;
  /** How many of those the service answered with a trouble of its own, which it reports itself. */
  excused?: number;
  /** The leaderboard refuses the name: it waits for another. */
  badName?: true;
  /**
   * Done with, and only here until the player has read what became of it: too old to be sent, refused for good, or sent
   * so late that it may not count any more.
   */
  over?: Over;
}
const OVER = ['old', 'refused', 'late'] as const;
export type Over = (typeof OVER)[number];

/** Are these the same run? (As the service tells them apart.) */
export const sameRun = (a: SentRun, b: SentRun): boolean => a.seed === b.seed && a.ship === b.ship;

/** The runs in what was saved, without anything that makes no sense. */
export function parseUnsent(text: string | null): UnsentRun[] {
  return (parseList(text) as (Partial<Record<keyof UnsentRun, unknown>> | null)[]).flatMap((s) => {
    const run = asSentRun(s?.run),
      name = cleanName(s?.name),
      tries = Number.isSafeInteger(s?.tries) ? Math.max(0, s!.tries as number) : 0;
    return run && name && Number.isFinite(s!.at)
      ? [
          {
            run,
            name,
            at: s!.at as number,
            tries,
            ...(Number.isSafeInteger(s!.excused) && { excused: s!.excused as number }),
            ...(s!.badName === true && { badName: true as const }),
            ...(OVER.includes(s!.over as Over) && { over: s!.over as Over }),
          },
        ]
      : [];
  });
}

export class UnsentRuns extends SavedList<UnsentRun> {
  constructor() {
    super('starMelee.unsentRuns', parseUnsent, (a, b) => sameRun(a.run, b.run));
  }

  /** Those that are still to be sent. */
  get waiting(): readonly UnsentRun[] {
    return this.all.filter((u) => !u.over);
  }

  /** This run as it is now, unless it is gone. */
  find(run: SentRun): UnsentRun | undefined {
    return this.read().find((u) => sameRun(u.run, run));
  }

  /** Keep a run until it arrives. One that is there already gets this name. `at`: when it was first meant to go, if not now. */
  add(run: SentRun, name: string, at = Date.now()): UnsentRun {
    const before = this.find(run),
      unsent = {
        run,
        name,
        at: before?.at ?? at,
        tries: before?.tries ?? 0,
        ...(before?.excused && { excused: before.excused }),
      };
    this.write(before ? this.all.map((u) => (u === before ? unsent : u)) : [...this.all, unsent]);
    return unsent;
  }

  /** Something about a run changed, if it is still there. */
  change(run: SentRun, to: Partial<UnsentRun>): void {
    this.write(this.read().map((u) => (sameRun(u.run, run) ? { ...u, ...to } : u)));
  }

  remove(run: SentRun): void {
    this.write(this.read().filter((u) => !sameRun(u.run, run)));
  }

  /** The player has read what became of the runs that are done with. */
  forgetOver(): void {
    this.write(this.read().filter((u) => !u.over));
  }
}
