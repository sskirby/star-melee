// Flies many bouts at once, a thread for each core. A pilot whose code never comes back, or takes far
// longer than its limit of work allows (pilots/guest-pilot.ts says how that can be), is stopped with its thread and
// disqualified: the bouts it was in don't count for anybody.

import { availableParallelism } from 'node:os';
import { Worker } from 'node:worker_threads';
import { MAX_SECONDS, type Bout, type Entrant, type Result } from './bouts.ts';
import type { Orders } from './bout-worker.ts';

/**
 * How long a pilot's code may keep a processor busy in one bout, in milliseconds. One that uses all the work it may in every decision
 * of the longest bout, on the costliest things, was measured at up to 200 seconds. This leaves room for a slow machine.
 */
const PATIENCE = 900_000;
/** How many times we look who is at it before that time can be up. */
const LOOKS = 60;
/** Processor time can grow in steps, of up to this many milliseconds: a look always has room for one. */
const TICK = 10;

/**
 * Adds up how long each pilot's code ran in one bout, from looks at who is at it. Time in which the machine was busy with something
 * else, and the thread had to wait, is nobody's fault: only what the thread's processor time grew by counts.
 */
export class ThinkingTime {
  private readonly spent = [0, 0];
  private readonly patience: number;
  private before: number;

  /** `cpu`: the thread's processor time so far, in milliseconds. */
  constructor(patience: number, cpu: number) {
    this.patience = patience;
    this.before = cpu;
  }

  /** `seat`: whose code is running now, or -1. Answers whether that pilot has used up its time. */
  look(seat: number, cpu: number): boolean {
    // (No look counts for more than its share, so one that comes late doesn't put all that went before on whoever is at it.)
    const ran = Math.min(cpu - this.before, Math.max(this.patience / LOOKS, TICK));
    this.before = cpu;
    if (seat < 0) return false;
    this.spent[seat] += ran;
    // (Sixty sixtieths can add up to a hair less than one.)
    return this.spent[seat] >= this.patience * (1 - 1e-9);
  }
}

export interface Flown {
  results: Result[];
  /** Those who took too long: their places in the list. */
  disqualified: number[];
}

/** `seconds`: when a fight nobody has won is a draw. */
export interface Limits {
  threads?: number;
  patience?: number;
  seconds?: number;
  /** What flies the bouts, for tests. */
  worker?: URL;
}

/** Looks at a thread every `every` milliseconds, one look at a time. One that has just been stopped can't say, which is no failure. */
function keepLooking(look: () => Promise<void>, every: number, failed: (e: unknown) => void): NodeJS.Timeout {
  let looking = false;
  return setInterval(() => {
    if (looking) return;
    looking = true;
    look()
      .catch((e) => {
        if ((e as NodeJS.ErrnoException).code !== 'ERR_WORKER_NOT_RUNNING') failed(e);
      })
      .finally(() => {
        looking = false;
      });
  }, every);
}

export async function flyAll(
  entrants: Entrant[],
  bouts: readonly Bout[],
  {
    threads = availableParallelism(),
    patience = PATIENCE,
    seconds = MAX_SECONDS,
    worker: file = new URL('./bout-worker.ts', import.meta.url),
  }: Limits = {},
): Promise<Flown> {
  const flown: Result[] = [],
    out = new Set<number>();
  let next = 0;
  // (Bouts of somebody who is out are skipped. If two pilots hang, and one of them only against the other, how the threads take turns can decide whether it is found out.)
  const counts = (b: Bout) => !b.seats.some((n) => out.has(n));

  const lane = async (): Promise<void> => {
    while (next < bouts.length)
      await new Promise<void>((resolve, reject) => {
        const thinking = new Int32Array(new SharedArrayBuffer(4));
        const worker = new Worker(file, { workerData: { entrants, thinking, seconds } satisfies Orders });
        let at = -1,
          time = new ThinkingTime(patience, 0),
          cpu = 0,
          over = false;
        const done = (error?: unknown) => {
          over = true;
          clearInterval(watching);
          void worker.terminate();
          if (error) reject(error as Error);
          else resolve();
        };
        const more = () => {
          while (next < bouts.length && !counts(bouts[next])) next++;
          if (next >= bouts.length) return done();
          at = next++;
          time = new ThinkingTime(patience, cpu);
          worker.postMessage(bouts[at]);
        };
        const look = async () => {
          const { user, system } = await worker.cpuUsage(),
            seat = Atomics.load(thinking, 0) - 1;
          cpu = (user + system) / 1000;
          if (!over && time.look(seat, cpu)) {
            out.add(bouts[at].seats[seat]);
            done();
          }
        };
        const watching = keepLooking(look, patience / LOOKS, (e) => {
          if (!over) done(e);
        });
        worker.on('message', (result: Result) => {
          flown[at] = result;
          more();
        });
        worker.on('error', done);
        more();
      });
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(threads, bouts.length)) }, lane));
  return {
    results: bouts.flatMap((b, n) => (flown[n] && counts(b) ? [flown[n]] : [])),
    disqualified: [...out].sort((a, b) => a - b),
  };
}
