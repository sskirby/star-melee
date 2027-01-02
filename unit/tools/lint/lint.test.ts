// The linter for maths and colours written out by hand, for tests that wait for time to pass and for imports between the directories of src/ (tools/lint/lint.ts): what each rule finds, what it leaves alone, and what --fix makes of it.
// CI runs the linter itself on all the code.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  colorsFor,
  filesToLint,
  fixed,
  LAYERS,
  layerOf,
  lint,
  linesOf,
  themeColors,
  TOO_LONG,
} from '../../../tools/lint/lint.ts';

const COLORS = themeColors('@theme {\n  --color-white: #fff;\n  --color-gold: #ffd27a; /* notes */\n}');
/** The rules that a file of `src/` breaks. */
const broken = (source: string, file = 'src/x.ts') => lint(file, source, COLORS).map((f) => f.rule);
/** What --fix makes of some code in a file with an import, without the imports. */
const rewritten = (code: string, file = 'src/x.ts') =>
  fixed(file, `import './a.ts';\n${code}`, COLORS)
    .split('\n')
    .filter((l) => !l.startsWith('import '))
    .join('\n');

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
  ['speed', 'hypot(w.ships[1 - p].vx, w.ships[1 - p].vy)', 'speedOf(w.ships[1 - p])'],
  ['speed', 'atan2(s.vy, s.vx)', 'courseOf(s)'],
  ['speed', 'angleOf(s.vx, s.vy)', 'courseOf(s)'],
  ['ramp', 'Math.min(1, t / 0.3)', 'rampUp(t, 0.3)'],
  ['ramp', 'Math.min((t - a) / (b - a), 1)', 'rampUp(t - a, b - a)'],
  ['ramp', 'Math.max(0, 1 - t / 0.3)', 'rampDown(t, 0.3)'],
  ['ramp', 'curve.evaluate(Math.min(1, t / 3))', 'curve.evaluate(rampUp(t, 3))'],
  ['clamp', 'Math.min(1, Math.max(0, t / 3))', 'clamp01(t / 3)'],
  ['clamp', 'Math.max(-1, Math.min(1, pan))', 'clamp(pan, -1, 1)'],
];
for (const [rule, before, after] of FOUND) {
  test(`${rule} finds ${before}`, () => assert.deepEqual(broken(before), [rule]));
  test(`--fix writes ${after} for ${before}`, () => assert.equal(rewritten(before), after));
}

/** Waits in a test that a busy machine can outlast, or that slow every run. */
const WAITS: [rule: string, source: string][] = [
  ['sleep', 'await page.waitForTimeout(500);'],
  ['sleep', 'await new Promise((done) => setTimeout(done, 200));'],
  ['sleep', 'await new Promise<void>((r) => { setTimeout(r, ms); });'],
  ['sleep', 'await page.evaluate(() => new Promise((r) => setTimeout(r, 200)));'],
  ['sleep', 'await new Promise((done) => setTimeout(() => done(), 200));'],
  ['sleep', 'await new Promise((done) => setTimeout(() => { done(); }, 200));'],
  ['sleep', 'await new Promise((done) => window.setTimeout(done, 200));'],
  ['sleep', 'import { setTimeout as rest } from "node:timers/promises"; await rest(500);'],
  ['sleep', 'for (let i = 0; i < 3; i++) await new Promise((r) => setTimeout(r, 50));'],
  ['sleep', 'for (const x of all) await new Promise((r) => setTimeout(r, 50));'],
  ['sleep', 'while (busy()) await page.waitForTimeout(50);'],
  ['step-in-poll', 'await expect.poll(async () => { await tick(page, 8); return light(); }).toBe(1);'],
  [
    'step-in-poll',
    'await expect.poll(() => page.evaluate(() => { window.starMelee.tick(1 / 60); return x; })).toBe(1);',
  ],
];
for (const [rule, source] of WAITS) {
  for (const file of ['e2e/x.spec.ts', 'live/x.spec.ts', 'unit/tools/lint/lint.test.ts', 'integration/x.test.ts'])
    test(`${rule} finds ${source} in ${file}`, () => assert.deepEqual(broken(source, file), [rule]));
  test(`${rule} leaves ${source} alone outside the tests`, () => assert.deepEqual(broken(source, 'tools/x.ts'), []));
}

