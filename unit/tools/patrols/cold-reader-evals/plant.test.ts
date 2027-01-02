// Planting faults in code for the cold reader to find (tools/patrols/cold-reader-evals/plant.ts).
import '../../../support/no-network.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { Fault } from '../../../../tools/patrols/cold-reader-evals/faults.ts';
import { layOut, plant } from '../../../../tools/patrols/cold-reader-evals/plant.ts';
import { gitIn } from '../../../support/git.ts';
import { projectWith } from '../project.ts';

const fault = (copy: 1 | 2, changes: Pick<Fault, 'renames' | 'edits'>): Fault => ({
  copy,
  kind: 'untrue or vague',
  says: '',
  namesIfPlanted: [],
  namesIfRight: [],
  ...changes,
});

/** What these files of `src/sim/` are once a fault is planted. */
async function planted(files: Record<string, string>, changes: Pick<Fault, 'renames' | 'edits'>) {
  const root = projectWith(Object.fromEntries(Object.entries(files).map(([name, t]) => [`src/sim/${name}`, t])));
  await plant(root, [fault(1, changes)]);
  return Object.keys(files).map((name) => readFileSync(path.join(root, 'src/sim', name), 'utf8'));
}

test('a comment that mentions a function gets its new name too', async () =>
  assert.deepEqual(
    await planted({ 'a.ts': '/** See flyHome. */\nfunction flyHome() {}\n' }, { renames: ['a.ts flyHome goAway'] }),
    ['/** See goAway. */\nfunction goAway() {}\n'],
  ));

test('a comment in a file that does not use the function gets its new name too', async () =>
  assert.deepEqual(
    await planted(
      { 'a.ts': 'export function flyHome() {}\n', 'b.ts': '// As flyHome does.\nexport {};\n' },
      { renames: ['a.ts flyHome goAway'] },
    ),
    ['export function goAway() {}\n', '// As goAway does.\nexport {};\n'],
  ));

test('something else of the same name keeps it', async () =>
  assert.deepEqual(
    await planted(
      { 'a.ts': 'function flyHome() {}\nconst o = { flyHome: 1 };\n' },
      { renames: ['a.ts flyHome goAway'] },
    ),
    ['function goAway() {}\nconst o = { flyHome: 1 };\n'],
  ));

test('a name that may be a word stays in the comments', async () =>
  assert.deepEqual(
    await planted({ 'a.ts': '/** They dock. */\nfunction dock() {}\n' }, { renames: ['a.ts dock land'] }),
    ['/** They dock. */\nfunction land() {}\n'],
  ));

test('a comment gets another text', async () =>
  assert.deepEqual(
    await planted(
      { 'a.ts': '// The nearest first.\n' },
      { edits: [{ file: 'a.ts', about: '', from: 'nearest', to: 'farthest' }] },
    ),
    ['// The farthest first.\n'],
  ));

test('a function that the code does not have is refused', () =>
  assert.rejects(planted({ 'a.ts': 'function dock() {}\n' }, { renames: ['a.ts fly land'] }), /a\.ts declares no fly/));

test('a text that is there twice is refused', () =>
  assert.rejects(
    planted({ 'a.ts': '// near, near\n' }, { edits: [{ file: 'a.ts', about: '', from: 'near', to: 'far' }] }),
    /a\.ts should have this once: near/,
  ));

/** A repository whose `src/sim/a.ts` holds this code. */
function repositoryWith(code: string): string {
  const root = projectWith({ 'src/sim/a.ts': code, 'src/maths/b.ts': 'export function add() {}\n' });
  gitIn(root, 'init', '-q');
  gitIn(root, 'add', '.');
  gitIn(root, 'commit', '-qm', 'all');
  return root;
}
const layOutIn = (root: string, faults: Fault[]) => layOut(root, 'HEAD', path.join(root, 'read'), faults);

test('each copy has its own faults only', async () => {
  const folders = await layOutIn(repositoryWith('export function fly() {}\nexport function dock() {}\n'), [
    fault(1, { renames: ['a.ts fly run'] }),
    fault(2, { renames: ['a.ts dock land'] }),
  ]);
  assert.deepEqual(
    folders.map((folder) => readFileSync(path.join(folder, 'code/src/sim/a.ts'), 'utf8')),
    ['export function run() {}\nexport function dock() {}\n', 'export function fly() {}\nexport function land() {}\n'],
  );
});

test('a fault in a function that the reader does not get is refused', () => {
  const muchToRead = `export function long() {\n${'  long();\n'.repeat(12_000)}}\n`;
  return assert.rejects(
    layOutIn(repositoryWith(`${muchToRead}export function last() {}\n`), [fault(1, { renames: ['a.ts last end'] })]),
    /doesn't get to read a\.ts end/,
  );
});

test('nothing is laid out if one of the folders is there', async () => {
  const root = repositoryWith('export function fly() {}\n');
  mkdirSync(path.join(root, 'read-2'));
  await assert.rejects(layOutIn(root, []), /read-2 already there/);
  assert.equal(existsSync(path.join(root, 'read-1')), false);
});
