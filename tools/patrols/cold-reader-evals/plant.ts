// Lays out the two copies of our code for the cold reader, each with its half of the faults (README.md).

import { execFileSync } from 'node:child_process';
import {
  existsSync,
  globSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { run as coldReader } from '../cold-reader.ts';
import { renamed, type Renaming } from '../rename-symbols.ts';
import { AREA, type Fault } from './faults.ts';

/** Puts what the reader gets of the code at this commit in `<folder>-1` and `<folder>-2`, and returns these two. */
export async function layOut(project: string, commit: string, folder: string, faults: Fault[]): Promise<string[]> {
  const folders = [1, 2].map((copy) => `${folder}-${copy}`),
    there = folders.filter((to) => existsSync(to));
  if (there.length) throw new Error(`${there.join(' and ')} already there`);
  const scratch = mkdtempSync(path.join(tmpdir(), 'star-melee-'));
  try {
    for (const [i, to] of folders.entries()) {
      const code = path.join(scratch, `copy-${i + 1}`),
        its = faults.filter((f) => f.copy === i + 1);
      unpack(project, commit, code);
      await plant(code, its);
      coldReader(code, ['next', path.join(scratch, 'nothing-read.json'), to, '--skip', areasBut(AREA, code)]);
      refuseIfUnread(readFileSync(path.join(to, 'files.txt'), 'utf8'), its);
    }
  } finally {
    rmSync(scratch, { recursive: true });
  }
  return folders;
}

/** The code at this commit, in a new folder. It is a git repository too, which the cold reader asks for the files, and TypeScript finds the packages. */
function unpack(project: string, commit: string, folder: string): void {
  const archive = `${folder}.tar`;
  mkdirSync(folder);
  execFileSync('git', ['archive', '-o', archive, commit], { cwd: project });
  execFileSync('tar', ['xf', archive, '-C', folder]);
  execFileSync('git', ['init', '-q'], { cwd: folder });
  execFileSync('git', ['add', '.'], { cwd: folder });
  symlinkSync(path.join(project, 'node_modules'), path.join(folder, 'node_modules'));
}

/** Changes the code in this folder: first the names, then the old ones in comments, then the texts. */
export async function plant(root: string, faults: Fault[]): Promise<void> {
  const renames = faults.flatMap((f) => f.renames ?? []).map((line) => renamingOf(root, line));
  for (const [file, text] of await renamed(root, renames)) writeFileSync(path.join(root, file), text);
  for (const file of globSync('src/**/*.{ts,tsx}', { cwd: root })) renameInComments(path.join(root, file), renames);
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

/** A name of several words can only be that function, also in a comment. One like `dock` may be a word, and stays. */
function renameInComments(file: string, renames: Renaming[]): void {
  const before = readFileSync(file, 'utf8');
  const after = renames
    .filter(({ name }) => /[a-z][A-Z]/.test(name))
    .reduce(
      (text, { name, to }) =>
        text.replaceAll(/\/\*[\s\S]*?\*\/|\/\/.*/g, (comment) =>
          comment.replaceAll(new RegExp(`\\b${name}\\b`, 'g'), to),
        ),
      before,
    );
  if (after !== before) writeFileSync(file, after);
}

/** All areas that the cold reader knows but this one, as it wants them after --skip. */
const areasBut = (area: string, root: string): string =>
  [...coldReader(root, ['status', path.join(root, 'nothing-read.json')]).matchAll(/^(\S+) +\d+ functions/gm)]
    .map(([, name]) => name)
    .filter((name) => name !== area && name !== 'All')
    .join(',');

/** Every fault has to be in a function that the reader reads in full: `files.txt` has a line for each file, with their names. */
function refuseIfUnread(files: string, faults: Fault[]): void {
  const isRead = ([file, name]: string[]) =>
    files.split('\n').some((line) => line.startsWith(`${AREA}/${file}:`) && line.includes(` ${name} (`));
  const unread = faults
    .flatMap((f) => [
      ...(f.renames ?? []).map((r) => r.split(' ')).map(([file, , to]) => [file, to]),
      ...(f.edits ?? []).map(({ file, about }) => [file, about]),
    ])
    .filter((place) => !isRead(place));
  if (unread.length) throw new Error(`The reader doesn't get to read ${unread.map((u) => u.join(' ')).join(', ')}`);
}
