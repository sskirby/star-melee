// Which names the leaderboard shows (src/leaderboard/rude-names.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { nameToShow } from '../../../src/leaderboard/rude-names.ts';

test('the word list has no lookbehind, which the game could not even start with on an older iPhone', () => {
  assert.ok(
    !/\(\?<[=!]/.test(readFileSync(new URL('../../../src/leaderboard/rude-names.ts', import.meta.url), 'utf8')),
  );
});

for (const name of [
  'Dickens',
  'Essex',
  'grape',
  'Cassandra',
  'Hancock',
  'shiitake',
  'Con',
  'Niger',
  'Poorna',
  'Poornima',
  'MC Rapper',
  'Annal',
  'Pennis',
  'Kikelomo',
  'Penistone',
  'Pornchai',
  'Ewan Kerr',
  'Orbit Chief',
  'Nikki Kelly',
  'Open Issue',
  'Ana L',
  'Ace 5',
  'J. R. R. Tolkien',
  '李雷',
  'Zoë K',
  'Scunthorpe',
  'Snigger',
  'Cockburn',
  'Moby Dick',
  'Pussy Cat',
  'Scunthorpe1',
  'Snigger!',
]) {
  test(`"${name}" has nothing rude in it, and is shown as it is`, () => assert.equal(nameToShow(name), name));
}

for (const name of [
  'FUCK',
  'fuuuck',
  'f.u.c.k',
  'f u c k off',
  'sh1t',
  'fück',
  'KKK',
  'KKKK',
  'assshole',
  'niggger',
  'xXn1ggerXx',
  'cocksucker',
  'Shits',
  'Shitface',
  'rapists',
  'xXcuntXx',
  'fag',
  'retards',
  'pedo',
  'sniggerfuck',
]) {
  test(`"${name}" is refused as rude`, () => assert.equal(nameToShow(name), null));
}

test('a name is shown without what is out of sight in it or breaks its line', () => {
  assert.equal(nameToShow('  a\u202eb\u200b\n c '), 'ab c');
});

for (const [what, nothing] of [
  ['an empty text', ''],
  ['a space', ' '],
  ['a zero-width space', '\u200b'],
  ['a blank filler letter', '\u3164'],
  ['nothing at all', undefined],
  ['a number', 5],
] as const) {
  test(`${what} is no name`, () => assert.equal(nameToShow(nothing), null));
}
