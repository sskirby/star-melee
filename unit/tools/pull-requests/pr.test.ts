import '../../support/no-network.ts';
import { describe, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { cleanUp, deployFor, stampsCheck, standing, whatFailed } from '../../../tools/pull-requests/pr.ts';
import type { Check, Run, Status } from '../../../tools/pull-requests/pr.ts';
import { ticketText } from '../../../tools/pull-requests/merge-queue.ts';
import { runPr } from './fakes/gh.ts';
import { assertSays } from '../../support/says.ts';
import { gitIn } from '../../support/git.ts';

const check = (id: number, name: string, conclusion: string | null): Check => ({
  id,
  name,
  status: conclusion ? 'completed' : 'in_progress',
  conclusion,
  html_url: '',
});

/** How a PR with these checks stands, by their names, if "CI passed" is needed. */
function names(checks: Check[]) {
  const { failed, waiting } = standing(checks, ['CI passed']);
  return { failed: failed.map((c) => c.name), waiting };
}

test("a PR's checks are over when all have finished and the needed ones are there", () => {
  assert.deepEqual(names([]), { failed: [], waiting: ['CI passed'] });
  assert.deepEqual(names([check(1, 'unit', 'success'), check(2, 'tla', 'skipped'), check(3, 'ui (1)', null)]), {
    failed: [],
    waiting: ['ui (1)', 'CI passed'],
  });
  assert.deepEqual(names([check(1, 'unit', 'success'), check(2, 'CI passed', 'success')]), { failed: [], waiting: [] });
});

test('the newer run of a check counts', () => {
  assert.deepEqual(
    names([check(9, 'unit', 'success'), check(1, 'unit', 'failure'), check(10, 'CI passed', 'success')]),
    { failed: [], waiting: [] },
  );
  for (const bad of ['failure', 'cancelled', 'timed_out'])
    assert.deepEqual(names([check(1, 'CI passed', 'success'), check(2, 'CI passed', bad)]), {
      failed: ['CI passed'],
      waiting: [],
    });
});

test("the stamps are read from the newest status that the workflow set, and nobody else's", () => {
  const read = (...statuses: Status[]) => {
    const c = stampsCheck(statuses);
    return c && [c.status, c.conclusion];
  };
  assert.equal(read(), undefined);
  assert.equal(read(stamps('success', 'sskirby')), undefined);
  assert.equal(read({ ...stamps('success'), context: 'Other' }), undefined);
  assert.deepEqual(read(stamps('success', 'sskirby'), stamps('pending'), stamps('success')), ['in_progress', null]);
  assert.deepEqual(read(stamps('success'), stamps('pending')), ['completed', 'success']);
});

/** A job's log as GitHub gives it: a time before each line. */
const log = (text: string) =>
  text
    .split('\n')
    .map((l) => `2026-12-22T07:00:00.1234567Z ${l}`)
    .join('\n');

const BROWSER = `Running 2 tests using 1 worker
  \u001b[32m✓\u001b[39m  1 [chromium] › e2e/ui/menu.spec.ts:5:1 › the menu opens (1.0s)
##[error]  1) [chromium] › e2e/pause.spec.ts:26:1 › pausing dims the arena

  1) [chromium] › e2e/pause.spec.ts:26:1 › pausing dims the arena

    \u001b[31mError: expected 1, got 30\u001b[39m
        at e2e/pause.spec.ts:87:27

    Error Context: test-results/pause/error-context.md

  1 failed
    [chromium] › e2e/pause.spec.ts:26:1 › pausing dims the arena
  1 passed (2.0m)
##[error]Process completed with exit code 1.
##[group]Run the failed tests again
`;

test('a failed browser test is shown with its error and none of the rest of the log', () => {
  const failed =
    '  1) [chromium] › e2e/pause.spec.ts:26:1 › pausing dims the arena\n    Error: expected 1, got 30\n        at e2e/pause.spec.ts:87:27';
  assert.equal(whatFailed(log(`${BROWSER}  1 failed\n`)), failed);
  assert.equal(
    whatFailed(log(`${BROWSER}  1 passed (6.1s)\n`)),
    `${failed}\nRun again on the same commit, it passed: a flaky test.`,
  );
});

/** The log of a job of unit tests, of which so many failed. */
function unitLog(failures: number): string {
  const failing = (n: number) =>
    `✖ rule ${n} (1.3ms)\n  AssertionError: numbers\n\n  1 !== 2\n\n      at TestContext.<anonymous> (file:///a.test.ts:2:49)\n      at Test.run (node:internal/test_runner/test:1447:25)\n      at more (node:internal/x:1:1)\n`;
  const all = Array.from({ length: failures }, (_, i) => `test at a.test.ts:${i}:1\n${failing(i + 1)}`).join('\n');
  return log(
    `✔ good (2ms)\n✖ rule 1 (1.3ms)\nℹ fail ${failures}\n\n✖ failing tests:\n\n${all}\n##[error]Process completed with exit code 1.\nPost job cleanup.\n`,
  );
}

test('failed unit tests are shown with their errors, up to five', () => {
  assert.equal(
    whatFailed(unitLog(1)),
    '✖ rule 1 (1.3ms)\n  AssertionError: numbers\n  1 !== 2\n      at TestContext.<anonymous> (file:///a.test.ts:2:49)',
  );
  assert.match(whatFailed(unitLog(7)), /rule 5 .*\n\.\.\.and 2 more$/s);
});

test('a job that failed over its types is shown by the type errors', () => {
  assert.equal(
    whatFailed(
      log(
        'Run npx tsc\nsrc/a.ts(1,2): error TS2551: No such thing.\n##[error]Process completed with exit code 2.\nPost job cleanup.\n',
      ),
    ),
    'src/a.ts(1,2): error TS2551: No such thing.',
  );
});

test('a job that failed some other way is shown by its last lines before it stopped', () => {
  const steps = Array.from({ length: 40 }, (_, i) => `step ${i}`).join('\n');
  const shown = whatFailed(log(`${steps}\n##[error]Error: two artifacts\nPost job cleanup.\ngit version 2\n`));
  assert.ok(shown.endsWith('step 39\n##[error]Error: two artifacts'));
  assert.equal(shown.split('\n').length, 14);
});

/** A log that goes on long after what is wrong, and stops. */
const states = Array.from({ length: 60 }, (_, i) => `State ${i}`).join('\n');
const failedAt = (text: string) => log(`${text}\n##[error]Process completed with exit code 1.\n`);

/** What the tests print of a file that does not load. */
const NOT_LOADED = `✔ good (5ms)\nfile:///b.test.ts:2\nthrow new Error('config broken');\n      ^\n\nError: config broken\n    at file:///b.test.ts:2:7\n${'    at deeper (file:///b.test.ts:3:3)\n'.repeat(20)}\nNode.js v26.15.0\n✖ b.test.ts (102ms)\nℹ fail 1\n\n✖ failing tests:\n\ntest at b.test.ts:1:1\n✖ b.test.ts (102ms)\n  'test failed'`;

test('a test file that did not load is shown with its error', () => {
  assert.match(whatFailed(failedAt(NOT_LOADED)), /^✖ b\.test\.ts.*Error: config broken/s);
});

test('a model of online play that failed is shown with what it found', () => {
  assert.match(
    whatFailed(failedAt(`✔ Match.Room: no errors\n✖ Match.Duel\nError: Invariant Agree is violated.\n${states}`)),
    /^✖ Match\.Duel\nError: Invariant Agree is violated\./,
  );
});

test('a failed check of the live site is shown with its error alone', () => {
  assert.match(
    whatFailed(failedAt(`  1) site.spec.ts:9:1 › the site plays\n\n    Error: no menu\n\n  1 failed\n${states}`)),
    /^ {2}1\) site\.spec\.ts:9:1 › the site plays\n {4}Error: no menu$/,
  );
});

