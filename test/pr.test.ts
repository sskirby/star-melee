import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { cleanUp, deployFor, stampsCheck, standing, whatFailed } from '../tools/pr.ts';
import type { Check, Run, Status } from '../tools/pr.ts';
import { ticketText } from '../tools/merge-queue.ts';
import { runPr } from './fakes/gh.ts';

const check = (id: number, name: string, conclusion: string | null): Check => ({ id, name, status: conclusion ? 'completed' : 'in_progress', conclusion, html_url: '' });

test('a PR\'s checks are over when all have finished and the needed ones are there, and the newer run of a check counts', () => {
  const names = (checks: Check[], needed = ['CI passed']) => {
    const { failed, waiting } = standing(checks, needed);
    return { failed: failed.map((c) => c.name), waiting };
  };
  assert.deepEqual(names([]), { failed: [], waiting: ['CI passed'] });
  assert.deepEqual(names([check(1, 'unit', 'success'), check(2, 'tla', 'skipped'), check(3, 'ui (1)', null)]), { failed: [], waiting: ['ui (1)', 'CI passed'] });
  assert.deepEqual(names([check(1, 'unit', 'success'), check(2, 'CI passed', 'success')]), { failed: [], waiting: [] });
  assert.deepEqual(names([check(9, 'unit', 'success'), check(1, 'unit', 'failure'), check(10, 'CI passed', 'success')]), { failed: [], waiting: [] });
  for (const bad of ['failure', 'cancelled', 'timed_out']) assert.deepEqual(names([check(1, 'CI passed', 'success'), check(2, 'CI passed', bad)]), { failed: ['CI passed'], waiting: [] });
});

test('the stamps are read from the newest status that the workflow set, and nobody else\'s', () => {
  const read = (...statuses: Status[]) => { const c = stampsCheck(statuses); return c && [c.status, c.conclusion]; };
  assert.equal(read(), undefined);
  assert.equal(read(stamps('success', 'sskirby')), undefined);
  assert.equal(read({ ...stamps('success'), context: 'Other' }), undefined);
  assert.deepEqual(read(stamps('success', 'sskirby'), stamps('pending'), stamps('success')), ['in_progress', null]);
  assert.deepEqual(read(stamps('success'), stamps('pending')), ['completed', 'success']);
});

/** A job's log as GitHub gives it: a time before each line. */
const log = (text: string) => text.split('\n').map((l) => `2026-12-22T07:00:00.1234567Z ${l}`).join('\n');

const BROWSER = `Running 2 tests using 1 worker
  \u001b[32m✓\u001b[39m  1 [chromium] › e2e/menu.spec.ts:5:1 › the menu opens (1.0s)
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
  const failed = '  1) [chromium] › e2e/pause.spec.ts:26:1 › pausing dims the arena\n    Error: expected 1, got 30\n        at e2e/pause.spec.ts:87:27';
  assert.equal(whatFailed(log(`${BROWSER}  1 failed\n`)), failed);
  assert.equal(whatFailed(log(`${BROWSER}  1 passed (6.1s)\n`)), `${failed}\nRun again on the same commit, it passed: a flaky test.`);
});

test('failed unit tests are shown with their errors, up to five', () => {
  const failing = (n: number) => `✖ rule ${n} (1.3ms)\n  AssertionError: numbers\n\n  1 !== 2\n\n      at TestContext.<anonymous> (file:///a.test.ts:2:49)\n      at Test.run (node:internal/test_runner/test:1447:25)\n      at more (node:internal/x:1:1)\n`;
  const whole = (n: number) => log(`✔ good (2ms)\n✖ rule 1 (1.3ms)\nℹ fail ${n}\n\n✖ failing tests:\n\n${Array.from({ length: n }, (_, i) => `test at a.test.ts:${i}:1\n${failing(i + 1)}`).join('\n')}\n##[error]Process completed with exit code 1.\nPost job cleanup.\n`);
  assert.equal(whatFailed(whole(1)), '✖ rule 1 (1.3ms)\n  AssertionError: numbers\n  1 !== 2\n      at TestContext.<anonymous> (file:///a.test.ts:2:49)');
  assert.match(whatFailed(whole(7)), /rule 5 .*\n\.\.\.and 2 more$/s);
});

