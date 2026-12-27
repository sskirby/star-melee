// Flies many bouts at once, a thread for each core. A pilot whose code never comes back, or takes far
// longer than its limit of work allows (src/guest-pilot.ts says how that can be), is stopped with its thread and
// disqualified: the bouts it was in don't count for anybody.

import { availableParallelism } from 'node:os';
import { Worker } from 'node:worker_threads';
import { MAX_SECONDS, type Bout, type Entrant, type Result } from './bouts.ts';
import type { Orders } from './bout-worker.ts';

/**
 * How long a pilot's code may run in one bout, in milliseconds. One that uses all the work it may in every decision of the
 * longest bout, on the costliest things, was measured at up to 200 seconds. This leaves room for a slow or busy machine.
 */
const PATIENCE = 900_000;
/** How often we look who is at it. Being found at it this many times running, or not, is how we measure that time. */
const LOOKS = 60;

export interface Flown { results: Result[]; /** Those who took too long: their places in the list. */ disqualified: number[] }

/** `seconds`: when a fight nobody has won is a draw. */
export interface Limits { threads?: number; patience?: number; seconds?: number }

export async function flyAll(entrants: Entrant[], bouts: readonly Bout[], { threads = availableParallelism(), patience = PATIENCE, seconds = MAX_SECONDS }: Limits = {}): Promise<Flown> {
  const flown: Result[] = [], out = new Set<number>();
  let next = 0;
  // (Bouts of somebody who is out are skipped. If two pilots hang, and one of them only against the other, how the threads take turns can decide whether it is found out.)
  const counts = (b: Bout) => !b.seats.some((n) => out.has(n));

  const lane = async (): Promise<void> => {
    while (next < bouts.length) await new Promise<void>((resolve, reject) => {
      const thinking = new Int32Array(new SharedArrayBuffer(4));
      const worker = new Worker(new URL('./bout-worker.ts', import.meta.url), { workerData: { entrants, thinking, seconds } satisfies Orders });
      let at = -1, found = [0, 0];
      const done = (error?: unknown) => { clearInterval(watch); void worker.terminate(); if (error) reject(error as Error); else resolve(); };
      const more = () => {
        while (next < bouts.length && !counts(bouts[next])) next++;
        if (next >= bouts.length) return done();
        at = next++;
        found = [0, 0];
        worker.postMessage(bouts[at]);
      };
      const watch = setInterval(() => {
        const seat = Atomics.load(thinking, 0) - 1;
        if (seat >= 0 && ++found[seat] >= LOOKS) { out.add(bouts[at].seats[seat]); done(); }
      }, patience / LOOKS);
      worker.on('message', (result: Result) => { flown[at] = result; more(); });
      worker.on('error', done);
      more();
    });
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(threads, bouts.length)) }, lane));
  return { results: bouts.flatMap((b, n) => (flown[n] && counts(b) ? [flown[n]] : [])), disqualified: [...out].sort((a, b) => a - b) };
}
