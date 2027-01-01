// Runs the texture jobs (src/render/textures/texgen.ts lists them) in a small pool of Web Workers,
// so a match's sky and planet are made on several cores at once while the
// page stays responsive. Where workers can't start, the same code runs here
// on the main thread instead: slower, same pixels.

import { runHere, type JobReply, type JobRequest, type JobResult, type TextureJob } from './texgen.ts';
import { reportError, reportPlayerProblem } from '../../telemetry/telemetry.ts';
import { clamp } from '../../maths/util.ts';

export type { TextureJob, JobResult };

interface Pending {
  job: TextureJob;
  resolve: (r: ReturnType<typeof runHere>) => void;
  reject: (e: Error) => void;
}

/** Enough workers to use most cores, leaving one for the page. */
const POOL_SIZE = clamp((globalThis.navigator?.hardwareConcurrency ?? 4) - 1, 1, 8);

let workers: Worker[] | null = null;
let broken = typeof Worker === 'undefined';
let nextId = 1;
let turn = 0;
const pending = new Map<number, Pending>();

/** Use no workers from now on: this browser can't, or their file didn't come. If it is their code that `failed`, that is an error. */
function giveUp(why: unknown, failed?: Error): void {
  if (broken) return;
  broken = true;
  console.warn('Texture workers do not run; making textures on the main thread instead.', why);
  if (failed) reportError(failed, { where: 'texture worker' });
  else reportPlayerProblem(new Error('The texture workers do not run, so pictures take longer', { cause: why }), {});
}

function settleHere(p: Pending): void {
  try {
    p.resolve(runHere(p.job));
  } catch (err) {
    p.reject(err as Error);
  }
}

let inFlight = 0;
/** How many texture jobs are not done yet (the UI tests wait for none, so a picture they compare doesn't change under them). */
export const jobsInFlight = () => inFlight;

/** Make a texture's pixels in a worker (or here, if workers can't run). */
export function runJob<J extends TextureJob>(job: J): Promise<JobResult<J>> {
  inFlight++;
  return startJob(job).finally(() => inFlight--);
}

function startJob<J extends TextureJob>(job: J): Promise<JobResult<J>> {
  return new Promise((resolve, reject) => {
    const p: Pending = { job, resolve: resolve as Pending['resolve'], reject };
    if (!broken) {
      try {
        workers ??= startWorkers();
      } catch (err) {
        giveUp(err);
      }
    }
    if (broken || !workers) {
      setTimeout(() => settleHere(p));
      return;
    }
    const id = nextId++;
    pending.set(id, p);
    workers[turn++ % workers.length].postMessage({ id, job } satisfies JobRequest);
  });
}

function startWorkers(): Worker[] {
  return Array.from({ length: POOL_SIZE }, () => {
    const w = new Worker(new URL('./texture-worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e: MessageEvent<JobReply>) => settle(e.data);
    // A worker that fails to load: stop using workers, and do what was sent to them here.
    w.onerror = (e) => abandonWorkers(e);
    return w;
  });
}

/** Ends the job that a worker replies to, with what it made or what went wrong. */
function settle(reply: JobReply): void {
  const p = pending.get(reply.id);
  if (!p) return;
  pending.delete(reply.id);
  if ('error' in reply) p.reject(sentError(reply));
  else p.resolve(reply.result);
}

/** The error a job threw in a worker, rebuilt from what it sent of it. */
const sentError = ({ error, name, stack }: Extract<JobReply, { error: string }>): Error =>
  Object.assign(new Error(error), name && { name }, stack && { stack });

function abandonWorkers(e: ErrorEvent): void {
  e.preventDefault();
  giveUp(e.message || 'the file did not load', crashOf(e));
  for (const w of workers ?? []) w.terminate();
  workers = null;
  const stuck = [...pending.values()];
  pending.clear();
  for (const p of stuck) settleHere(p);
}

/** What a worker's own code threw as it loaded; undefined if the worker didn't get that far. */
function crashOf({ message, filename, lineno, colno }: ErrorEvent): Error | undefined {
  // (There is no message if the file didn't come, and a SyntaxError if the browser can't read it.)
  if (!message || message.includes('SyntaxError')) return undefined;
  return Object.assign(new Error(message), {
    stack: `Error: ${message}\n    at worker (${filename}:${lineno}:${colno})`,
  });
}

/** Whether jobs run in workers, as far as is known: false once they have failed to start. */
export const workersRun = (): boolean => !broken;

/**
 * Run `count` jobs, only as many at once as there are workers, and stop once they are no longer `wanted` (null):
 * so what is asked for meanwhile, such as the next match's pictures, waits for a job or two, not for all of them.
 */
export async function runWhileWanted<J extends TextureJob>(
  count: number,
  job: (i: number) => J,
  wanted: () => boolean,
): Promise<JobResult<J>[] | null> {
  const results: JobResult<J>[] = [];
  let next = 0;
  const line = async () => {
    while (next < count && wanted()) {
      const i = next++;
      results[i] = await runJob(job(i));
    }
  };
  await Promise.all(Array.from({ length: Math.min(count, POOL_SIZE) }, line));
  return wanted() ? results : null;
}

/** How many pieces to cut a big picture into, so its rows are shared across the workers. */
const BANDS = Math.min(POOL_SIZE, 4);

/** Make a picture of `rows` rows in pieces: `job` makes rows y0 to y1. The pieces come back in order. */
export function runBands<J extends TextureJob>(
  rows: number,
  job: (y0: number, y1: number) => J,
): Promise<JobResult<J>[]> {
  return Promise.all(
    Array.from({ length: BANDS }, (_, b) =>
      runJob(job(Math.round((b * rows) / BANDS), Math.round(((b + 1) * rows) / BANDS))),
    ),
  );
}
