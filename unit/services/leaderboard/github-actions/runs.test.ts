// The job that plays the leaderboard's runs again (services/leaderboard/github-actions/runs.ts): which releases count, its verdicts, and what the owner hears of them.
import '../../../support/chance.ts';
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  check,
  readVerdicts,
  releaseProblem,
  reportRuns,
  save,
  take,
  type Checked,
} from '../../../../services/leaderboard/github-actions/runs.ts';
import { bare, branch, first, git, inOneFolder, repo, DAY, START } from './releases.set-up.ts';
import type { SentRun } from '../../../../src/leaderboard/sent-run.ts';
import { RUN, service, passes, BROKEN } from '../cloudflare/worker.set-up.ts';
import { sentryEvent } from '../../fakes/sentry.ts';

/**
 * The check of five runs has saved what it found: one passed, one broke down, one came to other points, one is no run
 * and one had no time. `sent`: what went to Sentry. `answers`: what Sentry says to what comes next.
 */
async function reported(t: TestContext) {
  const sent: { url: string; body: string }[] = [],
    sentry = { answers: () => new Response('{}') };
  t.mock.method(console, 'error', () => {});
  t.mock.method(globalThis, 'fetch', async (url: string, { body }: RequestInit) => {
    sent.push({ url, body: body as string });
    return sentry.answers();
  });
  const s = service(),
    verdicts: Checked[] = [
      passes(1),
      { id: 2, ...BROKEN },
      passes(3, 5),
      { id: 4, problem: 'not a run' },
      { id: 5, late: true },
    ];
  for (let seed = 1; seed <= 5; seed++) await s.post({ ...RUN, seed, name: 'Pilot' });
  await take(s.query, Date.now());
  const other = await save(s.query, verdicts);
  await reportRuns(verdicts, other);
  return { ...s, sent, sentry, verdicts, other };
}

test('saving names the runs that came to other points, also when the job is run again', async (t) => {
  const s = await reported(t);
  assert.deepEqual(s.other, [3]);
  assert.deepEqual(await save(s.query, s.verdicts), [3]);
});

test('the owner hears of runs whose replay breaks down, and of runs that came to other points', async (t) => {
  const events = (await reported(t)).sent.map(({ body }) => sentryEvent(body));
  assert.deepEqual(
    events.map((e) => [e.message, e.level, e.environment, e.fingerprint]),
    [
      [
        'The replay of 1 of 4 leaderboard runs broke down',
        'error',
        'leaderboard',
        ['leaderboard', 'replay-broke-down'],
      ],
      [
        '1 of 4 leaderboard runs came to other points than they were sent with',
        'error',
        'leaderboard',
        ['leaderboard', 'other-points'],
      ],
    ],
  );
  assert.deepEqual([events[0].extra.broken, events[1].extra.runs], [[{ run: 2, problem: BROKEN.problem }], [3]]);
});

test('the report of the check goes to Sentry as its events do', async (t) => {
  const [first] = (await reported(t)).sent;
  assert.match(
    first.url,
    /^https:\/\/o\d+\.ingest\.us\.sentry\.io\/api\/\d+\/envelope\/\?sentry_version=7&sentry_key=[0-9a-f]{32}$/,
  );
  assert.match(first.body, /^\{"event_id":"[0-9a-f]{32}"\}\n\{"type":"event"\}\n/);
});

test('the report of the check names no player', async (t) => {
  const bodies = (await reported(t)).sent.map((r) => r.body).join();
  assert.ok(!bodies.includes('Pilot'), bodies);
});

test('good runs, and those there was no time for, are not reported', async (t) => {
  const s = await reported(t);
  s.sent.length = 0;
  await reportRuns([passes(1), { id: 5, late: true }], []);
  assert.deepEqual(s.sent, []);
});

test("Sentry's trouble is not the check's", async (t) => {
  const s = await reported(t);
  s.sentry.answers = () => {
    throw new Error('Sentry is down');
  };
  await reportRuns(s.verdicts, s.other);
});

