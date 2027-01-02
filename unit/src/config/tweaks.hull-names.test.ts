// Ships saved before the hulls were named after their shape (format 59, src/config/migrations.ts) keep their look.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isHullType } from '../../../src/config/hull-names.ts';
import { migrateTweaks } from '../../../src/config/migrations.ts';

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
/** The hull of a ship that wore this one in format 59. */
const hullSince59 = (type: string) =>
  migrateTweaks({ 'config/ships/mine.json': { model: { type } } }, 59).files['config/ships/mine.json'];

for (const [before, now] of Object.entries(RENAMED_HULLS)) {
  test(`a ship with the hull ${before} of format 59 has the hull ${now}`, () => {
    assert.ok(isHullType(now));
    assert.deepEqual(hullSince59(before), { model: { type: now } });
  });
}

test('a ship of format 59 keeps a hull that was not renamed', () => {
  assert.deepEqual(hullSince59('saucer'), { model: { type: 'saucer' } });
});

test('a ship of format 59 keeps the name of a hull that the game never had', () => {
  assert.deepEqual(hullSince59('constructor'), { model: { type: 'constructor' } });
});