test('a job that failed some other way is shown by its type errors, or by its last lines before it stopped', () => {
  assert.equal(whatFailed(log('Run npx tsc\nsrc/a.ts(1,2): error TS2551: No such thing.\n##[error]Process completed with exit code 2.\nPost job cleanup.\n')), 'src/a.ts(1,2): error TS2551: No such thing.');
  const steps = Array.from({ length: 40 }, (_, i) => `step ${i}`).join('\n');
  const shown = whatFailed(log(`${steps}\n##[error]Error: two artifacts\nPost job cleanup.\ngit version 2\n`));
  assert.ok(shown.endsWith('step 39\n##[error]Error: two artifacts'));
  assert.equal(shown.split('\n').length, 14);
});

test('a file that did not load, a model of online play and the check of the live site are shown with what is wrong', () => {
  const loading = `✔ good (5ms)\nfile:///b.test.ts:2\nthrow new Error('config broken');\n      ^\n\nError: config broken\n    at file:///b.test.ts:2:7\n${'    at deeper (file:///b.test.ts:3:3)\n'.repeat(20)}\nNode.js v26.15.0\n✖ b.test.ts (102ms)\nℹ fail 1\n\n✖ failing tests:\n\ntest at b.test.ts:1:1\n✖ b.test.ts (102ms)\n  'test failed'\n##[error]Process completed with exit code 1.\n`;
  assert.match(whatFailed(log(loading)), /^✖ b\.test\.ts.*Error: config broken/s);
  const states = Array.from({ length: 60 }, (_, i) => `State ${i}`).join('\n');
  assert.match(whatFailed(log(`✔ Match.Room: no errors\n✖ Match.Duel\nError: Invariant Agree is violated.\n${states}\n##[error]Process completed with exit code 1.\n`)), /^✖ Match\.Duel\nError: Invariant Agree is violated\./);
  assert.match(whatFailed(log(`  1) site.spec.ts:9:1 › the site plays\n\n    Error: no menu\n\n  1 failed\n${states}\n##[error]Process completed with exit code 1.\n`)), /^ {2}1\) site\.spec\.ts:9:1 › the site plays\n {4}Error: no menu$/);
});

test('a commit whose deploy came to nothing goes by the newest one', () => {
  const deploy = (id: number, conclusion: string | null): Run => ({ id, head_sha: `c${id}`, status: conclusion ? 'completed' : 'in_progress', conclusion, html_url: '' });
  const own = (conclusion: string | null) => deployFor(deploy(4, conclusion), deploy(6, null)).id;
  assert.deepEqual([own('success'), own(null), own('cancelled'), own('failure')], [4, 4, 6, 6]);
});

// ---- The commands, with a stand-in for GitHub ----

const HEAD = 'a'.repeat(40), MERGED = 'b'.repeat(40);
const STAMPED = `**Reviewed** at ${HEAD}: fine\n**Verified** at ${HEAD}: fine`;
const PULL = { number: 7, title: 'Flak', state: 'open', draft: false, merged: false, mergeable_state: 'clean', body: STAMPED, author_association: 'OWNER', head: { sha: HEAD }, base: { ref: 'main', repo: { full_name: 'sskirby/any-name' } } };
const GREEN = [check(1, 'unit', 'success'), check(2, 'CI passed', 'success'), check(3, 'Look for the stamps', 'success')];
const stamps = (state: string, login = 'github-actions[bot]'): Status => ({ id: 1, context: 'Reviewed and verified', state, description: `It is ${state}`, target_url: null, creator: { login } });
const TICKET = { id: 70, body: ticketText(7), updated_at: '2026-12-23T09:00:00Z', author_association: 'OWNER' };
const DEPLOY = { id: 5, head_sha: MERGED, status: 'completed', conclusion: 'success', html_url: '' };

