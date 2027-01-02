#!/usr/bin/env node
// How large the code is, and how easy to read and to change: lines by language, sizes of functions, complexity, what depends on what, and
// which files change most. Each number stands beside the one of a week ago. The code-stats skill says what they mean.
//
//   node tools/code-stats/code-stats.ts               # the last commit, and the week before it
//   node tools/code-stats/code-stats.ts --days 3      # against three days before it
//   node tools/code-stats/code-stats.ts --at <commit> # as it was then
//
// It reads commits, not what isn't committed yet, and needs the history of those days: `git fetch --unshallow` in a shallow copy.

import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { complexFunctions, layOut } from './biome.ts';
import { type Changes, changesBetween } from './changes.ts';
import { type CodeFile, filesIn } from './files.ts';
import { report } from './report.ts';
import { type Snapshot, snapshotOf } from './snapshot.ts';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

function main(): void {
  const { values } = parseArgs({ options: { at: { type: 'string' }, days: { type: 'string' } } });
  const days = Number(values.days ?? 7);
  if (!(days > 0)) throw new Error('--days takes a number of days, such as 7');
  const now = git('rev-parse', `${values.at ?? 'HEAD'}^{commit}`),
    before = commitBefore(now, days);
  const changes = changesBetween(ROOT, before, now);
  console.log(
    report({
      now: { ...labelOf(now), ...measured(now, (path) => path) },
      before: { ...labelOf(before), ...measured(before, (path) => changes.nameNow(path)) },
      changes,
    }),
  );
}

const git = (...args: string[]): string => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim();

/** The last commit of the main line that was there so many days before this one. */
function commitBefore(commit: string, days: number): string {
  const until = Number(git('log', '-1', '--format=%ct', commit)) - days * 24 * 60 * 60;
  const found = git('rev-list', '-1', '--first-parent', `--before=${until}`, commit);
  if (!found) throw new Error(`No commit from ${days} days before: try fewer --days, or git fetch --unshallow`);
  return found;
}

function labelOf(commit: string): { commit: string; day: string } {
  const [short, day] = git('log', '-1', '--format=%h %cs', commit).split(' ');
  return { commit: short, day };
}

/** What the code of a commit measures. `nameOf` gives the name that a file has now, by which it is sorted. */
function measured(commit: string, nameOf: Changes['nameNow']): Snapshot {
  const folder = mkdtempSync(join(tmpdir(), 'code-stats-'));
  try {
    const files = filesOf(commit, join(folder, 'code'), nameOf);
    return snapshotOf(files, complexFunctions(join(folder, 'code'), files));
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

function filesOf(commit: string, folder: string, nameOf: Changes['nameNow']): CodeFile[] {
  const archive = `${folder}.tar`;
  mkdirSync(folder);
  git('archive', `--output=${archive}`, commit);
  execFileSync('tar', ['-xf', archive, '-C', folder]);
  layOut(folder);
  return filesIn(folder, nameOf);
}

main();
