#!/usr/bin/env node
// Has Claude judge the names on the shared leaderboard, in the job that puts runs on it (.github/workflows/leaderboard-check.yml), just before
// it does. A run whose name is rude is listed under a stand-in, until its player chooses another:
//
//   node tools/leaderboard-names.ts known <verdicts.json>   settle the names that were judged before, and say how many are left
//   node tools/leaderboard-names.ts ask <verdicts.json>     ask Claude about those
//
// `verdicts.json` is what the replays came to, if any runs were played. Both need $CLOUDFLARE_API_TOKEN and $CLOUDFLARE_ACCOUNT_ID, and `ask` a way
// to sign in to Claude. If anything goes wrong here the runs go on the list as they are, and the names are judged later. Claude gets the name
// and nothing else. Never print a name: anyone can read the job's log.

import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { askAll } from '../evals/ask.ts';
import type { Client } from '../evals/judge.ts';
import { report } from '../leaderboard/report.ts';
import { connect, readVerdicts, thisJob, unjudged, type Checked, type Query } from './leaderboard.ts';

/** The owner's pick, of those that the evals compared (evals/README.md). */
export const JUDGE = 'claude-sonnet-5-6';
/** The most names in one go: the runs wait while Claude is asked. */
const AT_ONCE = 100;
/** How long Claude may take over a name, and how often it is asked once more. */
const PATIENCE = { timeout: 10_000, maxRetries: 1 };
/** How long to wait after no answer. */
const RETRY_MS = 60 * 60_000;

/** What a run is called in place of a rude name. The same name gets the same one, so that a day's list still has each player once. */
export const standInFor = (name: string): string => `Pilot ${1000 + createHash('sha256').update(name.toLowerCase()).digest().readUInt32BE() % 9000}`;

/** The runs that are about to get on the list. (The names of the others are nobody's business, and each costs money.) */
const passed = (verdicts: Checked[]): number[] => verdicts.flatMap((v) => ('played' in v ? [v.id] : []));

/** Note the verdict on a name, for every run that has it or is to get it. A run that has a stand-in keeps that one. */
async function settle(query: Query, name: string, rude: boolean): Promise<void> {
  const of = 'judged = 1, wanted = NULL WHERE judged = 0 AND COALESCE(wanted, name) = ?';
  if (rude) await query(`UPDATE runs SET name = CASE WHEN refused IS NULL THEN ? ELSE name END, refused = COALESCE(wanted, name), ${of}`, standInFor(name), name);
  else await query(`UPDATE runs SET name = COALESCE(wanted, name), refused = NULL, ${of}`, name);
}

/** Settle the names that were judged before: most players keep theirs. Returns how many are left. (One that the owner let through after all counts as fine.) */
export async function settleKnown(query: Query, verdicts: Checked[], now = Date.now()): Promise<number> {
  const names = await unjudged(query, now, passed(verdicts));
  let left = 0;
  for (const name of names) {
    const [{ fine, rude }] = await query('SELECT EXISTS (SELECT 1 FROM runs WHERE judged = 1 AND refused IS NULL AND name = ?1) AS fine, EXISTS (SELECT 1 FROM runs WHERE judged = 1 AND refused = ?1) AS rude', name);
    if (fine || rude) await settle(query, name, !fine);
    else left++;
  }
  return left;
}

/** Ask Claude about the names that are left. Those that got no verdict wait an hour, and the owner hears of it. */
export async function judgeNames(query: Query, client: Client, verdicts: Checked[], now = Date.now()): Promise<{ judged: number; rude: number; unanswered: number }> {
  const names = (await unjudged(query, now, passed(verdicts))).slice(0, AT_ONCE);
  const { verdicts: said, problems } = await askAll(client, JUDGE, names);
  for (const [name, { rude }] of said) await settle(query, name, rude);
  const unanswered = names.filter((name) => !said.has(name));
  if (unanswered.length) {
    await query('UPDATE runs SET name_retry_at = ? WHERE judged = 0 AND COALESCE(wanted, name) IN (SELECT value FROM json_each(?))', now + RETRY_MS, JSON.stringify(unanswered));
    await report('names-not-judged', `Claude gave no verdict on ${unanswered.length} of ${names.length} leaderboard names`, { problems: [...problems.keys()], job: thisJob() });
  }
  return { judged: said.size, rude: [...said.values()].filter((v) => v.rude).length, unanswered: unanswered.length };
}

async function main([command, file]: string[]): Promise<void> {
  const verdicts = file && existsSync(file) ? readVerdicts(readFileSync(file, 'utf8')) : [];
  if (command === 'known') {
    const left = await settleKnown(await connect(), verdicts);
    console.log(`${left} names to ask about`);
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `left=${left}\n`);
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
