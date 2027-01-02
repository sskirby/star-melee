// Code that stands in two places (tools/code-stats/copies.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copiedLines } from '../../../tools/code-stats/copies.ts';
import { codeFile } from '../../../tools/code-stats/files.ts';

const file = (name: string, source: string) => codeFile(name, name, source);
const calls = (from: number, to: number) =>
  Array.from({ length: to - from }, (_, i) => `call${from + i}();`).join('\n');

test('ten lines in a row that are in two files count in both', () => {
  assert.equal(copiedLines([file('a.ts', calls(0, 10)), file('b.ts', `other();\n${calls(0, 10)}`)]), 20);
});

test('a longer copy counts each of its lines once', () => {
  assert.equal(copiedLines([file('a.ts', calls(0, 14)), file('b.ts', calls(0, 14))]), 28);
});

test('nine lines that are the same are no copy', () => {
  assert.equal(copiedLines([file('a.ts', calls(0, 9)), file('b.ts', calls(0, 9))]), 0);
});

test('the same imports are no copy', () => {
  const imports = Array.from({ length: 12 }, (_, i) => `import { a${i} } from './a.ts';`).join('\n');
  assert.equal(copiedLines([file('a.ts', imports), file('b.ts', imports)]), 0);
});
