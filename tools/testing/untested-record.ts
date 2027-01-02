#!/usr/bin/env node
// Keeps the record of how well tools/testing/untested.ts works: a line in the description of each pull request that it was run on in a review
// (/adversarial-review, step 4), and the sum of those lines.
//
//   node tools/testing/untested-record.ts add 144 /tmp/untested-144.txt --findings 3 --valid 2 --missed 1
//   node tools/testing/untested-record.ts sum                   # of what was merged in the last 30 days
//   node tools/testing/untested-record.ts sum --days 7
//
// The file has what the run printed. The findings are of code that tests don't notice: how many came from the run's list, how many of those were
// valid (they stood when they were challenged), and how many other valid ones the reviewers found, which the list missed.
//
// The sum also names the pull requests on which it didn't get around to everything, for whoever wants to finish those.
// It needs GitHub's `gh`, signed in.

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { byUs, GH_FROM, REPO } from '../pull-requests/stamp.ts';
import { recordIn, type Totals } from './untested.ts';

/** What is recorded of a run: what it did, or why it came to no list, and what the review made of it. */
export interface Record {
  run: Totals | string;
  findings: number;
  valid: number;
  missed: number;
}

const START = '**Mutation testing**: ',
  NO_LIST = 'no list (',
  FINDINGS = '; findings from it: ';

/** The line for a pull request's description. */
export function lineOf({ run, findings, valid, missed }: Record): string {
  const did =
    typeof run === 'string'
      ? `${NO_LIST}${run.replace(/\s+/g, ' ').trim()})`
      : `${run.tried} breaks tried, ${run.unnoticed} unnoticed at ${run.places} places, ${run.unfinished} of them not tried by every test, ${run.leftAlone} changed files left out, ${run.minutes} min`;
  return `${START}${did}${FINDINGS}${findings}, valid: ${valid}, valid ones it missed: ${missed}`;
}

/** The record in a pull request's description, if it has one. */
export function recordOf(body: string): Record | undefined {
  const line = body.split(/\r?\n/).find((l) => l.startsWith(START));
  const found =
    line && /^(.*); findings from it: (\d+), valid: (\d+), valid ones it missed: (\d+)$/.exec(line.slice(START.length));
  if (!found) return undefined;
  const [findings, valid, missed] = found.slice(2).map(Number),
    did = found[1];
  if (did.startsWith(NO_LIST)) return { run: did.slice(NO_LIST.length, -1), findings, valid, missed };
  const numbers =
    /^(\d+) breaks tried, (\d+) unnoticed at (\d+) places, (\d+) of them not tried by every test, (\d+) changed files left out, (\d+) min$/.exec(
      did,
    );
  if (!numbers) return undefined;
  const [tried, unnoticed, places, unfinished, leftAlone, minutes] = numbers.slice(1).map(Number);
  return { run: { tried, unnoticed, places, unfinished, leftAlone, minutes }, findings, valid, missed };
}

/** The description with this record, in place of an older one or below the stamps at its top. */
export function withRecord(body: string, record: Record): string {
  const lines = body.split(/\r?\n/),
    old = lines.findIndex((l) => l.startsWith(START));
  if (old >= 0) return lines.with(old, lineOf(record)).join('\n');
  const first = lines.findIndex((l) => l && !/^\*\*(Reviewed|Verified)\*\* at /.test(l));
  return first < 0
    ? `${body}\n\n${lineOf(record)}`
    : [...lines.slice(0, first), lineOf(record), '', ...lines.slice(first)].join('\n');
}

