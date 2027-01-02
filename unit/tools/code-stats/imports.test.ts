// Which file imports which, and the circles in that (tools/code-stats/imports.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { codeFile } from '../../../tools/code-stats/files.ts';
import { circles, importsAmong } from '../../../tools/code-stats/imports.ts';

const among = (sources: Record<string, string>) =>
  importsAmong(Object.entries(sources).map(([name, source]) => codeFile(name, name, source)));

test('an import is found from another directory', () => {
  const imports = among({ 'src/a/a.ts': "import { b } from '../b/b.ts';", 'src/b/b.ts': '' });
  assert.deepEqual(imports.get('src/a/a.ts'), ['src/b/b.ts']);
});

const NOT_COUNTED = {
  'a type': "import type { B } from './b.ts';",
  'only types among its names': "import { type B } from './b.ts';",
  'a library': "import { b } from 'three';",
};
for (const [what, source] of Object.entries(NOT_COUNTED))
  test(`an import of ${what} doesn't count`, () => {
    assert.deepEqual(among({ 'src/a.ts': source, 'src/b.ts': '' }).get('src/a.ts'), []);
  });

test('files that come back to themselves through others are a circle', () => {
  const imports = new Map([
    ['a', ['b']],
    ['b', ['c']],
    ['c', ['a', 'd']],
    ['d', []],
  ]);
  assert.deepEqual(
    circles(imports).map((c) => c.toSorted()),
    [['a', 'b', 'c']],
  );
});

test('a file that only leads to a circle is not in it', () => {
  const imports = new Map([
    ['above', ['a']],
    ['a', ['b']],
    ['b', ['a']],
  ]);
  assert.deepEqual(circles(imports).flat().toSorted(), ['a', 'b']);
});
