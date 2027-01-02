// Adding a friend's tweaks to one's own (src/config/add-tweaks.ts).
import '../../support/no-network.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { addTweaks, type Side } from '../../../src/config/add-tweaks.ts';
import { cpuTime } from '../../support/helpers.ts';
import { SHIP_LIST } from '../../../src/config/tweaks.ts';
import type { Json, TweakFiles } from '../../../src/config/types.ts';

const GAME = 'config/game.json',
  GAUNTLET = 'config/gauntlet.json',
  TALON = 'config/ships/talon_interceptor.json',
  MY_SHIP = 'config/ships/my_ship.json';

/** The game's files: all but the ship that a player made. */
const SHIPPED: TweakFiles = {
  [GAME]: { physics: { gravity: 1, drag: 0 }, list: [], seed: 1 },
  [GAUNTLET]: { upgrades: [{ id: 'reactor', limit: 3, icon: 'bolt' }] },
  [SHIP_LIST]: { ships: ['x', 'y'] },
  [TALON]: { crew: 12, mass: 1, radius: 8, signature: {}, primary: { type: 'projectile' }, sounds: {} },
};
const add = (mine: TweakFiles, theirs: TweakFiles, winner: Side = 'mine') =>
  addTweaks(mine, theirs, { sideIn: () => winner, shippedFile: (path) => SHIPPED[path] ?? null });
/** The ship list's tweak once this one is added to mine. */
const addLists = (mine: Json, theirs: Json, winner?: Side) => {
  const { files, conflicts } = add({ [SHIP_LIST]: { ships: mine } }, { [SHIP_LIST]: { ships: theirs } }, winner);
  return { ships: files[SHIP_LIST].ships, conflicts };
};

test('files that only one of them changes are all kept', () => {
  const mine = { [GAME]: { physics: { gravity: 5 } } },
    theirs = { [TALON]: { crew: 30 } };
  assert.deepEqual(add(mine, theirs), { files: { ...mine, ...theirs }, conflicts: [] });
});

test('fields that only one of them changes are all kept, in the same part of the same file too', () => {
  const { files, conflicts } = add(
    { [GAME]: { physics: { gravity: 5 } } },
    { [GAME]: { physics: { drag: 1 }, seed: 2 } },
  );
  assert.deepEqual(files, { [GAME]: { physics: { gravity: 5, drag: 1 }, seed: 2 } });
  assert.deepEqual(conflicts, []);
});

test('the same change made by both is no conflict', () => {
  const same = { [TALON]: { crew: 30, tags: ['a'] }, [MY_SHIP]: { id: 'my_ship' } };
  assert.deepEqual(add(same, structuredClone(same)), { files: same, conflicts: [] });
});

test('the same change is no conflict where one of them also says what the game has anyway', () => {
  const mine = { [TALON]: { primary: { type: 'projectile', damage: 3 } } },
    theirs = { [TALON]: { primary: { damage: 3 } } };
  assert.deepEqual(add(mine, theirs).conflicts, []);
});

test('a field that both changed is a conflict, which says where it is and what each made of it', () => {
  const { conflicts } = add({ [GAME]: { physics: { gravity: 5 } } }, { [GAME]: { physics: { gravity: 8 } } });
  assert.deepEqual(conflicts, [{ path: GAME, field: 'physics.gravity', shipped: 1, mine: 5, theirs: 8 }]);
});

test('the winner has its way in a conflict, and the rest of both is kept', () => {
  const mine = { [TALON]: { crew: 30, mass: 2 } },
    theirs = { [TALON]: { crew: 31, radius: 9 } };
  assert.deepEqual(add(mine, theirs, 'mine').files, { [TALON]: { crew: 30, mass: 2, radius: 9 } });
  assert.deepEqual(add(mine, theirs, 'theirs').files, { [TALON]: { crew: 31, mass: 2, radius: 9 } });
});

test('each conflict can go to another side', () => {
  const mine = { [TALON]: { crew: 30, mass: 2 } },
    theirs = { [TALON]: { crew: 31, mass: 3 } };
  const { files } = addTweaks(mine, theirs, {
    sideIn: ({ field }) => (field === 'crew' ? 'theirs' : 'mine'),
    shippedFile: (path) => SHIPPED[path],
  });
  assert.deepEqual(files, { [TALON]: { crew: 31, mass: 2 } });
});

test('a field that one took out and the other changed is a conflict', () => {
  const { conflicts } = add({ [TALON]: { signature: null } }, { [TALON]: { signature: { name: 'Mine' } } });
  assert.deepEqual(conflicts, [{ path: TALON, field: 'signature', shipped: {}, mine: null, theirs: { name: 'Mine' } }]);
});

test('a field that one changed and the other took out is a conflict', () => {
  const { conflicts } = add({ [TALON]: { primary: { damage: 3 } } }, { [TALON]: { primary: null } });
  assert.deepEqual(
    conflicts.map(({ field, theirs }) => [field, theirs]),
    [['primary', null]],
  );
});

test('a field that both took out is no conflict', () => {
  assert.deepEqual(add({ [TALON]: { crew: null } }, { [TALON]: { crew: null } }).conflicts, []);
});

test('two different lists are a conflict, and are never mixed', () => {
  const { files, conflicts } = add({ [GAME]: { list: [1, 2] } }, { [GAME]: { list: [3] } }, 'theirs');
  assert.equal(conflicts.length, 1);
  assert.deepEqual(files, { [GAME]: { list: [3] } });
});