for (const [what, source] of [
  [
    'the next turn of the event loop',
    'await new Promise((r) => setTimeout(r)); await new Promise((r) => setTimeout(r, 0));',
  ],
  [
    "the next turn of the event loop, by Node's own promise",
    'import { setTimeout } from "node:timers/promises"; await setTimeout(0); await setTimeout();',
  ],
  ['a call without arguments', 'new Promise(); expect.poll(); setTimeout();'],
  ['a pause between two looks', 'while (!ready()) await new Promise((r) => setTimeout(r, 20));'],
  [
    'a pause between two looks, so many at most',
    'for (let i = 0; i < 9; i++) { if (ready()) break; await new Promise((r) => setTimeout(r, 20)); }',
  ],
  [
    'something that happens later',
    'await new Promise((done) => { setTimeout(() => { throw new Error(); }, 700); go(done); });',
  ],
  ['a poll that only looks', 'await expect.poll(() => state(page)).toBe("menu");'],
])
  test(`in a test, ${what} is no wait: ${source}`, () => assert.deepEqual(broken(source, 'e2e/x.spec.ts'), []));

test('a browser test may write its maths out, as it runs inside the page', () =>
  assert.deepEqual(broken('f(Math.PI * 2)', 'e2e/x.spec.ts'), []));

/** What a rule finds but leaves to a person. */
const ONLY_FOUND: [rule: string, source: string][] = [
  ['full-turn', '2 * r * Math.PI'],
  ['degrees', 'const DEG = Math.PI / 180;'],
  ['wave', 'Math.sin(time * 8)'],
  ['wave', 'cos(world.time * 3 + phase)'],
  ['wave', 'sin(now / 300)'],
  ['wave', 'sin(elapsed * 2)'],
  ['wave', 'sin(this.clock * 2)'],
  ['as-angle', 'f(x as unknown as Radians)'],
  // done once, it would be something else
  ['speed', 'hypot(shots.pop().vx, shots.pop().vy)'],
  // a comment would be lost
  ['ramp', 'f(Math.min(1, // most of it\n  crew / full));'],
  // the name is taken
  ['clamp', 'const clamp01 = (x: number) => Math.max(0, Math.min(1, x));'],
  ['degrees', 'function f(radians: number) { return radians * 180 / Math.PI; }'],
];
for (const [rule, source] of ONLY_FOUND) {
  test(`${rule} finds ${source}, which --fix leaves as it is`, () => {
    assert.deepEqual(broken(source), [rule]);
    assert.equal(rewritten(source), source);
  });
}

/** What looks like it, and is fine. */
const FINE = [
  'Math.PI / 2',
  'i * Math.PI',
  'x / 180',
  '2 * x',
  'hypot(a.vx, b.vy)',
  'hypot(a.x, a.y)',
  'atan2(s.vx, s.vy)',
  'Math.min(1, x)',
  'Math.min(2, t / 3)',
  'Math.min(1, cap / Math.max(speed, 1))',
  'Math.max(0, 1 - x)',
  'Math.min(a, Math.max(b, x))',
  'Math.sin(t * PI)',
  'Math.sin(angle)',
  '[] as number[]',
  '"Math.PI * 2"',
  '// Math.PI * 2',
  'hypot(s[vx], s[vy])',
  'Math.max(5, Math.min(1, x))',
  'page.evaluate(((n: number) => n * 2 * Math.PI) as Run, 2)',
  'page.$eval("b", (b) => b.x * 2 * Math.PI)',
  'page.evaluate((d) => tick(Math.max(0, Math.min(1, d))), 2)',
];
for (const source of FINE) test(`nothing is wrong with ${source}`, () => assert.deepEqual(broken(source), []));

test('the files with the helpers may write the maths out', () =>
  assert.deepEqual(broken('f(Math.PI * 2)', 'src/maths/angles.ts'), []));

// ---- Colours ----

test('a colour with a name is replaced by it', () =>
  assert.equal(rewritten('<b className="m-0 text-[#FFD27A]" />', 'src/x.tsx'), '<b className="m-0 text-gold" />'));

test('a colour among other things in the brackets becomes a variable', () => {
  assert.equal(
    rewritten("cx('[text-shadow:0_0_4px_#fff,0_0_2px_#ffffff]')", 'src/x.tsx'),
    "cx('[text-shadow:0_0_4px_var(--color-white),0_0_2px_var(--color-white)]')",
  );
});

test('a colour in a gradient or after a ! is found', () => {
  assert.equal(
    rewritten('<b className="bg-[linear-gradient(#fff_0%,#ffd27a_9%)] ![color:#fff]" />', 'src/x.tsx'),
    '<b className="bg-[linear-gradient(var(--color-white)_0%,var(--color-gold)_9%)] ![color:var(--color-white)]" />',
  );
});

