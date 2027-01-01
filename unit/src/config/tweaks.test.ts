// Tweaks on the config files (src/config/tweaks.ts, merge-patch.ts): what one keeps, and what the game reads with it on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diffPatch, mergePatch } from '../../../src/config/merge-patch.ts';
import {
  checkTweakFiles,
  findNull,
  tweakedReadJson,
  countFightFiles,
  applyTweak,
  ownFiles,
  tweakedFields,
  tweakFor,
} from '../../../src/config/tweaks.ts';
import { loadConfig } from '../../../src/config/config.ts';
import type { TweakFiles } from '../../../src/config/types.ts';
import { shipById } from '../../support/helpers.ts';
import { assertFails, SHIP_LIST, fsRead, loadTweaked } from './tweaks.set-up.ts';

test('diffPatch keeps only what changed, and mergePatch turns it back into the edit', () => {
  const base = { a: 1, b: { c: 2, d: 3 }, list: [1, 2], gone: true };
  const edited = { a: 1, b: { c: 5, d: 3 }, list: [1, 2, 3], added: 'x' };
  const patch = diffPatch(base, edited);
  assert.deepEqual(patch, { b: { c: 5 }, list: [1, 2, 3], gone: null, added: 'x' });
  assert.deepEqual(mergePatch(base, patch), edited);
  assert.equal(diffPatch(base, structuredClone(base)), undefined);
});

test('a saved tweak still picks up later changes to the fields it did not touch', () => {
  const patch = diffPatch({ crew: 10, thrust: 200 }, { crew: 30, thrust: 200 });
  assert.deepEqual(mergePatch({ crew: 10, thrust: 250 }, patch), { crew: 30, thrust: 250 });
});

test('a key named __proto__ cannot slip in settings past the checks', () => {
  // (JSON.parse, as for a saved or imported tweak: in an object literal, __proto__ is not a key.)
  const sneaky = JSON.parse(
    '{"crew": 30, "__proto__": {"crewMax": "lots"}, "energy": {"__proto__": {"start": "full"}}}',
  );
  const merged = mergePatch({ crew: 10, energy: { max: 5 } }, sneaky);
  assert.deepEqual([merged.crew, merged.crewMax, merged.energy.start], [30, undefined, undefined]);
  assert.equal(Object.getPrototypeOf(merged), Object.prototype);
  assert.equal(diffPatch({ crew: 10 }, JSON.parse('{"crew": 11, "__proto__": {"crewMax": 5}}')).crewMax, undefined);
  // Nor in a file read whole.
  const talon = 'config/ships/talon_interceptor.json';
  const sneakyFile = (path: string) =>
    path === talon ? { ...fsRead(path), ...JSON.parse('{"__proto__": {"extra": 1}}') } : fsRead(path);
  const read = shipById(loadConfig(sneakyFile).ships, 'talon_interceptor') as unknown as { extra?: number };
  assert.equal(read.extra, undefined);
});

test('findNull points at nulls, which a merge patch would read as deletes', () => {
  assert.equal(findNull({ a: { b: [1, null] } }), 'a.b[1]');
  assert.equal(findNull({ a: 1 }), null);
});

test('a list of upgrades saved before bounced shots hit harder still loads', () => {
  const gauntlet = JSON.parse(JSON.stringify(fsRead('config/gauntlet.json')));
  for (const { fit } of gauntlet.upgrades) delete fit?.bankShot?.damageMultiplier;
  assert.doesNotThrow(() =>
    loadConfig(tweakedReadJson(fsRead, { 'config/gauntlet.json': { upgrades: gauntlet.upgrades } })),
  );
});

test('tweakedReadJson applies tweaks to the real config, and can add a ship', () => {
  const files = {
    'config/game.json': { arena: { width: 1000 } },
    'config/ships/index.json': { ships: ['talon_interceptor', 'my_ship'] },
    'config/ships/my_ship.json': {
      ...fsRead('config/ships/talon_interceptor.json'),
      id: 'my_ship',
      name: 'Mine',
      crew: 99,
    },
  };
  const config = loadConfig(tweakedReadJson(fsRead, files));
  assert.equal(config.game.arena.width, 1000);
  assert.equal(config.game.arena.height, fsRead('config/game.json').arena.height);
  assert.deepEqual(
    config.ships.map((s) => s.id),
    ['talon_interceptor', 'my_ship'],
  );
  assert.equal(config.ships[1].crew, 99);
});

for (const section of ['match', 'arena', 'centralBody', 'render']) {
  test(`saved tweaks with a number in place of the section "${section}" are refused by name`, () => {
    assert.throws(() => loadTweaked({ 'config/game.json': { [section]: 5 } }), {
      message: `config/game.json: ${section} must be an object, not 5`,
    });
  });
}

/** A list that the game has, and the one it has after a later release. */
const threeShips = () => ({ ships: ['a', 'b', 'c'] }),
  later = { ships: ['new', 'a', 'b', 'c', 'newer'] };

test('a ship list that was saved as it is makes no tweak', () => {
  assert.equal(tweakFor(SHIP_LIST, threeShips(), threeShips()), undefined);
});

