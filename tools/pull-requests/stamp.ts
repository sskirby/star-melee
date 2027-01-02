#!/usr/bin/env node
// Marks a pull request's last commit as reviewed (/adversarial-review) or verified (/verify), with a
// line in the PR's description that names the commit, so that it stops counting at the next push (but the merge queue
// moves it along when the only change is a rebase onto main, and says so in it: tools/pull-requests/pr.ts):
//
//   node tools/pull-requests/stamp.ts review 144 "7 findings, 4 stood, all fixed"
//   node tools/pull-requests/stamp.ts verify 144 "Fired the flak gun on two ships; the shells burst where they should"
//
// This says whether the last commit has both:
//
//   node tools/pull-requests/stamp.ts check 144
//
// Changing the description starts .github/workflows/stamps.yml, which runs that with --report, to show the answer
// on the commit as the check "Reviewed and verified": passed, or waiting. It is never red. The job itself is, if it
// breaks or the PR comes from outside the project.
//
// It is a record kept by whoever did the work, not proof. It needs GitHub's `gh`, signed in.

import { execFileSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';

/** `gh` fills in the repository from the remote of the checkout it runs in (GH_FROM), so its name is written nowhere here. */
export const REPO = 'repos/{owner}/{repo}';
/** This checkout, wherever these tools are started from. */
export const GH_FROM = { cwd: import.meta.dirname };
const PULLS = `${REPO}/pulls`;

/** The check that shows whether a commit has its stamps. It is a commit status: a job can't end as waiting. */
export const STAMPS = 'Reviewed and verified';

const WORDS = { review: 'Reviewed', verify: 'Verified' };
export type Stamp = keyof typeof WORDS;

/** The start of a stamp's line, up to the commit. */
const start = (stamp: Stamp) => `**${WORDS[stamp]}** at `;

/** Whether a line is a stamp of this kind, for any commit. */
const isStamp = (line: string, stamp: Stamp) =>
  line.startsWith(start(stamp)) && /^[0-9a-f]{40}: /.test(line.slice(start(stamp).length));

/** Whether a PR description has this stamp for this commit. */
export function hasStamp(body: string, stamp: Stamp, commit: string): boolean {
  return body.split(/\r?\n/).some((line) => line.startsWith(`${start(stamp)}${commit}: `));
}

/** The commit that both stamps of a PR description are for, if they are for the same one. */
export function stampedCommit(body: string): string | undefined {
  const at = body
    .split(/\r?\n/)
    .find((line) => isStamp(line, 'review'))
    ?.slice(start('review').length)
    .slice(0, 40);
  return at && hasStamp(body, 'verify', at) ? at : undefined;
}

/** The commit (its first digits) that a PR's stamps were given for, if the merge queue made its last commit, `head`, by rebasing that. */
export const stampedBefore = (body: string, head: string): string | undefined =>
  body
    .split(/\r?\n/)
    .find((line) => line.startsWith(`${start('review')}${head}: `))
    ?.match(/ \(Done at ([0-9a-f]{7}); since then the merge queue /)?.[1];

/** The description with this stamp, in place of an older one of its kind or as a new paragraph at the top. */
export function withStamp(body: string, stamp: Stamp, commit: string, note: string): string {
  const stamped = `${start(stamp)}${commit}: ${note.replace(/\s+/g, ' ').trim()}`;
  const lines = body.split(/\r?\n/),
    old = lines.findIndex((line) => isStamp(line, stamp));
  if (old < 0) return `${stamped}\n\n${body}`;
  lines[old] = stamped;
  return lines.join('\n');
}

/**
 * The description with its stamps for commit `from` moved to `to`, the same rebased onto main (tools/pull-requests/bring-in-main.ts). They say so, and
 * at which commit the work was done.
 */
export function carried(body: string, from: string, to: string, main: string, settled: string[]): string {
  let out = body;
  for (const stamp of ['review', 'verify'] as const) {
    const line = body.split(/\r?\n/).find((l) => l.startsWith(`${start(stamp)}${from}: `));
    if (line === undefined) continue;
    // Of a stamp that has moved before, the commit it was first given for stays, and so does what was settled then.
    const [, note, at, before = ''] =
      /^(.*?)(?: \(Done at ([0-9a-f]{7}); since then the merge queue brought in main, up to [0-9a-f]{7}(.*)\.\))?$/.exec(
        line.slice(start(stamp).length + from.length + 2),
      )!;
    const about = (s: string) => s.split(' is ')[0],
      kept = before.split('; ').filter((s) => s && !settled.some((n) => about(n) === about(s)));
    out = withStamp(
      out,
      stamp,
      to,
      `${note} (Done at ${at ?? from.slice(0, 7)}; since then the merge queue brought in main, up to ${main.slice(0, 7)}${[...kept, ...settled].map((s) => `; ${s}`).join('')}.)`,
    );
  }
  return out;
}

/** What a PR's last commit still lacks, in words (nothing: it is ready). */
export function missing(body: string, commit: string, reviews: Review[]): string[] {
  const out: string[] = [];
  if (!reviews.some(isReview)) out.push('no review that starts "Adversarial review"');
  for (const stamp of ['review', 'verify'] as const)
    if (!hasStamp(body, stamp, commit)) out.push(`no "${WORDS[stamp]}" stamp for ${commit.slice(0, 7)}`);
  return out;
}

/** The status that shows this on the commit. GitHub takes at most 140 characters of description. */
export const statusFor = (lacks: string[]): { state: 'success' | 'pending'; description: string } =>
  lacks.length
    ? { state: 'pending', description: `Waiting: ${lacks.join('; ')}` }
    : { state: 'success', description: 'Both stamps are there' };

/** Something posted on GitHub, and what its author is to the repository. */
export interface Review {
  body: string;
  author_association: string;
}

/** Whether whoever wrote this belongs to the project: anyone can open a PR here and post on it. */
export const byUs = (x: { author_association: string }): boolean =>
  ['OWNER', 'MEMBER', 'COLLABORATOR'].includes(x.author_association);

/** Whether a review posted on a PR is one of /adversarial-review's. */
export function isReview(r: Review): boolean {
  return byUs(r) && /^\W*adversarial review/i.test(r.body);
}

const RETRY_MS = Number(process.env.STAMP_RETRY_MS ?? 3000); // (the tests are in more of a hurry)

/** What `gh` says when GitHub refused a request, rather than failed to answer it. (429: it was asked too much at once.) */
export const REFUSED = /HTTP 4(?!29)\d\d/;

/**
 * What a request to GitHub gives, tried up to four times with ever longer pauses, as now and then GitHub gives no answer or a broken one.
 * `request` throws if it got none that it can read. It isn't tried again if that says what is in `final`.
 */
export async function withRetries<T>(request: () => T | Promise<T>, final: RegExp, pauseMs: number): Promise<T> {
  for (let tries = 1; ; tries++) {
    try {
      return await request();
    } catch (e) {
      const why = (e as { stderr?: string }).stderr?.trim() || String(e);
      if (tries === 4 || final.test(why)) throw new Error(why, { cause: e });
      await sleep(tries * pauseMs);
    }
  }
}

const run = (cmd: string, ...args: string[]): string =>
  execFileSync(cmd, args, { ...(cmd === 'gh' && GH_FROM), encoding: 'utf8' }).trim();

async function main([what, number, ...words]: string[]): Promise<void> {
  const note = words.join(' ').trim();
  if (!/^\d+$/.test(number ?? '') || !(what === 'check' || ((what === 'review' || what === 'verify') && note))) {
    fail(
      'Usage: node tools/pull-requests/stamp.ts review|verify <PR number> "<what came of it, in a line>"\n       node tools/pull-requests/stamp.ts check <PR number> [--report]',
    );
  }
  const pr = await json<{ head: { sha: string }; body: string | null; author_association: string }>(
    `${PULLS}/${number}`,
  );
  const commit = pr.head.sha,
    body = pr.body ?? '';
  const reviews = await json<Review[]>(`${PULLS}/${number}/reviews?per_page=100`);

  if (what === 'check') {
    // Whoever opened a PR can write anything in its description, stamps included.
    if (!byUs(pr))
      fail('This PR comes from outside the project, so its stamps prove nothing: the owner decides about it.');
    const lacks = missing(body, commit, reviews);
    if (note === '--report') {
      const { state, description } = statusFor(lacks);
      await postStatus(commit, state, description);
      console.log(`${commit.slice(0, 7)}: ${state}. ${description}.`);
      return;
    }
    if (lacks.length) fail(`Not ready to merge: ${lacks.join('; ')}.`);
    console.log(`${commit.slice(0, 7)} is reviewed and verified.`);
    return;
  }
  const stamp = what as Stamp;
  // The stamp is for what is on GitHub, so that has to be what was looked at here.
  if (run('git', 'status', '--porcelain')) fail('There are uncommitted changes here: commit and push them first.');
  const here = run('git', 'rev-parse', 'HEAD');
  if (here !== commit)
    fail(
      `The PR's last commit is ${commit.slice(0, 7)}, but ${here.slice(0, 7)} is checked out here: push, or git pull --rebase, first.`,
    );
  if (stamp === 'review' && !reviews.some(isReview))
    fail('No review that starts with "Adversarial review" is posted on the PR (/adversarial-review, step 4).');
  const stamped = withStamp(body, stamp, commit, note);
  if (stamped === body)
    fail('The description already has exactly this stamp. To repeat the check, word the stamp differently.');
  run('gh', 'api', '-X', 'PATCH', `${PULLS}/${number}`, '-f', `body=${stamped}`);
  console.log(`Stamped ${commit.slice(0, 7)}: ${WORDS[stamp].toLowerCase()}.`);
}

function fail(why: string): never {
  console.error(why);
  process.exit(1);
}

const json = <T>(url: string): Promise<T> =>
  withRetries(() => JSON.parse(run('gh', 'api', url)) as T, REFUSED, RETRY_MS);

/** Sets the check on this commit. */
async function postStatus(commit: string, state: string, description: string): Promise<void> {
  const fields = [`context=${STAMPS}`, `state=${state}`, `description=${description}`].flatMap((f) => ['-f', f]);
  await withRetries(() => run('gh', 'api', '-X', 'POST', `${REPO}/statuses/${commit}`, ...fields), REFUSED, RETRY_MS);
}

if (import.meta.main) await main(process.argv.slice(2));