test('a commit whose deploy came to nothing goes by the newest one', () => {
  const deploy = (id: number, conclusion: string | null): Run => ({
    id,
    head_sha: `c${id}`,
    status: conclusion ? 'completed' : 'in_progress',
    conclusion,
    html_url: '',
  });
  const own = (conclusion: string | null) => deployFor(deploy(4, conclusion), deploy(6, null)).id;
  assert.deepEqual([own('success'), own(null), own('cancelled'), own('failure')], [4, 4, 6, 6]);
});

// ---- The commands, with a stand-in for GitHub ----

const HEAD = 'a'.repeat(40),
  MERGED = 'b'.repeat(40);
const STAMPED = `**Reviewed** at ${HEAD}: fine\n**Verified** at ${HEAD}: fine`;
const PULL = {
  number: 7,
  title: 'Flak',
  state: 'open',
  draft: false,
  merged: false,
  mergeable_state: 'clean',
  body: STAMPED,
  author_association: 'OWNER',
  head: { sha: HEAD },
  base: { ref: 'main', repo: { full_name: 'sskirby/any-name' } },
};
const GREEN = [
  check(1, 'unit', 'success'),
  check(2, 'CI passed', 'success'),
  check(3, 'Look for the stamps', 'success'),
];
const stamps = (state: string, login = 'github-actions[bot]'): Status => ({
  id: 1,
  context: 'Reviewed and verified',
  state,
  description: `It is ${state}`,
  target_url: null,
  creator: { login },
});
const TICKET = { id: 70, body: ticketText(7), updated_at: '2026-12-23T09:00:00Z', author_association: 'OWNER' };
const DEPLOY = { id: 5, head_sha: MERGED, status: 'completed', conclusion: 'success', html_url: '' };

