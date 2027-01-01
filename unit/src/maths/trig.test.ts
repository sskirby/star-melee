// The simulation's sine, cosine, arctangent, exponential and hypotenuse (src/maths/trig.ts): that they
// are right, that they come out the same to the last bit on every computer, and that
// nothing a fight is worked out with uses the ones that don't.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { atan2, cos, exp, hypot, sin } from '../../../src/maths/trig.ts';
import { makeRng } from '../../../src/maths/util.ts';
import { near } from '../../support/helpers.ts';

const SAMPLES = 100_000;

/** `f` over the same random arguments every time, each from -size to size. */
function* sampled(f: (a: number, b: number) => number, size: number): Generator<[value: number, a: number, b: number]> {
  const rng = makeRng(1);
  for (let i = 0; i < SAMPLES; i++) {
    const a = (rng() * 2 - 1) * size,
      b = (rng() * 2 - 1) * size;
    yield [f(a, b), a, b];
  }
}

const FUNCTIONS = {
  sin: { ours: sin, theirs: Math.sin, sizes: [1, 7, 1000, 2e6] },
  cos: { ours: cos, theirs: Math.cos, sizes: [1, 7, 1000, 2e6] },
  atan2: { ours: atan2, theirs: Math.atan2, sizes: [1, 5000] },
  exp: { ours: exp, theirs: Math.exp, sizes: [1, 707] },
  hypot: { ours: hypot, theirs: Math.hypot, sizes: [1, 5000] },
};

for (const [name, { ours, theirs, sizes }] of Object.entries(FUNCTIONS)) {
  test(`${name} agrees with Math to about the last digit`, () => {
    for (const size of sizes)
      for (const [value, a, b] of sampled(ours, size)) {
        const expected = theirs(a, b);
        // Exponentials and lengths get large and small, so theirs is a share of the value. Past its limit, a huge angle is folded less exactly.
        const ofAngle = size > 1e6 ? 1e-9 : 1e-15,
          slack = name === 'exp' || name === 'hypot' ? expected * 1e-15 : ofAngle;
        if (!(Math.abs(value - expected) <= slack)) assert.fail(`${name}(${a}, ${b}) is ${value}, not ${expected}`);
      }
  });
}

test('sin and cos agree with Math at the quarter turns', () => {
  for (const x of [0, Math.PI / 4, Math.PI / 2, Math.PI, -Math.PI]) {
    near(sin(x), Math.sin(x), 2e-16, `sin ${x}`);
    near(cos(x), Math.cos(x), 2e-16, `cos ${x}`);
  }
});

test('atan2 agrees with Math on the axes and diagonals', () => {
  for (const [y, x] of [
    [0, 0],
    [0, -1],
    [-0, -1],
    [1, 0],
    [-1, 0],
    [1, 1],
    [1, -1],
    [-1, -1],
  ])
    assert.equal(atan2(y, x), Math.atan2(y, x));
});

test('atan2 agrees with Math at its limits', () => {
  for (const [y, x] of [
    [Infinity, Infinity],
    [Infinity, -Infinity],
    [-Infinity, -Infinity],
    [-Infinity, 5],
    [5, -Infinity],
    [1e308, -1],
    [-1e25, -1],
  ])
    assert.equal(atan2(y, x), Math.atan2(y, x));
});

test('hypot gives whole lengths exactly', () => assert.deepEqual([hypot(-3, 4), hypot(0, 0)], [5, 0]));

test('exp ends exactly at 1, nothing and infinity', () =>
  assert.deepEqual([exp(0), exp(-1000), exp(1000)], [1, 0, Infinity]));

test('what is no number gives no number', () => {
  assert.ok([sin(NaN), atan2(NaN, 1), atan2(NaN, NaN), exp(NaN)].every(Number.isNaN));
});

test('large exponentials are worked out here too, not by the machine', (t) => {
  const expected = Math.exp(709.5);
  t.mock.method(Math, 'exp', () => assert.fail('used Math.exp'));
  near(exp(709.5) / expected, 1, 1e-15, 'of it');
  assert.equal(exp(709.79), Infinity);
});

