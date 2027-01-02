// Where the linter finds words that have given way to another (tools/lint/retired-words.ts), and where it leaves them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lint } from '../../../tools/lint/lint.ts';

/** What is said of the retired words in a file, by default one of the simulation. */
const said = (source: string, file = 'src/sim/x.ts') => lint(file, source, new Map()).map((f) => f.message);

const ASTEROID = 'write asteroid, not rock (.claude/rules/words.md)';
const FIGHT = 'write fight, not battle (.claude/rules/words.md)';

for (const source of [
  'const rock = f();',
  'const nextRock = f();',
  'const ROCK_SPEED = 2;',
  'const [rock] = f();',
  'const { one: rock } = f();',
  'function breakRocks() {}',
  'const f = (rocks: number[]) => g();',
  'function f({ one: rock }: Thing) {}',
  'function f(rock = 1) {}',
  'interface Rock {}',
  'type Rocks = number[];',
  'class Claw { dropRock() {} }',
  '// Each rock drifts.',
  '/** Rocks drift. */',
  "f('hit by a rock');",
  'f(`${n} rocks left`);',
  'f(`${n} rocks`);',
  'f(`rock ${id} left`);',
  'f(`${n} rock${s} left`);',
  'f(`one\\nrock left`);',
  'try { f(); } catch (rock) {}',
  "import { a as rock } from './a.ts';",
  'class Claw { #dropRock() {} }',
])
  test(`the linter finds the retired word in ${source}`, () => assert.deepEqual(said(source), [ASTEROID]));

for (const source of [
  'f(p.piercesRocks);',
  'const { rocks } = w.spec;',
  'interface Spec { rocks: number }',
  'const rocket = f();',
  "f('rock');",
  '// What `rocks` says.',
  '// The Rock drill goes through.',
  '// The Rock eater grows.',
  '// A Ravager Hulk fires.',
  '// A Fold Navigator fires.',
  "import { rock } from './a.ts';",
])
  test(`the linter leaves ${source}`, () => assert.deepEqual(said(source), []));

for (const [source, message] of [
  ['const foe = f();', 'write enemy, not foe (.claude/rules/words.md)'],
  ['const hulk = f();', 'write wreck, not hulk (.claude/rules/words.md)'],
])
  test(`the linter says what to write instead in ${source}`, () => assert.deepEqual(said(source), [message]));

for (const [source, file, message] of [
  ['const foldSpot = f();', 'src/ai/x.ts', 'write teleport, not fold (.claude/rules/words.md)'],
  ['// The guest is absent.', 'src/online/x.ts', 'write lost, not absent (.claude/rules/words.md)'],
  ['// An effector turns it.', 'src/render/x.ts', 'write subverter, not effector (.claude/rules/words.md)'],
  ['class KlawChain {}', 'src/render/x.ts', 'write claw, not klaw (.claude/rules/words.md)'],
  ['const heldPhaser = f();', 'unit/src/render/x.ts', 'write sheathed, not phaser (.claude/rules/words.md)'],
  ['const improbabilityAt = f();', 'src/sim/x.ts', 'write gamble, not improbability (.claude/rules/words.md)'],
  ['// The petunias come next.', 'src/sim/x.ts', 'write vanish, not petunia (.claude/rules/words.md)'],
  ['function dropWhale() {}', 'src/sim/x.ts', 'write asteroid, not whale (.claude/rules/words.md)'],
  ['const tea = f();', 'src/render/x.ts', 'write refill, not tea (.claude/rules/words.md)'],
  ['// A psionic storm.', 'e2e/render/x.ts', 'write psychic, not psionic (.claude/rules/words.md)'],
  ['function partedNote() {}', 'src/ui/kit/x.ts', 'write stranded, not parted (.claude/rules/words.md)'],
])
  test(`the linter says what to write instead in ${source}, in ${file}`, () =>
    assert.deepEqual(said(source, file), [message]));

test('what players read elsewhere may say fold, for flavour', () =>
  assert.deepEqual(said("f('Folds behind the enemy');", 'src/ui/x.ts'), []));

for (const source of ['/* One\n two\n rocks */', 'f(`${n} of\n ${many}\n rocks`);'])
  test(`a word on a later line is found there: ${source}`, () =>
    assert.equal(lint('src/sim/x.ts', source, new Map())[0].line, 3));

for (const source of [
  'const rock = f(); // lint-ok retired-word: as it was saved',
  '// lint-ok retired-word: as it was saved\nconst rock = f();',
  '// lint-ok retired-word: what was a rock then\n/** The rock of old. */\nconst x = f();',
])
  test(`a retired word may stay for a reason: ${source}`, () => assert.deepEqual(said(source), []));

test('a single word between tags counts, as somebody reads it', () =>
  assert.deepEqual(said('const x = <b>Battle</b>;', 'src/x.tsx'), [FIGHT]));

test('a word is only retired in its own part of the code', () =>
  assert.deepEqual(said('const rock = f();', 'src/render/x.ts'), []));

test('a fight is no battle anywhere, also in what players read', () =>
  assert.deepEqual(said('const x = <p>The last battle</p>;', 'src/campaign/ui/x.tsx'), [FIGHT]));

test('a battleship is no battle', () => assert.deepEqual(said('const battleship = f();', 'src/x.ts'), []));

test('a file about older releases may use their words', () =>
  assert.deepEqual(said('// 2: team battles', 'src/online/protocol.ts'), []));