test('a colour without a name is found and left for a person to name', () => {
  const source = '<b className={`from-[#123456] ${more}`} />';
  assert.deepEqual(broken(source, 'src/x.tsx'), ['color']);
  assert.equal(rewritten(source, 'src/x.tsx'), source);
});

test('a colour in the class of a page is found too', () =>
  assert.deepEqual(broken('<p class="text-[#ffd27a]">[#ffd27a]</p>', 'index.html'), ['color']));

test('a colour that is no class name is fine', () =>
  assert.deepEqual(broken("const colors = ['#ffd27a'], hash = '[a] #fff';", 'src/x.tsx'), []));

/** Ids and numbers that look like colours. */
for (const words of [
  '[&_#fade]:hidden',
  '[body:has(#add-ship)_&]:hidden',
  'bg-[url(#fade)]',
  'see [#574]',
  '[data-id=#add]',
]) {
  test(`no colour is seen in ${words}`, () => assert.deepEqual(broken(`<b className="${words}" />`, 'src/x.tsx'), []));
}

test('a colour is seen in the classes of the .ts file of a tool page', () =>
  assert.deepEqual(broken(`card.className = 'text-[#f2c14e]';`, 'src/pages/tools/x.ts'), ['color']));

test('the colours of the theme are known by name', () =>
  assert.equal(colorsFor('src/ui/x.tsx').get('#ffd27a'), 'gold'));

test('on a tool page, its own colours are known too, and come first', () => {
  const colors = colorsFor('src/pages/tools/x.ts');
  assert.deepEqual(
    ['#ffd27a', '#f2c14e', '#7ee0b5'].map((hex) => colors.get(hex)),
    ['gold', 'board-gold', 'usage-good'], // (the last is `openai` elsewhere)
  );
});

test("a tool page's colours are unknown elsewhere", () =>
  assert.equal(colorsFor('src/ui/x.tsx').get('#f2c14e'), undefined));

// ---- Allowing one ----

test('a comment at the end of the line allows what it names', () =>
  assert.deepEqual(broken('f(Math.min(1, a / b)); // lint-ok ramp: a share'), []));

test('a comment on the line above does too', () =>
  assert.deepEqual(broken('// lint-ok ramp: a share\nf(Math.min(1, a / b));'), []));

test('a comment in braces does so between components', () => {
  assert.deepEqual(
    broken('<p>\n  {/* lint-ok color: a colour of the sky */}\n  <b className="text-[#123456]" />\n</p>', 'src/x.tsx'),
    [],
  );
});

test('a comment allows no other rule', () =>
  assert.deepEqual(broken('f(Math.min(1, a / b), Math.PI * 2); // lint-ok ramp: a share'), ['full-turn']));

test('a comment at the end of a line says nothing about the next', () => {
  assert.deepEqual(broken('f(Math.min(1, a / b)); // lint-ok ramp: a share\nf(Math.min(1, a / b));'), ['ramp']);
});

test('a comment at the end of any line of a long sum allows it', () =>
  assert.deepEqual(broken('f(Math.min(1,\n  a / b)); // lint-ok ramp: a share'), []));

test('a comment inside a long sum allows only the one on its line', () => {
  assert.deepEqual(
    lint('src/x.ts', 'f(Math.min(1, total(\n  Math.min(1, a / b), // lint-ok ramp: a share\n) / c));', COLORS).map(
      (f) => f.line,
    ),
    [1],
  );
});

test('a reason may go on over more lines', () =>
  assert.deepEqual(broken('// lint-ok ramp: a share\n// of the whole\nf(Math.min(1, a / b));'), []));

/** Two on one line, each allowed. */
const BOTH = [
  '// lint-ok ramp: a\n// lint-ok full-turn: b\nX',
  '/* lint-ok ramp: a */ /* lint-ok full-turn: b */\nX',
  'X /* lint-ok ramp: a */ // lint-ok full-turn: b',
];
for (const source of BOTH)
  test(`two rules are allowed by ${JSON.stringify(source)}`, () =>
    assert.deepEqual(broken(source.replace('X', 'f(Math.min(1, a / b), 2 * PI);')), []));

test('a comment in a page allows a colour', () =>
  assert.deepEqual(broken('<!-- lint-ok color: the sky -->\n<p class="text-[#123456]"></p>', 'index.html'), []));

