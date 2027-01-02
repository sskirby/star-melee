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

test('names after letters that take several bytes are found', async () =>
  assert.deepEqual(await after({ 'a.ts': "const s = '🚀 é', go = 1;\ngo;\n" }, 'a.ts:1 go depart'), {
    'a.ts': "const s = '🚀 é', depart = 1;\ndepart;\n",
  }));

test('a name that a comment on its line has too is found', async () =>
  assert.deepEqual(await after({ 'a.ts': '/* go */ const go = 1;\n' }, 'a.ts:1 go depart'), {
    'a.ts': '/* go */ const depart = 1;\n',
  }));

test('a component is renamed in its tags', async () =>
  assert.deepEqual(
    await after({ 'a.tsx': 'const Go = () => null;\nexport const a = <Go />;\n' }, 'a.tsx:1 Go Depart'),
    {
      'a.tsx': 'const Depart = () => null;\nexport const a = <Depart />;\n',
    },
  ));

test('a file can be named from the folder on', async () =>
  assert.deepEqual(await after({ 'a.ts': 'const go = 1, stop = go;\n' }, './a.ts:1 go depart', './a.ts:1 stop halt'), {
    'a.ts': 'const depart = 1, halt = depart;\n',
  }));

test('a field may get a name that a variable has', async () =>
  assert.deepEqual(
    await after({ 'a.ts': 'interface A { b: number }\nconst f = (a: A, c: number) => a.b + c;\n' }, 'a.ts:1 b c'),
    {
      'a.ts': 'interface A { c: number }\nconst f = (a: A, c: number) => a.c + c;\n',
    },
  ));

const REFUSED: Record<string, [source: string, line: string]> = {
  'a name that is not on its line': ['const going = 1;\n', 'a.ts:1 go depart'],
  'a name that is only in a comment': ['// Let go.\nconst a = 1;\n', 'a.ts:1 go depart'],
  'a name that is only used there': ['const go = 1;\nconst a = go;\n', 'a.ts:2 go depart'],
  'a variable that would rename a field along with it': [
    'interface A { b: number }\nconst f = ({ b }: A) => b;\n',
    'a.ts:2 b c',
  ],
};
for (const [what, [source, line]] of Object.entries(REFUSED))
  test(`${what} can't be renamed`, () => assert.rejects(after({ 'a.ts': source }, line), /doesn't declare/));

test('a name that something else has in a file that changes is refused', () =>
  assert.rejects(
    after({ 'a.ts': 'const go = 1;\nconst f = (depart: number) => go - depart;\n' }, 'a.ts:1 go depart'),
    /a\.ts has a depart already/,
  ));

test('a variable may get a name that only another function uses', async () =>
  assert.deepEqual(
    await after({ 'a.ts': 'const f = (s: number) => s;\nconst g = (ship: number) => ship;\n' }, 'a.ts:1 s ship'),
    { 'a.ts': 'const f = (ship: number) => ship;\nconst g = (ship: number) => ship;\n' },
  ));

test('a function inside another is refused a name that is used around it', () =>
  assert.rejects(
    after({ 'a.ts': 'function f(b: number) {\n  function go() {}\n  return [go, b];\n}\n' }, 'a.ts:2 go b'),
    /a\.ts has a b already/,
  ));

test('a variable may get the name of an attribute or a tag', async () =>
  assert.deepEqual(
    await after(
      { 'a.tsx': 'export const a = (x: 1, y: 1) => <b title="a">{[x, y]}</b>;\n' },
      'a.tsx:1 x title',
      'a.tsx:1 y b',
    ),
    { 'a.tsx': 'export const a = (title: 1, b: 1) => <b title="a">{[title, b]}</b>;\n' },
  ));

test('a private method is renamed', async () =>
  assert.deepEqual(await after({ 'a.ts': 'class A { #go() {} b() { this.#go(); } }\n' }, 'a.ts:1 #go #depart'), {
    'a.ts': 'class A { #depart() {} b() { this.#depart(); } }\n',
  }));

test('a private method stays private', () => assert.throws(() => renamingsIn('a.ts:1 #go depart'), /^Error: Not "/));

test('a name that is no name is refused', () => assert.throws(() => renamingsIn('a.ts:1 go de-part'), /^Error: Not "/));

test('a line of the list that says too little is refused', () =>
  assert.throws(() => renamingsIn('src/a.ts go depart'), /^Error: Not "/));
