// What the code stats have Biome do in a folder of code (tools/code-stats/biome.ts).
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { complexFunctions, layOut } from '../../../tools/code-stats/biome.ts';
import { codeFile } from '../../../tools/code-stats/files.ts';

function folderWith(t: TestContext, source: string): string {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'star-stats-biome-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  writeFileSync(path.join(folder, 'a.ts'), source);
  return folder;
}

test('a loop is worth a point, and a branch inside it two', (t) => {
  const source = 'export function f(all: number[]) {\n  for (const n of all) {\n    if (n) g(n);\n  }\n}\n';
  const found = complexFunctions(folderWith(t, source), [codeFile('a.ts', 'a.ts', source)]);
  assert.deepEqual(
    found.map(({ line, points }) => ({ line, points })),
    [{ line: 1, points: 3 }],
  );
});

test('older code is laid out as the repository does today', (t) => {
  const folder = folderWith(t, 'function f() { a(); b() }');
  layOut(folder);
  assert.equal(readFileSync(path.join(folder, 'a.ts'), 'utf8'), 'function f() {\n  a();\n  b();\n}\n');
});