/** GitHub's answers by address (a list is one answer after another, the last for good). An address with none is a 404. */
const github = (pull: object, checks: Check[][], more: Record<string, unknown[]> = {}): Record<string, unknown[]> => ({
  'pulls/7': [{ ...PULL, ...pull }],
  'pulls/7/reviews?per_page=100': [[{ body: 'Adversarial review: fine', author_association: 'OWNER' }]],
  'pulls/7/files?per_page=100&page=1': [[{ filename: 'src/ai.ts' }]],
  [`commits/${HEAD}/check-runs?per_page=100`]: checks.map((check_runs) => ({ check_runs })),
  [`commits/${HEAD}/statuses?per_page=100`]: [[stamps('success'), stamps('pending')]],
  [`compare/${HEAD}...main?per_page=1`]: [{ ahead_by: 0, files: [] }],
  [`commits/${HEAD}`]: [{ commit: { message: 'Fix the flak' }, parents: [{ sha: MERGED }] }],
  'issues/292/comments': [TICKET],
  'issues/292/comments?per_page=100&page=1': [[], [TICKET]],
  'issues/comments/70': [TICKET],
  'pulls/7/merge': [{ sha: MERGED }],
  [`actions/workflows/pages.yml/runs?head_sha=${MERGED}&per_page=1`]: [{ workflow_runs: [DEPLOY] }],
  'actions/workflows/pages.yml/runs?branch=main&per_page=1': [{ workflow_runs: [DEPLOY] }],
  ...more,
});

/** Runs tools/pr.ts with these answers. Returns what it printed, whether it succeeded, and whether it merged. */
async function pr(answers: Record<string, unknown[]>, ...args: string[]) {
  const folder = mkdtempSync(path.join(tmpdir(), 'kirby-gh-')), asked: string[] = [];
  try {
    const { ok, said } = await runPr(folder, (gh) => {
      const url = gh.find((a) => a.startsWith('repos/'))!.replace('repos/{owner}/{repo}/', ''), list = answers[url];
      asked.push(url);
      if (!list) throw new Error('gh: Not Found (HTTP 404)');
      const answer = list[Math.min(list.length, asked.filter((a) => a === url).length) - 1];
      return typeof answer === 'string' ? answer : JSON.stringify(answer);
    }, args);
    return { ok, said, merged: asked.includes('pulls/7/merge') };
  } finally { rmSync(folder, { recursive: true, force: true }); }
}

test('merge waits for the checks, merges, and says that it is live', async () => {
  const running = [check(1, 'unit', null)];
  // The first stamp left its check waiting, and the job for the second is slow to start. A red job of the check's name is from before it was a status.
  const statuses = { [`commits/${HEAD}/statuses?per_page=100`]: [[], [stamps('pending')], [stamps('pending')], [stamps('success'), stamps('pending')]] };
  const { ok, said, merged } = await pr(github({}, [running, [...GREEN, check(4, 'Reviewed and verified', 'failure')]], statuses), 'merge', '7');
  assert.ok(ok && merged, said);
  assert.match(said, /^Merged PR 7 .*\nbbbbbbb is live.*\nSentry has no new error/);
});