/** GitHub's answers by address (a list is one answer after another, the last for good). An address with none is a 404. */
const github = (pull: object, checks: Check[][], more: Record<string, unknown[]> = {}): Record<string, unknown[]> => ({
  'pulls/7': [{ ...PULL, ...pull }],
  'pulls/7/reviews?per_page=100': [[{ body: 'Adversarial review: fine', author_association: 'OWNER' }]],
  'pulls/7/files?per_page=100&page=1': [[{ filename: 'src/ai/ai.ts' }]],
  [`commits/${HEAD}/check-runs?per_page=100`]: checks.map((check_runs) => ({ check_runs })),
  [`commits/${HEAD}/statuses?per_page=100`]: [[stamps('success'), stamps('pending')]],
  [`compare/${HEAD}...main?per_page=1`]: [{ ahead_by: 0, files: [] }],
  'issues/292/comments': [TICKET],
  'issues/292/comments?per_page=100&page=1': [[], [TICKET]],
  'issues/comments/70': [TICKET],
  'pulls/7/merge': [{ sha: MERGED }],
  [`actions/workflows/pages.yml/runs?head_sha=${MERGED}&per_page=1`]: [{ workflow_runs: [DEPLOY] }],
  'actions/workflows/pages.yml/runs?branch=main&per_page=1': [{ workflow_runs: [DEPLOY] }],
  ...more,
});

