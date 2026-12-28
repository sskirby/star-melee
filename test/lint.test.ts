// The linter for maths and colours written out by hand (tools/lint.ts): what each rule finds, what it leaves alone, and what --fix makes of it.
// CI runs the linter itself on all the code.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fixed, lint, themeColors } from '../tools/lint.ts';

const COLORS = themeColors('@theme {\n  --color-white: #fff;\n  --color-gold: #ffd27a; /* notes */\n}');
/** The rules that a file of `src/` breaks. */
const broken = (source: string, file = 'src/x.ts') => lint(file, source, COLORS).map((f) => f.rule);
/** What --fix makes of one line, without the imports it adds. */
const rewritten = (line: string, file = 'src/x.ts') => fixed(file, line, COLORS).split('\n').filter((l) => !l.startsWith('import ')).join('\n');

/** What each rule finds, and what --fix writes instead. */
const FOUND: [rule: string, before: string, after: string][] = [
  ['full-turn', 'f(Math.PI * 2)', 'f(FULL_TURN)'],
  ['full-turn', 'f(2 * PI)', 'f(FULL_TURN)'],
  ['full-turn', '(i / 8) * PI * 2 + 1', '(i / 8) * FULL_TURN + 1'],
  ['full-turn', 'i * 2 * Math.PI', 'i * FULL_TURN'],
  ['full-turn', 'a / (2 * Math.PI)', 'a / FULL_TURN'],
  ['full-turn', 'if (2 * PI) f()', 'if (FULL_TURN) f()'],
  ['degrees', 'a * Math.PI / 180', 'fromDegrees(a)'],
  ['degrees', '(a * Math.PI) / 180', 'fromDegrees(a)'],
  ['degrees', '(a + b) / 180 * PI * dt', 'fromDegrees(a + b) * dt'],
  ['degrees', 'speed * 2 * Math.PI / 180', 'fromDegrees(speed * 2)'],
  ['degrees', 'a * 180 / Math.PI', 'toDegrees(radians(a))'],
  ['as-angle', 'f((a + b) as Radians)', 'f(radians(a + b))'],
  ['as-angle', 'f(75 as Degrees)', 'f(degrees(75))'],
  ['speed', 'Math.hypot(s.vx, s.vy)', 'speedOf(s)'],
  ['speed', 'hypot(w.ships[0].vy, w.ships[0].vx)', 'speedOf(w.ships[0])'],
  ['speed', 'atan2(s.vy, s.vx)', 'courseOf(s)'],
  ['speed', 'angleOf(s.vx, s.vy)', 'courseOf(s)'],
  ['ramp', 'Math.min(1, t / 0.3)', 'rampUp(t, 0.3)'],
  ['ramp', 'Math.min((t - a) / (b - a), 1)', 'rampUp(t - a, b - a)'],
  ['ramp', 'Math.max(0, 1 - t / 0.3)', 'rampDown(t, 0.3)'],
  ['clamp', 'Math.min(1, Math.max(0, t / 3))', 'clamp01(t / 3)'],
  ['clamp', 'Math.max(-1, Math.min(1, pan))', 'clamp(pan, -1, 1)'],
];
for (const [rule, before, after] of FOUND) {
  test(`${rule} finds ${before}`, () => assert.deepEqual(broken(before), [rule]));
  test(`--fix writes ${after} for ${before}`, () => assert.equal(rewritten(before), after));
}

/** What a rule finds but leaves to a person. */
const ONLY_FOUND: [rule: string, source: string][] = [
  ['full-turn', '2 * r * Math.PI'],
  ['degrees', 'const DEG = Math.PI / 180;'],
  ['wave', 'Math.sin(time * 8)'],
  ['wave', 'cos(world.time * 3 + phase)'],
];
for (const [rule, source] of ONLY_FOUND) {
  test(`${rule} finds ${source}, which --fix leaves as it is`, () => {
    assert.deepEqual(broken(source), [rule]);
    assert.equal(rewritten(source), source);
  });
}

/** What looks like it, and is fine. */
const FINE = [
  'Math.PI / 2', 'i * Math.PI', 'x / 180', '2 * x', 'hypot(a.vx, b.vy)', 'hypot(a.x, a.y)', 'atan2(s.vx, s.vy)', 'Math.min(1, x)', 'Math.min(2, t / 3)',
  'Math.min(1, cap / Math.max(speed, 1))', 'Math.max(0, 1 - x)', 'Math.min(a, Math.max(b, x))', 'Math.sin(t * PI)', 'Math.sin(angle)', '[] as number[]',
  '"Math.PI * 2"', '// Math.PI * 2',
];
for (const source of FINE) test(`nothing is wrong with ${source}`, () => assert.deepEqual(broken(source), []));

test('the files with the helpers may write the maths out', () => assert.deepEqual(broken('f(Math.PI * 2)', 'src/angles.ts'), []));

// ---- Colours ----

