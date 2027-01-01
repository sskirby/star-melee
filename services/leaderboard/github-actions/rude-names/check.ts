#!/usr/bin/env node
// Has Claude judge the names on the shared leaderboard, in the job that puts runs on it (.github/workflows/leaderboard-check.yml), just before
// it does. A run whose name is rude is listed under a stand-in, until its player chooses another:
//
//   node services/leaderboard/github-actions/rude-names/check.ts known <verdicts.json>   settle the names that were judged before, and say how many are left
//   node services/leaderboard/github-actions/rude-names/check.ts ask <verdicts.json>     ask Claude about those
//   node services/leaderboard/github-actions/rude-names/check.ts failed <verdicts.json>  one of the two went wrong: tell the owner, and leave the names for an hour
//
// `verdicts.json` is what the replays came to, if any runs were played. All need $CLOUDFLARE_API_TOKEN and $CLOUDFLARE_ACCOUNT_ID, and `ask` a way
// to sign in to Claude. If anything goes wrong here the runs go on the list as they are, and the names are judged later. Claude gets the name
// and nothing else. Never print a name: anyone can read the job's log.

import { randomInt } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { askAll } from './ask.ts';
import { REFUSED, type Client } from './judge.ts';
import { report } from '../../../shared/report.ts';
import { connect, passing, readVerdicts, thisJob, unjudged, UNJUDGED, type Checked } from '../runs.ts';
import type { Query } from '../../../shared/cloudflare.ts';

/** The owner's pick, of those that the evals compared (evals/README.md). */
export const JUDGE = 'claude-sonnet-5-6';
/** The most names in one go: the runs wait while Claude is asked. (No check has more new runs than this, and theirs come first.) */
const AT_ONCE = 200;
/** How long Claude may take over a name, and how often it is asked once more. */
const PATIENCE = { timeout: 10_000, maxRetries: 1 };
/** How long to wait after no answer. */
const RETRY_MS = 60 * 60_000;

/** What runs are called in place of rude names: the same for the same name, in capitals too. (Drawn, not worked out from the name, or anyone could check a guess at that.) */
function newStandIns(): (name: string) => string {
  const drawn = new Map<string, string>();
  return (name) => {
    const key = name.toLowerCase(),
      standIn = drawn.get(key) ?? `Pilot ${randomInt(1000, 10_000)}`;
    drawn.set(key, standIn);
    return standIn;
  };
}

/** Note that these names are fine, for every run that has one or is to get it. */
async function accept(query: Query, names: string[]): Promise<void> {
  if (names.length)
    await query(
      'UPDATE runs SET name = COALESCE(wanted, name), stand_in = 0, wanted = NULL, judged = 1 WHERE judged = 0 AND COALESCE(wanted, name) IN (SELECT value FROM json_each(?))',
      JSON.stringify(names),
    );
}

/** Give every run that has one of these names, or is to get it, the stand-in beside it. A run that has a stand-in keeps that one. */
async function refuse(query: Query, names: [name: string, standIn: string][]): Promise<void> {
  if (names.length) {
    await query(
      `UPDATE runs SET name = CASE WHEN stand_in THEN name ELSE (SELECT value ->> 1 FROM json_each(?1) WHERE value ->> 0 = COALESCE(wanted, name)) END, refused = COALESCE(wanted, name), stand_in = 1, wanted = NULL, judged = 1
      WHERE judged = 0 AND COALESCE(wanted, name) IN (SELECT value ->> 0 FROM json_each(?1))`,
      JSON.stringify(names),
    );
  }
}

/** Settle the names that were judged before: most players keep theirs. Returns how many are left. (One that the owner let through after all counts as fine. A rude one stays so in capitals.) */
export async function settleKnown(query: Query, verdicts: Checked[], now = Date.now()): Promise<number> {
  const names = await unjudged(query, now, verdicts);
  const known = await query(
    `SELECT value AS name, EXISTS (SELECT 1 FROM runs WHERE judged = 1 AND NOT stand_in AND name = value) AS fine,
    EXISTS (SELECT 1 FROM runs WHERE lower(refused) = lower(value)) AS rude,
    (SELECT name FROM runs WHERE stand_in AND lower(refused) = lower(value) ORDER BY id LIMIT 1) AS standIn FROM json_each(?)`,
    JSON.stringify(names),
  );
  const fine = known.filter((k) => k.fine),
    rude = known.filter((k) => k.rude && !k.fine);
  await accept(
    query,
    fine.map((k) => k.name as string),
  );
  // (The same stand-in for the same name, so that a day's list still has each player once.)
  const newStandIn = newStandIns();
  await refuse(
    query,
    rude.map((k) => [k.name as string, (k.standIn as string | null) ?? newStandIn(k.name as string)]),
  );
  return names.length - fine.length - rude.length;
}

/** What the sign-in, the network and the judge (judge.ts) say, which never holds a name: the sign-in isn't told any. */
const NAMELESS =
  /^(?:Token exchange failed|Failed to reach token|Connection to \S+ failed: |Request to \S+ timed out|stopped by |the answer has )/;

