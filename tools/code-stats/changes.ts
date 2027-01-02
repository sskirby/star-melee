// What changed between two commits: how often each file did, by the name it has now, and how many files each commit took.

import { execFileSync } from 'node:child_process';

/** A commit that changes more files of the game's code than this is a sweep (a rename, a new format), which says nothing about any one file. */
export const SWEEP = 60;

export interface Changes {
  /** How many commits changed each file, without the sweeps. */
  times: Map<string, number>;
  /** How many files of the game's code each commit changed, of those that changed any. */
  filesPerCommit: number[];
  sweeps: number;
  names: Names;
}

/** What files of earlier commits are called now, if they have moved. */
export type Names = ReadonlyMap<string, string>;
export const nameNow = (names: Names, path: string): string => names.get(path) ?? path;

/** The game's own code: what runs, without its config. */
const CODE = /^(src|services)\//;

/** `since`: the names of what has moved after the second commit. */
export function changesBetween(repository: string, from: string, to: string, since: Names): Changes {
  const log = execFileSync(
    'git',
    ['log', '--first-parent', '-m', '--name-status', '-M', '-l0', '--format=%x00', `${from}..${to}`],
    { cwd: repository, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 },
  );
  return changesIn(log, since);
}

/** Reads what `git log --name-status` prints: commits after a zero byte each, newest first. */
export function changesIn(log: string, since: Names): Changes {
  const names = new Map(since);
  const times = new Map<string, number>(),
    filesPerCommit: number[] = [];
  let sweeps = 0;
  for (const commit of log.split('\0').slice(1)) {
    const changed = filesChangedBy(commit, names).filter((path) => CODE.test(path));
    if (!changed.length) continue;
    filesPerCommit.push(changed.length);
    if (changed.length > SWEEP) sweeps++;
    else for (const path of changed) times.set(path, (times.get(path) ?? 0) + 1);
  }
  return { times, filesPerCommit, sweeps, names };
}

/** The files that a commit changed, by their names now. What it only moved isn't among them, but `names` learns where it went. */
function filesChangedBy(commit: string, names: Map<string, string>): string[] {
  const lines = commit.trim().split('\n').filter(Boolean);
  return lines.flatMap((line) => {
    const [how, path, movedTo = path] = line.split('\t');
    const now = nameNow(names, movedTo);
    if (movedTo !== path) names.set(path, now);
    return how === 'R100' ? [] : [now];
  });
}