test('an ability that one made another type is only taken whole', () => {
  const mine = { [TALON]: { primary: { damage: 3 } } },
    theirs = { [TALON]: { primary: { type: 'beam', range: 400 } } };
  const { files, conflicts } = add(mine, theirs, 'theirs');
  assert.deepEqual(
    conflicts.map((conflict) => conflict.field),
    ['primary'],
  );
  assert.deepEqual(files, theirs);
});

test("two players' own ships with the same id are a conflict as a whole, not a mix of both", () => {
  const mine = { [MY_SHIP]: { id: 'my_ship', crew: 10, mass: 1 } },
    theirs = { [MY_SHIP]: { id: 'my_ship', crew: 20 } };
  const { files, conflicts } = add(mine, theirs, 'theirs');
  assert.deepEqual(conflicts, [
    { path: MY_SHIP, field: '', shipped: null, mine: mine[MY_SHIP], theirs: theirs[MY_SHIP] },
  ]);
  assert.deepEqual(files, theirs);
});

/** Entries of the ship list's tweak that add these ships. */
const ships = (...ids: string[]) => Object.fromEntries(ids.map((id) => [id, id]));

test('the ships that either added are on the list, and those that either took off are not', () => {
  const mine = { entries: { ...ships('a', 'b'), x: null } },
    theirs = { entries: { ...ships('b', 'c'), y: null } };
  const { ships: both, conflicts } = addLists(mine, theirs);
  assert.deepEqual(both, { entries: { ...ships('a', 'b', 'c'), x: null, y: null } });
  assert.deepEqual(conflicts, []);
});

const MY_ORDER = { order: ['a', 'b'] },
  THEIR_ORDER = { order: ['b', 'a'] };

test('the list keeps the order that only one of them gave it, whoever wins', () => {
  const added = { entries: ships('c') };
  assert.deepEqual(addLists(added, THEIR_ORDER, 'mine').ships, { ...added, ...THEIR_ORDER });
  assert.deepEqual(addLists(MY_ORDER, added, 'theirs').ships, { ...added, ...MY_ORDER });
});

test('two different orders of the ship list are a conflict, which the winner settles', () => {
  const { ships: both, conflicts } = addLists(MY_ORDER, THEIR_ORDER, 'theirs');
  assert.deepEqual(conflicts, [
    { path: SHIP_LIST, field: 'ships (order)', shipped: ['x', 'y'], mine: ['a', 'b'], theirs: ['b', 'a'] },
  ]);
  assert.deepEqual(both, THEIR_ORDER);
});

test('two lists in the same order are no conflict, though one of them has a ship more', () => {
  const { ships: both, conflicts } = addLists(MY_ORDER, { entries: ships('c'), order: ['a', 'c', 'b'] });
  assert.deepEqual(conflicts, []);
  assert.deepEqual(both, { entries: ships('c'), ...MY_ORDER });
});

test('a ship list written out by hand is only taken whole', () => {
  const { ships: both, conflicts } = addLists({ entries: ships('a') }, ['b'], 'theirs');
  assert.equal(conflicts.length, 1);
  assert.deepEqual(both, ['b']);
});

test('a ship called "type" is no conflict with the ships of the other', () => {
  const { ships: both, conflicts } = addLists({ entries: ships('type') }, { entries: ships('c') });
  assert.deepEqual(both, { entries: ships('type', 'c') });
  assert.deepEqual(conflicts, []);
});

test('two very long orders are compared in no time', () => {
  const order = Array.from({ length: 60_000 }, (_, i) => `ship${i}`);
  const start = cpuTime();
  addLists({ order }, { order: order.toReversed() });
  const took = cpuTime() - start;
  assert.ok(took < 1000, `${took} ms`);
});

/** Both of these tweaks to the gauntlet's upgrades, by id. */
const addUpgrades = (mine: Json, theirs: Json) =>
  add({ [GAUNTLET]: { upgrades: { entries: mine } } }, { [GAUNTLET]: { upgrades: { entries: theirs } } });

test('what each of them changed in the same upgrade is kept', () => {
  const { files, conflicts } = addUpgrades({ reactor: { limit: 5 } }, { reactor: { icon: 'sun' } });
  assert.deepEqual(files[GAUNTLET].upgrades, { entries: { reactor: { limit: 5, icon: 'sun' } } });
  assert.deepEqual(conflicts, []);
});

test('the same field of an upgrade, changed by both, is a conflict that names the upgrade', () => {
  const { conflicts } = addUpgrades({ reactor: { limit: 5 } }, { reactor: { limit: 6 } });
  assert.deepEqual(conflicts, [{ path: GAUNTLET, field: 'upgrades.reactor.limit', shipped: 3, mine: 5, theirs: 6 }]);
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
  const { files, conflicts } = add(mine, theirs, 'mine');
  assert.deepEqual(
    conflicts.map((conflict) => conflict.field),
    ['sounds.zap'],
  );
  assert.deepEqual(files, mine);
});

test('the same ship with its fields in another order is no conflict', () => {
  const { conflicts } = add({ [MY_SHIP]: { crew: 1, mass: 2 } }, { [MY_SHIP]: { mass: 2, crew: 1 } });
  assert.deepEqual(conflicts, []);
});
