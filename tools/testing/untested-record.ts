#!/usr/bin/env node
// Keeps the record of how well tools/testing/untested.ts works: a short list in the description of each pull request that it was run on in a
// review (/adversarial-review, step 4), and the sum of those.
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

/** What a run did. Its `places` are of all unnoticed breaks together, so they are only recorded if each of those was tried by every test. */
type Run = Omit<Totals, 'places'> & { places?: number };

/** What is recorded of a run: what it did, or why it came to no list, and what the review made of it. */
export interface Record {
  run: Run | string;
  findings: number;
  valid: number;
  missed: number;
}

const START = '**Mutation testing** (breaking the changed code on purpose, to see if its tests notice)';

/** The lines for a pull request's description. */
export function textOf({ run, findings, valid, missed }: Record): string {
  const gaps = `- **Test gaps found in review:** ${findings} reported from this list, ${valid} of them real; ${missed} more real ${missed === 1 ? 'one' : 'ones'} that it missed`;
  return (
    typeof run === 'string'
      ? [START, `- **No list:** ${run.replace(/\s+/g, ' ').trim()}`, gaps]
      : [`${START}, ${run.minutes} min`, ...runLines(run), gaps]
  ).join('\n');
}

/** What a run did, and what it didn't get around to, if anything. Each break is counted on one line only. */
function runLines({ tried, unnoticed, places, unfinished, leftAlone }: Run): string[] {
  const where = unfinished || places === undefined ? '' : ` (in ${places} ${places === 1 ? 'place' : 'places'})`;
  return [
    `- **Breaks:** ${tried - unfinished} tried, ${tried - unnoticed} caught, ${unnoticed - unfinished} missed${where}`,
    ...(unfinished
      ? [
          `- **Not fully checked:** ${unfinished} more ${unfinished === 1 ? 'break' : 'breaks'}, missed by the fast tests but not tried by all the slower ones`,
        ]
      : []),
    ...(leftAlone
      ? [
          `- **Files skipped:** ${leftAlone} changed ${leftAlone === 1 ? 'file' : 'files'}, where no breaks were made, to save time`,
        ]
      : []),
  ];
}

/** The record in a pull request's description, if it has one. */
export function recordOf(body: string): Record | undefined {
  const lines = body.split(/\r?\n/),
    { from, to } = placeIn(lines);
  if (from < 0) return undefined;
  const text = lines.slice(from, to).join('\n');
  if (text.startsWith(OLD_START)) return oldRecordOf(text);
  const gaps =
    /^- \*\*Test gaps found in review:\*\* (\d+) reported from this list, (\d+) of them real; (\d+) more real ones? that it missed$/m.exec(
      text,
    );
  const run = /^- \*\*No list:\*\* (.*)$/m.exec(text)?.[1] ?? totalsOf(text);
  if (!gaps || run === undefined) return undefined;
  const [findings, valid, missed] = gaps.slice(1).map(Number);
  return { run, findings, valid, missed };
}

/** What `runLines` wrote, with the minutes above it. */
function totalsOf(text: string): Run | undefined {
  const minutes = /, (\d+) min$/m.exec(text),
    breaks = /^- \*\*Breaks:\*\* (\d+) tried, \d+ caught, (\d+) missed(?: \(in (\d+) places?\))?$/m.exec(text);
  if (!minutes || !breaks) return undefined;
  const unfinished = Number(/^- \*\*Not fully checked:\*\* (\d+) /m.exec(text)?.[1] ?? 0);
  return {
    tried: Number(breaks[1]) + unfinished,
    unnoticed: Number(breaks[2]) + unfinished,
    ...(breaks[3] && { places: Number(breaks[3]) }),
    unfinished,
    leftAlone: Number(/^- \*\*Files skipped:\*\* (\d+) /m.exec(text)?.[1] ?? 0),
    minutes: Number(minutes[1]),
  };
}

const OLD_START = '**Mutation testing**: ',
  OLD_NO_LIST = 'no list (';

/** A record as it was written until January 2027, all on one line: the pull requests of before still have those. */
function oldRecordOf(line: string): Record | undefined {
  const found = /^(.*); findings from it: (\d+), valid: (\d+), valid ones it missed: (\d+)$/.exec(
    line.slice(OLD_START.length),
  );
  if (!found) return undefined;
  const [findings, valid, missed] = found.slice(2).map(Number),
    did = found[1];
  if (did.startsWith(OLD_NO_LIST)) return { run: did.slice(OLD_NO_LIST.length, -1), findings, valid, missed };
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
    { from, to } = placeIn(lines);
  if (from >= 0) return lines.toSpliced(from, to - from, textOf(record)).join('\n');
  const first = lines.findIndex((l) => l && !/^\*\*(Reviewed|Verified)\*\* at /.test(l));
  return first < 0
    ? `${body}\n\n${textOf(record)}`
    : [...lines.slice(0, first), textOf(record), '', ...lines.slice(first)].join('\n');
}

/** Which lines of a description are its record, old or new: `from` is -1 if it has none, and `to` is the first line after it. */
function placeIn(lines: string[]): { from: number; to: number } {
  const from = lines.findIndex((l) => l.startsWith(START) || l.startsWith(OLD_START));
  let to = from + 1;
  if (lines[from]?.startsWith(START)) while (lines[to]?.startsWith('- **')) to++;
  return { from, to };
}

/** What all these records say together, in words. */
export function sumOf(records: { number: number; record: Record }[]): string {
  if (!records.length) return 'No pull request with a record.';
  const runs = records.flatMap(({ number, record: { run } }) => (typeof run === 'string' ? [] : [{ number, ...run }])),
    of = (what: 'tried' | 'unnoticed' | 'minutes') => total(runs.map((r) => r[what]));
  const findings = total(records.map((r) => r.record.findings)),
    valid = total(records.map((r) => r.record.valid)),
    missed = total(records.map((r) => r.record.missed));
  const unfinished = runs.filter((r) => r.unfinished || r.leftAlone),
    without = records.filter((r) => typeof r.record.run === 'string');
  return [
    `${records.length} pull requests, ${runs.length} with a list: ${of('tried')} breaks tried, ${of('unnoticed')} unnoticed, ${of('minutes')} minutes`,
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
  console.log(textOf(record));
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
