// The functions that the cold reader gets to see, and which of them are known again (tools/patrols/functions.ts).
import '../../support/no-network.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { namesIn } from '../../../tools/patrols/functions.ts';

const FILE = 'src/sim/x.ts';
const functionsIn = (source: string) => namesIn({ file: FILE, source }).functions;
const NAMED: Record<string, [source: string, name: string]> = {
  'a function': ['export function fly() {}', 'fly'],
  'an arrow function': ['const fly = () => 1;', 'fly'],
  'a method': ['class Ship { fly() {} }', 'Ship.fly'],
  'a getter': ['class Ship { get speed() { return 1; } }', 'Ship.speed'],
  'a field that holds a function': ['class Ship { fly = () => 1; }', 'Ship.fly'],
  'a constructor': ['class Ship { constructor() {} }', 'Ship.constructor'],
  'a method of an object': ['const ship = { fly() {} };', 'fly'],
  'a function in a table': ['const ship = { fly: () => 1 };', 'fly'],
  'a method with a private name': ['class Ship { #fly() {} }', 'Ship.fly'],
};
for (const [what, [source, name]] of Object.entries(NAMED))
  test(`${what} is read`, () =>
    assert.deepEqual(
      functionsIn(source).map((f) => f.name),
      [name],
    ));

test('a function inside another is read with that one', () =>
  assert.deepEqual(
    functionsIn('function fly() { const steer = () => 1; return steer(); }').map((f) => f.name),
    ['fly'],
  ));

test('the types and constants of a file are named too', () =>
  assert.deepEqual(namesIn({ file: FILE, source: 'type A = 1;\ninterface B {}\nexport const C = 1;' }).others, [
    'type A',
    'type B',
    'const C',
  ]));

test('the reader sees code without our comments', () =>
  assert.equal(
    functionsIn('/** Flies. */\nfunction fly() {\n  // Fast.\n  go();\n}')[0].code,
    'function fly() {\n  go();\n}',
  ));

test('a function is listed with what it calls', () =>
  assert.deepEqual(functionsIn('function fly() { go(); ship.turn(); }')[0].calls, ['go', 'turn']));

test('a function has the line on which it starts', () =>
  assert.equal(functionsIn('const a = 1;\n\nfunction fly() {}')[0].line, 3));

const only = (source: string) => functionsIn(source)[0];
const BEFORE = "function fly(a: number) { return go(a, ' '); }";

const SAME_HASH: Record<string, string> = {
  'got a comment': "function fly(a: number) { /* Goes. */ return go(a, ' '); }",
  'was laid out in another way': "function fly(\n  a: number,\n) {\n  return go(\n    a,\n    ' ',\n  );\n}",
  'got another name': "function soar(a: number) { return go(a, ' '); }",
};
for (const [what, after] of Object.entries(SAME_HASH))
  test(`a function that only ${what} is known by its hash`, () => assert.equal(only(after).hash, only(BEFORE).hash));

const SAME_SHAPE: Record<string, [before: string, after: string]> = {
  'a function that it calls': ['const a = (b: B) => go(b);', 'const a = (b: B) => depart(b);'],
  'a component': ['const a = () => <Go />;', 'const a = () => <Depart />;'],
  'a private method': ['class A { b() { this.#go(); } }', 'class A { b() { this.#depart(); } }'],
  'a variable that gives a field its value': ['const a = () => ({ go });', 'const a = () => ({ go: depart });'],
  'a field that is taken out': ['const a = ({ go = 1 }) => go;', 'const a = ({ depart: go = 1 }) => go;'],
};
for (const [what, [before, after]] of Object.entries(SAME_SHAPE))
  test(`a function in which ${what} was renamed is known by its shape`, () => {
    const [old, now] = [before, after].map((source) => namesIn({ file: 'src/sim/x.tsx', source }).functions[0]);
    assert.notEqual(now.hash, old.hash);
    assert.equal(now.shape, old.shape);
  });

const hashOfTag = (source: string): string => namesIn({ file: 'src/sim/x.tsx', source }).functions[0].hash;

test('the text of a tag may be laid out in another way', () =>
  assert.equal(
    hashOfTag('const a = () => <b>\n  Play\n  again\n</b>;'),
    hashOfTag('const a = () => <b>Play again</b>;'),
  ));

test('a tag with another space in its text is not the same any more', () =>
  assert.notEqual(hashOfTag('const a = () => <b>Playagain</b>;'), hashOfTag('const a = () => <b>Play again</b>;')));

const hashOfMethod = (source: string): string => namesIn({ file: 'src/sim/x.ts', source }).functions[0].hash;

test('a method that has become static is not the same any more', () =>
  assert.notEqual(hashOfMethod('class A { static go() {} }'), hashOfMethod('class A { go() {} }')));

test('a pattern with another space is not the same any more', () =>
  assert.notEqual(hashOfMethod('const a = () => / ,/;'), hashOfMethod('const a = () => /,/;')));

const CHANGED: Record<string, string> = {
  'does something else': "function fly(a: number) { return go(a + 1, ' '); }",
  'has another space in a text': "function fly(a: number) { return go(a, '  '); }",
  'has become async': "async function fly(a: number) { return go(a, ' '); }",
};
for (const [what, after] of Object.entries(CHANGED))
  test(`a function that ${what} is not the same any more`, () =>
    assert.notEqual(only(after).shape, only(BEFORE).shape));