test('the verdicts of the job that replays runs are not taken on trust', () => {
  const good: Checked[] = [
    passes(1),
    passes(4, 5, 1, null),
    { id: 2, problem: 'x' },
    { id: 3, problem: 'y', broken: true },
    { id: 5, late: true },
  ];
  assert.deepEqual(readVerdicts(JSON.stringify(good)), good);
  for (const bad of [
    { problem: 'x' },
    { id: 1, played: { points: 5 } },
    { ...passes(1), id: 'x' },
    { id: 1, played: { season: 1, points: 1, won: 1, of: 8, repairs: 0, upgrades: [5] }, balance: 1 },
    { ...passes(1), balance: 'x' },
    { ...passes(1), balance: undefined },
  ]) {
    assert.throws(() => readVerdicts(JSON.stringify([bad])));
  }
});

/** Why the leaderboard would not take a run of this release, this many days on. */
const problem = (release: string, day: number) => releaseProblem(repo, release, START + day * DAY, 'main');

test('a release counts until a while after the next one came', () => {
  assert.equal(problem(first, 9), null);
  assert.ok(problem(first, 11)!.includes('replaced long ago'), problem(first, 11)!);
});

test('the newest release counts, however old', () => {
  assert.equal(problem(git('rev-parse', 'main'), 1000), null);
});

test('what was on a branch is no next release', () => {
  assert.equal(problem(first, 10), null); // the next release came on day 3, and the branch's commit on day 2
});

for (const [what, release, why] of [
  ['a commit on a branch', branch, /not on main/],
  ['a commit that there is not', 'b'.repeat(40), /no such release/],
  ["what is no commit's name", '--output=x', /no release/],
] as const) {
  test(`${what} does not count as a release`, () => assert.match(problem(release, 3)!, why));
}

/** The run that the check tries itself on. */
const goodRun = () =>
  JSON.parse(
    readFileSync(new URL('../../../../services/leaderboard/github-actions/good-run.json', import.meta.url), 'utf8'),
  ) as SentRun;

test('a run of a release from before src/ had directories is still played again', () => {
  const run = { ...goodRun(), release: inOneFolder, points: 7, id: 1, sentAt: START + 4 * DAY };
  const [played, daily] = check(repo, [run, { ...run, id: 2, day: 5 }], { main: 'main', first: bare });
  assert.ok('played' in played && played.played.points === 7, JSON.stringify(played));
  assert.ok('played' in daily, `a daily run: ${JSON.stringify(daily)}`);
});

/**
 * A repository that has `release` and the main it is on: ours, or else a copy of main from GitHub, which is gone after
 * the test. Skips the test, and gives nothing, where there is neither history nor network.
 */
function historyWith(t: TestContext, release: string): { from: string; main: string } | undefined {
  const root = path.join(import.meta.dirname, '../../../..');
  const git = (...args: string[]) => spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  if (
    git('rev-parse', '--is-shallow-repository').stdout.trim() === 'false' &&
    git('merge-base', '--is-ancestor', release, 'origin/main').status === 0
  )
    return { from: root, main: 'origin/main' };
  // CI has only the newest commit, so it takes main's history from GitHub, into a folder of its own.
  const from = mkdtempSync(path.join(os.tmpdir(), 'star-main-'));
  t.after(() => rmSync(from, { recursive: true, force: true }));
  const { status, stderr } = git(
    'clone',
    '-q',
    '--bare',
    '--filter=blob:none',
    '--single-branch',
    '--branch',
    'main',
    git('remote', 'get-url', 'origin').stdout.trim(),
    from,
  );
  if (status !== 0 && !process.env.CI) {
    t.skip('no history and no network');
    return;
  }
  assert.equal(status, 0, stderr);
  return { from, main: 'main' };
}

test('the run that the check tries itself on is good', (t) => {
  const good = goodRun(),
    history = historyWith(t, good.release);
  if (!history) return;
  const [verdict] = check(history.from, [{ ...good, id: 1, sentAt: 0 }], { main: history.main });
  assert.ok('played' in verdict && verdict.played.points === good.points, JSON.stringify(verdict));
});
