// The pieces of music on the sound board and where each is played (src/pages/tools/when-music-plays.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../../../support/chance.ts';
import '../../../support/no-network.ts';
import { musicPieces } from '../../../../src/pages/tools/when-music-plays.ts';
import type { MusicSettings } from '../../../../src/config/sound-recipe.ts';

const OWN = 'https://example.com/own.mp3';

/** What the sound board says of each piece, with these tweaks. */
const told = (tweaks: Partial<MusicSettings> = {}) =>
  musicPieces({ volume: 1, menu: 'anthem', map: 'voyage', fight: 'stations', ...tweaks }).map(
    ({ title, when }) => `${title}: ${when}`,
  );

test('each piece of the game says where it is played', () => {
  assert.deepEqual(told(), [
    'Anthem: On the menu.',
    "Long voyage: On a campaign's map, and between the fights of a gauntlet.",
    'Battle stations: In a fight.', // lint-ok retired-word: the name of the piece
  ]);
});

test('a piece that is played in two places says both', () => {
  assert.equal(told({ fight: 'anthem' })[0], 'Anthem: On the menu. In a fight.');
});

test('a piece that no place has any more is still there, and says so', () => {
  assert.equal(told({ menu: false })[0], 'Anthem: Nothing plays it at the moment.');
});

test("a player's own piece comes after the game's", () => {
  assert.deepEqual(told({ menu: OWN }).slice(3), ['own.mp3: On the menu.']);
});

test("a player's own piece for two places is there once", () => {
  assert.deepEqual(told({ menu: OWN, fight: OWN }).slice(3), ['own.mp3: On the menu. In a fight.']);
});

for (const [what, name, title] of [
  ['an address with a key after it', 'https://example.com/mine/song.mp3?key=a/b', 'song.mp3'],
  ['an address that ends in a slash', 'https://example.com/song/', 'song'],
  ['a misspelt name', 'anthm', 'anthm'],
])
  test(`${what} is called ${title}`, () => {
    assert.deepEqual(told({ menu: name }).slice(3), [`${title}: On the menu.`]);
  });