/** Runs tools/pull-requests/pr.ts with these answers. Returns what it printed, whether it succeeded, and whether it merged. */
async function pr(answers: Record<string, unknown[]>, ...args: string[]) {
  const folder = mkdtempSync(path.join(tmpdir(), 'star-gh-')),
    asked: string[] = [];
  try {
    const { ok, said } = await runPr(
      folder,
      (gh) => {
        const url = gh.find((a) => a.startsWith('repos/'))!.replace('repos/{owner}/{repo}/', ''),
          list = answers[url];
        asked.push(url);
        if (!list) throw new Error('gh: Not Found (HTTP 404)');
        const answer = list[Math.min(list.length, asked.filter((a) => a === url).length) - 1];
        return typeof answer === 'string' ? answer : JSON.stringify(answer);
      },
      args,
    );
    return { ok, said, merged: asked.includes('pulls/7/merge') };
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

/** Checks how the first lines of what the command said begin. */
function assertLinesBegin(said: string, ...beginnings: string[]): void {
  const lines = said.split('\n');
  assert.ok(
    beginnings.every((beginning, i) => lines[i]?.startsWith(beginning)),
    said,
  );
}
/** What GitHub answers when asked for the commit's statuses: one list after another, the last for good. */
const statusesInTurn = (...lists: Status[][]) => ({ [`commits/${HEAD}/statuses?per_page=100`]: lists });
const nineTimes = <T>(one: T): T[] => Array.from({ length: 9 }, () => one);
/** How the command begins when a check of the commit failed. */
const FAILED = 'Failed on aaaaaaa';

test('merge waits for the checks, merges, and says that it is live', async () => {
  const running = [check(1, 'unit', null)];
  // The first stamp left its check waiting, and the job for the second is slow to start. A red job of the check's name is from before it was a status.
  const statuses = statusesInTurn([], [stamps('pending')], [stamps('pending')], [stamps('success'), stamps('pending')]);
  const { ok, said, merged } = await pr(
    github({}, [running, [...GREEN, check(4, 'Reviewed and verified', 'failure')]], statuses),
    'merge',
    '7',
  );
  assert.ok(ok && merged, said);
  assertLinesBegin(said, 'Merged PR 7 ', 'bbbbbbb is live', 'Sentry has no new error');
});

test('merge asks again when GitHub gives an empty answer', async () => {
  const answers = github({}, [GREEN], { 'issues/292/comments?per_page=100&page=1': ['', [], [TICKET]] });
  answers['pulls/7'].unshift('');
  const { ok, said, merged } = await pr(answers, 'merge', '7');
  assert.ok(ok && merged, said);
});

const statusList = (...list: Status[]) => statusesInTurn(list);
/** The job that looks for the stamps was cancelled. */
const CANCELLED = [...GREEN.slice(0, 2), check(3, 'Look for the stamps', 'cancelled')];
/** A PR that gets a new commit while the command waits for its checks. */
function pushedMeanwhile() {
  const pushed = github({}, [[check(1, 'unit', null)]]),
    next = 'c'.repeat(40);
  pushed['pulls/7'].push({ ...PULL, head: { sha: next } });
  pushed[`commits/${next}/check-runs?per_page=100`] = [{ check_runs: [] }];
  pushed[`commits/${next}/statuses?per_page=100`] = [[]];
  return pushed;
}

describe('merge waits', { concurrency: true }, () => {
  test("merge waits a little for the stamps' job to start again", async () => {
    const again = await pr(
      github({}, [CANCELLED, CANCELLED, [...CANCELLED, check(5, 'Look for the stamps', 'success')]]),
      'merge',
      '7',
    );
    assert.ok(again.ok && again.merged, again.said);
  });

  // CI is slow to be listed, for longer than the stamps' check gets once CI has passed.
  test("merge gives the stamps' check its time from when CI has passed, however long that took", async () => {
    const checks = [...nineTimes(GREEN.slice(0, 1)), GREEN],
      statuses = statusesInTurn(...nineTimes([stamps('pending')]), [stamps('success')]);
    const slow = await pr(github({}, checks, statuses), 'merge', '7');
    assert.ok(slow.ok && slow.merged, slow.said);
  });

  for (const [what, words, answers] of [
    [
      'its check goes on waiting',
      ['"Reviewed and verified" is still waiting (It is pending)', 'Edit the description'],
      github({}, [GREEN], statusList(stamps('pending'))),
    ],
    [
      'its check was never set',
      ['"Reviewed and verified" is still waiting (it was never set)'],
      github({}, [GREEN], statusList()),
    ],
    [
      "the stamps' job stays cancelled",
      [FAILED, 'Look for the stamps'],
      github({}, [[...CANCELLED, check(4, 'Reviewed and verified', 'failure')]], statusList(stamps('pending'))),
    ],
    ['the PR got a new commit meanwhile', ['got a new commit meanwhile'], pushedMeanwhile()],
  ] as const)
    test(`merge gives up, and says what is wrong, when ${what}`, async () => {
      const { ok, said, merged } = await pr(answers, 'merge', '7');
      assertSays(said, ...words);
      if (words[0] === FAILED) assert.ok(said.startsWith(FAILED), said);
      assert.ok(!ok && !merged, said);
    });
});

const RED = [...GREEN.slice(0, 1), check(9, 'CI passed', 'failure'), GREEN[2]];
const changes = (...list: object[]) => ({ 'pulls/7/files?per_page=100&page=1': [list] });
const MANY = Array.from({ length: 100 }, () => ({ filename: 'src/ai/ai.ts' }));

describe('merge refuses', { concurrency: true }, () => {
  for (const [what, words, answers] of [
    ['that lacks a stamp', ['no "Verified" stamp'], github({ body: STAMPED.split('\n')[0] }, [GREEN])],
    ['with a red check', [FAILED], github({}, [RED])],
    // (So their check goes on waiting.)
    [
      "whose stamps' job broke",
      [FAILED, 'Look for the stamps'],
      github({}, [[...GREEN.slice(0, 2), check(3, 'Look for the stamps', 'failure')]], statusList(stamps('pending'))),
    ],
    [
      'that goes into another branch than main',
      ['goes into flak, not main'],
      github({ base: { ref: 'flak', repo: { full_name: 'sskirby/any-name' } } }, [GREEN]),
    ],
    ['that is a draft', ['is a draft'], github({ draft: true }, [GREEN])],
    ['from outside the project', ['outside the project'], github({ author_association: 'NONE' }, [GREEN])],
    // (Main can't be brought into a fork, whether it is still there or not.)
    [
      'from a fork, in conflict with main',
      ['comes from a fork'],
      github({ mergeable_state: 'dirty', head: { sha: HEAD, repo: { full_name: 'someone/any-name' } } }, [[]]),
    ],
    [
      'from a fork that is gone',
      ['comes from a fork'],
      github({ mergeable_state: 'dirty', head: { sha: HEAD, repo: null } }, [[]]),
    ],
    [
      'that changes a workflow',
      ['changes .github/workflows/test.yml'],
      github({}, [GREEN], changes({ filename: '.github/workflows/test.yml' })),
    ],
    [
      'that moves a workflow away',
      ['changes old.yml'],
      github({}, [GREEN], changes({ filename: 'old.yml', previous_filename: '.github/workflows/test.yml' })),
    ],
    [
      'that changes the stamps tool, on the second page of its files',
      ['changes tools/pull-requests/stamp.ts'],
      github({}, [GREEN], {
        ...changes(...MANY),
        'pulls/7/files?per_page=100&page=2': [[{ filename: 'tools/pull-requests/stamp.ts' }]],
      }),
    ],
    [
      'that changes the merge queue',
      ['changes tools/pull-requests/merge-queue.ts'],
      github({}, [GREEN], changes({ filename: 'tools/pull-requests/merge-queue.ts' })),
    ],
    [
      'that changes what brings main in',
      ['changes tools/pull-requests/bring-in-main.ts'],
      github({}, [GREEN], changes({ filename: 'tools/pull-requests/bring-in-main.ts' })),
    ],
    [
      'that changes the stamps tool where it was before tools/ had directories',
      ['changes tools/stamp.ts'],
      github({}, [GREEN], changes({ filename: 'tools/stamp.ts' })),
    ],
  ] as const)
    test(`merge refuses a PR ${what}`, async () => {
      const { ok, said, merged } = await pr(answers, 'merge', '7');
      assertSays(said, ...words);
      if (words[0] === FAILED) assert.ok(said.startsWith(FAILED), said);
      assert.ok(!ok && !merged, said);
    });
});

/** A run of the checks that was stopped for a second one of the same commit, and that one: as it begins, and at its end. */
const STOPPED = [check(1, 'unit', 'cancelled'), check(2, 'CI passed', 'failure')],
  BEGUN = [...STOPPED, check(4, 'unit', null)],
  UNIT_PASSED = [...STOPPED, check(4, 'unit', 'success')],
  SECOND_PASSED = [...UNIT_PASSED, check(5, 'CI passed', 'success')];
/** `pr ci 7`, which is shown these checks, one list after another. */
const ci = (...checks: Check[][]) => pr(github({}, checks), 'ci', '7');

test('a run that was stopped for a second one of the same commit is not taken for the answer', async () => {
  const { ok, said } = await ci(STOPPED, STOPPED, BEGUN, UNIT_PASSED, SECOND_PASSED);
  assert.ok(ok, said);
});

test('a stopped run is not taken for the answer however long either run is at work before', async () => {
  const winding = [STOPPED[0], check(2, 'CI passed', null)];
  const slow = await Promise.all(
    [1, 2, 3, 4, 5, 6]
      .flatMap((n) => [
        [...Array<Check[]>(n).fill(winding), STOPPED, BEGUN, SECOND_PASSED],
        [STOPPED, ...Array<Check[]>(n).fill(BEGUN), UNIT_PASSED, SECOND_PASSED],
      ])
      .map((checks) => ci(...checks)),
  );
  assert.deepEqual(
    slow.filter((r) => !r.ok).map((r) => r.said),
    [],
  );
});

test('a stopped run that no second one follows has failed', async () => {
  const red = await ci(STOPPED);
  assert.match(red.said, /^Failed on aaaaaaa/);
});

describe('ci', { concurrency: true }, () => {
  const failed = { 'actions/jobs/1/logs': [log(`${'x'.repeat(2 << 20)}\n${BROWSER}  1 failed\n`)] };

  // Job 2 never started, so it has no log; and there is no "CI passed", as when the whole run is cancelled before it begins.
  test('ci shows every failure, also of a run that was cancelled before "CI passed" began', async () => {
    const { ok, said } = await pr(
      github({}, [[check(1, 'ui (1)', 'failure'), check(2, 'unit', 'cancelled')]], failed),
      'ci',
      '7',
    );
    assertSays(said, 'pausing dims the arena\n', 'unit: \n(It has no log');
    assert.equal(ok, false);
  });

  for (const [what, passes, words, answers] of [
    [
      'passes a PR in conflict with main whose checks passed',
      true,
      'CI passed on aaaaaaa',
      github({ mergeable_state: 'dirty' }, [GREEN]),
    ],
    [
      'says that a PR with no checks is in conflict with main',
      false,
      'in conflict with main',
      github({ mergeable_state: 'dirty' }, [[]]),
    ],
    [
      "passes whatever the stamps' job and check say",
      true,
      'CI passed on aaaaaaa',
      github({}, [
        [
          ...GREEN.slice(0, 2),
          check(3, 'Look for the stamps', 'failure'),
          check(4, 'Reviewed and verified', 'failure'),
        ],
      ]),
    ],
  ] as const)
    test(`ci ${what}`, async () => {
      const { ok, said } = await pr(answers, 'ci', '7');
      assert.ok(passes ? said.startsWith(words) : said.includes(words), said);
      assert.equal(ok, passes);
    });
});

test('live says at once that a commit has no deploy', async () => {
  const { said } = await pr(
    { [`actions/workflows/pages.yml/runs?head_sha=${HEAD}&per_page=1`]: [{ workflow_runs: [] }] },
    'live',
    HEAD,
  );
  assert.ok(said.includes('aaaaaaa has no deploy'), said);
});

test('live says how to repeat a deploy that failed', async () => {
  const run = { workflow_runs: [{ ...DEPLOY, conclusion: 'failure' }] };
  const { ok, said } = await pr(
    github({}, [], {
      [`actions/workflows/pages.yml/runs?head_sha=${MERGED}&per_page=1`]: [run],
      'actions/workflows/pages.yml/runs?branch=main&per_page=1': [run],
      'actions/runs/5/jobs?per_page=100': [{ jobs: [check(1, 'deploy', 'failure')] }],
    }),
    'live',
    MERGED,
  );
  assert.ok(!ok);
  assertSays(said, 'ended in failure', 'runs/5/rerun-failed-jobs');
});

// ---- Cleaning up ----

/** A main checkout and, in a worktree beside it, the branch `flak`, whose commit `merged` has been merged. */
function mergedBranch(t: TestContext) {
  const temporary = realpathSync(mkdtempSync(path.join(tmpdir(), 'star-clean-')));
  const root = path.join(temporary, 'main'),
    tree = path.join(temporary, 'flak');
  t.after(() => rmSync(temporary, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'tools'), { recursive: true });
  writeFileSync(path.join(root, 'tools/serve.ts'), 'console.log("up"); setInterval(() => {}, 1000);');
  writeFileSync(path.join(root, '.gitignore'), 'inner/\n');
  writeFileSync(path.join(root, 'tools/other.ts'), 'console.log("up"); setInterval(() => {}, 1000);');
  gitIn(root, 'init', '-q', '-b', 'main');
  gitIn(root, 'add', '.');
  gitIn(root, 'commit', '-q', '-m', 'one');
  gitIn(root, 'worktree', 'add', '-q', '-b', 'flak', tree);
  gitIn(tree, 'commit', '-q', '--allow-empty', '-m', 'two');
  const merged = gitIn(tree, 'rev-parse', 'HEAD');
  /** Cleaning up this branch, merged at `commit`, is refused, and leaves the worktree where it is. */
  const assertRefused = (why: RegExp, branch = 'flak', commit = merged) => {
    assert.throws(() => cleanUp(root, branch, commit), why);
    assert.ok(existsSync(tree));
  };
  return { root, tree, merged, assertRefused };
}

/** Servers running for that branch, from its root and from a folder in it, one for the main checkout, and another program. */
async function withServers(t: TestContext) {
  const repository = mergedBranch(t),
    { root, tree } = repository,
    children: ChildProcess[] = [];
  t.after(() => {
    for (const child of children) child.kill();
  });
  const node = async (cwd: string, file: string) => {
    const child = spawn(process.execPath, [file], { cwd, stdio: ['ignore', 'pipe', 'inherit'] });
    children.push(child);
    await once(child.stdout, 'data');
    return child;
  };
  const server = await node(tree, 'tools/serve.ts'),
    inFolder = await node(path.join(tree, 'tools'), 'serve.ts');
  const elsewhere = await node(root, 'tools/serve.ts'),
    other = await node(tree, 'tools/other.ts');
  return { ...repository, server, inFolder, elsewhere, other };
}

test('cleaning up is refused where there are uncommitted changes', (t) => {
  const { tree, assertRefused } = mergedBranch(t);
  writeFileSync(path.join(tree, 'notes.txt'), 'unsaved');
  assertRefused(/uncommitted changes/);
});

test('cleaning up is refused for a branch with commits that were not merged', (t) => {
  const { root, assertRefused } = mergedBranch(t);
  assertRefused(/has commits here/, 'flak', gitIn(root, 'rev-parse', 'main'));
});

// (Git takes a bare name for the tag's.)
test('a tag named like the branch does not hide the commits that were not merged', (t) => {
  const { root, assertRefused } = mergedBranch(t);
  gitIn(root, 'tag', 'flak', 'main');
  assertRefused(/has commits here/, 'flak', gitIn(root, 'rev-parse', 'main'));
});

test('cleaning up takes a branch that is as it was before the merge queue rebased it', (t) => {
  const { root, tree, merged } = mergedBranch(t);
  const did = cleanUp(root, 'flak', gitIn(root, 'rev-parse', 'main'), merged).join();
  assert.ok(did.includes('deleted the local branch flak'), did);
  assert.ok(!existsSync(tree));
});

/** What `pr clean flak` says in a clone whose branch is still at the commit before the merge queue rebased it, if the PR's stamps moved to `stampedAt`. */
async function cleaned(t: TestContext, stampedAt: 'merged' | 'other') {
  const { root, merged: before } = mergedBranch(t),
    after = gitIn(root, 'rev-parse', 'main');
  gitIn(root, 'update-ref', 'refs/pull/7/head', after);
  gitIn(root, 'remote', 'add', 'origin', root);
  const at = stampedAt === 'merged' ? after : HEAD,
    body = `**Reviewed** at ${at}: fine (Done at ${before.slice(0, 7)}; since then the merge queue brought in main, up to 1234567.)`;
  const answer = (args: string[]) =>
    JSON.stringify(
      args[1].includes('/pulls?')
        ? [{ number: 7, merged_at: '2026-12-31T00:00:00Z', head: { sha: after }, body }]
        : { sha: before },
    );
  return runPr(path.dirname(root), answer, ['clean', 'flak'], { cwd: root });
}

test('clean knows from the stamps what the branch was before the merge queue rebased it', async (t) => {
  const { ok, said } = await cleaned(t, 'merged');
  assert.ok(ok && said.includes('deleted the local branch flak'), said);
});

test('clean does not go by stamps for some other commit than the one that was merged', async (t) => {
  const { ok, said } = await cleaned(t, 'other');
  assert.ok(!ok && said.includes('has commits here'), said);
});

test('cleaning up is refused for the main checkout', (t) => mergedBranch(t).assertRefused(/main checkout/, 'main'));

test("cleaning up is refused while another worktree is inside the branch's", (t) => {
  const { tree, assertRefused } = mergedBranch(t);
  gitIn(tree, 'worktree', 'add', '-q', '-b', 'inner', path.join(tree, 'inner'));
  assertRefused(/Another worktree is inside it/);
});

test('cleaning up a locked worktree is refused before anything is touched', async (t) => {
  const { root, tree, server, assertRefused } = await withServers(t);
  gitIn(root, 'worktree', 'lock', tree);
  assertRefused(/is locked \(git worktree lock\)/);
  assert.equal(server.signalCode, null, 'its server runs on');
});

test("cleaning up stops the branch's own servers, and no others", async (t) => {
  const { root, merged, server, inFolder, elsewhere, other } = await withServers(t);
  const stopped = Promise.all([once(server, 'exit'), once(inFolder, 'exit')]);
  const did = cleanUp(root, 'flak', merged);
  // Without lsof it can't find them, and says so.
  if (!spawnSync('lsof', ['-v']).error) {
    assert.equal(did.filter((d) => d.startsWith('stopped')).length, 2);
    await stopped;
  }
  assert.deepEqual([elsewhere.signalCode, other.signalCode], [null, null]);
});

test('cleaning up removes the worktree and the local branch', (t) => {
  const { root, tree, merged } = mergedBranch(t);
  cleanUp(root, 'flak', merged);
  assert.ok(!existsSync(tree));
  assert.equal(gitIn(root, 'branch', '--list', 'flak'), '');
});

test('cleaning up a second time finds nothing left to do', (t) => {
  const { root, merged } = mergedBranch(t);
  cleanUp(root, 'flak', merged);
  assert.deepEqual(cleanUp(root, 'flak', merged), []);
});

/** The folder of a merged branch `gone` was deleted, and another checkout has its commit, but not the branch. */
function folderGone(t: TestContext) {
  const repository = mergedBranch(t),
    { root, tree, merged } = repository;
  cleanUp(root, 'flak', merged);
  gitIn(root, 'worktree', 'add', '-q', '-b', 'gone', tree);
  rmSync(tree, { recursive: true });
  gitIn(root, 'worktree', 'add', '-q', '--detach', `${tree}2`, 'gone');
  return repository;
}

test('cleaning up a branch whose folder is gone leaves a checkout that has its commit but not the branch', (t) => {
  const { root, tree, merged } = folderGone(t);
  assert.match(cleanUp(root, 'gone', merged).join(), /removed .*flak,deleted the local branch gone,left .*flak2/);
  assert.ok(existsSync(`${tree}2`));
});
