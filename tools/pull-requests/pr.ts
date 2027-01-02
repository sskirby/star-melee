#!/usr/bin/env node
// The steps every pull request ends with. Each waits for as long as it has to, then says how it
// went in a few lines, so that nobody has to poll GitHub or read whole logs:
//
//   node tools/pull-requests/pr.ts ci 144           wait for CI on the PR's last commit; if it fails, show each failed test
//   node tools/pull-requests/pr.ts merge 144        wait for the checks and for its turn, rebase it onto main, squash-merge if all is in order, then do `live`
//   node tools/pull-requests/pr.ts live <commit>    wait until that commit of main is deployed and the live site has been played, then look for new errors in Sentry
//   node tools/pull-requests/pr.ts clean <branch>   once its PR is merged: stop the branch's local server, remove its worktree, delete it
//
// `merge` only checks that a PR is ready. Whether an agent may merge it at all is for the owner to say
// (the /merge skill, .claude/skills/merge/SKILL.md). It needs GitHub's `gh`, signed in.

import { execFile, execFileSync, spawnSync } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify, stripVTControlCharacters } from 'node:util';
import { bringIn, Conflict } from './bring-in-main.ts';
import { Place } from './merge-queue.ts';
import { lookForErrors } from './new-errors.ts';
import type { Ask } from './merge-queue.ts';
import {
  byUs,
  carried,
  GH_FROM,
  missing,
  REFUSED,
  REPO,
  stampedBefore,
  stampedCommit,
  STAMPS,
  withRetries,
} from './stamp.ts';
import type { Review } from './stamp.ts';

const POLL_SECONDS = Number(process.env.PR_POLL_SECONDS ?? 10); // (the tests are in more of a hurry)
const GIVE_UP_MINUTES = 20,
  GIVE_UP_QUEUE_MINUTES = 120;
/** How many times to look for a check, or a deploy, that GitHub is bound to start, before its absence means something. */
const LOOKS_FOR_CHECK = 6,
  LOOKS_FOR_DEPLOY = 30;
/** How many times to rebase onto main before giving up, if something else is merged each time. */
const TRIES = 5;
/** The checks a PR needs (.claude/skills/merge/SKILL.md). */
const CI = 'CI passed'; // and STAMPS
/** The job that sets STAMPS (.github/workflows/stamps.yml). */
const STAMPS_JOB = 'Look for the stamps';

// ---- Reading GitHub's answers ----

export interface Check {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
  html_url: string;
}
export interface Status {
  id: number;
  context: string;
  state: string;
  description: string | null;
  target_url: string | null;
  creator: { login: string } | null;
}

const stampsStatus = (statuses: Status[]) =>
  statuses.find((s) => s.context === STAMPS && s.creator?.login === 'github-actions[bot]');

/** How the stamps stand on a commit, from its statuses (newest first), as a check. Only one set by a workflow counts, not by a person. */
export function stampsCheck(statuses: Status[]): Check | undefined {
  const s = stampsStatus(statuses);
  return (
    s && {
      id: s.id,
      name: s.context,
      status: s.state === 'pending' ? 'in_progress' : 'completed',
      conclusion: s.state === 'pending' ? null : s.state,
      html_url: s.target_url ?? '',
    }
  );
}

/** How a commit's checks stand: which failed, and which haven't finished or, if in `needed`, started. A check that ran twice counts as its newer run. */
export function standing(checks: Check[], needed: string[]): { failed: Check[]; waiting: string[] } {
  const newest = new Map<string, Check>();
  for (const c of checks) if (c.id > (newest.get(c.name)?.id ?? 0)) newest.set(c.name, c);
  const all = [...newest.values()];
  return {
    failed: all.filter(
      (c) => c.status === 'completed' && !['success', 'skipped', 'neutral'].includes(c.conclusion ?? ''),
    ),
    waiting: [
      ...all.filter((c) => c.status !== 'completed').map((c) => c.name),
      ...needed.filter((n) => !newest.has(n)),
    ],
  };
}

