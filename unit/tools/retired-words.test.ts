// Where the linter finds words that have given way to another (tools/retired-words.ts), and where it leaves them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lint } from '../../tools/lint.ts';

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
])
  test(`the linter leaves ${source}`, () => assert.deepEqual(said(source), []));

test('a word is only retired in its own part of the code', () =>
  assert.deepEqual(said('const rock = f();', 'src/render/x.ts'), []));

test('a fight is no battle anywhere, also in what players read', () =>
  assert.deepEqual(said('const x = <p>The last battle</p>;', 'src/campaign/ui/x.tsx'), [FIGHT]));

test('a battleship is no battle', () => assert.deepEqual(said('const battleship = f();', 'src/x.ts'), []));

test('a file about older releases may use their words', () =>
  assert.deepEqual(said('// 2: team battles', 'src/online/protocol.ts'), []));
