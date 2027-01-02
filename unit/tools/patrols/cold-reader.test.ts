// What the cold reader gets to read (tools/patrols/cold-reader.ts).
import '../../support/no-network.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { chooseBatch, run, type Area } from '../../../tools/patrols/cold-reader.ts';
import { gitIn } from '../../support/git.ts';
import { projectWith } from './project.ts';

/** An area with functions of these sizes. */
const area = (name: string, state: 'new' | 'changed' | 'read', ...sizes: number[]): Area => ({
  name,
  names: [],
  functions: sizes.map((size, i) => ({
    name: `${name} ${i}`,
    file: `${name}/x.ts`,
    line: 1,
    hash: '',
    shape: '',
    code: 'x'.repeat(size),
    calls: [],
    area: name,
    state,
  })),
});
const chosen = (areas: Area[], skip: string[] = []) => chooseBatch(areas, skip, 100).map((f) => f.name);

test('the area with the most to read comes first, for as much as fits', () =>
  assert.deepEqual(chosen([area('src/a', 'new', 90), area('src/b', 'new', 50, 40, 30)]), ['src/b 0', 'src/b 1']));

test('a function too big for one night is read alone', () =>
  assert.deepEqual(chosen([area('src/a', 'new', 150, 10)]), ['src/a 0']));

test('where there is room left, other areas that fit in whole are read too', () =>
  assert.deepEqual(chosen([area('src/a', 'new', 60), area('src/b', 'new', 30, 20), area('src/c', 'new', 40)]), [
    'src/a 0',
    'src/c 0',
  ]));

test('new code comes before changed code', () =>
  assert.deepEqual(chosen([area('src/a', 'changed', 90), area('src/b', 'new', 20)]), ['src/b 0']));

test('the game comes before the tools', () =>
  assert.deepEqual(chosen([area('tools/a', 'new', 90), area('src/b', 'new', 20)]), ['src/b 0']));

test('an area can be left for another night', () =>
  assert.deepEqual(chosen([area('src/a', 'new', 90), area('src/b', 'new', 20)], ['src/a']), ['src/b 0']));

test('there is nothing to read once all was read', () => assert.deepEqual(chosen([area('src/a', 'read', 90)]), []));

/** A project of which nothing was read yet, with a file of the game, one of the tools and one that holds our words. */
function unread() {
  const root = projectWith({
    'src/sim/fly.ts': 'export function fly() { steer(); go(); [].map(go); }\nfunction steer() {}\nfunction go() {}\n',
    'src/render/models/hull.ts': 'export function hull() {}\n',
    'tools/lint/lint.ts': 'export function lint() { return 2; }\n',
    'tools/lint/retired-words.ts': 'export function retired() {}\n',
  });
  gitIn(root, 'init', '-q');
  gitIn(root, 'add', '.');
  const readFile = path.join(root, 'read.json');
  const next = (folder: string, ...more: string[]) => run(root, ['next', readFile, path.join(root, folder), ...more]);
  return {
    next,
    done: (folder: string) => run(root, ['done', readFile, path.join(root, folder)]),
    status: () => run(root, ['status', readFile]),
    laidOut: (name: string) => readFileSync(path.join(root, 'night', name), 'utf8'),
    filesIn: (folder: string) => readdirSync(path.join(root, folder), { recursive: true }).map(String),
    change: (file: string, text: string) => writeFileSync(path.join(root, file), text),
  };
}

test('the reader gets all functions to read, but for models and what holds our words', () => {
  const p = unread();
  p.next('night');
  assert.equal(
    p.laidOut('files.txt'),
    'src/sim/fly.ts: fly (line 1), steer (line 2), go (line 3)\ntools/lint/lint.ts: lint (line 1)\n',
  );
});

test('the reader guesses what the functions of our own do that another calls', () => {
  const p = unread();
  p.next('night');
  assert.ok(p.laidOut('functions.md').startsWith('## 1. fly\n\nGuess: steer, go\n'));
});

test('the reader gets the code without what holds our words', () => {
  const p = unread();
  p.next('night');
  assert.deepEqual(
    p.filesIn('night/code').filter((f) => f.startsWith('tools/lint/')),
    ['tools/lint/lint.ts'],
  );
});

test('the instructions name the folder', () => {
  const p = unread();
  p.next('night');
  assert.ok(p.laidOut('reader.md').includes('/night'));
});

test('what was read is not read again', () => {
  const p = unread();
  p.next('night');
  p.done('night');
  assert.equal(p.next('night 2'), 'Nothing to read: all code was read, and none has changed since.');
});

test('what changed since it was read is read again', () => {
  const p = unread();
  p.next('night');
  p.done('night');
  p.change('tools/lint/lint.ts', 'export function lint() { return 1; }\n');
  assert.equal(
    p.next('night 2').split('.')[0],
    'tools/lint: 1 functions (0 KB), 1 of them read before and changed since',
  );
});

test('what the reader did not finish comes up again', () => {
  const p = unread();
  assert.equal(p.next('night'), p.next('night 2'));
});

test('the status says how much of each area was read', () => {
  const p = unread();
  p.next('night', '--skip', 'tools/lint');
  p.done('night');
  assert.deepEqual(p.status().match(/\S+(?=% read)/g), ['100', '0', '73']);
});

test('a folder that is there already is left alone', () => {
  const p = unread();
  p.next('night');
  assert.throws(() => p.next('night'), /already there/);
});

test('an area to skip that does not exist is refused', () =>
  assert.throws(() => unread().next('night', '--skip', 'src/smi'), /There is no area src\/smi/));

test('that only skipped areas are unread is said', () =>
  assert.equal(unread().next('night', '--skip', 'src/sim,tools/lint'), 'Nothing to read outside src/sim, tools/lint.'));