test('merge waits a little for the stamps\' job to start again, then says what is wrong with their check', async () => {
  const statuses = (...list: Status[]) => ({ [`commits/${HEAD}/statuses?per_page=100`]: [list] });
  const cancelled = [...GREEN.slice(0, 2), check(3, 'Look for the stamps', 'cancelled')], old = check(4, 'Reviewed and verified', 'failure');
  const again = await pr(github({}, [cancelled, cancelled, [...cancelled, check(5, 'Look for the stamps', 'success')]]), 'merge', '7');
  assert.ok(again.ok && again.merged, again.said);
  // CI is slow to be listed, for longer than the stamps' check gets once CI has passed.
  const slow = await pr(github({}, [...Array.from({ length: 9 }, () => GREEN.slice(0, 1)), GREEN], { [`commits/${HEAD}/statuses?per_page=100`]: [...Array.from({ length: 9 }, () => [stamps('pending')]), [stamps('success')]] }), 'merge', '7');
  assert.ok(slow.ok && slow.merged, slow.said);
  const pushed = github({}, [[check(1, 'unit', null)]]);
  pushed['pulls/7'].push({ ...PULL, head: { sha: 'c'.repeat(40) } });
  pushed[`commits/${'c'.repeat(40)}/check-runs?per_page=100`] = [{ check_runs: [] }];
  pushed[`commits/${'c'.repeat(40)}/statuses?per_page=100`] = [[]];
  const cases: [RegExp, Record<string, unknown[]>][] = [
    [/"Reviewed and verified" is still waiting \(It is pending\).*Edit the description/s, github({}, [GREEN], statuses(stamps('pending')))],
    [/"Reviewed and verified" is still waiting \(it was never set\)/, github({}, [GREEN], statuses())],
    [/^Failed on aaaaaaa.*Look for the stamps/s, github({}, [[...cancelled, old]], statuses(stamps('pending')))],
    [/got a new commit meanwhile/, pushed],
  ];
  await Promise.all(cases.map(async ([why, answers]) => {
    const { ok, said, merged } = await pr(answers, 'merge', '7');
    assert.match(said, why);
    assert.ok(!ok && !merged, said);
  }));
});

test('merge refuses a PR that is not ready, or could have changed its own checks', async () => {
  const red = [...GREEN.slice(0, 1), check(9, 'CI passed', 'failure'), GREEN[2]];
  const files = (...list: object[]) => ({ 'pulls/7/files?per_page=100&page=1': [list] });
  const many = Array.from({ length: 100 }, () => ({ filename: 'src/ai.ts' }));
  const cases: [RegExp, Record<string, unknown[]>][] = [
    [/no "Verified" stamp/, github({ body: STAMPED.split('\n')[0] }, [GREEN])],
    [/^Failed on aaaaaaa/, github({}, [red])],
    // The stamps' job broke, so their check goes on waiting.
    [/^Failed on aaaaaaa.*Look for the stamps/s, github({}, [[...GREEN.slice(0, 2), check(3, 'Look for the stamps', 'failure')]], { [`commits/${HEAD}/statuses?per_page=100`]: [[stamps('pending')]] })],
    [/goes into flak, not main/, github({ base: { ref: 'flak', repo: { full_name: 'sskirby/any-name' } } }, [GREEN])],
    [/is a draft/, github({ draft: true }, [GREEN])],
    [/outside the project/, github({ author_association: 'NONE' }, [GREEN])],
    // (Main can't be brought into a fork, whether it is still there or not.)
    [/comes from a fork/, github({ mergeable_state: 'dirty', head: { sha: HEAD, repo: { full_name: 'someone/any-name' } } }, [[]])],
    [/comes from a fork/, github({ mergeable_state: 'dirty', head: { sha: HEAD, repo: null } }, [[]])],
    [/changes \.github\/workflows\/test\.yml/, github({}, [GREEN], files({ filename: '.github/workflows/test.yml' }))],
    [/changes old\.yml/, github({}, [GREEN], files({ filename: 'old.yml', previous_filename: '.github/workflows/test.yml' }))],
    [/changes tools\/stamp\.ts/, github({}, [GREEN], { ...files(...many), 'pulls/7/files?per_page=100&page=2': [[{ filename: 'tools/stamp.ts' }]] })],
    [/changes tools\/merge-queue\.ts/, github({}, [GREEN], files({ filename: 'tools/merge-queue.ts' }))],
    [/changes tools\/bring-in-main\.ts/, github({}, [GREEN], files({ filename: 'tools/bring-in-main.ts' }))],
  ];
  await Promise.all(cases.map(async ([why, answers]) => {
    const { ok, said, merged } = await pr(answers, 'merge', '7');
    assert.match(said, why);
    assert.ok(!ok && !merged, said);
  }));
});

