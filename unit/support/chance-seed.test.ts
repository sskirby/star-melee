// That chance gives the same numbers in every run of the tests (unit/support/chance.ts). In the browser: e2e/support/fixtures.spec.ts.
import './chance.ts';
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, globSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeRng } from '../../src/maths/util.ts';
import { chance, newSeed } from '../../src/maths/chance.ts';
import { chanceSeed } from './chance-seed.ts';
import { TEST_FILES } from '../../tools/unit-part.ts';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

describe('each test starts from the same place, whatever ran before it', () => {
  // (two tests, so that something did)
  const { seed } = chanceSeed();
  for (const which of ['first', 'second']) {
    test(`the ${which} one`, () => {
      const [random, drawn] = [makeRng(seed), makeRng(seed)];
      assert.deepEqual([Math.random(), chance(), newSeed()], [random(), drawn(), Math.floor(drawn() * 2 ** 32)]);
    });
  }
});

test('players get other teams and fights each time they open the game', async () => {
  const opened = async (n: number) =>
    ((await import(`../../src/maths/chance.ts?opened=${n}`)) as typeof import('../../src/maths/chance.ts')).newSeed(); // (as a new page loads it)
  assert.notEqual(await opened(1), await opened(2));
});

test('CHANCE_SEED chooses the numbers', () => assert.deepEqual(chanceSeed('12'), { seed: 12, random: false }));
test('a random CHANCE_SEED is another one each time', () =>
  assert.notEqual(chanceSeed('random').seed, chanceSeed('random').seed));
for (const odd of ['x', '1.5', '-1'])
  test(`CHANCE_SEED=${odd} is refused`, () =>
    assert.throws(() => chanceSeed(odd), { message: `CHANCE_SEED=${odd}: want a whole number from 0 up, or random` }));

/** What a file with one test prints, whose test draws a number and then passes or fails. */
function printed(t: { after(done: () => void): void }, seed: string, passes: boolean): string {
  const folder = mkdtempSync(join(tmpdir(), 'chance-'));
  t.after(() => rmSync(folder, { recursive: true }));
  writeFileSync(
    join(folder, 'a.test.ts'),
    `import ${JSON.stringify(join(ROOT, 'unit/support/chance.ts'))}; import { describe, test } from 'node:test'; test('it', () => { console.log('drew', Math.random()); if (!${passes}) throw new Error('no'); });`,
  );
  const { NODE_TEST_CONTEXT, ...env } = process.env; // (or it would report to the run that this is in)
  return spawnSync(process.execPath, [join(folder, 'a.test.ts')], {
    encoding: 'utf8',
    env: { ...env, CHANCE_SEED: seed },
  }).stdout;
}

test('a failure under a random seed names the seed, which gives the same numbers again', (t) => {
  const first = printed(t, 'random', false),
    seed = /Failed with CHANCE_SEED=(\d+)/.exec(first)?.[1];
  assert.ok(seed, first);
  const draw = (out: string) => /drew [\d.e-]+/.exec(out)?.[0];
  assert.equal(draw(printed(t, seed, true)), draw(first));
});

test('a test that passes says nothing of its seed', (t) =>
  assert.ok(!printed(t, 'random', true).includes('CHANCE_SEED')));

/** The files that a file imports, each read only once. */
const imports = new Map<string, string[]>();
function importsOf(file: string): string[] {
  const known = imports.get(file);
  if (known) return known;
  const found = [...readFileSync(join(ROOT, file), 'utf8').matchAll(/(?:from|import)\s*\(?["'](\.[^"']+\.tsx?)["']/g)]
    .map((m) => join(dirname(file), m[1]))
    .filter((f) => existsSync(join(ROOT, f)));
  imports.set(file, found);
  return found;
}
/** Those, and the ones that they import, and so on. */
function reached(file: string, seen = new Set<string>()): Set<string> {
  if (!seen.has(file)) {
    seen.add(file);
    for (const f of importsOf(file)) reached(f, seen);
  }
  return seen;
}

test("nothing in src/ draws a seed or a ship with Math.random, which the browser tests can't hold still", () => {
  const LOOKS = [
    'src/ai/guest-pilot.ts',
    'src/maths/chance.ts',
    'src/sim/sim.ts',
    'src/sound/synth.ts',
    'src/telemetry/telemetry.ts',
  ]; // (guest-pilot.ts gives the pilots one of their own; sim.ts: a world that is given no seed, as only tests make)
  const users = globSync('src/**/*.{ts,tsx}', { cwd: ROOT }).filter(
    (f) =>
      !f.startsWith('src/render/fx/') &&
      /^(?!\s*(\/\/|\*)).*\bMath\.random\b/m.test(readFileSync(join(ROOT, f), 'utf8')),
  );
  assert.deepEqual(users.sort(), LOOKS);
});

test('every test file with code that draws by chance has unit/support/chance.ts', () => {
  const draws = new Set(
    globSync(['src/**/*.{ts,tsx}', 'tools/*.ts'], { cwd: ROOT }).filter((f) =>
      /\bMath\.random\b/.test(readFileSync(join(ROOT, f), 'utf8')),
    ),
  );
  const without = globSync(TEST_FILES, { cwd: ROOT }).filter((f) => {
    const all = reached(f);
    return !all.has('unit/support/chance.ts') && [...all].some((x) => draws.has(x));
  });
  assert.deepEqual(without, [], 'import unit/support/chance.ts in these');
});
