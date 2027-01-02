// How CI shares the unit tests out over its machines (tools/testing/unit-part.ts). That CI has a machine for each part: unit/ci.test.ts.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { coreSeconds, dealFiles, testEnv, testFiles } from '../../../tools/testing/unit-part.ts';

const root = new URL('../../../', import.meta.url);
const files = ['a', 'b', 'c', 'd'].map((f) => `unit/${f}.test.ts`);

test('every unit and integration test file is dealt to one machine', () => {
  const all = ['unit', 'integration']
    .flatMap((d) => readdirSync(new URL(d, root), { recursive: true, encoding: 'utf8' }).map((f) => `${d}/${f}`))
    .filter((f) => f.endsWith('.test.ts'))
    .sort();
  assert.ok(all.length > 200, `only ${all.length}`);
  for (const parts of [1, 3, 7])
    assert.deepEqual(
      Array.from({ length: parts }, (_, i) => dealFiles(testFiles(), i + 1, parts))
        .flat()
        .sort(),
      all,
      `${parts} parts`,
    );
});

test('a slow file gets a machine to itself while the others share one', () => {
  const slow = { 'unit/c.test.ts': 60 };
  assert.deepEqual(
    [1, 2].map((part) => dealFiles(files, part, 2, slow)),
    [['unit/c.test.ts'], ['unit/a.test.ts', 'unit/b.test.ts', 'unit/d.test.ts']],
  );
});

test('a machine starts with its slowest file', () => {
  assert.deepEqual(dealFiles(files, 1, 1, { 'unit/d.test.ts': 9, 'unit/b.test.ts': 30 }), [
    'unit/b.test.ts',
    'unit/d.test.ts',
    'unit/a.test.ts',
    'unit/c.test.ts',
  ]);
});

test('the list of slow unit test files names real ones', () => {
  // or none would be found, and nothing would say so
  const slow = Object.keys(JSON.parse(readFileSync(new URL('unit/slow-files.json', root), 'utf8')) as object);
  const found = slow.filter((f) => existsSync(new URL(f, root)));
  assert.ok(
    found.length > slow.length / 2,
    `only ${found.length} of ${slow.length} are still there: note them again with \`mise exec -- node tools/testing/unit-part.ts times\``,
  );
});

const CACHE = fileURLToPath(new URL('node_modules/.cache/node-compile', root));

const PASSES = "test('fine', () => {});",
  FAILS = "test('bad', () => { throw new Error('no energy'); });";