/** What is allowed, by itself and inside something that isn't. */
for (const source of [
  'f(Math.min(1, a / b)); // lint-ok ramp: a share',
  'f(Math.min(1, Math.max(0,\n  g(Math.min(1, a / b)), // lint-ok ramp: a share\n)));',
]) {
  test(`--fix leaves alone what is allowed in ${JSON.stringify(source)}`, () =>
    assert.equal(rewritten(source), source));
}

/** Comments that are wrong themselves. */
const BAD_COMMENTS: [why: string, source: string, says: string][] = [
  ['allows what is not there', 'f(1); // lint-ok ramp: a share', 'take the comment out'],
  [
    'allows what another comment already does',
    '// lint-ok ramp: a share\nf(Math.min(1, a / b)); // lint-ok ramp: a share',
    'take the comment out',
  ],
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
  assert.equal(
    fixed('src/render/models/hulls/x.ts', "import { a } from './a.ts';\n\nf(2 * PI);\n", COLORS),
    "import { a } from './a.ts';\nimport { FULL_TURN } from '../../../maths/angles.ts';\n\nf(FULL_TURN);\n",
  );
});

test('--fix adds to an import of the same file', () => {
  assert.equal(
    fixed('src/maths/x.ts', "import { radians } from './angles.ts';\nf(2 * PI);\n", COLORS),
    "import { radians, FULL_TURN } from './angles.ts';\nf(FULL_TURN);\n",
  );
});

test('--fix imports a helper once', () => {
  assert.equal(
    fixed('unit/x.ts', "import './a.ts';\nf(2 * PI, PI * 2);\n", COLORS),
    "import './a.ts';\nimport { FULL_TURN } from '../src/maths/angles.ts';\nf(FULL_TURN, FULL_TURN);\n",
  );
});

test('--fix keeps the import out of a comment that goes on over more lines', () => {
  assert.equal(
    fixed('src/maths/x.ts', "import './a.ts'; /* so\nlong */\nf(2 * PI);\n", COLORS),
    "import './a.ts';\nimport { FULL_TURN } from './angles.ts'; /* so\nlong */\nf(FULL_TURN);\n",
  );
});

/** Files where the helper can't simply be imported. */
const NO_IMPORT = {
  'without any import': '#!/usr/bin/env node\nf(2 * PI);\n',
  'that imports something else by that name': "import { TURN as FULL_TURN } from './b.ts';\nf(2 * PI);\n",
  'that imports only its type': "import type { FULL_TURN } from './angles.ts';\nf(2 * PI);\n",
};
for (const [which, source] of Object.entries(NO_IMPORT))
  test(`--fix leaves a file ${which} as it is`, () => assert.equal(fixed('src/maths/x.ts', source, COLORS), source));

test('--fix does not add a value to an import of types', () => {
  const source = "import type { Radians } from './angles.ts';\nf(2 * PI);\n";
  assert.equal(
    fixed('src/maths/x.ts', source, COLORS),
    "import type { Radians } from './angles.ts';\nimport { FULL_TURN } from './angles.ts';\nf(FULL_TURN);\n",
  );
});

test('--fix rewrites one inside another', () =>
  assert.equal(rewritten('Math.min(1, Math.hypot(s.vx, s.vy) / 9)'), 'rampUp(speedOf(s), 9)'));

// ---- The directories of src/ ----

/** What a file in src/sim/ may not do. */
const UPWARD = {
  'imports from a directory above its own': "import { f } from '../render/a.ts';",
  'imports only a type from there': "import type { F } from '../render/a.ts';",
  'imports only for what that does': "import '../render/a.ts';",
  'passes on what is there': "export { f } from '../render/a.ts';",
  'passes on all that is there': "export * from '../render/a.ts';",
  'imports from there while it runs': "f(await import('../render/a.ts'));",
  'names a type from there': "let f: import('../render/a.ts').F;",
  'imports from there by a template': 'f(await import(`../render/a.ts`));',
  'starts a worker from there': "f(new URL('../render/a.ts', import.meta.url));",
  'imports from a directory that is on no list': "import { f } from '../new/a.ts';",
  'imports from no directory': "import { f } from '../a.ts';",
};
for (const [what, source] of Object.entries(UPWARD))
  test(`a file of src/ that ${what} is found`, () => assert.deepEqual(broken(source, 'src/sim/x.ts'), ['layers']));

