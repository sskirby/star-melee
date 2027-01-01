// What our services and jobs report to Sentry (services/shared/report.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { exceptionOf, report } from '../../../services/shared/report.ts';

test("a place in an async function without a name has its file's name alone", () => {
  const cause = Object.assign(new Error('no'), {
    stack: 'Error: no\n    at async file:///worker.ts:3:9\n    at async node:internal/x:1:2',
  });
  const {
    values: [
      {
        stacktrace: { frames },
      },
    ],
  } = exceptionOf('broken', cause) as { values: { stacktrace: { frames: { filename: string; in_app: boolean }[] } }[] };
  assert.deepEqual(
    frames.map((f) => [f.filename, f.in_app]),
    [
      ['node:internal/x', false],
      ['file:///worker.ts', true],
    ],
  );
});

test("a job's report has the commit it ran on as its release", async (t) => {
  const events: { release?: string }[] = [],
    before = process.env.GITHUB_SHA;
  t.mock.method(globalThis, 'fetch', async (_: string, init: RequestInit) => {
    events.push(JSON.parse((init.body as string).split('\n')[2]));
    return new Response('{}');
  });
  process.env.GITHUB_SHA = 'f00';
  t.after(() => {
    if (before === undefined) delete process.env.GITHUB_SHA;
    else process.env.GITHUB_SHA = before;
  });
  await report('check-failed', 'no', { service: 'leaderboard' });
  assert.equal(events[0].release, 'f00');
});
