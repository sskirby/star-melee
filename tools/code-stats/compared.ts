// What the code measures at a commit, beside what it measured some days before.

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { complexFunctions, layOut } from './biome.ts';
import { type Changes, changesBetween, type Names, nameNow } from './changes.ts';
import { filesIn } from './files.ts';
import { type Snapshot, snapshotOf } from './snapshot.ts';

export interface Dated extends Snapshot {
  commit: string;
  day: string;
}
export interface Compared {
  now: Dated;
  before: Dated;
  changes: Changes;
}

/** Both commits are sorted by the names that their files have in the newest, or what has moved since would count as something else. */
export function compared(repository: string, at: string, days: number): Compared {
  if (!(days > 0)) throw new Error('--days takes a number of days, such as 7');
  const now = commitNamed(repository, at),
    before = commitBefore(repository, now, days);
  const since = changesBetween(repository, now, newestFrom(repository, now), new Map()),
    changes = changesBetween(repository, before, now, since.names);
  return {
    now: dated(repository, now, since.names),
    before: dated(repository, before, changes.names),
    changes,
  };
}

function commitNamed(repository: string, name: string): string {
  try {
    return git(repository, 'rev-parse', '--verify', '--quiet', `${name}^{commit}`);
  } catch {
    throw new Error(`No commit is called ${name} here: git fetch may bring it`);
  }
}

/** The last commit of the main line that was there so many days before this one. */
function commitBefore(repository: string, commit: string, days: number): string {
  const until = Number(git(repository, 'log', '-1', '--format=%ct', commit)) - days * 24 * 60 * 60;
  const found = git(repository, 'rev-list', '-1', '--first-parent', `--before=${until}`, commit);
  if (!found) throw new Error(`No commit from ${days} days before: try fewer --days, or git fetch --unshallow`);
  return found;
}

/** The last commit here, if it came after this one, which else is the newest itself. */
const newestFrom = (repository: string, commit: string): string =>
  git(repository, 'merge-base', commit, 'HEAD') === commit ? 'HEAD' : commit;

function dated(repository: string, commit: string, names: Names): Dated {
  const [short, day] = git(repository, 'log', '-1', '--format=%h %cs', commit).split(' ');
  return { commit: short, day, ...measured(repository, commit, names) };
}

function measured(repository: string, commit: string, names: Names): Snapshot {
  const folder = mkdtempSync(join(tmpdir(), 'code-stats-'));
  try {
    unpack(repository, commit, folder);
    layOut(folder);
    const files = filesIn(folder, (path) => nameNow(names, path));
    return snapshotOf(files, complexFunctions(folder, files));
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

function unpack(repository: string, commit: string, folder: string): void {
  const inside = join(folder, '.archive');
  mkdirSync(inside);
  const archive = join(inside, 'code.tar');
  git(repository, 'archive', `--output=${archive}`, commit);
  execFileSync('tar', ['-xf', archive, '-C', folder]);
  rmSync(inside, { recursive: true });
}

const git = (repository: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd: repository, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