/** What it may import. */
const DOWNWARD = {
  'its own directory': './a.ts',
  'a directory below its own': '../maths/a.ts',
  'a library': 'three',
  'a file outside of src/': '../../config/a.json',
};
for (const [what, from] of Object.entries(DOWNWARD))
  test(`a file of src/ may import from ${what}`, () =>
    assert.deepEqual(broken(`import { f } from '${from}';`, 'src/sim/x.ts'), []));

test('an address on the web is no import', () =>
  assert.deepEqual(broken("f(new URL('../', location.href));", 'src/config/x.ts'), []));

test('an import from a higher layer over several lines can be allowed above its first', () => {
  assert.deepEqual(broken("// lint-ok layers: why\nimport {\n  f,\n} from '../render/a.ts';", 'src/sim/x.ts'), []);
});

test("a layer below a helper's may write its maths out, and --fix brings no such import in", () => {
  const source = "import { a } from './a.ts';\nf(Math.hypot(s.vx, s.vy));\n";
  assert.deepEqual([broken(source, 'src/maths/x.ts'), fixed('src/maths/x.ts', source, COLORS)], [[], source]);
});

test("a mode's screens are above what all screens are made of, not in the layer of its rules", () => {
  assert.deepEqual(broken("import { f } from '../../ui/kit/a.ts';", 'src/campaign/ui/x.ts'), []);
  assert.deepEqual(broken("import { f } from './ui/a.ts';", 'src/campaign/x.ts'), ['layers']);
});

/** The way from a file to the top of the repository. */
const up = (file: string): string => `./${'../'.repeat(file.split('/').length - 1)}`;

test('tests and tools may import from every directory', () =>
  assert.deepEqual(broken("import { f } from '../src/ui/a.ts';", 'tools/x.ts'), []));

for (const file of [
  'src/app/x.ts',
  'pilots/x.ts',
  'services/usage/cloudflare/x.ts',
  'vite.config.ts',
  'unit/src/ai/ai.test.ts',
  'e2e/ui/x.spec.ts',
  'e2e/support/x.spec.ts',
  'unit/support/helpers.test.ts',
  'live/x.ts',
])
  test(`${file} may not use the tools`, () =>
    assert.deepEqual(broken(`import { f } from '${up(file)}tools/fights/a.ts';`, file), ['tools-last']));

for (const file of [
  'tools/x.ts',
  'tools/fights/x.ts',
  'unit/tools/lint/lint.test.ts',
  'unit/ci.test.ts',
  'e2e/support/verify-kit.spec.ts',
])
  test(`${file} may use the tools`, () =>
    assert.deepEqual(broken(`import { f } from '${up(file)}tools/fights/a.ts';`, file), []));

test('a worker from the tools is found too', () =>
  assert.deepEqual(broken("f(new URL('../tools/fights/a.ts', import.meta.url));", 'pilots/x.ts'), ['tools-last']));

test('a worker from the tools is found at the top of the repository too, where its address needs no dot', () =>
  assert.deepEqual(broken("f(new URL('tools/fights/a.ts', import.meta.url));", 'vite.config.ts'), ['tools-last']));

test('a test may read the text of a tool', () =>
  assert.deepEqual(
    broken("readFileSync(new URL('../tools/serve.ts', import.meta.url));", 'unit/vite.config.test.ts'),
    [],
  ));

test("the site's own pages called tools are not the tools", () =>
  assert.deepEqual(broken("import { f } from './tools/a.ts';", 'src/pages/x.ts'), []));

test('every file of src/ is in a directory that is on the list', () => {
  assert.deepEqual(
    filesToLint().filter((f) => f.startsWith('src/') && layerOf(f) < 0),
    [],
  );
});

/** The directories that CLAUDE.md lists in the part with this heading. */
function listedUnder(heading: string): string[] {
  const table = readFileSync(new URL('../../../CLAUDE.md', import.meta.url), 'utf8')
    .split(heading)[1]
    .split('###')[0];
  return table
    .split('\n')
    .filter((l) => l.startsWith('| `'))
    .flatMap((l) => [...l.split('|')[1].matchAll(/`([\w-]+)\/`/g)].map(([, name]) => name));
}

test('CLAUDE.md lists the directories in the same order', () =>
  assert.deepEqual(
    listedUnder('### The directories of `src/`'),
    LAYERS.filter((layer) => !layer.includes('/')),
  ));

test('CLAUDE.md lists the directories of the simulation in the same order', () =>
  assert.deepEqual(
    listedUnder('### The directories of `src/sim/`').map((name) => `sim/${name}`),
    LAYERS.filter((layer) => layer.startsWith('sim/')),
  ));