/** The most lines shown of one failed test, and the most tests shown of one job. */
const LINES = 14,
  TESTS = 5;

/** What went wrong in a failed job, from its log: the failed tests with their errors, or else the last lines before it stopped. */
export function whatFailed(log: string): string {
  const lines = stripVTControlCharacters(log)
    .split(/\r?\n/)
    .map((l) => l.replace(/^\uFEFF?\d{4}-\d\d-\d\dT[\d:.]+Z /, ''));
  // Where the failed step ended: a command says so, and after an action comes only the clean-up.
  const stop = lines.findIndex(
    (l) => l.startsWith('##[error]Process completed with exit code') || l === 'Post job cleanup.',
  );
  const first = stop < 0 ? lines : lines.slice(0, stop),
    again = stop < 0 ? [] : lines.slice(stop);

  // Playwright and `node --test` both end with a list of the failed tests, each under a heading. tools/testing/tla.ts has such a heading for each model.
  const nodes = first.findIndex((l) => l.startsWith('✖ failing tests:'));
  const isTest = nodes < 0 ? /^ {2}\d+\) .*\.spec\.ts:\d|^✖ / : /^\s*✖ /;
  const body = nodes < 0 ? first : first.slice(nodes + 1);
  const starts = body.flatMap((l, i) => (isTest.test(l) ? [i] : []));
  if (starts.length) {
    const tests = starts.slice(0, TESTS).map((at, i) => {
      const test = body.slice(at, starts[i + 1]),
        end = test.findIndex((l) => /^\s+(Error Context:|\d+ failed$|at .*node:internal)/.test(l));
      const shown = test.slice(0, end < 0 ? LINES : Math.min(end, LINES)).filter((l) => l.trim());
      // Of a file that didn't even load, the list says only that. Its error stands above the file's first mention.
      if (shown[1]?.trim() === "'test failed'") {
        const above = first.slice(0, first.indexOf(test[0])).filter((l) => l.trim());
        // It starts with the place it was thrown from.
        const from = above.findLastIndex((l) => /^(file:\/\/|\/|node:).*:\d+$/.test(l));
        shown.push(...(from < 0 ? above.slice(-LINES) : above.slice(from, from + LINES)));
      }
      return shown.join('\n');
    });
    if (starts.length > TESTS) tests.push(`...and ${starts.length - TESTS} more`);
    // CI runs failed browser tests a second time, to record them.
    if (again.some((l) => /^ +\d+ passed/.test(l)) && !again.some((l) => /^ +\d+ (failed|flaky)/.test(l)))
      tests.push('Run again on the same commit, it passed: a flaky test.');
    return tests.join('\n');
  }
  const types = first.filter((l) => /error TS\d+:/.test(l));
  if (types.length) return types.slice(0, LINES).join('\n');
  return first
    .filter((l) => l.trim())
    .slice(-LINES)
    .join('\n');
}

export interface Run {
  id: number;
  head_sha: string;
  status: string;
  conclusion: string | null;
  html_url: string;
}

/** The deploy to go by for a commit: its own, or the newest one of all if its own came to nothing. */
export const deployFor = (own: Run, newest: Run): Run =>
  own.status === 'completed' && own.conclusion !== 'success' ? newest : own;

/** The files a PR can change its own checks with. (One from before tools/ was grouped into directories has them in tools/ itself.) */
const CHECKS = /^(\.github\/workflows\/|tools\/(pull-requests\/)?(pr|stamp|merge-queue|bring-in-main)\.ts$)/;

// ---- Cleaning up after a merge ----

const run = (cmd: string, args: string[], cwd?: string): string =>
  execFileSync(cmd, args, {
    ...(cmd === 'gh' ? GH_FROM : { cwd }),
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 256 * 1024 * 1024,
  }).trim();
const succeeds = (cmd: string, args: string[], cwd?: string): boolean => spawnSync(cmd, args, { cwd }).status === 0;

