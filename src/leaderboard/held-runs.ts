// Gauntlet runs that were finished by a player with no name, which the shared leaderboard needs. They are kept in this
// browser (localStorage) and go once a name is given (src/leaderboard/leaderboard.ts). Only what a later release could still take:
// the leaderboard refuses runs of one that was replaced over a week ago.

import { cleanName } from '../settings/player-name.ts';
import { parseList, SavedList } from '../browser/saved-list.ts';
import { asSentRun, type SentRun } from './sent-run.ts';
import { sameRun } from './unsent-runs.ts';

export interface HeldRun {
  run: SentRun;
  /** When it ended. */
  at: number;
  /** What player 2 was called, if two flew it at this keyboard. */
  partner?: string;
}

/** How long a run is kept, and how many, the newest. */
const HELD_MS = 7 * 24 * 60 * 60_000;
export const MAX_HELD = 10;

/** The runs in what was saved, without anything that makes no sense. */
export function parseHeld(text: string | null): HeldRun[] {
  return (parseList(text) as (Partial<Record<keyof HeldRun, unknown>> | null)[]).flatMap((s) => {
    const run = asSentRun(s?.run),
      partner = cleanName(s?.partner);
    return run && Number.isFinite(s!.at) ? [{ run, at: s!.at as number, ...(partner && { partner }) }] : [];
  });
}

export class HeldRuns extends SavedList<HeldRun> {
  constructor() {
    super('starMelee.heldRuns', parseHeld, (a, b) => sameRun(a.run, b.run));
  }

  add(run: SentRun, partner = ''): void {
    const held = { run, at: Date.now(), ...(partner && { partner }) };
    this.write([...this.read().filter((h) => !sameRun(h.run, run)), held].slice(-MAX_HELD));
  }

  /** Those still worth sending, which are then no longer held. */
  take(): HeldRun[] {
    const held = this.read();
    if (held.length) this.write([]);
    return held.filter((h) => Date.now() - h.at < HELD_MS);
  }
}
