// What the cold reader gets to read (tools/patrols/cold-reader.ts).
import '../../support/no-network.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chooseBatch, namesIn, survey, type Area, type Read } from '../../../tools/patrols/cold-reader.ts';

const FILE = 'src/sim/x.ts';
const functionsIn = (source: string) => namesIn(FILE, source).functions;
/** That all of this code was read. */
const reading = (source: string): Read[] =>
  functionsIn(source).map((f) => ({ name: `src/sim:${f.name}`, hash: f.hash, shape: f.shape, date: '2027-01-01' }));
/** What becomes of the one function of `before` once it was read and its file holds `after`. */
const stateAfter = (before: string, after: string) =>
  survey([{ file: FILE, source: after }], reading(before))[0].functions[0].state;

const NAMED: Record<string, [source: string, name: string]> = {
  'a function': ['export function fly() {}', 'fly'],
  'an arrow function': ['const fly = () => 1;', 'fly'],
  'a method': ['class Ship { fly() {} }', 'Ship.fly'],
  'a getter': ['class Ship { get speed() { return 1; } }', 'Ship.speed'],
  'a field that holds a function': ['class Ship { fly = () => 1; }', 'Ship.fly'],
  'a method of an object': ['const ship = { fly() {} };', 'fly'],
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
  assert.deepEqual(namesIn(FILE, 'type A = 1;\ninterface B {}\nexport const C = 1;').others, [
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

const BEFORE = 'function fly(a: number) { return go(a, 1); }';
const STAYS_READ: Record<string, string> = {
  'got a comment': 'function fly(a: number) { /* Goes. */ return go(a, 1); }',
  'was laid out in another way': 'function fly(\n  a: number,\n) {\n  return go(\n    a,\n    1,\n  );\n}',
  'got another name': 'function soar(a: number) { return go(a, 1); }',
  'calls something by its new name': 'function fly(a: number) { return depart(a, 1); }',
};
for (const [what, after] of Object.entries(STAYS_READ))
  test(`a function that only ${what} isn't read again`, () => assert.equal(stateAfter(BEFORE, after), 'read'));

test('a function that does something else is read again', () =>
  assert.equal(stateAfter(BEFORE, 'function fly(a: number) { return go(a, 2); }'), 'changed'));

test('a function that nobody read is new', () => assert.equal(stateAfter('', BEFORE), 'new'));

/** An area with functions of these sizes. */
const area = (name: string, state: 'new' | 'changed' | 'read', ...sizes: number[]): Area => ({
  name,
  names: [],
  functions: sizes.map((size, i) => ({
    name: `${name} ${i}`,
    file: `${name}/x.ts`,
    line: 1,
    hash: '',
    shape: '',
    code: 'x'.repeat(size),
    calls: [],
    area: name,
    state,
  })),
});
const chosen = (areas: Area[], skip: string[] = []) => chooseBatch(areas, skip, 100).map((f) => f.name);

test('the area with the most to read comes first, for as much as fits', () =>
  assert.deepEqual(chosen([area('src/a', 'new', 90), area('src/b', 'new', 50, 40, 30)]), ['src/b 0', 'src/b 1']));

test('a function too big for one night is read alone', () =>
  assert.deepEqual(chosen([area('src/a', 'new', 150, 10)]), ['src/a 0']));

test('where there is room left, other areas that fit in whole are read too', () =>
  assert.deepEqual(chosen([area('src/a', 'new', 60), area('src/b', 'new', 30, 20), area('src/c', 'new', 40)]), [
    'src/a 0',
    'src/c 0',
  ]));

test('new code comes before changed code', () =>
  assert.deepEqual(chosen([area('src/a', 'changed', 90), area('src/b', 'new', 20)]), ['src/b 0']));

test('the game comes before the tools', () =>
  assert.deepEqual(chosen([area('tools/a', 'new', 90), area('src/b', 'new', 20)]), ['src/b 0']));

test('an area can be left for another night', () =>
  assert.deepEqual(chosen([area('src/a', 'new', 90), area('src/b', 'new', 20)], ['src/a']), ['src/b 0']));

test('there is nothing to read once all was read', () => assert.deepEqual(chosen([area('src/a', 'read', 90)]), []));
