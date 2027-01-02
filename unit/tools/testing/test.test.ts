import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const folder = mkdtempSync(path.join(tmpdir(), 'star-test-'));
test.after(() => rmSync(folder, { recursive: true, force: true }));
const file = (name: string, code: string) => {
  writeFileSync(path.join(folder, name), `import { test } from 'node:test';\n${code}`);
  return path.join(folder, name);
};
/** Where and in what environment somebody runs tools/testing/test.ts by hand, or CI does. */
function asRunBy(ci: string) {
  const { NODE_TEST_CONTEXT: _, NODE_COMPILE_CACHE: __, ...env } = process.env; // (or node thinks that it is one of our own test files, and shares compiled code as they do)
  return {
    cwd: new URL('../../../', import.meta.url),
    env: { ...env, CI: ci, NODE_V8_COVERAGE: undefined },
    encoding: 'utf8' as const,
  };
}
/** Runs tools/testing/test.ts as somebody would by hand, or on CI. */
function run(args: string[], ci = '') {
  const { status, stdout, stderr } = spawnSync(process.execPath, ['tools/testing/test.ts', ...args], asRunBy(ci));
  return { status, said: stdout + stderr };
}
/** What reaches a reader who only starts to read after 2 seconds. */
const readLate = (file: string) =>
  spawnSync('sh', ['-c', '"$0" tools/testing/test.ts "$1" | (sleep 2; cat)', process.execPath, file], {
    ...asRunBy(''),
    maxBuffer: 16 << 20,
  }).stdout;
const good = file('good.test.ts', "test('flies', () => {}); test('lands', () => {});");

test('tests that pass are only counted, but on CI each is listed', () => {
  assert.match(run([good]).said, /^tests 2, pass 2, \d+s\n$/);
  assert.match(run([good], '1').said, /✔ flies .*✔ lands /s);
});

test('test files share the code that they compiled', () => {
  const keeps = file('keeps.test.ts', "console.log((await import('node:module')).getCompileCacheDir());");
  assert.ok(run([keeps]).said.includes('/node_modules/.cache/node-compile/'));
});

/** A run with a test that passes, one that fails, one that is skipped and a file that does not load. Run once, for the tests below. */
let mixed: ReturnType<typeof run> | undefined;
const mixedRun = () =>
  (mixed ??= run([
    good,
    file(
      'bad.test.ts',
      "test('fires', () => { throw new Error('no energy'); }); test('waits', { skip: 'no ship' }, () => {});",
    ),
    file('broken.test.ts', 'export const broken = ;'),
  ]));

test('a run with a failure fails, and does not list the tests that passed', () => {
  const { status, said } = mixedRun();
  assert.notEqual(status, 0);
  assert.ok(!said.includes('✔'), said);
});

test('a failure is shown with where it is and why', () =>
  assert.match(mixedRun().said, /bad\.test\.ts:2:\d+\n✖ fires.*no energy/s));

test('a skipped test is shown with why', () => assert.match(mixedRun().said, /waits.*no ship/));

test('a file that does not load is shown with why', () =>
  assert.match(mixedRun().said, /broken\.test\.ts:2\n.*SyntaxError/s));

/** A folder with this test in a folder of its own inside. */
function folderWith(name: string, code: string) {
  mkdirSync(path.join(folder, name, 'inside'), { recursive: true });
  file(path.join(name, 'inside/one.test.ts'), code);
  return path.join(folder, name);
}

test('a folder stands for all the tests in it', () =>
  assert.match(run([folderWith('ships', "test('flies', () => {});")]).said, /^tests 1, pass 1,/));

test('a folder without tests is refused, as nothing would have been tried', () => {
  const none = path.join(folder, 'none');
  mkdirSync(none);
  const { status, said } = run([good, none]);
  assert.equal(status, 1);
  assert.ok(said.startsWith(`No tests in ${none}.`), said);
});

test('options choose among the tests', () =>
  assert.match(run([good, '--test-name-pattern=lands']).said, /^tests 1, pass 1,/));

test('an error is shown whole, whatever it says and however slowly it is read', () => {
  const said = "'child said:\\n✔ built (3ms)\\nℹ pass 7\\n' + 'x'.repeat(200)";
  const many = file(
    'many.test.ts',
    `console.log('ℹ pass 7'); for (let i = 0; i < 300; i++) test('rule ' + i, () => { throw new Error(${said}); });`,
  );
  const read = readLate(many);
  assert.equal(read.match(/✔ built \(3ms\)/g)?.length, 300);
  assert.match(read, /\ntests 300, fail 300, \d+s\n$/);
});