/**
 * Removes what is left of a merged branch in the clone at `root`: its server, worktree and local branch. `merged` are the
 * last commit its PR had and, if the merge queue rebased it, the last one before that. Throws, having touched nothing, if that would lose work or the branch is checked out in `root` itself.
 */
export function cleanUp(root: string, branch: string, ...merged: string[]): string[] {
  const did: string[] = [];
  if (!succeeds('git', ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`], root)) return did;
  if (!merged.some((m) => succeeds('git', ['merge-base', '--is-ancestor', `refs/heads/${branch}`, m], root)))
    throw new Error(
      `${branch} has commits here that its merged PR didn't (or ${merged.map((m) => m.slice(0, 7)).join(' or ')} isn't fetched): look at them first.`,
    );
  const trees = run('git', ['worktree', 'list', '--porcelain'], root)
    .split('\n\n')
    .map((t) => t.split('\n'));
  const at = trees.findIndex((t) => t.includes(`branch refs/heads/${branch}`));
  if (at === 0) throw new Error(`${branch} is checked out in the main checkout: switch that to main first.`);
  if (at > 0) {
    const folder = folderOf(trees[at]);
    if (trees[at].some((l) => /^locked\b/.test(l)))
      throw new Error(`${folder} is locked (git worktree lock): somebody wants to keep it.`);
    if (existsSync(folder)) {
      if (run('git', ['status', '--porcelain'], folder))
        throw new Error(`${folder} has uncommitted changes: look at them first.`);
      // Git ignores .claude/worktrees/, so it would delete one in there without a word.
      const inside = trees.map(folderOf).find((f) => f.startsWith(`${folder}/`));
      if (inside) throw new Error(`Another worktree is inside it: ${inside}. Move or remove that first.`);
      for (const pid of serversIn(realpathSync(folder))) {
        process.kill(pid);
        did.push(`stopped its server (process ${pid})`);
      }
    }
    run('git', ['worktree', 'remove', folder], root);
    did.push(`removed ${folder}`);
  }
  const tip = run('git', ['rev-parse', `refs/heads/${branch}`], root);
  run('git', ['branch', '-D', branch], root);
  did.push(`deleted the local branch ${branch}`);
  // Whose these are can't be told: a reviewer's checkout looks the same.
  for (const t of trees)
    if (t.includes('detached') && t.includes(`HEAD ${tip}`))
      did.push(`left ${folderOf(t)}, which has its last commit checked out but not the branch`);
  return did;
}

const folderOf = (tree: string[]): string => tree[0].slice('worktree '.length);

/** The process ids of the game's servers (tools/serve.ts) running in a folder or one inside it. */
function serversIn(folder: string): number[] {
  // lsof fails when it finds nothing, or anything it may not look at.
  const { stdout, error } = spawnSync('lsof', ['-a', '-d', 'cwd', '-c', 'node', '-Fpn'], { encoding: 'utf8' });
  if (error) {
    console.log("lsof is missing, so stop the branch's server by hand if it has one.");
    return [];
  }
  const pids: number[] = [];
  let pid = 0;
  for (const line of stdout.split('\n')) {
    if (line[0] === 'p') pid = Number(line.slice(1));
    else if (
      line[0] === 'n' &&
      `${line.slice(1)}/`.startsWith(`${folder}/`) &&
      /serve\.ts/.test(spawnSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8' }).stdout)
    )
      pids.push(pid);
  }
  return pids;
}

// ---- The commands ----

/** Why a command stops, for whoever ran it: printed without a stack. */
class Stop extends Error {}
/** It stops as the PR is in conflict with main. */
class InConflict extends Stop {}

const RETRY_MS = 300 * POLL_SECONDS;

/** Asks GitHub, trying again if it doesn't answer or `read` can't read the answer: a wait shouldn't end because of one lost request. */
const get = <T>(url: string, read: (answer: string) => T): Promise<T> =>
  withRetries(() => read(run('gh', ['api', `${REPO}/${url}`])), /HTTP 404/, RETRY_MS).catch((e: Error) => {
    throw new Stop(`GitHub didn't answer ${url}: ${e.message}`);
  });