test('a new directory of the simulation has to be put on the list', () =>
  assert.deepEqual(broken("import { f } from '../space/a.ts';", 'src/sim/brand-new/x.ts'), ['layers']));

test('a shot knows nothing of collisions, which know of shots', () => {
  assert.deepEqual(broken("import { f } from '../encounters/a.ts';", 'src/sim/projectile/x.ts'), ['layers']);
  assert.deepEqual(broken("import { f } from '../projectile/a.ts';", 'src/sim/encounters/x.ts'), []);
});

// ---- What the tests import, and their names ----

/** Which file may not import which. */
const TOO_HIGH = {
  'a unit test, a layer above the file it is about': ['unit/src/sim/claw/claw.test.ts', '../../../../src/ai/ai.ts'],
  'a unit test, a helper of such a layer': ['unit/src/sim/claw/claw.test.ts', '../../campaign/equipped.ts'],
  'a unit test, a helper of a layer above in a directory of its own': ['unit/src/campaign/market.test.ts', './ui/a.ts'],
  'a unit test, a helper of the tests of the tools': ['unit/src/sim/claw/claw.test.ts', '../../../tools/fakes/a.ts'],
  'a helper of the unit tests, a layer above': ['unit/src/sim/arena.ts', '../../../src/ai/ai.ts'],
  'a helper that any test may use, one of a layer': ['unit/support/helpers.ts', '../src/sim/arena.ts'],
  "a unit test, an integration test's helper": [
    'unit/tools/lint/lint.test.ts',
    '../../../integration/support/bare-game.ts',
  ],
  "a unit test, a browser test's helper": ['unit/tools/lint/lint.test.ts', '../../../e2e/support/fixtures.ts'],
  "an integration test, a browser test's helper": ['integration/ui/x.test.ts', '../../e2e/support/fixtures.ts'],
  'an integration test, what is in another area': ['integration/ui/x.test.ts', '../campaign/a.ts'],
  'a browser test, what is in another area': ['e2e/ui/x.spec.ts', '../campaign/a.ts'],
  'a unit test, another test': ['unit/src/sim/claw/claw.test.ts', './mines.test.ts'],
  'a browser test, another one': ['e2e/ui/x.spec.ts', './a.spec.ts'],
  "a unit test of a browser test's helper, an integration test's helper": [
    'unit/e2e/support/x.ts',
    '../../../integration/support/bare-game.ts',
  ],
  'a browser test, an integration test': ['e2e/ui/x.spec.ts', '../../integration/ui/a.test.ts'],
  'a helper of all integration tests, what is in one area': ['integration/support/x.ts', '../campaign/a.ts'],
};
for (const [what, [file, from]] of Object.entries(TOO_HIGH))
  test(`found: ${what}`, () => assert.deepEqual(broken(`import { f } from '${from}';`, file), ['test-layers']));

/** Which may. */
const LOW_ENOUGH = {
  'a unit test, the file it is about': ['unit/src/sim/claw/claw.test.ts', '../../../../src/sim/claw/claw.ts'],
  'a unit test of a part of the simulation, a higher part': [
    'unit/src/sim/claw/claw.test.ts',
    '../../../../src/sim/fight.ts',
  ],
  'a unit test, a layer below that file': ['unit/src/sim/claw/claw.test.ts', '../../../../src/maths/angles.ts'],
  'a unit test, a helper of its own layer': ['unit/src/sim/claw/claw.test.ts', '../arena.ts'],
  'a unit test, a helper of a layer below': ['unit/src/ai/ai.test.ts', '../sim/arena.ts'],
  'a unit test, a helper that any test may use': ['unit/src/sim/claw/claw.test.ts', '../../../support/helpers.ts'],
  'a unit test of a tool, any layer of src/': ['unit/tools/lint/lint.test.ts', '../../../src/ui/ui.tsx'],
  "a unit test of a browser test's helper, that helper": ['unit/e2e/support/x.ts', '../../../e2e/support/fixtures.ts'],
  "a unit test of a tool, a helper of the services' tests": [
    'unit/tools/lint/lint.test.ts',
    '../../services/fakes/d1.ts',
  ],
  'a helper that any test may use, what is in src/': ['unit/support/helpers.ts', '../../src/sim/fight.ts'],
  'a helper that any test may use, another one': ['unit/support/helpers.ts', './read-json.ts'],
  "a test of the live site, a browser test's helper": ['live/site.spec.ts', '../e2e/support/fixtures.ts'],
  "an integration test, a unit test's helper": ['integration/ui/x.test.ts', '../../unit/src/sim/arena.ts'],
  'an integration test, what is in its own area': ['integration/ui/x.test.ts', './a.ts'],
  'an integration test, a helper of them all': ['integration/ui/x.test.ts', '../support/bare-game.ts'],
  "a browser test, an integration test's helper": ['e2e/ui/x.spec.ts', '../../integration/support/bare-game.ts'],
};
for (const [what, [file, from]] of Object.entries(LOW_ENOUGH))
  test(`allowed: ${what}`, () => assert.deepEqual(broken(`import { f } from '${from}';`, file), []));