test('a colour with a name is replaced by it', () => assert.equal(rewritten('<b className="m-0 text-[#FFD27A]" />', 'src/x.tsx'), '<b className="m-0 text-gold" />'));

test('a colour among other things in the brackets becomes a variable', () => {
  assert.equal(rewritten("cx('[text-shadow:0_0_4px_#fff,0_0_2px_#ffffff]')", 'src/x.tsx'), "cx('[text-shadow:0_0_4px_var(--color-white),0_0_2px_var(--color-white)]')");
});

test('a colour without a name is found and left for a person to name', () => {
  const source = '<b className={`from-[#123456] ${more}`} />';
  assert.deepEqual(broken(source, 'src/x.tsx'), ['color']);
  assert.equal(rewritten(source, 'src/x.tsx'), source);
});

test('a colour in the class of a page is found too', () => assert.deepEqual(broken('<p class="text-[#ffd27a]">[#ffd27a]</p>', 'index.html'), ['color']));

test('a colour that is no class name is fine', () => assert.deepEqual(broken("const colors = ['#ffd27a'], hash = '[a] #fff';", 'src/x.tsx'), []));

test('the colours of styles.css are known by name', () => {
  assert.equal(themeColors(readFileSync(new URL('../styles.css', import.meta.url), 'utf8')).get('#ffd27a'), 'gold');
});

// ---- Allowing one ----

test('a comment at the end of the line allows what it names', () => assert.deepEqual(broken('f(Math.min(1, a / b)); // lint-ok ramp: a share'), []));

test('a comment on the line above does too', () => assert.deepEqual(broken('// lint-ok ramp: a share\nf(Math.min(1, a / b));'), []));

test('a comment in braces does so between components', () => {
  assert.deepEqual(broken('<p>\n  {/* lint-ok color: a colour of the sky */}\n  <b className="text-[#123456]" />\n</p>', 'src/x.tsx'), []);
});

test('a comment allows no other rule', () => assert.deepEqual(broken('f(Math.min(1, a / b), Math.PI * 2); // lint-ok ramp: a share'), ['full-turn']));

test('a comment at the end of a line says nothing about the next', () => {
  assert.deepEqual(broken('f(Math.min(1, a / b)); // lint-ok ramp: a share\nf(Math.min(1, a / b));'), ['ramp']);
});

test('--fix leaves alone what is allowed', () => {
  const source = 'f(Math.min(1, a / b)); // lint-ok ramp: a share';
  assert.equal(rewritten(source), source);
});

/** Comments that are wrong themselves. */
const BAD_COMMENTS: [why: string, source: string, says: string][] = [
  ['allows what is not there', 'f(1); // lint-ok ramp: a share', 'take the comment out'],
  ['gives no reason', 'f(Math.min(1, a / b)); // lint-ok ramp', 'say why'],
  ['names no rule that there is', 'f(1); // lint-ok ramps: a share', 'there is no rule "ramps"'],
];
for (const [why, source, says] of BAD_COMMENTS) {
  test(`a comment that ${why} is a fault`, () => {
    const [fault, ...more] = lint('src/x.ts', source, COLORS);
    assert.deepEqual([fault.rule, more.length], ['lint-ok', 0]);
    assert.ok(fault.message.includes(says), fault.message);
  });
}

// ---- Places and imports ----

test('a fault says its line and column', () => {
  const [{ line, column }] = lint('src/x.ts', "const a = '🚀';\nconst b = '🚀', c = 2 * Math.PI;", COLORS);
  assert.deepEqual([line, column], [2, 21]);
});

test('--fix adds the import after the others, by its path from the file', () => {
  assert.equal(fixed('src/hulls/x.ts', "import { a } from './a.ts';\n\nf(2 * PI);\n", COLORS), "import { a } from './a.ts';\nimport { FULL_TURN } from '../angles.ts';\n\nf(FULL_TURN);\n");
});

test('--fix adds to an import of the same file', () => {
  assert.equal(fixed('src/x.ts', "import { radians } from './angles.ts';\nf(2 * PI);\n", COLORS), "import { radians, FULL_TURN } from './angles.ts';\nf(FULL_TURN);\n");
});

test('--fix imports a helper once', () => {
  assert.equal(fixed('test/x.ts', 'f(2 * PI, PI * 2);\n', COLORS), "import { FULL_TURN } from '../src/angles.ts';\nf(FULL_TURN, FULL_TURN);\n");
});

test('--fix does not add a value to an import of types', () => {
  const source = "import type { Radians } from './angles.ts';\nf(2 * PI);\n";
  assert.equal(fixed('src/x.ts', source, COLORS), "import type { Radians } from './angles.ts';\nimport { FULL_TURN } from './angles.ts';\nf(FULL_TURN);\n");
});

test('--fix rewrites one inside another', () => assert.equal(rewritten('Math.min(1, Math.hypot(s.vx, s.vy) / 9)'), 'rampUp(speedOf(s), 9)'));
