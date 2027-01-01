// Adding a friend's tweaks to one's own (src/config/add-tweaks.ts).
import '../../support/no-network.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { addTweaks, type Side } from '../../../src/config/add-tweaks.ts';
import { SHIP_LIST } from '../../../src/config/tweaks.ts';
import type { Json, TweakFiles } from '../../../src/config/types.ts';

const GAME = 'config/game.json',
  TALON = 'config/ships/talon_interceptor.json',
  MY_SHIP = 'config/ships/my_ship.json';

/** The game's files: all but the ship that a player made. */
const SHIPPED: TweakFiles = {
  [GAME]: { physics: { gravity: 1, drag: 0 }, list: [], seed: 1 },
  [TALON]: { crew: 12, mass: 1, radius: 8, signature: {}, primary: { type: 'projectile' }, sounds: {} },
};
const add = (mine: TweakFiles, theirs: TweakFiles, winner: Side = 'mine') =>
  addTweaks(mine, theirs, { winner, shippedFile: (path) => SHIPPED[path] ?? null });
/** The ship list's tweak once this one is added to mine. */
const addLists = (mine: Json, theirs: Json, winner?: Side) => {
  const { files, clashes } = add({ [SHIP_LIST]: { ships: mine } }, { [SHIP_LIST]: { ships: theirs } }, winner);
  return { ships: files[SHIP_LIST].ships, clashes };
};

test('files that only one of them changes are all kept', () => {
  const mine = { [GAME]: { physics: { gravity: 5 } } },
    theirs = { [TALON]: { crew: 30 } };
  assert.deepEqual(add(mine, theirs), { files: { ...mine, ...theirs }, clashes: [] });
});

test('fields that only one of them changes are all kept, in the same part of the same file too', () => {
  const { files, clashes } = add(
    { [GAME]: { physics: { gravity: 5 } } },
    { [GAME]: { physics: { drag: 1 }, seed: 2 } },
  );
  assert.deepEqual(files, { [GAME]: { physics: { gravity: 5, drag: 1 }, seed: 2 } });
  assert.deepEqual(clashes, []);
});

test('the same change made by both is no clash', () => {
  const same = { [TALON]: { crew: 30, tags: ['a'] }, [MY_SHIP]: { id: 'my_ship' } };
  assert.deepEqual(add(same, structuredClone(same)), { files: same, clashes: [] });
});

test('a field that both changed is a clash, which says where it is and what each made of it', () => {
  const { clashes } = add({ [GAME]: { physics: { gravity: 5 } } }, { [GAME]: { physics: { gravity: 8 } } });
  assert.deepEqual(clashes, [{ path: GAME, field: 'physics.gravity', mine: 5, theirs: 8 }]);
});

test('the winner has its way in a clash, and the rest of both is kept', () => {
  const mine = { [TALON]: { crew: 30, mass: 2 } },
    theirs = { [TALON]: { crew: 31, radius: 9 } };
  assert.deepEqual(add(mine, theirs, 'mine').files, { [TALON]: { crew: 30, mass: 2, radius: 9 } });
  assert.deepEqual(add(mine, theirs, 'theirs').files, { [TALON]: { crew: 31, mass: 2, radius: 9 } });
});

test('a field that one took out and the other changed is a clash', () => {
  const { clashes } = add({ [TALON]: { signature: null } }, { [TALON]: { signature: { name: 'Mine' } } });
  assert.deepEqual(clashes, [{ path: TALON, field: 'signature', mine: null, theirs: { name: 'Mine' } }]);
});

test('two different lists are a clash, and are never mixed', () => {
  const { files, clashes } = add({ [GAME]: { list: [1, 2] } }, { [GAME]: { list: [3] } }, 'theirs');
  assert.equal(clashes.length, 1);
  assert.deepEqual(files, { [GAME]: { list: [3] } });
});

