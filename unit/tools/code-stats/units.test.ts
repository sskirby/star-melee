// The functions, classes and interfaces that the code stats find, and their sizes (tools/code-stats/units.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { codeFile } from '../../../tools/code-stats/files.ts';
import { unitsOf } from '../../../tools/code-stats/units.ts';

const found = (source: string) =>
  unitsOf(codeFile('src/a.tsx', 'src/a.tsx', source)).map((u) => `${u.kind} ${u.name} ${u.lines}`);

const NAMED = {
  'a function': ['function a() {\n  b();\n}', 'function a 3'],
  'an arrow function in a constant': ['const a = () =>\n  1;', 'function a 2'],
  'an interface': ['interface A {\n  b: 1;\n}', 'interface A 3'],
  'a function in an object': ['x({ a: () => 1 });', 'function a 1'],
};
for (const [what, [source, unit]] of Object.entries(NAMED))
  test(`${what} counts, by its name`, () => assert.deepEqual(found(source), [unit]));

test('a class counts, and so does each of its methods', () => {
  assert.deepEqual(found('class A {\n  b() {\n    c();\n  }\n}'), ['class A 5', 'function b 3']);
});

test('comments and blank lines add nothing to a size', () => {
  assert.deepEqual(found('function a() {\n  // why\n\n  b();\n}'), ['function a 3']);
});

test('a function without a name counts only as lines of the one around it', () => {
  assert.deepEqual(found('function a() {\n  b(() => {\n    c();\n  });\n}'), ['function a 5']);
});

test('a constant that holds no function is none', () => assert.deepEqual(found('const a = 1;'), []));

test('a method has as many arguments as it takes', () => {
  const [, method] = unitsOf(codeFile('src/a.ts', 'src/a.ts', 'class A {\n  b(c: 1, d = 2) {}\n}'));
  assert.equal(method.args, 2);
});