/** What all these records say together, in words. */
export function sumOf(records: { number: number; record: Record }[]): string {
  if (!records.length) return 'No pull request with a record.';
  const runs = records.flatMap(({ number, record: { run } }) => (typeof run === 'string' ? [] : [{ number, ...run }])),
    of = (what: keyof Totals) => total(runs.map((r) => r[what]));
  const findings = total(records.map((r) => r.record.findings)),
    valid = total(records.map((r) => r.record.valid)),
    missed = total(records.map((r) => r.record.missed));
  const unfinished = runs.filter((r) => r.unfinished || r.leftAlone),
    without = records.filter((r) => typeof r.record.run === 'string');
  return [
    `${records.length} pull requests, ${runs.length} with a list: ${of('tried')} breaks tried, ${of('unnoticed')} unnoticed at ${of('places')} places, ${of('minutes')} minutes`,
    `Of ${findings} findings from the lists, ${valid} were valid${share(valid, findings)}`,
    `Of ${valid + missed} valid findings about untested code, the lists had ${valid}${share(valid, valid + missed)}`,
    `Not finished: ${unfinished.map((r) => `#${r.number} (${[r.unfinished && `${r.unfinished} breaks`, r.leftAlone && `${r.leftAlone} files`].filter(Boolean).join(', ')})`).join(', ') || 'none'}`,
    ...(without.length ? [`No list: ${without.map((r) => `#${r.number} (${r.record.run})`).join(', ')}`] : []),
  ].join('\n');
}

const total = (numbers: number[]) => numbers.reduce((a, b) => a + b, 0);

const share = (part: number, all: number) => (all ? ` (${Math.round((100 * part) / all)}%)` : '');

/** What a run printed, as the record has it. */
export const runIn = (output: string): Totals | string =>
  recordIn(output) ?? (output.trim().split('\n').at(-1) || 'it printed nothing');

export interface Pull {
  number: number;
  body: string | null;
  merged_at: string | null;
  updated_at: string;
  author_association: string;
}

const gh = <T>(...args: string[]) =>
  JSON.parse(execFileSync('gh', ['api', ...args], { ...GH_FROM, encoding: 'utf8', maxBuffer: 1e9 })) as T;

/** Which of these count: those merged since then, and only ours, as anyone can open one here and write a record in it. */
export const counted = (pulls: Pull[], since: number): Pull[] =>
  pulls.filter((p) => p.merged_at && Date.parse(p.merged_at) >= since && byUs(p));

function main(): void {
  const {
    values,
    positionals: [what, number, file],
  } = parseArgs({
    allowPositionals: true,
    options: {
      findings: { type: 'string' },
      valid: { type: 'string' },
      missed: { type: 'string' },
      days: { type: 'string', default: '30' },
    },
  });
  if (what === 'sum' && Number(values.days) > 0) {
    console.log(sumOf(recordsSince(Date.now() - Number(values.days) * 864e5)));
    return;
  }
  const [findings, valid, missed] = [values.findings, values.valid, values.missed].map((n) =>
    /^\d+$/.test(n ?? '') ? Number(n) : NaN,
  );
  if (what !== 'add' || !/^\d+$/.test(number ?? '') || !file || [findings, valid, missed].some(Number.isNaN)) {
    fail(
      'Usage: node tools/testing/untested-record.ts add <PR number> <file with what it printed> --findings <n> --valid <n> --missed <n>\n       node tools/testing/untested-record.ts sum [--days <n>]',
    );
  }
  if (valid > findings) fail('More valid findings than findings: those that the list missed go in --missed.');
  const record = { run: runIn(readFileSync(file, 'utf8')), findings, valid, missed };
  const { body } = gh<Pull>(`${REPO}/pulls/${number}`);
  gh<Pull>('-X', 'PATCH', `${REPO}/pulls/${number}`, '-f', `body=${withRecord(body ?? '', record)}`);
  console.log(lineOf(record));
}

/** The records of the pull requests that were merged since then. */
const recordsSince = (since: number) =>
  mergedSince(since).flatMap(({ number, body }) => {
    const record = recordOf(body ?? '');
    return record ? [{ number, record }] : [];
  });

/** The pull requests that count, from GitHub. */
function mergedSince(since: number): Pull[] {
  const out: Pull[] = [];
  for (let page = 1; ; page++) {
    const pulls = gh<Pull[]>(`${REPO}/pulls?state=closed&sort=updated&direction=desc&per_page=100&page=${page}`);
    out.push(...counted(pulls, since));
    if (pulls.length < 100 || Date.parse(pulls.at(-1)!.updated_at) < since) return out;
  }
}

function fail(why: string): never {
  console.error(why);
  process.exit(1);
}

if (import.meta.main) main();