test('only a type from a higher layer is still too high for a unit test', () => {
  assert.deepEqual(broken("import type { F } from '../../../../src/ai/ai.ts';", 'unit/src/sim/claw/claw.test.ts'), [
    'test-layers',
  ]);
});

test('what a test imports while it runs is looked at too', () => {
  assert.deepEqual(
    broken("test('it', async () => { await import('../../../../src/ai/ai.ts'); });", 'unit/src/sim/claw/claw.test.ts'),
    ['test-layers'],
  );
});

test("a unit test in a layer below a helper's may write its maths out, and --fix brings no such import in", () => {
  const source = "import { a } from './a.ts';\nf(Math.hypot(s.vx, s.vy));\n",
    file = 'unit/src/maths/angles.test.ts';
  assert.deepEqual([broken(source, file), fixed(file, source, COLORS)], [[], source]);
});

test('a unit test may read a file of a higher layer', () => {
  assert.deepEqual(
    broken("readFileSync(new URL('../../../../src/ai/ai.ts', import.meta.url));", 'unit/src/sim/claw/claw.test.ts'),
    [],
  );
});

const NAMED = {
  'the file it is about': 'unit/src/sim/claw/claw.test.ts',
  'that file and a subject': 'unit/src/sim/claw/claw.chain.test.ts',
  'a file with a dot in its name': 'unit/vite.config.test.ts',
  'a helper of the unit tests': 'unit/support/helpers.test.ts',
  'a screen': 'unit/src/ui/ui.test.ts',
  'the styles': 'unit/src/pages/shared/styles.test.ts',
  'a file of the config': 'unit/config/gauntlet.test.ts',
  'all the workflows': 'unit/ci.test.ts',
};
for (const [what, file] of Object.entries(NAMED))
  test(`a unit test may be named after ${what}`, () => assert.deepEqual(broken('f();', file), []));

const MISNAMED = {
  'no file': 'unit/src/sim/chain.test.ts',
  'only a set-up': 'unit/src/campaign/convoy.test.ts',
  'a directory': 'unit/src/sim.test.ts',
  'a file in another directory': 'unit/src/ai/claw.test.ts',
  "only the first word of a file's name": 'unit/src/sim/new.test.ts',
};
for (const [what, file] of Object.entries(MISNAMED))
  test(`a unit test named after ${what} is found`, () => assert.deepEqual(broken('f();', file), ['test-name']));

test('an integration test may be named after what the player does', () =>
  assert.deepEqual(broken('f();', 'integration/ui/anything.test.ts'), []));

test('a unit test of no one file can say why at its top', () => {
  assert.deepEqual(broken('// Of all.\n// lint-ok test-name: why\nf();', 'unit/src/sim/chain.test.ts'), []);
});

// ---- The command ----

test('all the code is read, and the pages', () => {
  const files = filesToLint();
  for (const file of [
    'src/sim/fight.ts',
    'src/render/models/hulls/kit.ts',
    'src/ui/ui.tsx',
    'unit/tools/lint/lint.test.ts',
    'e2e/support/fixtures.ts',
    'live/site.spec.ts',
    'tools/lint/lint.ts',
    'src/pages/index.html',
  ])
    assert.ok(files.includes(file), file);
});

// ---- Length ----

test('a file may have 1,500 lines', () => assert.deepEqual(broken('f();\n'.repeat(1500)), []));

test('a longer file is to be split', () => assert.deepEqual(broken('f();\n'.repeat(1501)), ['long-file']));

test('lines of text and markup count too', () =>
  assert.deepEqual(broken(`f(\`${'\n'.repeat(1501)}\`);\n`), ['long-file']));

test('a long browser test is to be split too', () =>
  assert.deepEqual(broken('f();\n'.repeat(1501), 'e2e/ui/x.spec.ts'), ['long-file']));

