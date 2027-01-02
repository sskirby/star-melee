#!/usr/bin/env node
// Counts the pull requests merged in the last 7 days and in the 7 before, for the reflection patrol (.claude/skills/patrol-reflection).
//
//   node tools/patrols/merged-week.ts [<prs.json>]   # with the type of each (feature, bug, ktlo), from the daily breakdown
//
// Needs `gh`.

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { GH_FROM, REPO } from '../pull-requests/stamp.ts';

/** A pull request as GitHub's REST API lists it. */
export interface PullRequest {
  number: number;
  created_at: string;
  updated_at: string;
  merged_at: string | null;
  labels: { name: string }[];
}
interface Period {
  from: number;
  to: number;
}

const DAY = 24 * 60 * 60 * 1000;
const WEEK = 7 * DAY;

/** What was merged in a period, in two lines. */
export function summaryOf(prs: PullRequest[], types: Map<number, string>, { from, to }: Period) {
  const merged = prs.filter((pr) => pr.merged_at && Date.parse(pr.merged_at) >= from && Date.parse(pr.merged_at) < to);
  if (!merged.length) return 'none merged';
  const quickestFirst = merged.toSorted((a, b) => minutesOpen(a) - minutesOpen(b));
  const count = new Map<string, number>();
  for (const { number } of merged) {
    const type = types.get(number) ?? 'not sorted yet';
    count.set(type, (count.get(type) ?? 0) + 1);
  }
  const highRisk = merged.filter((pr) => pr.labels.some((label) => label.name === 'high risk'));
  const slowest = quickestFirst.slice(-5).reverse();
  return [
    `${merged.length} merged (${[...count].map(([type, n]) => `${type} ${n}`).join(', ')}), ${highRisk.length} of high risk, open for ${Math.round(middle(quickestFirst.map(minutesOpen)))} min (middle)`,
    `  slowest: ${slowest.map((pr) => `#${pr.number} ${(minutesOpen(pr) / 60).toFixed(1)} h`).join(', ')}`,
  ].join('\n');
}

/** From opened to merged, in minutes. */
const minutesOpen = (pr: PullRequest) => (Date.parse(pr.merged_at!) - Date.parse(pr.created_at)) / 60_000;

const middle = (sorted: number[]) => sorted[Math.floor(sorted.length / 2)];

/** By number, as one that is updated meanwhile can be on two pages. */
function closedSince(since: number) {
  const prs = new Map<number, PullRequest>();
  for (let page = 1; ; page++) {
    const query = `${REPO}/pulls?state=closed&sort=updated&direction=desc&per_page=100&page=${page}`;
    const found: PullRequest[] = JSON.parse(
      execFileSync('gh', ['api', query], { ...GH_FROM, encoding: 'utf8', maxBuffer: 1e9 }),
    );
    for (const pr of found) prs.set(pr.number, pr);
    if (found.length < 100 || Date.parse(found.at(-1)!.updated_at) < since) return [...prs.values()];
  }
}

function typesIn(file: string) {
  const breakdown: { prs: { n: number; type: string }[] } = JSON.parse(readFileSync(file, 'utf8'));
  return new Map(breakdown.prs.map((pr) => [pr.n, pr.type]));
}

if (import.meta.main) {
  const now = Date.now();
  const prs = closedSince(now - 2 * WEEK);
  const types = process.argv[2] ? typesIn(process.argv[2]) : new Map<number, string>();
  console.log(`Last 7 days: ${summaryOf(prs, types, { from: now - WEEK, to: now })}`);
  console.log(`The 7 before: ${summaryOf(prs, types, { from: now - 2 * WEEK, to: now - WEEK })}`);
}
