// What is said of the conflicts of an import (src/editor/import-conflicts.ts). Picking sides: config-edits.test.ts.
import '../../support/no-network.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  defaultText,
  differencesIn,
  isCutShort,
  readTheSame,
  versionText,
} from '../../../src/editor/import-conflicts.ts';
import type { Json } from '../../../src/config/types.ts';

/** A conflict over what the game has as `shipped`. */
const conflict = (shipped: Json, mine: Json, theirs: Json) => ({
  path: 'config/game.json',
  field: 'x',
  shipped,
  mine,
  theirs,
});

const LONG = 'a'.repeat(60);

for (const { what, version, text } of [
  { what: 'a number', version: 5, text: '5' },
  { what: 'a field that was taken out', version: null, text: 'removed' },
  { what: 'an object', version: { a: 1 }, text: 'this version' },
  { what: 'a list', version: [1, 2], text: 'a list of 2' },
  { what: 'a long text', version: LONG, text: `"${'a'.repeat(39)}...` },
])
  test(`${what} is told as: ${text}`, () => {
    assert.equal(versionText(conflict(1, version, 0), 'mine'), text);
  });

for (const { what, shipped } of [
  { what: 'nothing in its file, where it may have a value of its own', shipped: null },
  { what: 'an object', shipped: { a: 1 } },
])
  test(`no default is told where the game has ${what}`, () => {
    assert.equal(defaultText(conflict(shipped, 1, 2)), null);
  });

test('the default is told in a few words', () => {
  assert.equal(defaultText(conflict([1, 2, 3], 1, 2)), 'a list of 3');
});

for (const { what, mine, theirs, same } of [
  { what: 'two objects', mine: { a: 1 }, theirs: { a: 2 }, same: true },
  { what: 'two lists of as many', mine: [1, 2], theirs: [2, 1], same: true },
  { what: 'an object and nothing', mine: { a: 1 }, theirs: null, same: false },
])
  test(`${what} ${same ? 'read the same' : 'can be told apart'} in a few words`, () => {
    assert.equal(readTheSame(conflict(null, mine, theirs)), same);
  });

for (const { what, mine, theirs, short } of [
  { what: 'two numbers', mine: 1, theirs: 2, short: false },
  { what: 'a number and nothing', mine: 1, theirs: null, short: false },
  { what: 'an object', mine: { a: 1 }, theirs: null, short: true },
  { what: 'a long text', mine: 'a', theirs: LONG, short: true },
])
  test(`${what} ${short ? 'takes more words to tell in full' : 'is told in full'}`, () => {
    assert.equal(isCutShort(conflict(0, mine, theirs)), short);
  });

test('only the fields that differ are listed, however deep they are', () => {
  const mine = { id: 'mine', crew: 20, energy: { max: 16, regen: 3 } },
    theirs = { id: 'mine', crew: 25, energy: { max: 16, regen: 4 } };
  assert.deepEqual(differencesIn(conflict(null, mine, theirs)), [
    { field: 'crew', mine: '20', theirs: '25' },
    { field: 'energy.regen', mine: '3', theirs: '4' },
  ]);
});

test('a field that one side left alone is listed as the game has it', () => {
  const shipped = { type: 'projectile', damage: 1 };
  assert.deepEqual(differencesIn(conflict(shipped, { type: 'beam' }, { damage: 2 })), [
    { field: 'type', mine: '"beam"', theirs: '"projectile"' },
    { field: 'damage', mine: '1', theirs: '2' },
  ]);
});

test('a field that one side does not have is listed as not set', () => {
  assert.deepEqual(differencesIn(conflict(null, { a: 1, b: 2 }, { a: 1 })), [
    { field: 'b', mine: '2', theirs: 'not set' },
  ]);
});

test('a version that takes the whole out is listed as not set', () => {
  assert.deepEqual(differencesIn(conflict({ a: 1 }, { a: 2 }, null)), [
    { field: '', mine: '{"a":2}', theirs: 'not set' },
  ]);
});

test('two lists are listed in full', () => {
  assert.deepEqual(differencesIn(conflict([1], [1, 2], [3])), [{ field: '', mine: '[1,2]', theirs: '[3]' }]);
});