const json = <T>(url: string): Promise<T> => get(url, (answer) => JSON.parse(answer) as T);

/** Sends GitHub a request without blocking, so that the place in the queue can be kept meanwhile. It tries again too, unless GitHub refused. */
const ask: Ask = <T>(method: string, url: string, fields: Record<string, string> = {}) =>
  withRetries(
    async () => {
      const { stdout } = await promisify(execFile)(
        'gh',
        ['api', '-X', method, `${REPO}/${url}`, ...Object.entries(fields).flatMap(([k, v]) => ['-f', `${k}=${v}`])],
        { ...GH_FROM, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
      );
      // What changes something may have nothing to say. What was asked for may not be missing.
      return (stdout.trim() || method === 'GET' ? JSON.parse(stdout) : undefined) as T;
    },
    REFUSED,
    RETRY_MS,
  ).catch((e: Error) => {
    throw new Stop(`GitHub didn't take ${method} ${url}: ${e.message}`);
  });

interface Pull {
  number: number;
  title: string;
  state: string;
  draft: boolean;
  merged: boolean;
  mergeable_state: string;
  body: string | null;
  author_association: string;
  head: { sha: string; ref: string; repo: { full_name: string } | null };
  base: { ref: string; repo: { full_name: string } };
}
const pull = (number: string) => json<Pull>(`pulls/${number}`);

/** Stops if the PR is no longer what was asked to be merged: open, going into main, and at one of these commits. */
function still(pr: Pull, ...heads: string[]): void {
  if (pr.state !== 'open') throw new Stop(`PR ${pr.number} is ${pr.merged ? 'already merged' : 'closed'}.`);
  if (!heads.includes(pr.head.sha)) throw new Stop(`PR ${pr.number} got a new commit meanwhile.`);
  if (pr.base.ref !== 'main') throw new Stop(`PR ${pr.number} goes into ${pr.base.ref}, not main.`);
  if (pr.draft) throw new Stop(`PR ${pr.number} is a draft.`);
}

/** Asks `look` until it has an answer. */
async function until<T>(waitingFor: string, look: () => Promise<T | undefined>, minutes = GIVE_UP_MINUTES): Promise<T> {
  const end = Date.now() + minutes * 60_000;
  for (;;) {
    const found = await look();
    if (found !== undefined) return found;
    if (Date.now() > end) throw new Stop(`Gave up after ${minutes} minutes waiting for ${waitingFor}.`);
    await sleep(POLL_SECONDS * 1000);
  }
}

/** The failed jobs among these, with what went wrong in each. A job that only gathers up the others has nothing of its own to say. */
async function explain(jobs: { id: number; name: string; html_url: string }[]): Promise<string> {
  const own = jobs.filter((j) => j.name !== CI);
  const parts = await Promise.all(
    own.map(
      async (j) =>
        `${j.name}: ${j.html_url}\n${await get(`actions/jobs/${j.id}/logs`, String).then(whatFailed, (e: Error) => (e.message.includes('HTTP 404') ? '(It has no log, as when it is cancelled before it starts.)' : e.message))}`,
    ),
  );
  return parts.join('\n\n') || jobs.map((j) => `${j.name}: ${j.html_url}`).join('\n');
}

/** Waits until the PR's last commit has these checks and none is still running. Returns the PR as it then is. Stops if that commit isn't `head`, if given. */
async function checked(number: string, needed: string[], head?: string): Promise<Pull> {
  let looks = 0,
    stopped = 0,
    dirty = 0;
  const { pr, failed } = await until(`the checks of PR ${number}`, async () => {
    const pr = await pull(number);
    if (head) still(pr, head);
    else if (pr.state !== 'open') throw new Stop(`PR ${number} is ${pr.merged ? 'already merged' : 'closed'}.`);
    const { check_runs } = await json<{ check_runs: Check[] }>(`commits/${pr.head.sha}/check-runs?per_page=100`);
    // The stamps say nothing about CI. (A job of their check's name is from before it was a status, and was red until both were there.)
    const stamps = needed.includes(STAMPS);
    const runs = check_runs.filter((c) => c.name !== STAMPS && (stamps || c.name !== STAMPS_JOB));
    const statuses = stamps ? await json<Status[]>(`commits/${pr.head.sha}/statuses?per_page=100`) : [],
      shown = stampsCheck(statuses);
    const { failed, waiting } = standing(shown ? [...runs, shown] : runs, needed);
    // A cancelled job was stopped for a newer run, which may not be listed yet: of the stamps' job, after an edit of the description, or of
    // the tests, when GitHub started them twice. The checks that sum up a run stay red until the newer run gets to its own.
    if (runs.some((c) => c.status !== 'completed')) stopped = 0;
    else if (
      failed.length &&
      (failed.some((c) => c.conclusion === 'cancelled') ||
        failed.every((c) => c.name === STAMPS_JOB || c.name === CI)) &&
      ++stopped < LOOKS_FOR_CHECK
    )
      return undefined;
    if (!waiting.length) return { pr, failed };
    // Only a check that hasn't started is missing, or the stamps' is still waiting: right after a stamp, or because its job broke.
    if (waiting.every((w) => needed.includes(w) && !runs.some((c) => c.name === w))) {
      // (Right after a push, GitHub may still be saying this of the commit before.)
      if (pr.mergeable_state === 'dirty' && ++dirty >= 3)
        throw new InConflict(
          `PR ${number} is in conflict with main, so its checks don't start: rebase it onto main first.`,
        );
      // A run cancelled before it began never gets to `CI passed`.
      if (failed.length && ++looks >= LOOKS_FOR_CHECK) return { pr, failed };
      // Everything else has passed, and no job is at work on this one.
      if (!failed.length && waiting.every((w) => w === STAMPS) && ++looks >= LOOKS_FOR_CHECK) {
        throw new Stop(
          `"${STAMPS}" is still waiting (${stampsStatus(statuses)?.description ?? 'it was never set'}). Edit the description of PR ${number} to start its job again.`,
        );
      }
    } else looks = 0;
    return undefined;
  });
  if (failed.length) throw new Stop(`Failed on ${pr.head.sha.slice(0, 7)} (PR ${number}):\n\n${await explain(failed)}`);
  return pr;
}

async function live(commit: string): Promise<void> {
  let looks = 0;
  const newest = async (of: string) =>
    (await json<{ workflow_runs: Run[] }>(`actions/workflows/pages.yml/runs?${of}&per_page=1`)).workflow_runs.at(0);
  const deploy = await until(`the deploy of ${commit.slice(0, 7)}`, async () => {
    const own = await newest(`head_sha=${commit}`);
    if (!own && ++looks >= LOOKS_FOR_DEPLOY)
      throw new Stop(`${commit.slice(0, 7)} has no deploy: is it a commit of main?`);
    const run = own && deployFor(own, (await newest('branch=main')) ?? own);
    return run?.status === 'completed' ? run : undefined;
  });
  const which =
    deploy.head_sha === commit
      ? commit.slice(0, 7)
      : `${deploy.head_sha.slice(0, 7)}, which came after ${commit.slice(0, 7)},`;
  if (deploy.conclusion === 'success') {
    console.log(`${which} is live, and the check of the live site passed.\n${lookForErrors()}`);
    return;
  }
  const { jobs } = await json<{ jobs: Check[] }>(`actions/runs/${deploy.id}/jobs?per_page=100`);
  throw new Stop(`The deploy of ${which} ended in ${deploy.conclusion}: ${deploy.html_url}\n\n${await explain(standing(jobs, []).failed)}\n
What to do is in .claude/skills/merge/SKILL.md. To run what failed once more:
gh api -X POST ${REPO}/actions/runs/${deploy.id}/rerun-failed-jobs && node tools/pull-requests/pr.ts live ${commit}`);
}

async function merge(number: string, readChecks: boolean): Promise<void> {
  let now = await pull(number);
  if (!byUs(now)) throw new Stop('This PR comes from outside the project: the owner decides about it.');
  still(now, now.head.sha);
  // Looked at before the wait, as without the stamps their check would never pass.
  const reviews = await json<Review[]>(`pulls/${number}/reviews?per_page=100`);
  if (missing(now.body ?? '', now.head.sha, reviews).length && (await finishMove(now))) now = await pull(number);
  const lacks = missing(now.body ?? '', now.head.sha, reviews);
  if (lacks.length) throw new Stop(`Not ready to merge: ${lacks.join('; ')}.`);
  if (!readChecks) {
    for (let page = 1, more = true; more; page++) {
      const files = await json<{ filename: string; previous_filename?: string }[]>(
        `pulls/${number}/files?per_page=100&page=${page}`,
      );
      const own = files.find((f) => CHECKS.test(f.filename) || CHECKS.test(f.previous_filename ?? ''));
      if (own)
        throw new Stop(
          `This PR changes ${own.filename}, so it can change its own checks. Read that change, then merge from a checkout of main with --read-checks.`,
        );
      more = files.length === 100;
    }
  }
  const place = new Place(ask, Number(number));
  let sha = '';
  try {
    await place.resume();
    // Before it joins the queue, so that a PR that isn't ready keeps nobody waiting. In conflict with main it has no checks yet.
    if (now.mergeable_state !== 'dirty')
      await checked(number, [CI, STAMPS], now.head.sha).catch((e) => {
        if (!(e instanceof InConflict)) throw e;
      });
    await place.join();
    for (let head = now.head.sha, tries = 1; !sha; tries++) {
      if (tries > TRIES)
        throw new Stop(`Gave up on PR ${number}: main moved, or GitHub refused the merge, ${TRIES} times.`);
      await turn(place);
      head = await withMain(number, head);
      const pr = await checked(number, [CI, STAMPS], head).catch((e) => {
        if (e instanceof InConflict) return undefined;
        throw e;
      });
      // Main can have moved all the same, as when the owner merges by hand. And a computer that slept has lost its turn.
      if (!pr || (await place.ahead())?.length !== 0 || (await behind(head))) continue;
      try {
        ({ sha } = JSON.parse(
          run('gh', [
            'api',
            '-X',
            'PUT',
            `${REPO}/pulls/${number}/merge`,
            '-f',
            'merge_method=squash',
            '-f',
            `commit_title=${pr.title} (#${number})`,
            '-f',
            `sha=${head}`,
          ]),
        ) as { sha: string });
      } catch (e) {
        const why = (e as { stderr?: string }).stderr?.trim() || String(e);
        if (/HTTP 4(?!0[59])\d\d/.test(why)) throw e; // (those two are for when main has just moved)
        // If only the answer was lost, GitHub shows it as merged, though maybe not at once.
        for (let looks = 0; !sha && looks < 3; looks++) {
          await sleep(POLL_SECONDS * 1000);
          const { merged, merge_commit_sha } = await json<Pull & { merge_commit_sha: string }>(`pulls/${number}`);
          if (merged) sha = merge_commit_sha;
        }
        if (!sha) console.log(`GitHub didn't merge it, so it is tried again: ${why}`);
      }
    }
    console.log(`Merged PR ${number} (${now.title}) as ${sha}. Waiting for the live site...`);
  } finally {
    await place.leave();
  }
  await live(sha);
}

/** Waits until no PR is ahead in the queue. */
async function turn(place: Place): Promise<void> {
  let said = '';
  await until(
    'its turn to be merged',
    async () => {
      const ahead = await place.ahead();
      if (ahead?.length === 0) return true;
      const now = ahead ? `Waiting for its turn, after PR ${ahead.join(', ')}.` : said;
      if (now !== said) console.log((said = now));
      return undefined;
    },
    GIVE_UP_QUEUE_MINUTES,
  );
}

/** Files that neither the game, the tests nor CI read. */
const PROSE = /^(?!docs\/).*\.md$/;

/** Whether main has something that the tests of this commit should have run with. */
async function behind(head: string): Promise<boolean> {
  const { ahead_by, files } = await json<{
    ahead_by: number;
    files?: { filename: string; previous_filename?: string }[];
  }>(`compare/${head}...main?per_page=1`);
  // (GitHub lists at most 300 files.)
  return (
    ahead_by > 0 &&
    !(
      files &&
      files.length < 300 &&
      files.every((f) => PROSE.test(f.filename) && PROSE.test(f.previous_filename ?? f.filename))
    )
  );
}

/** The clone this runs in, whichever of its worktrees that is. */
const clone = (): string => path.dirname(run('git', ['rev-parse', '--path-format=absolute', '--git-common-dir']));

/** Fetches these, with all that came before them, which a merge has to know. */
function fetch(root: string, ...refs: string[]): void {
  const whole = run('git', ['rev-parse', '--is-shallow-repository'], root) === 'true' ? ['--unshallow'] : [];
  run('git', ['fetch', '--quiet', ...whole, 'origin', ...refs], root);
}

/** Rebases the PR onto main if it lacks something of it, and moves the stamps along. Returns the PR's last commit. */
async function withMain(number: string, head: string): Promise<string> {
  const pr = await pull(number);
  still(pr, head);
  if (pr.mergeable_state !== 'dirty' && !(await behind(head))) return head;
  if (pr.head.repo?.full_name !== pr.base.repo.full_name)
    throw new Stop(`PR ${number} comes from a fork, so rebase it onto main there.`);
  const root = clone();
  const main = run('git', ['ls-remote', 'origin', 'refs/heads/main'], root).split(/\s/)[0];
  fetch(root, 'refs/heads/main', `refs/heads/${pr.head.ref}`);
  const { commit, settled } = await bringIn(root, head, main).catch((e: Error) => {
    if (e instanceof Conflict)
      throw new Stop(
        `PR ${number} needs somebody to rebase it onto main: ${e.message}\nDo that, push (--force-with-lease), stamp the new commit as the skills say, and merge again.`,
      );
    throw e;
  });
  if (commit === head) return head; // (GitHub's word for a conflict was from before it got main)
  // (The lease only says that the branch must still be where it was, or a commit that its author has taken back would return.)
  run(
    'git',
    [
      'push',
      '--quiet',
      `--force-with-lease=refs/heads/${pr.head.ref}:${head}`,
      'origin',
      `${commit}:refs/heads/${pr.head.ref}`,
    ],
    root,
  );
  console.log(`Rebased PR ${number} onto main as ${commit.slice(0, 7)}${settled.map((s) => `; ${s}`).join('')}. Waiting for its tests...
(To change anything in it after this, first run this in your checkout of ${pr.head.ref}: git pull --rebase)`);
  // The stamps' job looks at the commit GitHub has by then.
  const { body } = await until(`GitHub to show ${commit.slice(0, 7)}`, async () => {
    const now = await pull(number);
    still(now, head, commit);
    return now.head.sha === commit ? now : undefined;
  });
  await ask('PATCH', `pulls/${number}`, { body: carried(body ?? '', head, commit, main, settled) });
  return commit;
}

/**
 * Moves the stamps along to a PR's last commit if that is just what `withMain` makes of the stamped one: its command was stopped before it
 * did, or somebody made the same rebase by hand. Returns whether it was.
 */
async function finishMove(pr: Pull): Promise<boolean> {
  const body = pr.body ?? '',
    from = stampedCommit(body);
  if (!from || pr.head.repo?.full_name !== pr.base.repo.full_name) return false;
  const root = clone();
  const tip = run('git', ['ls-remote', 'origin', 'refs/heads/main'], root).split(/\s/)[0];
  fetch(root, 'refs/heads/main', `refs/heads/${pr.head.ref}`);
  // GitHub keeps the commits from before a rebase, though no branch has them.
  if (
    !succeeds('git', ['cat-file', '-e', `${from}^{commit}`], root) &&
    !succeeds('git', ['fetch', '--quiet', 'origin', from], root)
  )
    return false;
  const main = run('git', ['merge-base', pr.head.sha, tip], root);
  if (succeeds('git', ['merge-base', '--is-ancestor', main, from], root)) return false; // it was pushed to, not rebased
  // Somebody can have changed it since. So do it again: every commit has to come out the same, with its message, as those go to main too.
  const commits = (last: string) => run('git', ['log', '--format=%T%n%an <%ae>%n%B', `${main}..${last}`], root);
  const again = await bringIn(root, from, main).catch((e) => {
    if (e instanceof Conflict) return undefined;
    throw e;
  });
  if (
    !again ||
    run('git', ['rev-list', '--merges', `${main}..${pr.head.sha}`], root) ||
    commits(again.commit) !== commits(pr.head.sha)
  )
    return false;
  await ask('PATCH', `pulls/${pr.number}`, { body: carried(body, from, pr.head.sha, main, again.settled) });
  return true;
}

const USAGE = `Usage: node tools/pull-requests/pr.ts ci <PR number>
       node tools/pull-requests/pr.ts merge <PR number> [--read-checks]
       node tools/pull-requests/pr.ts live <commit, all 40 digits>
       node tools/pull-requests/pr.ts clean <branch>`;

async function main([what, which = '', ...flags]: string[]): Promise<void> {
  const number = /^\d+$/.test(which);
  if (what === 'ci' && number && !flags.length) return ci(which);
  if (what === 'merge' && number && flags.every((f) => f === '--read-checks')) return merge(which, flags.length > 0);
  if (what === 'live' && /^[0-9a-f]{40}$/.test(which) && !flags.length) return live(which);
  if (what === 'clean' && /^[^-]/.test(which) && !flags.length) return clean(which);
  throw new Stop(USAGE);
}

async function ci(number: string): Promise<void> {
  const pr = await checked(number, [CI]);
  console.log(`CI passed on ${pr.head.sha.slice(0, 7)} (PR ${number}).`);
}

async function clean(branch: string): Promise<void> {
  const pulls = await json<{ merged_at: string | null; head: { sha: string }; number: number; body: string | null }[]>(
    `pulls?state=all&head={owner}:${encodeURIComponent(branch)}&per_page=100`,
  );
  if (branch === 'main' || !pulls.length || !pulls[0].merged_at)
    throw new Stop(`The newest PR of ${branch} isn't merged, so it stays.`);
  const root = clone();
  // GitHub has deleted the branch by now, but keeps the PR's commits under this name.
  run('git', ['fetch', '--quiet', 'origin', `pull/${pulls[0].number}/head`], root);
  const merged = [pulls[0].head.sha],
    before = stampedBefore(pulls[0].body ?? '', merged[0]);
  if (before) {
    // The branch here may still be as it was before the merge queue rebased it. (If GitHub no longer has that, `cleanUp` refuses such a branch.)
    try {
      const { sha } = await json<{ sha: string }>(`commits/${before}`);
      run('git', ['fetch', '--quiet', 'origin', sha], root);
      merged.push(sha);
    } catch {
      /* as above */
    }
  }
  const did = cleanUp(root, branch, ...merged);
  console.log(did.length ? `Cleaned up: ${did.join(', ')}.` : `Nothing of ${branch} is left here.`);
}

if (import.meta.main) {
  main(process.argv.slice(2)).catch((e: Error & { stderr?: string }) => {
    console.error(e instanceof Stop ? e.message : e.stderr?.trim() || e.message);
    process.exitCode = 1;
  });
}
