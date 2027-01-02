// Lays out the two copies of our code for the cold reader, each with its half of the faults (README.md).

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { run as coldReader } from '../cold-reader.ts';
import { renamed, type Renaming } from '../rename-symbols.ts';
import { AREA, BASE, type Fault } from './faults.ts';

/** Puts what the reader gets in `<folder>-1` and `<folder>-2`, and returns these two. */
export async function layOut(project: string, folder: string, faults: Fault[]): Promise<string[]> {
  const checkout = checkOut(project, BASE),
    folders: string[] = [];
  try {
    for (const copy of [1, 2]) {
      const its = faults.filter((f) => f.copy === copy),
        to = `${folder}-${copy}`;
      git(checkout, 'checkout', '-q', '--', '.');
      await plant(checkout, its);
      coldReader(checkout, ['next', path.join(checkout, 'nothing-read.json'), to, '--skip', areasBut(AREA, checkout)]);
      refuseIfUnread(readFileSync(path.join(to, 'files.txt'), 'utf8'), its);
      folders.push(to);
    }
  } finally {
    git(project, 'worktree', 'remove', '--force', checkout);
  }
  return folders;
}

/** The code at this commit in a folder of its own, where TypeScript finds the packages. */
function checkOut(project: string, commit: string): string {
  const folder = path.join(mkdtempSync(path.join(tmpdir(), 'star-melee-')), 'code');
  git(project, 'worktree', 'add', '-q', '--detach', folder, commit);
  symlinkSync(path.join(project, 'node_modules'), path.join(folder, 'node_modules'));
  return folder;
}

const git = (folder: string, ...args: string[]): string => execFileSync('git', args, { cwd: folder, encoding: 'utf8' });

/** All areas that the cold reader knows but this one, as it wants them after --skip. */
const areasBut = (area: string, root: string): string =>
  [...coldReader(root, ['status', path.join(root, 'nothing-read.json')]).matchAll(/^(\S+) +\d+ functions/gm)]
    .map(([, name]) => name)
    .filter((name) => name !== area && name !== 'All')
    .join(',');

/** Changes the code in this folder: first the names, then the texts, and the old names where comments mention them. */
export async function plant(root: string, faults: Fault[]): Promise<void> {
  const renames = faults.flatMap((f) => f.renames ?? []).map((line) => renamingOf(root, line));
  for (const [file, text] of await renamed(root, renames))
    writeFileSync(path.join(root, file), withNewNames(text, renames));
  for (const { file, from, to } of faults.flatMap((f) => f.edits ?? [])) {
    const whole = path.join(root, AREA, file),
      parts = readFileSync(whole, 'utf8').split(from);
    if (parts.length !== 2) throw new Error(`${file} should have this once: ${from}`);
    writeFileSync(whole, parts.join(to));
  }
}

function renamingOf(root: string, rename: string): Renaming {
  const [name, old, to] = rename.split(' '),
    file = path.join(AREA, name);
  const lines = readFileSync(path.join(root, file), 'utf8').split('\n'),
    line = lines.findIndex((l) => new RegExp(`^(export )?(function|const) ${old}\\b`).test(l)) + 1;
  if (!line) throw new Error(`${file} declares no ${old}`);
  return { file, line, name: old, to };
}

/** A name of several words can only be that function, also in a comment. One like `dock` may be a word. */
const withNewNames = (text: string, renames: Renaming[]): string =>
  renames
    .filter(({ name }) => /[a-z][A-Z]/.test(name))
    .reduce((result, { name, to }) => result.replaceAll(new RegExp(`\\b${name}\\b`, 'g'), to), text);

/** Every fault has to be in what the reader reads in full. */
function refuseIfUnread(files: string, faults: Fault[]): void {
  const places = faults.flatMap((f) => [
    ...(f.renames ?? []).map((r) => r.split(' ')[0]),
    ...(f.edits ?? []).map((e) => e.file),
  ]);
  const unread = places.filter((file) => !files.includes(`${AREA}/${file}:`));
  if (unread.length) throw new Error(`The reader doesn't get to read ${unread.join(', ')}`);
}
