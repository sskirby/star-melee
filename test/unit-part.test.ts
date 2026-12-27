// How CI shares the unit tests out over its machines (tools/unit-part.ts). That CI has a machine for each part: test/ci.test.ts.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dealFiles, unitFiles } from '../tools/unit-part.ts';

const root = new URL('../', import.meta.url);
const files = ['a', 'b', 'c', 'd'].map((f) => `test/${f}.test.ts`);

test('every unit test file is dealt to one machine', () => {
  const all = readdirSync(new URL('test/', root)).filter((f) => f.endsWith('.test.ts')).map((f) => `test/${f}`).sort();
  for (const parts of [1, 3, 7]) assert.deepEqual(Array.from({ length: parts }, (_, i) => dealFiles(unitFiles(), i + 1, parts)).flat().sort(), all, `${parts} parts`);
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

const PASSES = "test('fine', () => {});", FAILS = "test('bad', () => { throw new Error('no energy'); });";

/** Runs a part of the unit tests, as a machine of CI does, in a folder with these test files (their names and code) and one of CI's own checks. */
function runPart(t: TestContext, files: Record<string, string>, part = '1', parts = '1', slow = {}) {
  const folder = mkdtempSync(join(tmpdir(), 'unit-part-'));
  t.after(() => rmSync(folder, { recursive: true }));
  mkdirSync(join(folder, 'test'));
  writeFileSync(join(folder, 'test/slow-files.json'), JSON.stringify(slow));
  for (const [name, code] of Object.entries({ ci: "test('CI is checked', () => {});", ...files })) writeFileSync(join(folder, `test/${name}.test.ts`), `import { test } from 'node:test';\n${code}\n`);
  const { NODE_TEST_CONTEXT: _, ...env } = process.env; // (or it would think that it is a test file itself)
  const { status, stdout, stderr } = spawnSync(process.execPath, [fileURLToPath(new URL('tools/unit-part.ts', root)), part, parts], { cwd: folder, encoding: 'utf8', env });
  return { status, stdout, stderr };
}

test('a machine whose tests all pass, passes', (t) => assert.equal(runPart(t, { a: PASSES }).status, 0));

test('the slowest file starts first, whatever its name', (t) => {
  const { stdout } = runPart(t, { a: "test('quick', () => {});", z: "test('slow', () => {});" }, '1', '1', { 'test/z.test.ts': 60 });
  assert.ok(stdout.indexOf('✔ slow') < stdout.indexOf('✔ quick'), stdout);
});

test('a machine runs its own part, not that of another', (t) => {
  const two = { a: "test('of the first', () => {});", z: "test('of the second', () => {});" }, slow = { 'test/a.test.ts': 60, 'test/z.test.ts': 50 };
  const { stdout } = runPart(t, two, '2', '2', slow);
  assert.ok(stdout.includes('✔ of the second'), stdout);
  assert.ok(!stdout.includes('of the first'), stdout);
});

test('every machine checks CI itself, or losing the one that does would go unseen', (t) => {
  const slow = { 'test/a.test.ts': 60 }; // (alone on the first machine, but for that check)
  assert.ok(runPart(t, { a: PASSES, b: PASSES }, '1', '2', slow).stdout.includes('✔ CI is checked'));
});

for (const [what, code] of [['with a failed test', FAILS], ['that does not load', "import './missing.ts';"], ['that stops half way', "test('it', () => {}); process.exit(3);"]]) {
  test(`a file ${what} fails the machine`, (t) => assert.equal(runPart(t, { a: code, b: PASSES }).status, 1));
}

test('a failed test is listed at the end with why', (t) => {
  const failures = runPart(t, { a: FAILS, b: PASSES }).stdout.split('✖ failing tests:')[1];
  assert.ok(failures.includes('✖ bad') && failures.includes('no energy'), failures);
});

for (const [part, parts] of [['4', '3'], ['0', '3'], ['1.5', '3'], ['9', '9']]) {
  test(`part ${part} of ${parts}, with two files in all, is refused`, (t) => {
    const { status, stderr } = runPart(t, { a: PASSES }, part, parts);
    assert.equal(status, 1);
    assert.ok(stderr.startsWith('No such part.'), stderr);
  });
}
