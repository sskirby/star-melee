import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const folder = mkdtempSync(path.join(tmpdir(), 'star-test-'));
test.after(() => rmSync(folder, { recursive: true, force: true }));
const file = (name: string, code: string) => {
  writeFileSync(path.join(folder, name), `import { test } from 'node:test';\n${code}`);
  return path.join(folder, name);
};
/** Runs tools/test.ts as somebody would by hand, or on CI. */
function run(args: string[], ci = '') {
  const { NODE_TEST_CONTEXT: _, ...env } = process.env; // (or node thinks that it is one of our own test files)
  const { status, stdout, stderr } = spawnSync(process.execPath, ['tools/test.ts', ...args], { cwd: new URL('../../', import.meta.url), env: { ...env, CI: ci }, encoding: 'utf8' });
  return { status, said: stdout + stderr };
}
const good = file('good.test.ts', "test('flies', () => {}); test('lands', () => {});");

test('tests that pass are only counted, but on CI each is listed', () => {
  assert.match(run([good]).said, /^tests 2, pass 2, \d+s\n$/);
  assert.match(run([good], '1').said, /✔ flies .*✔ lands /s);
});

/** A run with a test that passes, one that fails, one that is skipped and a file that does not load. Run once, for the tests below. */
let mixed: ReturnType<typeof run> | undefined;
const mixedRun = () => mixed ??= run([good, file('bad.test.ts', "test('fires', () => { throw new Error('no energy'); }); test('waits', { skip: 'no ship' }, () => {});"), file('broken.test.ts', 'export const broken = ;')]);

test('a run with a failure fails, and does not list the tests that passed', () => {
  const { status, said } = mixedRun();
  assert.notEqual(status, 0);
  assert.ok(!said.includes('✔'), said);
});

test('a failure is shown with where it is and why', () => assert.match(mixedRun().said, /bad\.test\.ts:2:\d+\n✖ fires.*no energy/s));

test('a skipped test is shown with why', () => assert.match(mixedRun().said, /waits.*no ship/));

test('a file that does not load is shown with why', () => assert.match(mixedRun().said, /broken\.test\.ts:2\n.*SyntaxError/s));

test('options choose among the tests', () => assert.match(run([good, '--test-name-pattern=lands']).said, /^tests 1, pass 1,/));

test('an error is shown whole, whatever it says and however slowly it is read', () => {
  const said = "'child said:\\n✔ built (3ms)\\nℹ pass 7\\n' + 'x'.repeat(200)";
  const many = file('many.test.ts', `console.log('ℹ pass 7'); for (let i = 0; i < 300; i++) test('rule ' + i, () => { throw new Error(${said}); });`);
  const { NODE_TEST_CONTEXT: _, ...env } = process.env;
  const read = spawnSync('sh', ['-c', '"$0" tools/test.ts "$1" | (sleep 2; cat)', process.execPath, many], { cwd: new URL('../../', import.meta.url), env: { ...env, CI: '' }, encoding: 'utf8', maxBuffer: 16 << 20 }).stdout;
  assert.equal(read.match(/✔ built \(3ms\)/g)?.length, 300);
  assert.match(read, /\ntests 300, fail 300, \d+s\n$/);
});