/** What went wrong, for anyone to read. Of an answer that may repeat what it was asked, only its status and the kind of error. */
export const reasonOf = (problem: string): string =>
  NAMELESS.test(problem)
    ? problem
    : [/^\d{3}\b/.exec(problem)?.[0], /, type: (\w+_error)\)/.exec(problem)?.[1] ?? 'another error']
        .filter(Boolean)
        .join(' ');

/** What a reason of reasonOf is about, by how it begins. */
const CODES: readonly [begins: string, code: string][] = [
  ['Token exchange failed', 'sign-in-refused'],
  ['Failed to reach token', 'sign-in-unreachable'],
  ['Connection to', 'claude-unreachable'],
  ['Request to', 'claude-too-slow'],
  ['stopped by', 'answer-stopped'],
  ['the answer has', 'answer-unreadable'],
  ['401', 'key-refused'],
  ['authentication_error', 'key-refused'],
  ['403', 'not-allowed'],
  ['429', 'over-the-limit'],
  ['529', 'claude-overloaded'],
];
/** A reason as a short code with its status, for Sentry: that blanks out whatever speaks of tokens, such as a sign-in that fails. */
export function codeOf(reason: string): string {
  const status = /\b[1-5]\d\d\b/.exec(reason)?.[0],
    code = CODES.find(([begins]) => reason.startsWith(begins))?.[1] ?? reason.replace(/^\d{3} /, ''); // (any other is Claude's own word for the kind of error)
  return status ? `${code} ${status}` : code;
}

/** Ask Claude about the names that are left. Those that got no verdict wait an hour, and the owner hears of it. */
export async function judgeNames(
  query: Query,
  client: Client,
  verdicts: Checked[],
  now = Date.now(),
): Promise<{ judged: number; rude: number; unanswered: number }> {
  const names = (await unjudged(query, now, verdicts)).slice(0, AT_ONCE);
  const newStandIn = newStandIns();
  let rude = 0;
  const standIn = async (name: string) => {
    rude++;
    await refuse(query, [[name, newStandIn(name)]]);
  };
  // (Each is noted as it comes, so that none is lost, or paid for twice, if the job runs out of time.)
  const { verdicts: said, problems } = await askAll(client, JUDGE, names, undefined, (name, v) =>
    v.rude ? standIn(name) : accept(query, [name]),
  );
  // A name that Claude won't even talk about is no name for the list.
  const unspeakable = problems.get(REFUSED) ?? [];
  for (const name of unspeakable) await standIn(name);
  problems.delete(REFUSED);
  const unanswered = names.filter((name) => !said.has(name) && !unspeakable.includes(name));
  if (unanswered.length) {
    // (As it is only in the job's log: codeOf.)
    const why = [...new Set([...problems.keys()].map(reasonOf))];
    for (const problem of why) console.error(problem);
    await query(
      'UPDATE runs SET name_retry_at = ? WHERE judged = 0 AND COALESCE(wanted, name) IN (SELECT value FROM json_each(?))',
      now + RETRY_MS,
      JSON.stringify(unanswered),
    );
    await report(
      'names-not-judged',
      `Claude gave no verdict on ${unanswered.length} of ${names.length} leaderboard names`,
      { service: 'leaderboard', extra: { problems: [...new Set(why.map(codeOf))], job: thisJob() } },
    );
  }
  return { judged: names.length - unanswered.length, rude, unanswered: unanswered.length };
}

/** A step before this one went wrong. The names that are left wait an hour, or the service would start a check for them every five minutes. */
export async function postpone(query: Query, verdicts: Checked[], now = Date.now()): Promise<void> {
  await report('names-not-judged', "The leaderboard's check could not get to judging names", {
    service: 'leaderboard',
    extra: { job: thisJob() },
  });
  await query(`UPDATE runs SET name_retry_at = ?2 WHERE ${UNJUDGED}`, passing(verdicts), now + RETRY_MS);
}

async function main([command, file]: string[]): Promise<void> {
  const verdicts = file && existsSync(file) ? readVerdicts(readFileSync(file, 'utf8')) : [];
  if (command === 'known') {
    const left = await settleKnown(await connect(), verdicts);
    console.log(`${left} names to ask about`);
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `left=${left}\n`);
    return;
  }
  if (command === 'failed') {
    await postpone(await connect(), verdicts);
    return;
  }
  if (command === 'ask') {
    const { default: Anthropic } = await import('@anthropic-ai/sdk'); // (which the job installs only for this)
    const { judged, rude, unanswered } = await judgeNames(await connect(), new Anthropic(PATIENCE), verdicts);
    console.log(`${judged} names judged, ${rude} of them rude, and ${unanswered} without an answer`);
    return;
  }
  throw new Error('known or ask? (see the top of this file)');
}

if (import.meta.main) await main(process.argv.slice(2));