test('an ability that one made another type is only taken whole', () => {
  const mine = { [TALON]: { primary: { damage: 3 } } },
    theirs = { [TALON]: { primary: { type: 'beam', range: 400 } } };
  const { files, clashes } = add(mine, theirs, 'theirs');
  assert.deepEqual(
    clashes.map((clash) => clash.field),
    ['primary'],
  );
  assert.deepEqual(files, theirs);
});

test("two players' own ships with the same id are a clash as a whole, not a mix of both", () => {
  const mine = { [MY_SHIP]: { id: 'my_ship', crew: 10, mass: 1 } },
    theirs = { [MY_SHIP]: { id: 'my_ship', crew: 20 } };
  const { files, clashes } = add(mine, theirs, 'theirs');
  assert.deepEqual(clashes, [{ path: MY_SHIP, field: '', mine: mine[MY_SHIP], theirs: theirs[MY_SHIP] }]);
  assert.deepEqual(files, theirs);
});

test('the ships that either added are on the list, and those that either took off are not', () => {
  const { ships, clashes } = addLists({ added: ['a', 'b'], removed: ['x'] }, { added: ['b', 'c'], removed: ['y'] });
  assert.deepEqual(ships, { added: ['a', 'b', 'c'], removed: ['x', 'y'] });
  assert.deepEqual(clashes, []);
});

const MY_ORDER = { order: ['a', 'b'] },
  THEIR_ORDER = { order: ['b', 'a'] };

test('the list keeps the order that only one of them gave it, whoever wins', () => {
  assert.deepEqual(addLists({ added: ['c'] }, THEIR_ORDER, 'mine').ships, { added: ['c'], ...THEIR_ORDER });
  assert.deepEqual(addLists(MY_ORDER, { added: ['c'] }, 'theirs').ships, { added: ['c'], ...MY_ORDER });
});

test('two different orders of the ship list are a clash, which the winner settles', () => {
  const { ships, clashes } = addLists(MY_ORDER, THEIR_ORDER, 'theirs');
  assert.deepEqual(clashes, [{ path: SHIP_LIST, field: 'order', mine: ['a', 'b'], theirs: ['b', 'a'] }]);
  assert.deepEqual(ships, THEIR_ORDER);
});

test('two lists in the same order are no clash, though one of them has a ship more', () => {
  const { ships, clashes } = addLists(MY_ORDER, { added: ['c'], order: ['a', 'c', 'b'] });
  assert.deepEqual(clashes, []);
  assert.deepEqual(ships, { added: ['c'], ...MY_ORDER });
});

test('a ship list written out by hand is only taken whole', () => {
  const { ships, clashes } = addLists({ added: ['a'] }, ['b'], 'theirs');
  assert.equal(clashes.length, 1);
  assert.deepEqual(ships, ['b']);
});

test('neither of the two sets is changed', () => {
  const mine = { [GAME]: { physics: { gravity: 5 } } },
    theirs = { [GAME]: { physics: { drag: 1 } } };
  add(mine, theirs).files[GAME].physics.gravity = 9;
  assert.deepEqual([mine, theirs], [{ [GAME]: { physics: { gravity: 5 } } }, { [GAME]: { physics: { drag: 1 } } }]);
});

test('two new things of the same name, which the game does not have, are never mixed', () => {
  const mine = { [TALON]: { sounds: { zap: { wave: 'sine' } } } },
    theirs = { [TALON]: { sounds: { zap: { wave: 'sine', gain: 2 } } } };
  const { files, clashes } = add(mine, theirs, 'mine');
  assert.deepEqual(
    clashes.map((clash) => clash.field),
    ['sounds.zap'],
  );
  assert.deepEqual(files, mine);
});

test('the same ship with its fields in another order is no clash', () => {
  const { clashes } = add({ [MY_SHIP]: { crew: 1, mass: 2 } }, { [MY_SHIP]: { mass: 2, crew: 1 } });
  assert.deepEqual(clashes, []);
});
