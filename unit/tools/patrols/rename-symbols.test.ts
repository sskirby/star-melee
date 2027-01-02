// Renaming by what TypeScript knows (tools/patrols/rename-symbols.ts).
import '../../support/no-network.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renamed, renamingsIn } from '../../../tools/patrols/rename-symbols.ts';
import { projectWith } from './project.ts';

/** The files that change, once these lines of a list are done. */
const after = async (files: Record<string, string>, ...list: string[]) =>
  Object.fromEntries(await renamed(projectWith(files), renamingsIn(list.join('\n'))));

test('a function gets its new name wherever it is used', async () =>
  assert.deepEqual(
    await after(
      { 'a.ts': 'export function go() {}\n', 'b.ts': "import { go } from './a.ts';\ngo(); go();\n" },
      'a.ts:1 go depart',
    ),
    { 'a.ts': 'export function depart() {}\n', 'b.ts': "import { depart } from './a.ts';\ndepart(); depart();\n" },
  ));

test('another thing of the same name keeps it', async () =>
  assert.deepEqual(
    await after({ 'a.ts': 'function go() {}\nfunction b(go: number) { return go; }\ngo();\n' }, 'a.ts:1 go depart'),
    { 'a.ts': 'function depart() {}\nfunction b(go: number) { return go; }\ndepart();\n' },
  ));

/** Code in which `b` is a field and a variable, and both are named at once. */
const BOTH = 'interface A { b: number }\nconst b = 1;\nconst a: A = { b };\n';

test('the variable that a field gets its value from keeps its name', async () =>
  assert.deepEqual(await after({ 'a.ts': BOTH }, 'a.ts:1 b c'), {
    'a.ts': 'interface A { c: number }\nconst b = 1;\nconst a: A = { c: b };\n',
  }));

test('the field that a variable gives its value to keeps its name', async () =>
  assert.deepEqual(await after({ 'a.ts': BOTH }, 'a.ts:2 b c'), {
    'a.ts': 'interface A { b: number }\nconst c = 1;\nconst a: A = { b: c };\n',
  }));

test('a field that gets its value from a variable renamed along with it has one name again', async () =>
  assert.deepEqual(
    await after({ 'a.ts': 'interface A { b: number }\nconst f = ({ b }: A): A => ({ b });\n' }, 'a.ts:1 b c'),
    {
      'a.ts': 'interface A { c: number }\nconst f = ({ c }: A): A => ({ c });\n',
    },
  ));

test('an imported function that is also the name of a field gives that field its value', async () =>
  assert.deepEqual(
    await after(
      { 'a.ts': 'export const go = 1;\n', 'b.ts': "import { go } from './a.ts';\nexport const o = { go };\n" },
      'a.ts:1 go depart',
    ),
    {
      'a.ts': 'export const depart = 1;\n',
      'b.ts': "import { depart } from './a.ts';\nexport const o = { go: depart };\n",
    },
  ));

test('a name is found after another on its line was changed', async () =>
  assert.deepEqual(await after({ 'a.ts': 'const go = 1, stop = go;\n' }, 'a.ts:1 go depart', 'a.ts:1 stop halt'), {
    'a.ts': 'const depart = 1, halt = depart;\n',
  }));

test('a name that is not on its line stops it all', () =>
  assert.rejects(after({ 'a.ts': 'const going = 1;\n' }, 'a.ts:1 go depart'), /There is no go at a\.ts:1/));

test('a word that names nothing stops it all', () =>
  assert.rejects(
    after({ 'a.ts': '// Let go.\nconst a = 1;\n' }, 'a.ts:1 go depart'),
    /can't rename go at a\.ts:1|TypeScript: /,
  ));

test('a line of the list that says too little is refused', () =>
  assert.throws(() => renamingsIn('src/a.ts go depart'), /Not "<file>:<line> <name> <new name>"/));