/** A hash of every bit of what `f` gives for the sampled arguments. */
function printOf(f: (a: number, b: number) => number, sizes: number[]): number {
  const f64 = new Float64Array(1),
    u32 = new Uint32Array(f64.buffer);
  let h = 0x811c9dc5;
  for (const size of sizes)
    for (const [value] of sampled(f, size)) {
      f64[0] = value;
      h = Math.imul(h ^ u32[0], 0x01000193);
      h = Math.imul(h ^ u32[1], 0x01000193);
    }
  return h >>> 0;
}

test('they come out the same to the last bit on every computer', () => {
  const prints = Object.fromEntries(
    Object.entries(FUNCTIONS).map(([name, { ours, sizes }]) => [name, printOf(ours, sizes)]),
  );
  // Recorded on Linux x64; checked on Linux arm64, where Math's own give different ones (but for Math.hypot, which differs between browsers).
  assert.deepEqual(prints, { sin: 24441376, cos: 4053801233, atan2: 2869849905, exp: 2159741159, hypot: 4101283193 });
});

/**
 * The files the simulation and the computer pilot are made of: `start` and all
 * they import, but for types.
 */
async function filesBehind(start: string[]): Promise<Map<string, string>> {
  const files = new Map<string, string>();
  const visit = async (url: URL): Promise<void> => {
    if (files.has(url.href)) return;
    const code = await readFile(url, 'utf8');
    files.set(url.href, code);
    for (const [, from] of code.matchAll(/^(?:import|export)\s+(?!type\b)[^;]*?from\s+'(\.[^']+)'/gm))
      await visit(new URL(from, url));
  };
  for (const s of start) await visit(new URL(`../../../src/${s}`, import.meta.url));
  return files;
}

/**
 * Whether a line of code uses `Math` for more than what is the same on every computer.
 * Anything but a plain call of a function known to agree counts, so no other name for it slips by.
 */
function usesOwnMath(line: string): boolean {
  const code = line
    .replace(/\/\*.*?\*\//g, '')
    .replace(/^\s*(\*|\/\*|\/\/).*|\s\/\/.*/, '')
    // samePower's rounding (src/sim/world/theme.ts) hides the difference, and a power of two written out is exact.
    .replace(/Math\.fround\(Math\.pow\(|2 \*\* 32/, '');
  return /\bMath\b(?!\.(abs|ceil|floor|imul|max|min|PI|LN2|random|round|sign|sqrt|trunc)\b)|\*\*/.test(code);
}

test("the search below finds Math's own functions however they are written", () => {
  for (const line of [
    'e.vx = Math.cos(a);',
    'const { sin } = Math;',
    'Math.hypot(dx, dy)',
    'const M = Math;',
    "Math['sin'](x)",
    '/** tilt */ const a = Math.sin(x);',
    "f('http://a', Math.exp(1));",
    'x ** 0.5',
  ]) {
    assert.ok(usesOwnMath(line), line);
  }
  for (const line of [
    'Math.max(1, Math.sqrt(x))',
    ' * like Math.sin',
    '// Math.sin',
    'x = 1; // not Math.sin',
    'cos(Math.PI)',
  ])
    assert.ok(!usesOwnMath(line), line);
});

test("nothing a fight is worked out with uses Math's own, which differ between computers", async () => {
  const uses: string[] = [];
  const files = await filesBehind(['sim/fight.ts', 'ai/ai.ts', 'sim/netstate.ts']);
  assert.ok(files.size > 20, 'found the simulation');
  for (const [href, code] of files) {
    const name = href.split('/src/')[1];
    if (name === 'maths/trig.ts') continue; // where Math's answer is exact
    code.split('\n').forEach((line, i) => {
      if (usesOwnMath(line)) uses.push(`${name}:${i + 1}: ${line.trim()}`);
    });
  }
  assert.deepEqual(uses, []);
});
