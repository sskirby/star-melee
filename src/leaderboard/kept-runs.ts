// Gauntlet runs that were finished by a player with no name, which the shared leaderboard needs. They are kept in this
// browser (localStorage) and go once a name is given (src/leaderboard/leaderboard.ts). Only what a later release could still take:
// the leaderboard refuses runs of one that was replaced over a week ago.

import { cleanName } from '../settings/player-name.ts';
import { parseList, SavedList } from '../browser/saved-list.ts';
import { asSentRun, type SentRun } from './sent-run.ts';
import { sameRun } from './unsent-runs.ts';

export interface KeptRun {
  run: SentRun;
  /** When it ended. */
  at: number;
  /** What player 2 was called, if two flew it at this keyboard. */
  partner?: string;
}

/** How long a run is kept, and how many, the newest. */
const KEPT_MS = 7 * 24 * 60 * 60_000;
export const MAX_KEPT = 10;

/** The runs in what was saved, without anything that makes no sense. */
export function parseKept(text: string | null): KeptRun[] {
  return (parseList(text) as (Partial<Record<keyof KeptRun, unknown>> | null)[]).flatMap((s) => {
    const run = asSentRun(s?.run),
      partner = cleanName(s?.partner);
    return run && Number.isFinite(s!.at) ? [{ run, at: s!.at as number, ...(partner && { partner }) }] : [];
  });
}

export class KeptRuns extends SavedList<KeptRun> {
  constructor() {
    super('starMelee.heldRuns', parseKept, (a, b) => sameRun(a.run, b.run));
  }

  add(run: SentRun, partner = ''): void {
    const kept = { run, at: Date.now(), ...(partner && { partner }) };
    this.write([...this.read().filter((h) => !sameRun(h.run, run)), kept].slice(-MAX_KEPT));
  }

  /** Those still worth sending, which are then no longer kept. */
  take(): KeptRun[] {
    const kept = this.read();
    if (kept.length) this.write([]);
    return kept.filter((h) => Date.now() - h.at < KEPT_MS);
  }
}
