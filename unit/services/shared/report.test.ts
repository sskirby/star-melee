// What our services and jobs report to Sentry (services/shared/report.ts).
import '../../support/no-network.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { exceptionOf, report } from '../../../services/shared/report.ts';
import { sentryHears, type SentryEvent } from '../fakes/sentry.ts';

/** Where an error was, as it is reported: each place's file, and whether that is our own. */
const framesOf = (exception: ReturnType<typeof exceptionOf>) =>
  (exception as NonNullable<SentryEvent['exception']>).values[0].stacktrace.frames.map((f) => [f.filename, f.in_app]);

test("a place in an async function without a name has its file's name alone", () => {
  const cause = Object.assign(new Error('no'), {
    stack: 'Error: no\n    at async file:///worker.ts:3:9\n    at async node:internal/x:1:2',
  });
  assert.deepEqual(framesOf(exceptionOf('broken', cause)), [
    ['node:internal/x', false],
    ['file:///worker.ts', true],
  ]);
});

test("a job's report has the commit it ran on as its release", async (t) => {
  const events = sentryHears(t.mock),
    before = process.env.GITHUB_SHA;
  process.env.GITHUB_SHA = 'f00';
  t.after(() => {
    if (before === undefined) delete process.env.GITHUB_SHA;
    else process.env.GITHUB_SHA = before;
  });
  await report('check-failed', 'no', { service: 'leaderboard' });
  assert.equal(events[0].release, 'f00');
});
