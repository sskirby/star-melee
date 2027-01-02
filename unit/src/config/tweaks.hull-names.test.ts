// Ships saved before the hulls were named after their shape (format 59, src/config/migrations.ts) keep their look.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../../support/no-network.ts';
import { isHullType } from '../../../src/config/hull-names.ts';
import { migrateTweaks } from '../../../src/config/migrations.ts';
import type { Json } from '../../../src/config/types.ts';

/** The names of hulls that came from other universes, in format 59, and what they are called since. */
const RENAMED_HULLS = {
  thargoid: 'petals',
  protoss: 'crest',
  heighliner: 'cylinder',
  covenant: 'lantern',
  asgard: 'hammerhead',
  reaver: 'hulk',
  culture: 'pebble',
  andromeda: 'rings',
  valkyrie: 'swingwing',
  improbable: 'egg',
  lightjet: 'neon',
};
/** The `model.type`, by now, of a ship that had this one in format 59. */
const hullNow = (type: Json) =>
  migrateTweaks({ 'config/ships/mine.json': { model: { type } } }, 59).files['config/ships/mine.json']?.model.type;

for (const [before, now] of Object.entries(RENAMED_HULLS)) {
  test(`the hull ${before} of format 59 is the hull ${now}`, () => assert.equal(hullNow(before), now));
  test(`the game has the hull ${now}`, () => assert.ok(isHullType(now)));
}

test('a hull that was not renamed stays', () => assert.equal(hullNow('saucer'), 'saucer'));

test('a hull that the game never had stays', () => assert.equal(hullNow('constructor'), 'constructor'));

test('a hull that is no text at all stays, and takes no other tweaks with it', () =>
  assert.deepEqual(hullNow({ toString: 1 }), { toString: 1 }));
