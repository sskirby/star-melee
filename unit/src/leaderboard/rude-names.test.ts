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

test('names are made fit to show, and rude ones are refused', () => {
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
  ])
    assert.equal(nameToShow(name), name);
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
  ])
    assert.equal(nameToShow(name), null, name);
  assert.equal(nameToShow('  a\u202eb\u200b\n c '), 'ab c');
  for (const nothing of ['', ' ', '\u200b', '\u3164', undefined, 5]) assert.equal(nameToShow(nothing), null);
});