for (const [what, ships, change, then] of [
  ['added', ['a', 'b', 'c', 'mine'], { added: ['mine'] }, ['new', 'a', 'b', 'c', 'newer', 'mine']],
  ['removed', ['a', 'c', 'mine'], { added: ['mine'], removed: ['b'] }, ['new', 'a', 'c', 'newer', 'mine']],
  [
    'moved',
    ['mine', 'c', 'a'],
    { added: ['mine'], removed: ['b'], order: ['mine', 'c', 'a'] },
    ['mine', 'c', 'a', 'new', 'newer'],
  ],
] as const) {
  test(`a ship list tweak says which ships were ${what}, so ships the game gets later still show up`, () => {
    const tweak = tweakFor(SHIP_LIST, threeShips(), { ships: [...ships] });
    assert.deepEqual(tweak, { ships: change });
    assert.deepEqual(applyTweak(SHIP_LIST, threeShips(), tweak!), { ships });
    assert.deepEqual(applyTweak(SHIP_LIST, later, tweak!), { ships: then });
  });
}

test("a ship of the player's own that the game now has too is in the list once", () => {
  assert.deepEqual(applyTweak(SHIP_LIST, { ships: ['a', 'mine'] }, { ships: { added: ['mine'] } }), {
    ships: ['a', 'mine'],
  });
});

test('the same ship twice is left for the checks to refuse', () => {
  assert.deepEqual(tweakFor(SHIP_LIST, { ships: ['a'] }, { ships: ['a', 'a'] }), { ships: ['a', 'a'] });
});

test('a ship list tweak of nonsense from an online host is left for the checks to refuse', () => {
  const nonsense = { ships: { added: 5, removed: {}, order: 'x' } };
  assert.deepEqual(applyTweak(SHIP_LIST, { ships: ['a'] }, nonsense), nonsense);
});

test('a tweak that only removes settings the game needs is no tweak', () => {
  const game = { arena: { width: 1, height: 2 }, extra: 1 };
  assert.equal(tweakFor('config/game.json', game, { extra: 1 }), undefined);
  assert.deepEqual(tweakFor('config/game.json', game, { arena: { height: 3 } }), { arena: { height: 3 }, extra: null });
});

test('a slip in a ship list change written by hand is refused', () => {
  for (const ships of [{ add: ['talon_interceptor'] }, { added: 'talon_interceptor' }]) {
    assertFails(() => loadTweaked({ [SHIP_LIST]: { ships } }), 'ships must be a list, not an object');
  }
});

test('controls, sound, connection, campaign and mission tweaks do not count as changing the fight', () => {
  assert.equal(countFightFiles(undefined), 0);
  assert.equal(
    countFightFiles({
      'config/controls.json': {},
      'config/sound.json': {},
      'config/net.json': {},
      'config/campaign.json': {},
      'config/missions.json': {},
    }),
    0,
  );
  for (const path of [
    'config/game.json',
    'config/teams.json',
    'config/gauntlet.json',
    'config/ships/index.json',
    'config/ships/my_ship.json',
  ])
    assert.equal(countFightFiles({ [path]: {}, 'config/sound.json': {} }), 1, path);
});

test('tweaked grafts count as changing the fight, as the gauntlet has them', () => {
  assert.equal(countFightFiles({ 'config/campaign.json': { blueprints: { grafts: { room: 1 } } } }), 1);
  assert.equal(countFightFiles({ 'config/campaign.json': { blueprints: { room: 1 } } }), 0);
});

test('tweaks to more files than any mod has are refused', () => {
  const files = (n: number) =>
    Object.fromEntries(Array.from({ length: n }, (_, i) => [`config/ships/ship_${i}.json`, {}]));
  assert.doesNotThrow(() => checkTweakFiles(files(300)));
  assert.throws(() => checkTweakFiles(files(5000)), /more than 400 files/);
});

// What the usage service is told of them.

for (const [what, files, names] of [
  [
    'a changed value by its path',
    { 'config/game.json': { physics: { absoluteMaxSpeed: 9 } } },
    ['game.physics.absoluteMaxSpeed'],
  ],
  [
    "a ship's, by its file",
    { 'config/ships/talon_interceptor.json': { crew: 9, secondary: { energyCost: 1 } } },
    ['ships/talon_interceptor.crew', 'ships/talon_interceptor.secondary.energyCost'],
  ],
  [
    'a file that the player added, without its name',
    { 'config/ships/my_secret.json': { name: 'Mine' } },
    ['ships/new'],
  ],
  [
    'a field that the player added, without its name',
    { 'config/game.json': { physics: { mySecret: 9 } } },
    ['game.physics.new'],
  ],
  [
    'several additions to one thing, once',
    { 'config/game.json': { physics: { one: 9, two: 9 } } },
    ['game.physics.new'],
  ],
] as [string, TweakFiles, string[]][]) {
  test(`tweaks are told by name, not value: ${what}`, () => assert.deepEqual(tweakedFields(files, fsRead), names));
}

test("of the tweaks, sounds, the network and keys are a player's own in an online match", () => {
  const own = { 'config/sound.json': {}, 'config/net.json': {}, 'config/controls.json': {} };
  assert.deepEqual(ownFiles({ ...own, 'config/game.json': {}, 'config/ships/talon_interceptor.json': {} }), own);
});
