// Tweaks to the lists whose entries have a name (src/config/list-tweaks.ts), on random lists.
import '../../support/chance.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fc from 'fast-check';
import { check } from '../../support/property.ts';
import { applyTweak, tweakFor } from '../../../src/config/tweaks.ts';

const SHIP_LIST = 'config/ships/index.json',
  GAUNTLET = 'config/gauntlet.json';

/** Names that the game gives, which are never numbers, and some that only a player would. */
const GAMES = 'abcdef',
  NUMBERS = '12';

test('ship list: with its saved tweak it is the list as edited, and ships the game gets later are in it', () => {
  const list = (ids: string) => fc.uniqueArray(fc.constantFrom(...ids), { maxLength: 8 });
  return check(
    fc.tuple(list(GAMES), list(GAMES + NUMBERS), list(GAMES)),
    ([shipped, edited, later]) => {
      const tweak = tweakFor(SHIP_LIST, { ships: shipped }, { ships: edited });
      if (!tweak) return assert.deepEqual(edited, shipped);
      assert.deepEqual(applyTweak(SHIP_LIST, { ships: shipped }, tweak), { ships: edited });
      const { ships } = applyTweak(SHIP_LIST, { ships: later }, tweak) as { ships: string[] };
      for (const id of later) assert.equal(ships.includes(id), edited.includes(id) || !shipped.includes(id), id);
    },
    { runs: 1000 },
  );
});

test('a list of things with fields: with its saved tweak it is the list as edited, and only a change needs a tweak', () => {
  const upgrade = (ids: string) =>
    fc.record(
      { id: fc.constantFrom(...ids), limit: fc.nat(2), name: fc.constantFrom('x', 'y') },
      { requiredKeys: ['id'], noNullPrototype: true },
    );
  const list = (ids: string) => fc.uniqueArray(upgrade(ids), { maxLength: 5, selector: ({ id }) => id });
  return check(
    fc.tuple(list(GAMES), list(GAMES + NUMBERS)),
    ([shipped, edited]) => {
      const tweak = tweakFor(GAUNTLET, { upgrades: shipped }, { upgrades: edited });
      if (!tweak) return assert.deepEqual(edited, shipped);
      assert.notDeepEqual(edited, shipped, 'a tweak that changes nothing');
      assert.deepEqual(applyTweak(GAUNTLET, { upgrades: shipped }, tweak).upgrades, edited);
    },
    { runs: 1000 },
  );
});