test('a run that was stopped for a second one of the same commit is not taken for the answer', async () => {
  const stopped = [check(1, 'unit', 'cancelled'), check(2, 'CI passed', 'failure')], begun = [...stopped, check(4, 'unit', null)];
  const { ok, said } = await pr(github({}, [stopped, stopped, begun, [...stopped, check(4, 'unit', 'success')], [...stopped, check(4, 'unit', 'success'), check(5, 'CI passed', 'success')]]), 'ci', '7');
  assert.ok(ok, said);
  // However long either run is at work before.
  const winding = [stopped[0], check(2, 'CI passed', null)], passed = [...stopped, check(4, 'unit', 'success'), check(5, 'CI passed', 'success')];
  const slow = await Promise.all([1, 2, 3, 4, 5, 6].flatMap((n) => [
    [...Array<Check[]>(n).fill(winding), stopped, begun, passed],
    [stopped, ...Array<Check[]>(n).fill(begun), [...stopped, check(4, 'unit', 'success')], passed],
  ]).map((answers) => pr(github({}, answers), 'ci', '7')));
  assert.deepEqual(slow.filter((r) => !r.ok).map((r) => r.said), []);
  const red = await pr(github({}, [stopped]), 'ci', '7'); // no second run comes
  assert.match(red.said, /^Failed on aaaaaaa/);
});

