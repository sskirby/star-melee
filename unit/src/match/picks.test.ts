// What a duel list shows, and how the keys move through it (src/match/picks.ts).
import test from 'node:test';
import assert from 'node:assert/strict';
import { listShips, stepPick } from '../../../src/match/picks.ts';
import { SHIP_SORTS } from '../../../src/melee/ship-sort.ts';
import type { ShipConfig } from '../../../src/config/types.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { readJson } from '../../support/helpers.ts';
import { RANDOM_SHIP } from '../../../src/config/reserved-ids.ts';

const ship = (id: string, name: string, role: string, score: number, special = 'Cloak') =>
  ({ id, name, role, score, primary: { name: 'Beam Lance' }, secondary: { name: special } }) as ShipConfig;
const ships = [
  ship('z', 'Zed Kingdom', 'Sniper', 9),
  ship('a', 'Apex', 'Sniper', 21),
  ship('m', 'Dominion', 'Brawler', 21),
  ship('c', 'Neon-Hare', 'Racer', 9.5, 'Wall'),
];
const list = (sort: (typeof SHIP_SORTS)[number], filter = '') => listShips(ships, { sort, filter });

test('a list is sorted by score or name, with Random on top and the config left alone', () => {
  const before = ships.slice();
  assert.deepEqual(list('score'), [RANDOM_SHIP, 'z', 'c', 'a', 'm']);
  assert.deepEqual(list('name'), [RANDOM_SHIP, 'a', 'm', 'c', 'z']);
  assert.deepEqual(ships, before);
});

for (const [name, filter, found] of [
  ['finds a ship by the start of a word of its name, not by the middle of one', 'dom', ['m']], // not the king*dom*, nor ran*dom*
  ['finds a ship by its role, however it is typed', ' SNIP ', ['z', 'a']],
  ['of several words finds only the ships that have them all', 'sniper ap', ['a']],
  ['finds the second half of a hyphened name', 'hare', ['c']],
  ['finds a hyphened name typed with its hyphen', 'neon-h', ['c']],
  ['finds ships by the name of an ability', 'cloak', ['z', 'a', 'm']],
  ['can find Random', 'rand', [RANDOM_SHIP]],
  ['that nothing fits leaves the list empty', 'nothing like it', []],
  ['puts Random after the ships, so that Enter picks the first of them', 'r', ['c', RANDOM_SHIP]],
] as const) {
  test(`a filter ${name}`, () => assert.deepEqual(list('score', filter), found));
}

test('a filter without any words is no filter', () => {
  for (const none of ['  ', '-', '★']) assert.deepEqual(list('score', none), list('score'), none);
});

test("a filter finds a mod's ships with accented letters, or with an ability without a name", () => {
  const modded = [
    ship('e', 'E\u0301toile', 'Star', 5),
    ship('i', 'İstanbul', 'City', 6),
    { ...ship('n', 'Nameless', 'Odd', 7), secondary: { type: 'blink' } } as ShipConfig,
  ];
  for (const [typed, id] of [
    ['étoile', 'e'],
    ['etoile', 'e'],
    ['istanbul', 'i'],
    ['blink', 'n'],
  ])
    assert.deepEqual(listShips(modded, { sort: 'score', filter: typed }), [id], typed);
});

const ids = ['a', 'b', 'c'];

test('the keys go round the list', () => {
  assert.equal(stepPick(ids, 'a', 1), 'b');
  assert.equal(stepPick(ids, 'c', 1), 'a');
  assert.equal(stepPick(ids, 'a', -1), 'c');
});

test('from a pick that the list does not show, the keys go to its first or last', () => {
  assert.equal(stepPick(ids, 'x', 1), 'a');
  assert.equal(stepPick(ids, 'x', -1), 'c');
});

test('with an empty list the keys leave the pick alone', () => {
  assert.equal(stepPick([], 'x', 1), 'x');
});

test('however it is sorted, a list has every ship of the game once', () => {
  const { ships: all } = loadConfig(readJson);
  for (const sort of SHIP_SORTS)
    assert.deepEqual(listShips(all, { sort, filter: '' }).sort(), [RANDOM_SHIP, ...all.map((s) => s.id)].sort(), sort);
});
