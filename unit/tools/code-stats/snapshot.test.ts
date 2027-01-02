// What the code of a commit measures (tools/code-stats/snapshot.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { codeFile } from '../../../tools/code-stats/files.ts';
import { snapshotOf } from '../../../tools/code-stats/snapshot.ts';

const file = (name: string, source: string) => codeFile(name, name, source);
const of = (...files: ReturnType<typeof file>[]) => snapshotOf(files, []);
const CALLS = Array.from({ length: 10 }, (_, i) => `call${i}();`).join('\n');

test('files that import each other are a circle', () => {
  const { circles } = of(file('src/a.ts', "import './b.ts';"), file('src/b.ts', "import './a.ts';"));
  assert.deepEqual(circles.flat().toSorted(), ['src/a.ts', 'src/b.ts']);
});

test('copies in the implementation count', () => {
  assert.equal(of(file('src/a.ts', CALLS), file('src/b.ts', CALLS)).copied, 20);
});

test('copies in the 3D models do not', () => {
  assert.equal(of(file('src/render/models/a.ts', CALLS), file('src/render/models/b.ts', CALLS)).copied, 0);
});

test('functions without a name count among all functions', () => {
  assert.equal(of(file('src/a.ts', 'function a() {\n  each(() => 1);\n}')).functions, 2);
});

const ESCAPES = {
  '`any`': 'let a: any;',
  '`!` (surely there)': 'a!.b();',
  '`as` (taken to be)': 'a as B;',
  'allowed by a comment': 'a(); // lint-ok ramp: why',
} as const;
for (const [how, source] of Object.entries(ESCAPES))
  test(`a check got around by ${how} counts`, () => {
    assert.equal(of(file('src/a.ts', source)).escapes[how as keyof typeof ESCAPES], 1);
  });

test('`as const` gets around no check', () => {
  assert.equal(of(file('src/a.ts', '[1] as const;')).escapes['`as` (taken to be)'], 0);
});

test('a check got around in the 3D models does not count', () => {
  assert.equal(of(file('src/render/models/a.ts', 'a!.b();')).escapes['`!` (surely there)'], 0);
});