for (const file of TOO_LONG)
  test(`${file} is still too long, so it stays in TOO_LONG`, () =>
    assert.ok(linesOf(readFileSync(new URL(`../../../${file}`, import.meta.url), 'utf8')) > 1500));

// ---- The command ----

/** What the command says and its exit code, in a folder with these files, and what they hold afterwards. */
function run(t: { after(done: () => void): void }, files: Record<string, string>, ...args: string[]) {
  const folder = mkdtempSync(join(tmpdir(), 'lint-'));
  t.after(() => rmSync(folder, { recursive: true }));
  mkdirSync(join(folder, 'in'));
  for (const [name, source] of Object.entries(files)) writeFileSync(join(folder, name), source);
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    [fileURLToPath(new URL('../../../tools/lint/lint.ts', import.meta.url)), ...args],
    { cwd: folder, encoding: 'utf8' },
  );
  assert.equal(stderr, '');
  return { status, stdout, now: (name: string) => readFileSync(join(folder, name), 'utf8') };
}

test('the command fails if it finds something, in a folder too', (t) => {
  const { status, stdout } = run(t, { 'in/a.ts': 'f(2 * Math.PI);' }, 'in');
  assert.equal(status, 1);
  assert.ok(stdout.includes('in/a.ts:1:3 full-turn: '), stdout);
});

test('the command passes if it finds nothing', (t) =>
  assert.equal(run(t, { 'a.ts': 'f(FULL_TURN);' }, 'a.ts').status, 0));

test("the command says which path it can't use", (t) => {
  const { status, stdout } = run(t, { 'a.css': '' }, 'a.css', 'none.ts');
  assert.deepEqual([status, stdout], [1, 'Not a folder, or a .ts, .tsx or .html file: a.css, none.ts\n']);
});

test("a file that can't be read doesn't keep --fix from the next", (t) => {
  const { status, stdout, now } = run(
    t,
    { 'a.ts': 'const = 1;', 'b.ts': "import './c.ts';\nf(x as Radians);\n" },
    '--fix',
    'a.ts',
    'b.ts',
  );
  assert.equal(status, 1);
  assert.ok(stdout.includes("a.ts can't be read: "), stdout);
  assert.ok(now('b.ts').endsWith('f(radians(x));\n'), now('b.ts'));
});

// ---- Biome's rules ----

const BY_BIOME = [
  ['noExcessiveLinesPerFunction', `export const a = 1;\nexport function f() {\n${'  a();\n'.repeat(61)}}\n`],
  ['noNestedTernary', 'export const f = (a: number) =>\n  a < 0 ? -1 : a > 0 ? 1 : 0;\n'],
  ['noNegationElse', 'export const f = (a: number) =>\n  a !== 0 ? 1 : 2;\n'],
  ['noParameterAssign', 'export function f(a: number) {\n  a = 2;\n  return a;\n}\n'],
  ['noUnusedFunctionParameters', 'export function f(\n  a: number) {}\n'],
  ['noUnusedImports', "f();\nimport { a } from './b.ts';\n"],
  ['noUnusedVariables', 'export function f() {\n  const a = 1;\n}\n'],
  [
    'useMaxParams',
    'export const a = 1;\nexport function f(_a = 1, _b = 1, _c = 1, _d = 1, _e = 1, _f = 1, _g = 1) {}\n',
  ],
];
for (const [rule, source] of BY_BIOME)
  test(`the command reports ${rule}, with its line`, (t) => {
    const { status, stdout } = run(t, { 'in/a.ts': source }, 'in');
    assert.equal(status, 1);
    assert.match(stdout, new RegExp(`^in/a\\.ts:2:\\d+ ${rule}: `));
  });

test("the command fails on a .js file that can't be read", (t) => {
  const { status, stdout } = run(t, { 'in/a.js': 'f(;' }, 'in');
  assert.equal(status, 1);
  assert.ok(stdout.startsWith('in/a.js:1:3 parse: '), stdout);
});

test('biome-ignore allows what Biome finds', (t) => {
  const source = 'export function f(a: number) {\n  // biome-ignore lint: wanted\n  a = 2;\n  return a;\n}\n';
  assert.equal(run(t, { 'a.ts': source }, 'a.ts').status, 0);
});

test("what Biome finds doesn't keep --fix from rewriting", (t) => {
  const { status, now } = run(t, { 'a.ts': "import { a } from './b.ts';\nf(x as Radians);\n" }, '--fix', 'a.ts');
  assert.equal(status, 1);
  assert.ok(now('a.ts').endsWith('f(radians(x));\n'), now('a.ts'));
});
