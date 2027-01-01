import { test } from 'node:test';
import assert from 'node:assert/strict';
import { jsonPathAt } from '../../../src/editor/jsonpath.ts';

/** The path at the first `|` in `marked`, with the `|` taken out. */
const at = (marked: string) => jsonPathAt(marked.replace('|', ''), marked.indexOf('|'));

const DOC =
  '{\n  "crew": 12,\n  "primary": {\n    "type": "projectile",\n    "homing": { "turnRate": 90 },\n    "sides": [90, -90]\n  }\n}';
/** `DOC` with the cursor `after` characters into `needle`. */
const mark = (needle: string, after = 0) => {
  const i = DOC.indexOf(needle) + after;
  return DOC.slice(0, i) + '|' + DOC.slice(i);
};

for (const [what, marked, path] of [
  ['inside a key', mark('"crew"', 2), ['crew']],
  ['inside a value', mark('12', 1), ['crew']],
  ['in a nested value', mark('projectile'), ['primary', 'type']],
  ['on a key two levels down', mark('turnRate'), ['primary', 'homing', 'turnRate']],
  ['on an item of a list', mark('-90'), ['primary', 'sides', 1]],
  ['between fields', '{ "a": 1, | }', []],
  ['after escaped quotes', '{ "a": { "b": "x\\"y|" } }', ['a', 'b']],
  ['in text that is half-typed', '{ "a": [ { "k": |', ['a', 0, 'k']],
] as const)
  test(`jsonPathAt finds the path ${what}`, () => assert.deepEqual(at(marked), path));

test('jsonPathAt reads the escapes in a key', () => {
  assert.deepEqual(at(String.raw`{ "a\nb": |1 }`), ['a\nb']);
  assert.deepEqual(at(String.raw`{ "\u0063rew": |1 }`), ['crew']);
  assert.deepEqual(at(String.raw`{ "a\"\\\/": { "\t": |1 } }`), ['a"\\/', '\t']);
  assert.deepEqual(at(String.raw`{ "\u00": { "crew": |1 } }`), [String.raw`\u00`, 'crew']); // half-typed: as it stands
});

test('jsonPathAt: a missing closing quote does not upset the lines below', () => {
  const below = (first: string) =>
    ['"crew": |12', '"cr|ew": 12', '"crew": 12,\n  "mass": |5'].map((rest) => at(`{\n  ${first}\n  ${rest}\n}`));
  const right = [['crew'], ['crew'], ['mass']];
  assert.deepEqual(below('"name": "Marlin,'), right);
  assert.deepEqual(below('"name": "Marlin\\'), right); // a backslash last on its line
  assert.deepEqual(below('"name": Marlin",'), right);
  assert.deepEqual(at('{ "name": "Mar|lin,\n  "crew": 12 }'), ['name']);
});
