// Rebases a pull request's branch onto main when its turn to be merged has come (tools/pr.ts, tools/merge-queue.ts),
// and settles the two conflicts that parallel work keeps causing, neither of which needs any thought:
//
// - Both raised PROTOCOL_VERSION (src/online/protocol.ts), often to the same number, which git takes for agreement. Main's
//   stays, and the PR gets the numbers after it.
// - Both changed the recorded fights (unit/golden/replays.json). They are recorded again, with both changes.
//
// Any other conflict is for whoever wrote the PR. It works in a clone of its own, so it touches no checkout or worktree.

import { execFile, execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const PROTOCOL = 'src/online/protocol.ts',
  REPLAYS = 'unit/golden/replays.json';
const NUMBER = /^export const PROTOCOL_VERSION = (\d+);/m;
/** The number, with the list above it of what each version is for: a line `// 55: ...` for each. */
const VERSIONS = /^((?:\/\/ \d+: .*\n)+)export const PROTOCOL_VERSION = (\d+);$/m;

/**
 * The list and number of PROTOCOL_VERSION once a PR's changes to them follow main's. Undefined if they can't be told from the lines, and
 * null if they didn't both raise it: then git can merge the lines like any others.
 */
export function nextVersion(base: string, ours: string, main: string): string | null | undefined {
  const [from, to, on] = [base, ours, main].map((text) => Number(NUMBER.exec(text)?.[1]));
  if (to === from || on === from) return null;
  const [was, mine, theirs] = [base, ours, main].map((text) => VERSIONS.exec(text));
  if (!was || !mine || !theirs) return undefined;
  if (to < from || on < from || !mine[1].startsWith(was[1])) return undefined;
  // What the PR's versions are for. They move up by as many as main has added.
  const added = mine[1].slice(was[1].length).split('\n').slice(0, -1);
  if (added.length !== to - from || added.some((line, i) => !line.startsWith(`// ${from + 1 + i}: `))) return undefined;
  const moved = added.map((line, i) => line.replace(/\d+/, String(on + 1 + i)) + '\n');
  return `${theirs[1]}${moved.join('')}export const PROTOCOL_VERSION = ${on + added.length};`;
}

/** A conflict that somebody has to look at. */
export class Conflict extends Error {}

export interface Brought {
  commit: string;
  settled: string[];
}

/**
 * Rebases `head` onto `main` (both commits that the clone at `root` has) and returns the new last commit, which no branch points at yet;
 * or `head`, if it has all of main. The files are what a merge of the two would give. The commits stay as they are if replaying them
 * gives just that; if not (something had to be settled, or an older commit is in conflict), they become one. `record` records the fights again in the folder it is given. Throws a Conflict if somebody has to look at it.
 */
export async function bringIn(
  root: string,
  head: string,
  main: string,
  record: (folder: string) => Promise<void> = recordFights,
): Promise<Brought> {
  if (spawnSync('git', ['merge-base', '--is-ancestor', main, head], { cwd: root }).status === 0)
    return { commit: head, settled: [] };
  const parent = mkdtempSync(path.join(tmpdir(), 'star-merge-')),
    folder = path.join(parent, 'pr');
  const git = (...args: string[]) =>
    execFileSync('git', args, {
      cwd: folder,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 64 * 1024 * 1024,
    });
  try {
    // It shares the objects of the clone at `root`, so it takes no time.
    execFileSync('git', ['clone', '--quiet', '--shared', '--no-checkout', root, folder], {
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    git('checkout', '--quiet', '--detach', head);
    const base = git('merge-base', head, main).trim();
    const [, name, email] = /^(.*) <(.*)> \d+ [+-]\d+$/.exec(
      execFileSync('git', ['var', 'GIT_COMMITTER_IDENT'], { cwd: root, encoding: 'utf8' }).trim(),
    )!;
    const who = { ...process.env, GIT_COMMITTER_NAME: name, GIT_COMMITTER_EMAIL: email };
    // A merge finds what the files should be, and is never committed. It fails at a conflict, and those are listed next. If it failed at anything else, there is no merge to finish.
    const merge = spawnSync('git', ['merge', '--no-commit', '--no-ff', main], {
      cwd: folder,
      encoding: 'utf8',
      env: who,
    });
    if (spawnSync('git', ['rev-parse', '--verify', '--quiet', 'MERGE_HEAD'], { cwd: folder }).status !== 0)
      throw new Error(`git merge failed: ${merge.stderr || merge.stdout}`);
    const conflicts = new Set(git('diff', '--name-only', '--diff-filter=U').split('\n').filter(Boolean));
    const bothChanged = (file: string) =>
      [head, main].every(
        (c) => spawnSync('git', ['diff', '--quiet', base, c, '--', file], { cwd: folder }).status === 1,
      );
    const settled: string[] = [];

    if (bothChanged(PROTOCOL)) {
      const [was, mine, theirs] = [base, head, main].map((c) => git('show', `${c}:${PROTOCOL}`));
      const versions = nextVersion(was, mine, theirs);
      if (versions === undefined) conflicts.add(PROTOCOL);
      else if (versions !== null) {
        // With the same lines in all three, git merges the rest of the file.
        const files = [mine, was, theirs].map((text, i) => {
          const file = path.join(parent, `${i}.ts`);
          writeFileSync(
            file,
            text.replace(VERSIONS, () => versions),
          );
          return file;
        });
        const merged = spawnSync('git', ['merge-file', '-p', '--quiet', ...files], { encoding: 'utf8' });
        if (merged.status === 0) {
          writeFileSync(path.join(folder, PROTOCOL), merged.stdout);
          git('add', PROTOCOL);
          conflicts.delete(PROTOCOL);
          settled.push(`PROTOCOL_VERSION is ${VERSIONS.exec(versions)![2]}`);
        }
      }
    }
    const again = bothChanged(REPLAYS);
    if (again) conflicts.delete(REPLAYS);
    if (conflicts.size)
      throw new Conflict(`main and this PR both changed the same lines of ${[...conflicts].join(', ')}.`);
    if (again) {
      git('checkout', '--quiet', main, '--', REPLAYS);
      await record(folder);
      git('add', REPLAYS);
      settled.push('the fights are recorded again');
    }
    const files = git('write-tree').trim();
    git('reset', '--quiet', '--hard', head);
    git('clean', '--quiet', '-ffdx'); // what recording the fights left
    // (Whatever the settings of whoever runs this say.)
    const replayed =
      spawnSync(
        'git',
        ['-c', 'core.hooksPath=/dev/null', 'rebase', '--quiet', '--no-rebase-merges', '--no-autosquash', main],
        { cwd: folder, env: who },
      ).status === 0;
    // (With no commit of its own left, GitHub would close the PR.)
    if (!replayed || git('rev-parse', 'HEAD^{tree}').trim() !== files || git('rev-parse', 'HEAD').trim() === main) {
      if (!replayed) spawnSync('git', ['rebase', '--abort'], { cwd: folder }); // (there is nothing to abort if it couldn't start)
      const messages = git('log', '--reverse', '--no-merges', '--format=%B', `${main}..${head}`);
      const authors = git('log', '--no-merges', '--format=%an <%ae>', `${main}..${head}`).split('\n').filter(Boolean);
      const author = authors[0] ?? git('log', '-1', '--format=%an <%ae>', head).trim();
      // (Of the messages' own trailers, only the last one's would still count as such.)
      const helped = git('log', '--no-merges', '--format=%(trailers:key=Co-authored-by,valueonly)', `${main}..${head}`)
        .split('\n')
        .filter(Boolean);
      const others = [...new Set([...authors, ...helped])]
        .filter((a) => a !== author)
        .map((a) => `--trailer=Co-authored-by: ${a}`);
      git('reset', '--quiet', '--hard', main);
      git('read-tree', '--reset', '-u', files);
      execFileSync(
        'git',
        [
          '-c',
          'trailer.ifexists=addIfDifferent',
          'commit',
          '--quiet',
          '--no-verify',
          '--allow-empty',
          '--allow-empty-message',
          '--author',
          author,
          ...others,
          '-F',
          '-',
        ],
        { cwd: folder, env: who, input: messages, stdio: ['pipe', 'ignore', 'pipe'] },
      );
    }
    const commit = git('rev-parse', 'HEAD').trim();
    execFileSync('git', ['fetch', '--quiet', '--no-write-fetch-head', folder, 'HEAD'], {
      cwd: root,
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    return { commit, settled };
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
}

/** As `mise run record-replays` does, which may not be there. (The fights need no packages.) Without blocking, as the place in the queue has to be kept meanwhile. */
async function recordFights(folder: string): Promise<void> {
  await promisify(execFile)(process.execPath, ['tools/test.ts', 'unit/src/gauntlet/gauntlet-fights.replays.test.ts'], {
    cwd: folder,
    env: { ...process.env, CI: '', RECORD_REPLAYS: '1' },
    maxBuffer: 64 * 1024 * 1024,
  }).catch((e: { stdout?: string; stderr?: string }) => {
    throw new Conflict(
      `with main in it, the fights can't be recorded again.\n${`${e.stdout ?? ''}${e.stderr ?? ''}`.trim().split('\n').slice(0, 20).join('\n')}\n`,
    );
  });
}
