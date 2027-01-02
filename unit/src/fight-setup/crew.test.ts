// The crew of a ship that is changed between two fights (src/fight-setup/crew.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crewAfterRefit } from '../../../src/fight-setup/crew.ts';

test('new bunks come with crew in them, also on a ship that has lost some', () => {
  assert.equal(crewAfterRefit(5, { before: 10, bunks: 13 }), 8);
});

test('who has no bunk any more leaves', () => {
  assert.equal(crewAfterRefit(10, { before: 10, bunks: 7 }), 7);
});

test('a ship that has lost some keeps the rest as long as they have bunks', () => {
  assert.equal(crewAfterRefit(5, { before: 10, bunks: 7 }), 5);
});

test('a ship that holds more than its bunks keeps them up to that', () => {
  assert.equal(crewAfterRefit(30, { before: 20, bunks: 17, most: 26 }), 26);
});

test('the last one aboard never leaves', () => {
  assert.equal(crewAfterRefit(1, { before: 1, bunks: 0 }), 1);
});
