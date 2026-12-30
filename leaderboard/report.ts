// Tells the owner through Sentry that something is wrong with the leaderboard: the service (worker.ts) and the job that
// checks runs (tools/leaderboard.ts) use this. Never put a player's name in a report.

import { SENTRY_DSN } from '../src/sentry-dsn.ts';

/** What can be wrong. Sentry keeps the reports of each kind together, and mails about the first. */
export type Trouble =
  /** The replay of a run broke down: that run is bad, or the machine or the release is. */
  | 'replay-broke-down'
  /** A replay came to other points than the run was sent with. */
  | 'other-points'
  /** The check itself failed. */
  | 'check-failed'
  /** Claude doesn't answer, or not with a verdict, so names are on the list unjudged. */
  | 'names-not-judged'
  /** GitHub doesn't start the check. */
  | 'check-not-started'
  /** The service's timer can't do its work: starting the check, deleting old runs, or counting them. */
  | 'timer-failed'
  /** The service broke down over a request, which was answered with a bare 500. */
  | 'request-failed';

/** The words and the place of an error, as Sentry has them: its `frames` begin with the outermost. */
export function exceptionOf(message: string, cause: unknown): object {
  const { name = 'Error', stack = '' } = cause instanceof Error ? cause : {};
  const frames = [...stack.matchAll(/^\s+at (?:async )?(?:(.+?) \()?(.+?):(\d+):(\d+)\)?$/gm)]
    .map(([, fn, filename, lineno, colno]) => ({ function: fn ?? '?', filename, lineno: Number(lineno), colno: Number(colno), in_app: !filename.startsWith('node:') })).reverse();
  const said = cause instanceof Error ? cause.message : String(cause);
  return { values: [{ type: name, value: `${message}: ${said}`, ...(frames.length && { stacktrace: { frames } }) }] };
}

/** What a report can say of its trouble. `cause`: the error behind it, for its stack. `release`: what runs: the commit of a job on GitHub, or the version of the service. */
export interface About { extra?: Record<string, unknown>; cause?: unknown; release?: string }

/** Send a report. Never throws: a report that fails must not stop what it is about. */
export async function report(trouble: Trouble, message: string, { extra = {}, cause, release = globalThis.process?.env.GITHUB_SHA }: About = {}): Promise<void> {
  const { origin, username, pathname } = new URL(SENTRY_DSN);
  const event = { level: 'error', environment: 'leaderboard', platform: cause === undefined ? 'other' : 'javascript', message, release, fingerprint: ['leaderboard', trouble], tags: { trouble }, extra, ...(cause !== undefined && { exception: exceptionOf(message, cause) }) };
  try {
    const res = await fetch(`${origin}/api${pathname}/envelope/?sentry_version=7&sentry_key=${username}`, {
      method: 'POST',
      body: [{ event_id: crypto.randomUUID().replaceAll('-', '') }, { type: 'event' }, event].map((part) => JSON.stringify(part)).join('\n'),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) console.error(`Sentry did not take the report: ${res.status}`);
  } catch (e) { console.error('Sentry did not take the report:', e); }
}
