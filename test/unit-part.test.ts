// How CI shares the unit tests out over its machines (tools/unit-part.ts). That CI has a machine for each part: test/ci.test.ts.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dealFiles, unitFiles } from '../tools/unit-part.ts';

const root = new URL('../', import.meta.url);
const files = ['a', 'b', 'c', 'd'].map((f) => `test/${f}.test.ts`);

test('every unit test file runs on one machine', () => {
  assert.ok(unitFiles().length > 150);
  for (const parts of [1, 3, 7]) assert.deepEqual(Array.from({ length: parts }, (_, i) => dealFiles(unitFiles(), i + 1, parts)).flat().sort(), unitFiles(), `${parts} parts`);
});

test('a slow file gets a machine to itself while the others share one', () => {
  const slow = { 'test/c.test.ts': 60 };
  assert.deepEqual([1, 2].map((part) => dealFiles(files, part, 2, slow)), [['test/c.test.ts'], ['test/a.test.ts', 'test/b.test.ts', 'test/d.test.ts']]);
});

test('a machine starts with its slowest file', () => {
  assert.deepEqual(dealFiles(files, 1, 1, { 'test/d.test.ts': 9, 'test/b.test.ts': 30 }), ['test/b.test.ts', 'test/d.test.ts', 'test/a.test.ts', 'test/c.test.ts']);
});

test('the list of slow unit test files names real ones', () => { // or none would be found, and nothing would say so
  const slow = Object.keys(JSON.parse(readFileSync(new URL('test/slow-files.json', root), 'utf8')) as object);
  const found = slow.filter((f) => existsSync(new URL(f, root)));
  assert.ok(found.length > slow.length / 2, `only ${found.length} of ${slow.length} are still there: note them again with \`mise exec -- node tools/unit-part.ts times\``);
});

/** Runs test files with this code, one at a time and in this order, as a machine of CI does. */
function runFiles(t: TestContext, codes: string[]) {
  const folder = mkdtempSync(join(tmpdir(), 'unit-part-'));
  t.after(() => rmSync(folder, { recursive: true }));
  // (Names the wrong way round: by name, the last would come first.)
  const paths = codes.map((code, i) => {
    const file = join(folder, `${9 - i}.test.mjs`);
    writeFileSync(file, `import { test } from 'node:test';\n${code}\n`);
    return file;
  });
  const program = join(folder, 'machine.mjs');
  writeFileSync(program, `import os from 'node:os'; import { syncBuiltinESMExports } from 'node:module';
    os.availableParallelism = () => 1; syncBuiltinESMExports();
    const { runInOrder } = await import(${JSON.stringify(new URL('tools/unit-part.ts', root).href)});
    process.exitCode = await runInOrder(${JSON.stringify(paths)}) ? 0 : 1;`);
  const { NODE_TEST_CONTEXT: _, ...env } = process.env; // (or it would think that it is a test file itself)
  const { status, stdout } = spawnSync(process.execPath, [program], { encoding: 'utf8', env });
  return { status, stdout };
}

test('the files start in the order they were dealt, not by name', (t) => {
  const { status, stdout } = runFiles(t, ["test('slowest', () => {});", "test('next', () => {});"]);
  assert.equal(status, 0, stdout);
  assert.ok(stdout.indexOf('slowest') < stdout.indexOf('next'), stdout);
});

test('a failed test fails the machine, and is named at the end', (t) => {
  const { status, stdout } = runFiles(t, ["test('bad', () => { throw new Error('broken'); });", "test('good', () => {});"]);
  assert.equal(status, 1);
  assert.ok(stdout.split('✖ failing tests:')[1]?.includes('broken'), stdout);
});

for (const [what, code] of [['does not load', "import './missing.mjs';"], ['stops half way', "test('it', () => {}); process.exit(3);"]]) {
  test(`a file that ${what} fails the machine`, (t) => assert.equal(runFiles(t, [code]).status, 1));
}

test('a part that does not exist is refused', () => {
  const { status, stderr } = spawnSync(process.execPath, ['tools/unit-part.ts', '4', '3'], { cwd: root, encoding: 'utf8' });
  assert.equal(status, 1);
  assert.ok(stderr.startsWith('Usage: '), stderr);
});