/** A folder with these test files (their names and code), one of CI's own checks, and a list of slow files. */
function smallFolder(t: TestContext, files: Record<string, string>, slow = {}) {
  const folder = mkdtempSync(join(tmpdir(), 'unit-part-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  mkdirSync(join(folder, 'unit'));
  writeFileSync(join(folder, 'unit/slow-files.json'), JSON.stringify(slow));
  for (const [name, code] of Object.entries({ ci: "test('CI is checked', () => {});", ...files }))
    writeFileSync(join(folder, `unit/${name}.test.ts`), `import { test } from 'node:test';\n${code}\n`);
  return folder;
}

/** Runs the tool in that folder. */
function tool(cwd: string, ...args: string[]) {
  const { NODE_TEST_CONTEXT: _, NODE_COMPILE_CACHE: __, ...env } = process.env; // (or it would think that it is a test file itself, and share compiled code as we do)
  return spawnSync(process.execPath, [fileURLToPath(new URL('tools/testing/unit-part.ts', root)), ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...env, NODE_V8_COVERAGE: undefined }, // (left out, node would pass on its own, and share nothing)
    timeout: 40_000,
  });
}

/** A test that fails if its process keeps no compiled code in our own folder for it. */
const KEEPS = `const { getCompileCacheDir } = await import('node:module');
  test('keeps', () => { if (!getCompileCacheDir()?.startsWith(${JSON.stringify(CACHE)})) throw new Error('kept in ' + getCompileCacheDir()); });`;

/** Runs a part of these test files, as a machine of CI does. */
const runPart = (t: TestContext, files: Record<string, string>, part = '1', parts = '1', slow = {}) =>
  tool(smallFolder(t, files, slow), part, parts);

test('a machine whose tests all pass, passes', (t) => assert.equal(runPart(t, { a: PASSES }).status, 0));

test('test files share the code that they compiled', (t) => {
  const { status, stdout } = runPart(t, { a: KEEPS });
  assert.equal(status, 0, stdout);
});

test('test files share it while they are timed, too', (t) => {
  const { status, stderr } = tool(smallFolder(t, { a: KEEPS }), 'times');
  assert.equal(status, 0, stderr);
});

/** A folder with two files in all, both in a folder inside it. */
function twoFiles(t: TestContext) {
  const folder = smallFolder(t, {});
  return { folder, full: () => existsSync(join(folder, 'unit/ci.test.ts')) };
}

test('a folder of compiled code with too many files is emptied', (t) => {
  const { folder, full } = twoFiles(t);
  testEnv(folder, 1);
  assert.ok(!full());
});

test('a folder of compiled code with few enough files is kept', (t) => {
  const { folder, full } = twoFiles(t);
  testEnv(folder, 2);
  assert.ok(full());
});

test('a folder of compiled code that is not there yet is no problem', () =>
  assert.doesNotThrow(() => testEnv(join(tmpdir(), 'no-such-folder'), 0)));

test('the slowest file starts first, whatever its name', (t) => {
  const { stdout } = runPart(t, { a: "test('quick', () => {});", z: "test('slow', () => {});" }, '1', '1', {
    'unit/z.test.ts': 60,
  });
  assert.ok(stdout.indexOf('✔ slow') < stdout.indexOf('✔ quick'), stdout);
});

test('a machine runs its own part, not that of another', (t) => {
  const two = { a: "test('of the first', () => {});", z: "test('of the second', () => {});" },
    slow = { 'unit/a.test.ts': 60, 'unit/z.test.ts': 50 };
  const { stdout } = runPart(t, two, '2', '2', slow);
  assert.ok(stdout.includes('✔ of the second'), stdout);
  assert.ok(!stdout.includes('of the first'), stdout);
});

test('every machine checks CI itself, or losing the one that does would go unseen', (t) => {
  const slow = { 'unit/a.test.ts': 60 }; // (alone on the first machine, but for that check)
  assert.ok(runPart(t, { a: PASSES, b: PASSES }, '1', '2', slow).stdout.includes('✔ CI is checked'));
});

for (const [what, code] of [
  ['with a failed test', FAILS],
  ['that does not load', "import './missing.ts';"],
  ['that stops half way', "test('it', () => {}); process.exit(3);"],
]) {
  test(`a file ${what} fails the machine`, (t) => assert.equal(runPart(t, { a: code, b: PASSES }).status, 1));
}

test('a failed test is listed at the end with why', (t) => {
  const failures = runPart(t, { a: FAILS, b: PASSES }).stdout.split('✖ failing tests:')[1];
  assert.ok(failures.includes('✖ bad') && failures.includes('no energy'), failures);
});

for (const [part, parts] of [
  ['4', '3'],
  ['0', '3'],
  ['1.5', '3'],
  ['9', '9'],
]) {
  test(`part ${part} of ${parts}, with two files in all, is refused`, (t) => {
    const { status, stderr } = runPart(t, { a: PASSES }, part, parts);
    assert.equal(status, 1);
    assert.ok(stderr.startsWith('No such part.'), stderr);
  });
}

/** Runs a file that hangs like this, for 2 seconds. Its process writes its number down first. */
function runHanging(t: TestContext, code: string) {
  const folder = smallFolder(t, {
    a: PASSES,
    hangs: `import { writeFileSync } from 'node:fs'; writeFileSync('pid', String(process.pid));\n${code}`,
  });
  return { ...tool(folder, '1', '1', '2'), pid: Number(readFileSync(join(folder, 'pid'), 'utf8')) };
}

for (const [what, code] of [
  ['a test that never ends', "test('it', () => new Promise(() => { setInterval(() => {}, 1000); }));"],
  ['an endless loop', 'for (;;);'],
]) {
  test(`${what} fails the machine in the end, and its file is named and stopped`, (t) => {
    const { status, stderr, pid } = runHanging(t, code);
    assert.equal(status, 1);
    assert.equal(stderr, 'Stopped after 2 seconds, while running: unit/hangs.test.ts\n');
    assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' }, 'it still runs');
  });
}

test('a file that uses several cores counts for each of them', () => assert.equal(coreSeconds('6.0 23.5 0.5\n'), 24));

test('a file that waits counts for as long as it does', () => assert.equal(coreSeconds('7.0 0.5 0.1\n'), 7));

/** Times six files, of which the first fails at once. The others take a while, and then write down that they ended. Four run at a time, so the fifth and sixth (ci and d) are still to come. */
function timeWithFailure(t: TestContext) {
  const slow = (name: string) =>
    `import { writeFileSync } from 'node:fs'; test('it', async () => { await new Promise((r) => setTimeout(r, 1500)); writeFileSync('${name} ended', ''); });`;
  const folder = smallFolder(
    t,
    { a: FAILS, b1: slow('b1'), b2: slow('b2'), b3: slow('b3'), d: slow('d') },
    { mine: 9 },
  );
  return { ...tool(folder, 'times'), folder };
}

test('timing the files names the one that fails, and leaves the list as it was', (t) => {
  const { status, stderr, folder } = timeWithFailure(t);
  assert.equal(status, 1);
  assert.ok(stderr.includes('Failed, which says nothing about how long it takes: unit/a.test.ts'), stderr);
  assert.equal(readFileSync(join(folder, 'unit/slow-files.json'), 'utf8'), '{"mine":9}');
});

test('timing the files waits for those beside one that fails, and starts no more', (t) => {
  const { folder } = timeWithFailure(t);
  assert.deepEqual(
    readdirSync(folder).filter((f) => f.endsWith('ended')),
    ['b1 ended', 'b2 ended', 'b3 ended'],
  );
});
