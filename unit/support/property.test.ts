// The helpers property tests run on (unit/support/property.ts).
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as fc from 'fast-check';
import { check, seldom } from './property.ts';

test('a property that breaks fails', async () => {
  await check(fc.nat(9), () => {});
  await assert.rejects(
    check(fc.nat(9), (n) => assert.ok(n < 9)),
    /Property failed/,
  );
});

/** Takes the machine's clocks over for the rest of the test. Each call of what this returns is a second on them. */
function ownClock(t: TestContext): () => void {
  let now = 0; // (in seconds)
  t.mock.method(process.hrtime, 'bigint', () => BigInt(now * 1e9));
  t.mock.method(performance, 'now', () => now * 1e6); // a test's own clock, as in unit/src/online/room.ts, has no say
  return () => {
    now++;
  };
}

test('a busy machine, on which every case takes a second, fails no rule that holds', async (t) => {
  const aSecond = ownClock(t);
  let tried = 0;
  const rest = () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1); // (a real millisecond, for fast-check's own clock)
  await check(
    fc.nat(9),
    () => {
      aSecond();
      tried++;
      rest();
    },
    { runs: 50, seconds: 0.01 },
  );
  assert.equal(tried, 50);
});

/**
 * How many more cases are tried to cut a failing one down, with this time limit, if each takes a second. The 20th case
 * is skipped and one after the 30th fails. Cutting that down takes some 20.
 */
async function triedToCutDown(aSecond: () => void, seconds: number): Promise<number> {
  let cases = 0,
    more = -1;
  await assert.rejects(
    check(
      fc.nat(1e6),
      (n) => {
        aSecond();
        if (more >= 0) more++;
        if (++cases === 20) fc.pre(false);
        if (cases < 30 || n <= 500) return;
        more = Math.max(more, 0);
        throw new Error('over 500');
      },
      { seconds },
    ),
    /Property failed/,
  );
  return more;
}

test('only cutting a failing case down has a time limit', async (t) => {
  const aSecond = ownClock(t);
  assert.equal(await triedToCutDown(aSecond, 0.5), 1); // (begun within half a second of the failure)
  assert.equal(await triedToCutDown(aSecond, 4.5), 5);
  assert.ok((await triedToCutDown(aSecond, 1000)) > 10);
});

test('seldom gives a value one time in n', async () => {
  let given = 0,
    tried = 0;
  await check(
    seldom(fc.constant(1), 10),
    (x) => {
      given += x ?? 0;
      tried++;
    },
    { runs: 2000 },
  );
  assert.ok(given > 0.06 * tried && given < 0.14 * tried, `${given} of ${tried}`);
});

test('a smallest case is rid of the seldom things that had nothing to do with it', async () => {
  let smallest: unknown;
  const eight = fc.array(seldom(fc.constant(1), 2), { minLength: 8, maxLength: 8 });
  await assert.rejects(
    check(fc.tuple(fc.nat(99), eight), (x) => {
      if (x[0] > 50) {
        smallest = x;
        throw new Error('over 50');
      }
    }),
  );
  assert.deepEqual(smallest, [51, Array(8).fill(undefined)]);
});

/** Runs a property that fails above 500 (or, once "fixed", never) in a Node of its own, with these PROPS_ settings. */
function runWith(env: Record<string, string>, limit = 500) {
  const outer = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('PROPS_')));
  const code = `import * as fc from 'fast-check'; import { check } from './unit/support/property.ts';
    const tried = []; const done = () => console.log(JSON.stringify(tried));
    await check(fc.nat(1000), (n) => { tried.push(n); if (n > ${limit}) throw new Error('too big'); }).finally(done);`;
  const { status, stdout, stderr } = spawnSync(process.execPath, ['--input-type=module', '-e', code], {
    cwd: new URL('../..', import.meta.url),
    env: { ...outer, ...env },
    encoding: 'utf8',
    timeout: 20_000,
  });
  return { ok: status === 0, tried: JSON.parse(stdout || '[]') as number[], stderr };
}

test('PROPS_SEED and PROPS_PATH from a failure run its smallest case again, and only that', () => {
  const failed = runWith({ PROPS_SEED: '-123' });
  assert.ok(!failed.ok);
  const [, seed, path] = /seed: (-?\d+), path: "([\d:]+)"/.exec(failed.stderr)!;
  assert.equal(seed, '-123');
  assert.deepEqual(runWith({ PROPS_SEED: seed, PROPS_PATH: path }).tried, [501]);
  const fixed = runWith({ PROPS_SEED: seed, PROPS_PATH: path }, 1000);
  assert.ok(fixed.ok, fixed.stderr);
  assert.deepEqual(fixed.tried, [501]);
});

test('PROPS_ settings that would quietly try nothing, or something else, are refused', () => {
  const said = (env: Record<string, string>) => runWith(env, 1000).stderr; // (a property that holds, so only the setting can fail it)
  assert.equal(said({ PROPS_SEED: '7', PROPS_TIMES: '0.5' }), '');
  for (const seed of ['', 'abc', '1.5'])
    assert.match(said({ PROPS_SEED: seed }), /want a whole number/, `seed "${seed}"`);
  for (const times of ['0', 'abc', 'Infinity'])
    assert.match(said({ PROPS_TIMES: times }), /and a number above 0/, `times "${times}"`);
  assert.match(said({ PROPS_PATH: '0:9999' }), /leads to no case/);
});