test('ci shows every failure, whatever became of the other jobs', async () => {
  const failed = { 'actions/jobs/1/logs': [log(`${'x'.repeat(2 << 20)}\n${BROWSER}  1 failed\n`)] };
  const results: [boolean, RegExp, Record<string, unknown[]>][] = [
    // Job 2 never started, so it has no log; and there is no "CI passed", as when the whole run is cancelled before it begins.
    [false, /pausing dims the arena\n.*unit: \n\(It has no log/s, github({}, [[check(1, 'ui (1)', 'failure'), check(2, 'unit', 'cancelled')]], failed)],
    [true, /^CI passed on aaaaaaa/, github({ mergeable_state: 'dirty' }, [GREEN])],
    [false, /in conflict with main/, github({ mergeable_state: 'dirty' }, [[]])],
    [true, /^CI passed on aaaaaaa/, github({}, [[...GREEN.slice(0, 2), check(3, 'Look for the stamps', 'failure'), check(4, 'Reviewed and verified', 'failure')]])],
  ];
  await Promise.all(results.map(async ([passes, words, answers]) => {
    const { ok, said } = await pr(answers, 'ci', '7');
    assert.match(said, words);
    assert.equal(ok, passes);
  }));
});

test('live says at once that a commit has no deploy, and how to repeat one that failed', async () => {
  assert.match((await pr({ [`actions/workflows/pages.yml/runs?head_sha=${HEAD}&per_page=1`]: [{ workflow_runs: [] }] }, 'live', HEAD)).said, /aaaaaaa has no deploy/);
  const run = { workflow_runs: [{ ...DEPLOY, conclusion: 'failure' }] };
  const { ok, said } = await pr(github({}, [], {
    [`actions/workflows/pages.yml/runs?head_sha=${MERGED}&per_page=1`]: [run], 'actions/workflows/pages.yml/runs?branch=main&per_page=1': [run],
    'actions/runs/5/jobs?per_page=100': [{ jobs: [check(1, 'deploy', 'failure')] }],
  }), 'live', MERGED);
  assert.ok(!ok);
  assert.match(said, /ended in failure.*runs\/5\/rerun-failed-jobs/s);
});

// ---- Cleaning up ----

test('cleaning up after a merged branch stops its server and removes it, but never loses work', async () => {
  const temporary = realpathSync(mkdtempSync(path.join(tmpdir(), 'kirby-clean-')));
  const root = path.join(temporary, 'main'), tree = path.join(temporary, 'flak');
  const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=a', '-c', 'user.email=a@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const node = async (cwd: string, file: string) => {
    const child = spawn(process.execPath, [file], { cwd, stdio: ['ignore', 'pipe', 'inherit'] });
    children.push(child);
    await once(child.stdout, 'data');
    return child;
  };
  const children: ChildProcess[] = [];
  try {
    mkdirSync(path.join(root, 'tools'), { recursive: true });
    writeFileSync(path.join(root, 'tools/serve.ts'), 'console.log("up"); setInterval(() => {}, 1000);');
    writeFileSync(path.join(root, '.gitignore'), 'inner/\n');
    writeFileSync(path.join(root, 'tools/other.ts'), 'console.log("up"); setInterval(() => {}, 1000);');
    git(root, 'init', '-q', '-b', 'main');
    git(root, 'add', '.');
    git(root, 'commit', '-q', '-m', 'one');
    git(root, 'worktree', 'add', '-q', '-b', 'flak', tree);
    git(tree, 'commit', '-q', '--allow-empty', '-m', 'two');
    const merged = git(tree, 'rev-parse', 'HEAD');

    writeFileSync(path.join(tree, 'notes.txt'), 'unsaved');
    assert.throws(() => cleanUp(root, 'flak', merged), /uncommitted changes/);
    rmSync(path.join(tree, 'notes.txt'));
    assert.throws(() => cleanUp(root, 'flak', git(root, 'rev-parse', 'main')), /has commits here/);
    git(root, 'tag', 'flak', 'main'); // git takes a bare name for the tag's
    assert.throws(() => cleanUp(root, 'flak', git(root, 'rev-parse', 'main')), /has commits here/);
    git(root, 'tag', '-d', 'flak');
    assert.throws(() => cleanUp(root, 'main', merged), /main checkout/);
    git(tree, 'worktree', 'add', '-q', '-b', 'inner', path.join(tree, 'inner'));
    assert.throws(() => cleanUp(root, 'flak', merged), /Another worktree is inside it/);
    git(root, 'worktree', 'remove', path.join(tree, 'inner'));
    assert.ok(existsSync(tree));

    const server = await node(tree, 'tools/serve.ts'), inFolder = await node(path.join(tree, 'tools'), 'serve.ts');
    const elsewhere = await node(root, 'tools/serve.ts'), other = await node(tree, 'tools/other.ts');
    git(root, 'worktree', 'lock', tree);
    assert.throws(() => cleanUp(root, 'flak', merged), /is locked/);
    assert.equal(server.signalCode, null, 'nothing was touched');
    git(root, 'worktree', 'unlock', tree);

    const stopped = Promise.all([once(server, 'exit'), once(inFolder, 'exit')]);
    const did = cleanUp(root, 'flak', merged);
    // Without lsof it can't find them, and says so.
    if (!spawnSync('lsof', ['-v']).error) {
      assert.equal(did.filter((d) => d.startsWith('stopped')).length, 2);
      await stopped;
    }
    assert.deepEqual([elsewhere.signalCode, other.signalCode], [null, null], 'only the branch\'s own servers');
    assert.ok(!existsSync(tree));
    assert.equal(git(root, 'branch', '--list', 'flak'), '');
    assert.deepEqual(cleanUp(root, 'flak', merged), [], 'nothing is left to do');

    // A worktree whose folder is gone, and one that has the commit but not the branch.
    git(root, 'worktree', 'add', '-q', '-b', 'gone', tree);
    rmSync(tree, { recursive: true });
    git(root, 'worktree', 'add', '-q', '--detach', `${tree}2`, 'gone');
    assert.match(cleanUp(root, 'gone', merged).join(), /removed .*flak,deleted the local branch gone,left .*flak2/);
    assert.ok(existsSync(`${tree}2`));
  } finally {
    for (const child of children) child.kill();
    rmSync(temporary, { recursive: true, force: true });
  }
});
