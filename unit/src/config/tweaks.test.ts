import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { diffPatch, mergePatch } from '../../../src/config/merge-patch.ts';
import {
  checkTweakFiles,
  findNull,
  tweakedReadJson,
  TweakStore,
  TWEAKS_KEY,
  exportTweaks,
  parseTweaks,
  countFightFiles,
  applyTweak,
  ownFiles,
  tweakedFields,
  tweakFor,
} from '../../../src/config/tweaks.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { MIGRATIONS, CONFIG_VERSION, SIGNATURES, migrateTweaks } from '../../../src/config/migrations.ts';
import type { Migration } from '../../../src/config/migrations.ts';
import { describeProblems } from '../../../src/config/schema.ts';
import type { CampaignPlace, Json, TweakFiles } from '../../../src/config/types.ts';
import { ability, memoryStorage } from '../../support/helpers.ts';
import { fsRead } from './tweaks.set-up.ts';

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
  const { ships } = loadConfig((path) =>
    path === talon ? { ...fsRead(path), ...JSON.parse('{"__proto__": {"extra": 1}}') } : fsRead(path),
  );
  assert.equal((ships.find((s) => s.id === 'talon_interceptor') as unknown as { extra?: number }).extra, undefined);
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

/** `text` says each of these parts, in this order. */
function assertInOrder(text: string, ...parts: string[]): void {
  let from = 0;
  for (const part of parts) {
    const at = text.indexOf(part, from);
    assert.ok(at >= 0, `"${part}" is not${text.includes(part) ? ' at that point' : ''} in: ${text}`);
    from = at + part.length;
  }
}
/** For assert.throws and assert.rejects: the error's message says this. */
const saying = (words: string) => (e: Error) => {
  assertInOrder(e.message, words);
  return true;
};

const SHIP_LIST = 'config/ships/index.json';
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

/** A browser in which a tweak of the arena has been saved. */
function savedTweaks() {
  const mem = new Map<string, string>(),
    storage = memoryStorage(mem),
    store = new TweakStore(storage);
  store.save({ 'config/game.json': { arena: { width: 5 } } });
  return { mem, storage, store };
}

test('a browser where nothing was saved has no tweaks', () => {
  assert.deepEqual(new TweakStore(memoryStorage(new Map())).load(), {});
});

test('saved tweaks are loaded again', () => {
  assert.deepEqual(savedTweaks().store.load(), { 'config/game.json': { arena: { width: 5 } } });
});

test('exported tweaks can be imported as they were', () => {
  const { store } = savedTweaks();
  assert.deepEqual(parseTweaks(JSON.stringify(exportTweaks(store.load()))), { files: store.load(), warnings: [] });
});

test('saved tweaks say which version of the config format they are of', () => {
  assert.equal(JSON.parse(savedTweaks().mem.get('starMelee.tweaks')!).configVersion, CONFIG_VERSION);
});

test('saving no tweaks removes what was saved', () => {
  const { mem, store } = savedTweaks();
  store.save({});
  assert.equal(mem.size, 0);
});

test('saved tweaks that are broken are ignored', () => {
  const { storage, store } = savedTweaks();
  storage.setItem('starMelee.tweaks', '{broken');
  assert.deepEqual(store.load(), {});
});

for (const [what, text, says] of [
  ['that is not JSON', 'nope', 'not valid JSON'],
  ['of something else', '{"a":1}', 'not a Star Melee tweaks export'],
  ['with a file outside the config', JSON.stringify(exportTweaks({ '../evil.json': {} })), 'Unexpected file'],
  ['of a newer export format', JSON.stringify({ ...exportTweaks({}), version: 99 }), 'newer version'],
  [
    'of a newer export format, laid out another way',
    '{"format":"star-melee-tweaks","version":99,"tweaks":[]}',
    'newer version',
  ],
  [
    'of a newer config format',
    JSON.stringify(exportTweaks({ 'config/game.json': {} }, CONFIG_VERSION + 1)),
    'newer version',
  ],
] as const) {
  test(`a file ${what} is not imported as tweaks`, () => assert.throws(() => parseTweaks(text), saying(says)));
}

// Pretend the format changed twice since version 1.
const TEST_MIGRATIONS: Migration[] = [
  {
    note: 'colours -> colors, AI gets its own file',
    run: (m) => {
      m.rename('config/game.json', 'planet.colours', 'planet.colors');
      m.move('config/game.json', 'ai', 'config/ai.json', '');
    },
  },
  {
    note: 'turn rate halves, overcharge removed, ship renamed',
    run: (m) => {
      m.transform('config/ships/*.json', 'turnRate', (v) => v / 2);
      m.drop('config/ships/*.json', 'energy.overcharge', 'overcharge was removed');
      m.renameFile('config/ships/old.json', 'config/ships/new.json');
    },
  },
];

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

test('CONFIG_VERSION counts the migrations', () => {
  assert.equal(CONFIG_VERSION, 1 + MIGRATIONS.length);
  for (const m of MIGRATIONS) assert.equal(typeof m.run, 'function', m.note);
});

const { ships: shippedShips } = fsRead(SHIP_LIST) as { ships: string[] };
// Saved when there were 24 ships: the 12 that came next were never taken out.
const wave = [
  'grid_lightjet',
  'variable_kestrel',
  'psion_arbiter',
  'formic_breaker',
  'teardrop_probe',
  'golden_improbability',
  'red_marlin',
  'ravager_hulk',
  'hex_bloom',
  'polite_disagreement',
  'ragnarok_ark',
  'nova_ascendant',
];
for (const [what, list, files] of [
  [
    "with a ship of the player's own becomes that ship added",
    [...shippedShips, 'mine'],
    { [SHIP_LIST]: { ships: { added: ['mine'] } } },
  ],
  [
    'without the first ship becomes that ship removed',
    shippedShips.slice(1),
    { [SHIP_LIST]: { ships: { removed: [shippedShips[0]] } } },
  ],
  ['that is as shipped is dropped', shippedShips, {}],
  [
    'that was turned round becomes its order',
    shippedShips.toReversed(),
    { [SHIP_LIST]: { ships: { order: shippedShips.toReversed() } } },
  ],
  [
    'of one ship becomes all the others removed',
    ['talon_interceptor'],
    { [SHIP_LIST]: { ships: { removed: shippedShips.filter((id) => id !== 'talon_interceptor') } } },
  ],
  [
    'from before a wave of new ships does not take them out',
    [...shippedShips.filter((id) => !wave.includes(id)), 'mine'],
    { [SHIP_LIST]: { ships: { added: ['mine'] } } },
  ],
  ['that was removed stays removed', null, { [SHIP_LIST]: { ships: null } }],
] as const) {
  test(`migration 9: a saved ship list ${what}`, () => {
    assert.deepEqual(migrateTweaks({ [SHIP_LIST]: { ships: list as Json } }, 8).files, files);
  });
}

test('migration 10: a setting removed to turn something off stays off', () => {
  const r = migrateTweaks(
    {
      'config/game.json': {
        combat: { friendlyFire: null },
        match: { startOrbiting: null, endDelay: null },
        render: {
          showGravityRings: null,
          quality: { high: { multisample: null }, low: { bloom: null } },
          showPlayerRings: null,
        },
        asteroids: { layouts: { shower: { spread: null } } },
      },
      'config/sound.json': { vary: null, master: { reverb: null, lowpass: null, bassBoost: null }, events: null },
    },
    9,
  );
  assert.deepEqual(r.files, {
    'config/game.json': {
      combat: { ownShotsHurt: false },
      match: { startOrbiting: false, endDelay: null },
      render: { quality: { high: { multisample: false }, low: { bloom: false } }, showPlayerRings: null },
      asteroids: { layouts: { shower: { spread: 0 } } },
    },
    'config/sound.json': {
      vary: false,
      master: { reverb: false, lowpass: 0, bassBoost: 0 },
      events: null,
      enabled: false,
    },
  });
  assert.deepEqual(r.settings, { gravityRings: false }); // (migration 13 then takes it out of the config)
  assert.ok(r.warnings.join().includes('all sound is switched off'), r.warnings.join());
  const sound = migrateTweaks({ 'config/sound.json': { master: null } }, 9);
  assert.deepEqual([sound.files, sound.warnings], [{ 'config/sound.json': { master: { reverb: false } } }, []]);
  assert.deepEqual(migrateTweaks({ ['config/ships/talon_interceptor.json']: { crew: 5 } }, 9).files, {
    ['config/ships/talon_interceptor.json']: { crew: 5 },
  });
});

test('migration 10: removed asteroid layouts and central body types stay as they played', () => {
  const game = (patch: object) =>
    loadConfig(tweakedReadJson(fsRead, migrateTweaks({ 'config/game.json': patch }, 9).files)).game;
  const shipped = game({});
  const { belt } = shipped.asteroids.layouts;
  assert.deepEqual(game({ asteroids: { layouts: null } }).asteroids.layouts, {});
  assert.deepEqual(game({ asteroids: { layouts: { shower: null } } }).asteroids.layouts, { belt });
  const look = ({ variety }: typeof shipped) => [variety.centralBodyTypes, variety.centralBodyRadiusMultiplier];
  assert.deepEqual(look(game({ variety: null })), [[], [1, 1]]);
  assert.deepEqual(look(game({ variety: { centralBodyTypes: null } })), [
    [],
    shipped.variety.centralBodyRadiusMultiplier,
  ]);
  assert.deepEqual(look(game({ variety: { centralBodyRadiusMultiplier: null } })), [
    shipped.variety.centralBodyTypes,
    [1, 1],
  ]);
});

test('migration 13: what each player now sets for themselves leaves the tweaks for their settings', () => {
  const r = migrateTweaks(
    {
      'config/game.json': {
        render: { showShipGauges: false, showGravityRings: false, showWayOut: false, cameraFov: 40 },
        roasts: { enabled: false },
      },
    },
    12,
  );
  assert.deepEqual(r.files, { 'config/game.json': { render: { cameraFov: 40 } } });
  assert.deepEqual(r.settings, { shipGauges: false, gravityRings: false, wayOut: false, jokes: false });
  assert.deepEqual(r.warnings, [], 'nothing is lost');
  const removed = migrateTweaks({ 'config/game.json': { render: { showWayOut: null } } }, 12);
  assert.deepEqual([removed.files, removed.settings], [{}, {}], 'one that was removed was as shipped');
  assert.deepEqual(migrateTweaks({ 'config/game.json': { render: null, roasts: { asteroid: ['x'] } } }, 12).files, {
    'config/game.json': { render: null, jokes: { asteroid: ['x'] } },
  });
});

test('the settings in old saved tweaks are found once, and those in a file to import only pointed out', () => {
  const files = { 'config/game.json': { roasts: { enabled: false } } };
  const storage = memoryStorage(new Map());
  const old = JSON.stringify(exportTweaks(files, 12));
  storage.setItem(TWEAKS_KEY, old);
  const store = new TweakStore(storage);
  assert.deepEqual([store.load(), store.settings], [{}, { jokes: false }]);
  assert.deepEqual([store.load(), store.settings], [{}, {}]);
  const imported = parseTweaks(old);
  assert.deepEqual(imported.files, {});
  assert.ok(imported.warnings.join().includes('Settings page'), imported.warnings.join());
});

test('a slip in a ship list change written by hand is refused', () => {
  for (const ships of [{ add: ['talon_interceptor'] }, { added: 'talon_interceptor' }]) {
    assert.throws(
      () => loadConfig(tweakedReadJson(fsRead, { 'config/ships/index.json': { ships } })),
      saying('ships must be a list, not an object'),
    );
  }
});

/** Tweaks saved before TEST_MIGRATIONS. */
const versionOne = () => ({
  'config/game.json': { planet: { colours: ['#fff'] }, ai: { skill: 2 } },
  'config/ships/a.json': { turnRate: 200, energy: { overcharge: 3, max: 9 } },
  'config/ships/old.json': { crew: 5 },
});

test('migrations run in order from the saved version', () => {
  const r = migrateTweaks(versionOne(), 1, TEST_MIGRATIONS);
  assert.equal(r.version, 3);
  assert.ok(r.changed);
  assert.deepEqual(r.files, {
    'config/game.json': { planet: { colors: ['#fff'] } },
    'config/ai.json': { skill: 2 },
    'config/ships/a.json': { turnRate: 100, energy: { max: 9 } },
    'config/ships/new.json': { crew: 5 },
  });
});

test('migrations say what they dropped', () => {
  const { warnings } = migrateTweaks(versionOne(), 1, TEST_MIGRATIONS);
  assert.equal(warnings.length, 1);
  assertInOrder(warnings[0], 'energy.overcharge in config/ships/a.json: overcharge was removed');
});

test('migrations that came before the saved version do not run again', () => {
  assert.deepEqual(migrateTweaks({ 'config/ships/a.json': { turnRate: 50 } }, 2, TEST_MIGRATIONS).files, {
    'config/ships/a.json': { turnRate: 25 },
  });
});

test('tweaks of the current version pass straight through', () => {
  assert.equal(migrateTweaks(versionOne(), 3, TEST_MIGRATIONS).changed, false);
});

const migrateRoasts = () =>
  migrateTweaks({ 'config/game.json': { roasts: { minSpeed: 300, asteroid: ['Oops, {ship}.'] } } }, 1);

test('migration 2: an absolute roasts.minSpeed is dropped, and the rest of the jokes are kept', () => {
  const r = migrateRoasts();
  assert.equal(r.version, CONFIG_VERSION);
  assert.deepEqual(r.files, { 'config/game.json': { jokes: { asteroid: ['Oops, {ship}.'] } } });
});

test('migration 2: the player is told what to set in place of roasts.minSpeed', () => {
  const { warnings } = migrateRoasts();
  assert.equal(warnings.length, 1);
  assertInOrder(warnings[0], 'roasts.minSpeed in config/game.json: ', 'jokes.topSpeedFraction');
});

test('migration 2: a tweak of roasts.minSpeed alone leaves nothing', () => {
  assert.deepEqual(migrateTweaks({ 'config/game.json': { roasts: { minSpeed: 300 } } }, 1).files, {});
});

test('migration 3: ability cooldowns are dropped with a warning, the rest of the ability is kept', () => {
  const r = migrateTweaks(
    { 'config/ships/red_marlin.json': { primary: { cooldown: 0.5, damage: 3 }, secondary: { cooldown: 1 } } },
    2,
  );
  assert.equal(r.version, CONFIG_VERSION);
  assert.deepEqual(r.files, { 'config/ships/red_marlin.json': { primary: { damage: 3 } } });
  assert.equal(r.warnings.length, 2);
  assertInOrder(r.warnings[0], 'primary.cooldown in config/ships/red_marlin.json: ', 'energy');
});

const fromThree = (game: Json) => migrateTweaks({ 'config/game.json': game }, 3);

test('migration 4: a tweaked variety.asteroidCount moves to asteroids.count, in place of the number there', () => {
  const r = fromThree({
    variety: { asteroidCount: [5, 8], planetSize: [1, 2] },
    asteroids: { count: 30, minRadius: 10 },
  });
  assert.equal(r.version, CONFIG_VERSION);
  assert.deepEqual(r.files, {
    'config/game.json': {
      variety: { centralBodyRadiusMultiplier: [1, 2] },
      asteroids: { count: [5, 8], minRadius: 10 },
    },
  }); // (migration 5 then renames planetSize)
  assert.equal(r.warnings.length, 0);
});

test('migration 4: an exact asteroids.count becomes a range of it', () => {
  assert.deepEqual(fromThree({ asteroids: { count: 30 } }).files, {
    'config/game.json': { asteroids: { count: [30, 30] } },
  });
});

test("migration 4: the scattered layout's orbitalFraction has nowhere to go, and is dropped with a warning", () => {
  const r = fromThree({ asteroids: { orbitalFraction: [0.5, 1] } });
  assert.deepEqual(r.files, {});
  assertInOrder(r.warnings[0], 'asteroids.orbitalFraction ', 'belt');
});

test('migration 4: a deleted variety.asteroidCount does not delete asteroids.count', () => {
  assert.deepEqual(fromThree({ variety: { asteroidCount: null } }).files['config/game.json'] ?? {}, {});
});

test('migrated asteroid tweaks from the old format load and type-check', () => {
  for (const tweak of [
    { asteroids: { count: 30 } },
    { variety: { asteroidCount: null } },
    { variety: { asteroidCount: [5, 8] } },
  ]) {
    const { files } = migrateTweaks({ 'config/game.json': tweak }, 3);
    const { game } = loadConfig(tweakedReadJson(fsRead, files));
    assert.ok(Array.isArray(game.asteroids.count) && game.asteroids.count.length === 2, JSON.stringify(tweak));
  }
});

test('migration 5: planet tweaks move to centralBody, with the fields named after it and the placeholder in the jokes', () => {
  const r = migrateTweaks(
    {
      'config/game.json': {
        planet: { mass: 9000000, slingshot: { radius: 3 } },
        variety: { planetSize: [1, 1.5], nebulaPalettes: 2 },
        ai: { planetSafetyMargin: 50, reactionTime: 0.2 },
        asteroids: { spawnMinDistanceFromPlanet: 400 },
        roasts: { planet: ['{ship} met {planet}. {planet} won.'], asteroid: ['{ship} hit a rock near {planet}.'] },
      },
      'config/ships/a.json': { planet: 1 },
    },
    4,
  );
  assert.equal(r.version, CONFIG_VERSION);
  assert.deepEqual(r.warnings, []);
  assert.deepEqual(r.files, {
    'config/game.json': {
      centralBody: { mass: 9000000, slingshot: { radiusMultiplier: 3 } },
      variety: { centralBodyRadiusMultiplier: [1, 1.5], nebulaPalettes: 2 },
      ai: { centralBodySafetyMargin: 50, reactionTime: 0.2 },
      asteroids: { spawnMinDistanceFromCentralBody: 400 },
      jokes: { centralBody: ['{ship} met {body}. {body} won.'], asteroid: ['{ship} hit a rock near {body}.'] },
    },
    'config/ships/a.json': { planet: 1 }, // only game.json is touched
  });
});

test('migration 5: a tweaked list of planet types is kept, with a warning that it has no stars or black holes', () => {
  // Arrays in a tweak replace the shipped list whole, so the new star and black hole types aren't in it.
  const r = migrateTweaks({ 'config/game.json': { variety: { planetTypes: [{ type: 'ice' }] } } }, 4);
  assert.deepEqual(r.files, { 'config/game.json': { variety: { centralBodyTypes: [{ type: 'ice' }] } } });
  assert.equal(r.warnings.length, 1);
  assert.ok(r.warnings[0].includes('no stars or black holes'), r.warnings[0]);
});

test('migration 6: tweaked "_doc" notes and combat.respawnInvulnerability are dropped, with a warning', () => {
  const r = migrateTweaks(
    {
      'config/game.json': {
        _doc: 'mine',
        centralBody: { slingshot: { _doc: 'x', radius: 3 } },
        render: { quality: { _doc: 'y' } },
        hazardLevels: { _doc: 'h' },
        combat: { respawnInvulnerability: 2, repeatsPerSecond: 6 },
      },
      'config/teams.json': { _doc: 'z' },
      'config/net.json': { maxSpectators: 2 },
    },
    5,
  );
  assert.equal(r.version, CONFIG_VERSION);
  assert.deepEqual(r.files, {
    'config/game.json': { centralBody: { slingshot: { radiusMultiplier: 3 } }, combat: { repeatsPerSecond: 6 } },
    'config/net.json': { maxSpectators: 2 },
  });
  assert.equal(r.warnings.length, 6);
  assert.ok(r.warnings.join('\n').includes('_doc in config/teams.json'), r.warnings.join('\n'));
  assert.ok(r.warnings.join('\n').includes('respawnInvulnerability'), r.warnings.join('\n'));
});

/** One of the warnings says each of these, in this order. */
function assertWarns(warnings: string[], ...parts: string[]): void {
  const has = (text: string) => {
    let from = 0;
    return parts.every((part) => {
      const at = text.indexOf(part, from);
      from = at + part.length;
      return at >= 0;
    });
  };
  assert.ok(warnings.some(has), `no warning says ${JSON.stringify(parts)}:\n${warnings.join('\n')}`);
}
const fromSix = (game: Json) => migrateTweaks({ 'config/game.json': game }, 6);
// With variety on, the look fields were ignored (or a fallback no shipped type needed).
const varietyOn = () =>
  fromSix({
    centralBody: { name: 'Mine', clouds: 0.2, mass: 9000000 },
    asteroids: { color: '#123456', count: [3, 4] },
    variety: { enabled: true },
  });

test("migration 7: with variety on, tweaks of the central body's look are dropped", () => {
  const r = varietyOn();
  assert.equal(r.version, CONFIG_VERSION);
  assert.deepEqual(r.files, { 'config/game.json': { centralBody: { mass: 9000000 }, asteroids: { count: [3, 4] } } });
});

test('migration 7: each tweak of the look that is dropped is warned of, and variety.enabled goes quietly', () => {
  const { warnings } = varietyOn();
  assert.equal(warnings.length, 3);
  assertWarns(warnings, 'centralBody.name', 'variety.centralBodyTypes');
});

// With variety off, the body was the fixed one: the player's tweaks over what shipped.
const varietyOff = () =>
  fromSix({
    centralBody: { name: 'Mine', look: 'ice', kind: 'star', seed: 3, radius: 80 },
    asteroids: { color: '#123456' },
    variety: { enabled: false },
  });

test("migration 7: with variety switched off, the player's fixed body becomes the only type, at size 1", () => {
  assert.deepEqual(varietyOff().files, {
    'config/game.json': {
      centralBody: { radius: 80 },
      variety: {
        centralBodyTypes: [
          {
            type: 'ice',
            kind: 'star',
            names: ['Mine'],
            palettes: [['#2b6fb3', '#3f8f5a', '#c9b27a', '#e8e8f0']],
            atmosphereColors: ['#6ab8ff'],
            clouds: 0.75,
            rotationSpeed: 6,
            asteroidColors: ['#123456'],
          },
        ],
        centralBodyRadiusMultiplier: [1, 1],
      },
    },
  });
});

test('migration 7: a player who had switched variety off is told that it cannot be any more', () => {
  const { warnings } = varietyOff();
  assert.equal(warnings.length, 1);
  assertInOrder(warnings[0], 'can no longer be switched off');
});

test('migration 7: switching variety back on alone leaves nothing', () => {
  assert.deepEqual(fromSix({ variety: { enabled: true } }).files, {});
});

for (const [what, variety] of [
  ['a deleted variety', null],
  ['an emptied list of types', { centralBodyTypes: [] }],
  ['a deleted list of types', { centralBodyTypes: null }],
] as const) {
  test(`migration 7: ${what} gave the fixed body, which becomes the only type`, () => {
    const r = fromSix({ variety: variety as Json });
    const v = (
      r.files['config/game.json'] as {
        variety: { centralBodyTypes: { names: string[] }[]; centralBodyRadiusMultiplier: number[] };
      }
    ).variety;
    assert.deepEqual(
      v.centralBodyTypes.map((t) => t.names),
      [['Kirby Prime']],
    );
    assert.deepEqual(v.centralBodyRadiusMultiplier, [1, 1]);
  });
}

test('migration 7: tweaks that switching variety off had made dormant, and that the fixed body replaces, are named in warnings', () => {
  const { warnings } = fromSix({
    variety: { enabled: false, centralBodyTypes: [{ type: 'mine' }], centralBodySize: [2, 3] },
  });
  assert.equal(warnings.length, 3);
  assertWarns(warnings, 'variety.centralBodyTypes list was replaced');
  assertWarns(warnings, 'variety.centralBodySize (now variety.centralBodyRadiusMultiplier) was set to [1, 1]');
});

test('migration 7: variety.centralBodySize becomes centralBodyRadiusMultiplier', () => {
  const r = migrateTweaks({ 'config/game.json': { variety: { centralBodySize: [0.5, 2], nebulaPalettes: 2 } } }, 6);
  assert.deepEqual(r.files, {
    'config/game.json': { variety: { centralBodyRadiusMultiplier: [0.5, 2], nebulaPalettes: 2 } },
  });
  assert.deepEqual(r.warnings, []);
});

test('migration 7: centralBody.slingshot.radius becomes radiusMultiplier and hazardLevels becomes hazardMultipliers', () => {
  const r = migrateTweaks(
    {
      'config/game.json': {
        centralBody: { slingshot: { radius: 3, maxSpeedMultiplier: 2 } },
        hazardLevels: { high: 3 },
      },
    },
    6,
  );
  assert.deepEqual(r.files, {
    'config/game.json': {
      centralBody: { slingshot: { radiusMultiplier: 3, maxSpeedMultiplier: 2 } },
      hazardMultipliers: { high: 3 },
    },
  });
  assert.deepEqual(r.warnings, []);
});

test("migration 7: a tweaked type's density becomes densityMultiplier", () => {
  const r = migrateTweaks(
    {
      'config/game.json': {
        variety: { centralBodyTypes: [{ type: 'star', kind: 'star', density: 2 }, { type: 'ice' }] },
      },
    },
    6,
  );
  assert.deepEqual(r.files, {
    'config/game.json': {
      variety: { centralBodyTypes: [{ type: 'star', kind: 'star', densityMultiplier: 2 }, { type: 'ice' }] },
    },
  });
  assert.deepEqual(r.warnings, []);
});

test('migration 8: a tweak to the removed "flame" sound, which nothing plays, is dropped with a warning', () => {
  const r = migrateTweaks(
    { 'config/sound.json': { sounds: { flame: { reverb: 1 } }, events: { over: 'transporter' } } },
    7,
  );
  assert.deepEqual(r.files['config/sound.json'], { events: { over: 'transporter' } });
  assert.equal(r.warnings.length, 1);
  assert.deepEqual(migrateTweaks({ 'config/sound.json': { sounds: { flame: { reverb: 1 } } } }, 7).files, {});
});

test('migration 8: tweaks that play the removed "flame" sound keep it, with their own changes', () => {
  const shipped = JSON.parse(readFileSync(new URL('../../../config/sound.json', import.meta.url), 'utf8'));
  const uses = [
    { 'config/sound.json': { events: { bump: 'flame' } } },
    { 'config/sound.json': { sounds: { flameRoar: { start: 'flame' } } } },
    { 'config/ships/ravager_hulk.json': { primary: { sound: 'flame' } } },
  ];
  for (const files of uses) {
    const r = migrateTweaks(structuredClone(files), 7);
    const sound = mergePatch(shipped, r.files['config/sound.json']) as {
      sounds: Record<string, { reverb?: number; layers?: unknown[] }>;
    };
    assert.equal(sound.sounds.flame.layers?.length, 2, JSON.stringify(files));
    assert.deepEqual(r.warnings, []);
  }
  const reworked = migrateTweaks(
    { 'config/sound.json': { sounds: { flame: { reverb: 1 } }, events: { bump: 'flame' } } },
    7,
  );
  assert.equal(
    (reworked.files['config/sound.json'] as { sounds: { flame: { reverb: number } } }).sounds.flame.reverb,
    1,
  );
});

test('migration 8: a tweak that deleted the "flame" sound, or every sound, does not get it back', () => {
  for (const sounds of [{ flame: null }, null]) {
    const files = { 'config/sound.json': { sounds, events: { bump: 'flame' } } };
    // (No sounds at all: migration 10 turns sound off, as the game would put them back.)
    const kept = sounds ? files : { 'config/sound.json': { ...files['config/sound.json'], enabled: false } };
    assert.deepEqual(migrateTweaks(structuredClone(files), 7).files, kept);
  }
});

/** The version tweaks were saved at when the four status effects still shared one sound. */
const ONE_STATUS_SOUND = MIGRATIONS.findIndex((m) => m.note.startsWith('each status effect has a sound')) + 1;
const STATUS_EVENTS = ['status.invert', 'status.scramble', 'status.freeze', 'status.shutdown'];
const onEvery = (sound: string | false) => Object.fromEntries(STATUS_EVENTS.map((event) => [event, sound]));

for (const chosen of ['transporter', false] as const)
  test(`a tweak that had ${chosen || 'no sound'} for a status effect has it for all four`, () => {
    const r = migrateTweaks({ 'config/sound.json': { events: { status: chosen } } }, ONE_STATUS_SOUND);
    assert.deepEqual(r.files['config/sound.json'], { events: onEvery(chosen) });
  });

test('a tweaked "status" sound is kept, whole, and played for all four status effects', () => {
  const r = migrateTweaks({ 'config/sound.json': { sounds: { status: { reverb: 1 } } } }, ONE_STATUS_SOUND);
  const sound = r.files['config/sound.json'] as { events: unknown; sounds: { status: { reverb: number; layers: [] } } };
  assert.deepEqual(sound.events, onEvery('status'));
  assert.deepEqual([sound.sounds.status.reverb, sound.sounds.status.layers.length], [1, 1]);
});

test('tweaks that leave the status sound alone are left as they are', () => {
  const files = { 'config/sound.json': { events: { over: 'transporter' } } };
  assert.deepEqual(migrateTweaks(structuredClone(files), ONE_STATUS_SOUND).files, files);
});

test('a removed "status" event stays silent for all four status effects', () => {
  const r = migrateTweaks({ 'config/sound.json': { events: { status: null } } }, ONE_STATUS_SOUND);
  assert.deepEqual(r.files['config/sound.json'], { events: onEvery(false) });
});

test('a deleted "status" sound keeps all four status effects silent', () => {
  const r = migrateTweaks({ 'config/sound.json': { sounds: { status: null } } }, ONE_STATUS_SOUND);
  assert.deepEqual(r.files['config/sound.json'], { events: onEvery(false) });
});

const OTHER_USES: [what: string, files: TweakFiles][] = [
  ['another event', { 'config/sound.json': { events: { over: 'status' } } }],
  ["a loop's start", { 'config/sound.json': { sounds: { engine: { start: 'status' } } } }],
  ["a ship's ability", { 'config/ships/hex_bloom.json': { secondary: { sound: 'status' } } }],
];
for (const [what, files] of OTHER_USES)
  test(`the "status" sound is kept for ${what} that plays it`, () => {
    const r = migrateTweaks(structuredClone(files), ONE_STATUS_SOUND);
    const sound = r.files['config/sound.json'] as { sounds: { status: { layers: unknown[] } } };
    assert.equal(sound.sounds.status.layers.length, 1);
  });

test('a tweaked "status" sound that nothing plays is dropped with a warning', () => {
  const files = { 'config/sound.json': { events: { status: 'transporter' }, sounds: { status: { reverb: 1 } } } };
  const r = migrateTweaks(files, ONE_STATUS_SOUND);
  assert.deepEqual(r.files['config/sound.json'], { events: onEvery('transporter') });
  assert.equal(r.warnings.length, 1);
});

test('tweaks from a newer build are switched off, not overwritten', () => {
  const r = migrateTweaks({ 'config/game.json': { a: 1 } }, 9, TEST_MIGRATIONS);
  assert.ok(r.newer);
  assert.deepEqual(r.files, {});
  assert.ok(r.warnings[0].includes('newer version'), r.warnings[0]);
});

test('migration 11: team budgets with a fraction become whole numbers that the game takes', () => {
  const teams = (patch: Json) => {
    const { files, warnings } = migrateTweaks({ 'config/teams.json': patch }, 10);
    assert.deepEqual(warnings, []);
    return loadConfig(tweakedReadJson(fsRead, files)).teams;
  };
  const { defaultBudget, minBudget, maxBudget, budgetStep, drawSlack } = teams({
    meleeBudget: 70.4,
    minBudget: 0.2,
    maxBudget: 250.7,
    budgetStep: 2.5,
    drawSlack: 1.5,
  });
  assert.deepEqual([defaultBudget, minBudget, maxBudget, budgetStep, drawSlack], [70, 0, 251, 3, 1.5]);
  // A step of 0 would leave the budget where it is.
  assert.equal(teams({ budgetStep: 0.25 }).budgetStep, 1);
  // What was taken out comes back as shipped.
  assert.equal(teams({ meleeBudget: null }).defaultBudget, 60);
});

test("migration 12: tweaks to the shots of the Concord Explorer's old beam are dropped, and the rest of its tweaks kept", () => {
  const file = 'config/ships/concord_explorer.json';
  const { files, warnings } = migrateTweaks(
    { [file]: { crew: 30, primary: { damage: 5, energyCost: 1, range: 600, look: 'tendril', sound: false } } },
    11,
  );
  assert.deepEqual(files, { [file]: { crew: 30, primary: { range: 600 } } });
  assert.equal(warnings.length, 4);
  assert.ok(warnings[0].includes('primary.damagePerSecond'), warnings[0]);
  const tweaked = loadConfig(tweakedReadJson(fsRead, files)).ships.find((s) => s.id === 'concord_explorer')!;
  assert.deepEqual([tweaked.primary!.type, (tweaked.primary as { range: number }).range], ['channel', 600]);
  assert.deepEqual(migrateTweaks({ [file]: { primary: { damage: 5 } } }, 11).files, {});
});

test('migration 14: tweaked places of the campaign get patrols that move and raiders', () => {
  const file = 'config/campaign.json',
    { places } = loadConfig(fsRead).campaign;
  const old = places
    .filter((p) => !['raiders', 'kraken'].includes(p.id))
    .map(({ moves, ...p }) => ({ ...p, count: p.gate || p.insteadOf ? p.count : 2 })) as unknown as Json[];
  const { files } = migrateTweaks({ [file]: { places: old } }, 13),
    problems: string[] = [];
  const { campaign } = loadConfig(tweakedReadJson(fsRead, files), (ps) => problems.push(...ps.map((p) => p.message)));
  assert.deepEqual(
    campaign.places.filter((p) => p.moves).map((p) => [p.id, p.count]),
    [
      ['patrol', 2],
      ['raiders', 0],
      ['kraken', 0],
    ],
  );
  assert.deepEqual(problems, []);
  assert.deepEqual(migrateTweaks(files, 13).files, files, 'and those that have them keep their own');
});

/** A place or quest of today without what came after the migration that adds it: ambushes, and more power-ups. */
function asFirst<T>(of: T): T {
  return JSON.parse(JSON.stringify(of).replace(' Crates drift out of its stores all the time.', ''), (key, v) => {
    if (key === 'powerUps' || key === 'ambush') return undefined;
    return key === 'setting' && !Object.keys(v).length ? undefined : v;
  });
}

{
  const file = 'config/campaign.json',
    flying = ['patrol', 'raiders'];
  /** Places as they were saved before migration 15, those they are today, and what becomes of the saved ones. */
  function fromFourteen() {
    const { places } = loadConfig(fsRead).campaign;
    const old = places
      .filter((p) => p.id !== 'station')
      .map((p) => ({
        ...p,
        count: p.gate || p.insteadOf ? p.count : 2,
        ...(flying.includes(p.id)
          ? {
              description: p.description.replace('for scans of their ships', 'the plans of one of their ships'),
              options: p.options.map((o) => ({ ...o, gives: { ...o.gives, blueprints: 1 } })),
            }
          : {}),
      }));
    const { files } = migrateTweaks({ [file]: { places: old as unknown as Json[] } }, 14),
      problems: string[] = [];
    const { campaign } = loadConfig(tweakedReadJson(fsRead, files), (ps) => problems.push(...ps.map((p) => p.message)));
    const of = (from: typeof places, id: string) => from.find((p) => p.id === id)!;
    return {
      places,
      files,
      problems,
      now: (id: string) => of(campaign.places, id),
      today: (id: string) => of(places, id),
    };
  }

  test('migration 15: tweaked places of the campaign get research stations', () => {
    const { now, today, problems } = fromFourteen();
    assert.deepEqual(now('station'), asFirst(today('station')));
    assert.deepEqual(problems, []);
  });

  test('migration 15: patrols and raiders give scans alone, and keep what else was tweaked', () => {
    const { now, today } = fromFourteen();
    for (const id of flying) assert.deepEqual(now(id), { ...today(id), count: 2 });
  });

  test('migration 15: a derelict still gives its blueprints', () => {
    const { now, today } = fromFourteen();
    assert.equal(now('derelict').options[0].gives?.blueprints, today('derelict').options[0].gives?.blueprints);
  });

  test("migration 15: a number of blueprints of the player's own stays", () => {
    const own = [{ id: 'patrol', options: [{ gives: { blueprints: 2 } }] }, null] as Json[];
    assert.deepEqual(
      (migrateTweaks({ [file]: { places: own } }, 14).files[file] as { places: Json[] }).places.slice(0, 2),
      own,
    );
  });

  test('migration 15: places that have research stations keep their own', () => {
    const { files } = fromFourteen();
    assert.deepEqual(migrateTweaks(files, 14).files, files);
  });
}

test('migration 16: tweaked places of the campaign get calls for help', () => {
  const file = 'config/campaign.json',
    { places } = loadConfig(fsRead).campaign,
    call = places.find((p) => p.id === 'call')!;
  const old = places.filter((p) => p !== call).map((p) => ({ ...p, count: Math.min(p.count, 1) })) as unknown as Json[],
    { files } = migrateTweaks({ [file]: { places: old } }, 15),
    problems: string[] = [];
  const { campaign } = loadConfig(tweakedReadJson(fsRead, files), (ps) => problems.push(...ps.map((p) => p.message)));
  assert.deepEqual(campaign.places, [...old, call]);
  assert.deepEqual(problems, []);
  assert.deepEqual(migrateTweaks(files, 15).files, files, 'and those that have them keep their own');
});

test('migration 18: tweaked places of the campaign get the two gates', () => {
  const file = 'config/campaign.json',
    { places } = loadConfig(fsRead).campaign,
    gates = places.filter((p) => p.gate);
  const old = places.filter((p) => !p.gate).map((p) => ({ ...p, count: Math.min(p.count, 1) })) as unknown as Json[],
    { files } = migrateTweaks({ [file]: { places: old } }, 17),
    problems: string[] = [];
  const { campaign } = loadConfig(tweakedReadJson(fsRead, files), (ps) => problems.push(...ps.map((p) => p.message)));
  assert.deepEqual([gates.length, campaign.places], [2, [...old, ...gates]]);
  assert.deepEqual(problems, []);
  assert.deepEqual(migrateTweaks(files, 17).files, files, 'and those that have them keep their own');
});

test('migration 19: tweaked places of the campaign get the old shipyards', () => {
  const file = 'config/campaign.json',
    { places } = loadConfig(fsRead).campaign,
    yard = places.find((p) => p.id === 'shipyard')!;
  const old = places.filter((p) => p !== yard) as unknown as Json[],
    { files } = migrateTweaks({ [file]: { places: old } }, 18),
    problems: string[] = [];
  const { campaign } = loadConfig(tweakedReadJson(fsRead, files), (ps) => problems.push(...ps.map((p) => p.message)));
  assert.deepEqual([campaign.places, problems], [[...old, asFirst(yard)], []]);
  assert.deepEqual(migrateTweaks(files, 18).files, files, 'and those that have them keep their own');
});

test('migration 20: tweaked places of the campaign get stations to hold, and tweaked quests the one in a shower', () => {
  const file = 'config/campaign.json',
    { places, quests } = loadConfig(fsRead).campaign,
    list = quests.list.filter(
      (q) => !['egg', 'improbable-cargo', 'tow-job', 'tournament', 'ghost-signal'].includes(q.id),
    ),
    station = places.find((p) => p.id === 'station')!;
  const guards = { ships: [1, 3], score: [14, 22], skill: 'normal', hazards: 'low' };
  const old = {
    ...station,
    count: 2,
    description: station.description.replace('Hold its ships off while they pack', 'Get them out'),
    options: [{ ...station.options[0], guards }],
  };
  const from = (s: object, had = list.filter((q) => q.id !== 'shower-season')) =>
    ({ [file]: { places: [s], quests: { list: had } } }) as unknown as Parameters<typeof migrateTweaks>[0];
  const run = (tweaks: ReturnType<typeof from>) => {
    const now = migrateTweaks(tweaks, 19).files[file] as unknown as {
      places: typeof places;
      quests: { list: typeof list };
    };
    return {
      ...now,
      places: now.places.filter(
        (p) => !['convoy', 'kraken', 'tug', 'relay', 'last-ark'].includes(p.id) && !p.rare && !p.lastBattle,
      ),
      quests: {
        list: now.quests.list.filter(
          (q) => !['egg', 'improbable-cargo', 'tow-job', 'tournament', 'ghost-signal'].includes(q.id),
        ),
      },
    }; // (those are of later migrations)
  };
  const now = run(from(old));
  assert.deepEqual(now, {
    places: [{ ...asFirst(station), count: 2 }],
    quests: {
      list: [...list.filter((q) => q.id !== 'shower-season'), asFirst(list.find((q) => q.id === 'shower-season'))],
    },
  });
  const own = { ...old, options: [{ ...station.options[0], guards: { ...guards, ships: [1, 1] } }] };
  assert.deepEqual(run(from(own)).places, [own], "guards of the player's own stay");
  assert.deepEqual(
    run(from(station, list)),
    { places: [station], quests: { list } },
    'and what is there already is left alone',
  );
});

test('migration 21: tweaked places of the campaign get the convoy', () => {
  const file = 'config/campaign.json',
    { places } = loadConfig(fsRead).campaign,
    convoy = places.find((p) => p.id === 'convoy')!;
  const old = places.filter((p) => p !== convoy) as unknown as Json[],
    { files } = migrateTweaks({ [file]: { places: old } }, 20),
    problems: string[] = [];
  const { campaign } = loadConfig(tweakedReadJson(fsRead, files), (ps) => problems.push(...ps.map((p) => p.message)));
  assert.deepEqual([campaign.places, problems], [[...old, convoy], []]);
  assert.deepEqual(migrateTweaks(files, 20).files, files, 'and those that have one keep their own');
});

test('migration 22: a speed for every ship out of a gate is dropped with a warning, the rest of the gate is kept', () => {
  const r = migrateTweaks({ 'config/game.json': { match: { gate: { speed: 300, waitSeconds: 5 } } } }, 21);
  assert.deepEqual(r.files, { 'config/game.json': { match: { gate: { waitSeconds: 5 } } } });
  assertWarns(r.warnings, 'match.gate.speed in config/game.json: ', 'topSpeedFraction');
});

test('migration 23: tweaked places of the campaign get the rare ones', () => {
  const file = 'config/campaign.json',
    { places } = loadConfig(fsRead).campaign,
    rare = places.filter((p) => p.rare); // (with the market of migration 25)
  const old = places.filter((p) => !p.rare) as unknown as Json[],
    { files } = migrateTweaks({ [file]: { places: old } }, 22),
    problems: string[] = [];
  const { campaign } = loadConfig(tweakedReadJson(fsRead, files), (ps) => problems.push(...ps.map((p) => p.message)));
  assert.deepEqual([campaign.places, problems], [[...old, ...rare], []]);
  assert.deepEqual(migrateTweaks(files, 22).files, files, 'and those that have them keep their own');
});

test('migration 24: tweaked quests of the campaign get the egg, and tweaked places the Krakens after it', () => {
  const file = 'config/campaign.json',
    {
      places,
      quests: { list },
    } = loadConfig(fsRead).campaign,
    kraken = places.find((p) => p.id === 'kraken')!,
    egg = list.find((q) => q.id === 'egg')!,
    later = ['improbable-cargo', 'tournament', 'ghost-signal', 'tow-job'];
  const old = {
    [file]: {
      places: places.filter((p) => p !== kraken),
      quests: { list: list.filter((q) => q !== egg && !later.includes(q.id)) },
    },
  } as unknown as Parameters<typeof migrateTweaks>[0];
  const { files } = migrateTweaks(old, 23),
    problems: string[] = [];
  const { campaign } = loadConfig(tweakedReadJson(fsRead, files), (ps) => problems.push(...ps.map((p) => p.message)));
  assert.deepEqual(
    [campaign.places.at(-1), campaign.quests.list.filter((q) => !later.includes(q.id)).at(-1), problems],
    [kraken, egg, []],
  );
  assert.deepEqual(migrateTweaks(files, 23).files, files, 'and those that have them keep their own');
});

test("migration 25: tweaked places of the campaign get the smugglers' market", () => {
  const file = 'config/campaign.json',
    { places } = loadConfig(fsRead).campaign,
    market = places.filter((p) => p.id === 'market');
  const old = places.filter((p) => p.id !== 'market') as unknown as Json[],
    { files } = migrateTweaks({ [file]: { places: old } }, 24),
    problems: string[] = [];
  const { campaign } = loadConfig(tweakedReadJson(fsRead, files), (ps) => problems.push(...ps.map((p) => p.message)));
  assert.deepEqual([campaign.places, problems], [[...old, ...market], []]);
  assert.deepEqual(migrateTweaks(files, 24).files, files, 'and those that have it keep their own');
});

test('migration 26: tweaked places of the campaign get the other worlds that weaken the flagship', () => {
  const file = 'config/campaign.json',
    { places } = loadConfig(fsRead).campaign,
    worlds = places.filter((p) => ['shipyard-world', 'shield-world', 'rebel-world'].includes(p.id));
  const old = places.filter((p) => !worlds.includes(p)) as unknown as Json[],
    { files } = migrateTweaks({ [file]: { places: old } }, 25),
    problems: string[] = [];
  const { campaign } = loadConfig(tweakedReadJson(fsRead, files), (ps) => problems.push(...ps.map((p) => p.message)));
  assert.deepEqual([worlds.length, campaign.places, problems], [3, [...old, ...worlds], []]);
  assert.deepEqual(migrateTweaks(files, 25).files, files, 'and those that have them keep their own');
});

test('migration 27: tweaked places of the campaign get the rival captain', () => {
  const file = 'config/campaign.json',
    { places } = loadConfig(fsRead).campaign,
    rival = places.filter((p) => p.id === 'rival');
  const old = places.filter((p) => p.id !== 'rival') as unknown as Json[],
    { files } = migrateTweaks({ [file]: { places: old } }, 26),
    problems: string[] = [];
  const { campaign } = loadConfig(tweakedReadJson(fsRead, files), (ps) => problems.push(...ps.map((p) => p.message)));
  assert.deepEqual([campaign.places, problems], [[...old, ...rival], []]);
  assert.deepEqual(migrateTweaks(files, 26).files, files, 'and those that have it keep their own');
});

test('migration 28: tweaked quests of the campaign get the improbable cargo', () => {
  const file = 'config/campaign.json',
    list = loadConfig(fsRead).campaign.quests.list.filter((q) => !['tournament', 'ghost-signal'].includes(q.id)),
    cargo = list.find((q) => q.id === 'improbable-cargo')!;
  const { files } = migrateTweaks(
    { [file]: { quests: { list: list.filter((q) => q !== cargo) } } } as unknown as Parameters<typeof migrateTweaks>[0],
    27,
  );
  assert.deepEqual(
    loadConfig(tweakedReadJson(fsRead, files)).campaign.quests.list.find((q) => q.id === cargo.id),
    cargo,
  );
  assert.deepEqual(migrateTweaks(files, 27).files, files, 'and those that have it keep their own');
});

test('migration 29: tweaked places of the campaign get the vault', () => {
  const file = 'config/campaign.json',
    { places } = loadConfig(fsRead).campaign,
    vault = places.filter((p) => p.id === 'vault');
  const old = places.filter((p) => p.id !== 'vault') as unknown as Json[],
    { files } = migrateTweaks({ [file]: { places: old } }, 28),
    problems: string[] = [];
  const { campaign } = loadConfig(tweakedReadJson(fsRead, files), (ps) => problems.push(...ps.map((p) => p.message)));
  assert.deepEqual([campaign.places, problems], [[...old, ...vault], []]);
  assert.deepEqual(migrateTweaks(files, 28).files, files, 'and those that have it keep their own');
});

test('migration 30: tweaked quests of the campaign get the tournament', () => {
  const file = 'config/campaign.json',
    { list } = loadConfig(fsRead).campaign.quests,
    tournament = list.find((q) => q.id === 'tournament')!;
  const { files } = migrateTweaks(
    { [file]: { quests: { list: list.filter((q) => q !== tournament) } } } as unknown as Parameters<
      typeof migrateTweaks
    >[0],
    29,
  );
  assert.deepEqual(
    loadConfig(tweakedReadJson(fsRead, files)).campaign.quests.list.find((q) => q.id === tournament.id),
    tournament,
  );
  assert.deepEqual(migrateTweaks(files, 29).files, files, 'and those that have it keep their own');
});

test('migration 32: tweaked quests of the campaign get the ghost signal', () => {
  const file = 'config/campaign.json',
    { list } = loadConfig(fsRead).campaign.quests,
    signal = list.find((q) => q.id === 'ghost-signal')!;
  const { files } = migrateTweaks(
    { [file]: { quests: { list: list.filter((q) => q !== signal) } } } as unknown as Parameters<
      typeof migrateTweaks
    >[0],
    31,
  );
  assert.deepEqual(loadConfig(tweakedReadJson(fsRead, files)).campaign.quests.list.at(-1), signal);
  assert.deepEqual(migrateTweaks(files, 31).files, files, 'and those that have it keep their own');
});

test('migration 33: tweaked places of the campaign get the wreck to tow, and tweaked quests the tow job', () => {
  const file = 'config/campaign.json',
    {
      places,
      quests: { list },
    } = loadConfig(fsRead).campaign,
    wreck = places.find((p) => p.id === 'tug')!,
    job = list.find((q) => q.id === 'tow-job')!;
  const old = {
    [file]: { places: places.filter((p) => p !== wreck), quests: { list: list.filter((q) => q !== job) } },
  } as unknown as Parameters<typeof migrateTweaks>[0];
  const { files } = migrateTweaks(old, 32),
    problems: string[] = [];
  const { campaign } = loadConfig(tweakedReadJson(fsRead, files), (ps) => problems.push(...ps.map((p) => p.message)));
  assert.deepEqual([campaign.places.at(-1), campaign.quests.list.at(-1), problems], [wreck, job, []]);
  assert.deepEqual(migrateTweaks(files, 32).files, files, 'and those that have them keep their own');
});

test('migration 12: a gun of another type that a player gave the Concord Explorer stays as it was', () => {
  const file = 'config/ships/concord_explorer.json';
  const load = (primary: Record<string, Json>) => {
    const { files, warnings } = migrateTweaks({ [file]: { primary } }, 11);
    assert.deepEqual(warnings, []);
    let problems = '';
    const { ships } = loadConfig(tweakedReadJson(fsRead, files), (found) => {
      problems = found.map((p) => p.where).join();
    });
    assert.equal(problems, '');
    return ships.find((s) => s.id === 'concord_explorer')!.primary as unknown as Record<string, Json>;
  };
  const gun = load({ type: 'projectile', speed: 500, lifetime: 1, radius: 3, width: null, duration: null, look: null });
  assert.deepEqual(
    [gun.energyCost, gun.damage, gun.speed, 'trackArc' in gun, 'drainPerSecond' in gun],
    [4, 2, 500, false, false],
  );
  const tractor = load({ type: 'channel', pullForce: 9000, damage: null, duration: null, look: 'tractor' });
  assert.deepEqual([tractor.pullForce, tractor.damagePerSecond, tractor.trackArc], [9000, 0, 0]);
  assert.equal(
    load({ type: 'blink', damage: null, duration: null, range: null, width: null, look: null }).energyCost,
    4,
  );
});

{
  const file = 'config/ships/mire_leech.json';
  const withMines = () =>
    migrateTweaks({ [file]: { crew: 30, secondary: { energyCost: 3, damage: 9, drift: { maxSpeed: 300 } } } }, 30);
  /** The special that a player who had tweaked it has now, with nothing warned of or wrong. */
  function special(secondary: Record<string, Json>) {
    const moved = migrateTweaks({ [file]: { secondary } }, 30),
      problems: string[] = [];
    const { ships } = loadConfig(tweakedReadJson(fsRead, moved.files), (found) =>
      problems.push(...found.map((p) => p.where)),
    );
    assert.deepEqual([moved.warnings, problems], [[], []]);
    return ships.find((s) => s.id === 'mire_leech')!.secondary as unknown as Record<string, Json>;
  }

  test("migration 30: tweaks to the Mire Leech's mines are dropped, and what they share with its limpets is kept", () => {
    assert.deepEqual(withMines().files, { [file]: { crew: 30, secondary: { energyCost: 3 } } });
  });

  test('migration 30: the player is warned of each tweak of the mines that is dropped', () => {
    const { warnings } = withMines();
    assert.equal(warnings.length, 2);
    assertInOrder(warnings[0], 'secondary.limpet');
  });

  test('migration 30: a tweak of the mines alone leaves nothing', () => {
    assert.deepEqual(migrateTweaks({ [file]: { secondary: { damage: 5 } } }, 30).files, {});
  });

  test('migration 30: mines that a player had made their own stay mines', () => {
    const mines = special({ type: 'projectile', damage: 9 });
    assert.deepEqual(
      [
        mines.name,
        mines.damage,
        mines.energyCost,
        mines.triggerRadius,
        mines.maxActive,
        'limpet' in mines,
        'drone' in mines,
      ],
      ['Spore Mine', 9, 8, 80, 5, false, false],
    );
  });

  test('migration 30: a special of another type that a player gave the Mire Leech stays as it was', () => {
    const gone = Object.fromEntries(
      [
        'speed',
        'inheritVelocity',
        'inheritFraction',
        'muzzles',
        'damage',
        'lifetime',
        'radius',
        'mass',
        'gravity',
        'drift',
        'look',
        'shootable',
        'triggerRadius',
        'maxActive',
      ].map((field) => [field, null]),
    );
    assert.equal(special({ ...gone, type: 'shield' }).energyCost, 8);
  });
}

{
  const file = 'config/ships/variable_kestrel.json';
  /** The gunpod's lifetime, the second mode's multiplier of it and its cost, after these old tweaks, and what is wrong with them. */
  function kestrel(patch: Record<string, Json>) {
    const { files, warnings } = migrateTweaks({ [file]: patch }, 33),
      problems: string[] = [];
    const { ships } = loadConfig(tweakedReadJson(fsRead, files), (found) =>
      problems.push(...found.map((p) => `${p.where} ${p.message}`)),
    );
    assert.deepEqual(warnings, []);
    const { primary, secondary } = ships.find((s) => s.id === 'variable_kestrel')! as unknown as Record<
      string,
      Record<string, Json>
    >;
    return { numbers: [primary.lifetime, secondary.lifetimeMultiplier, secondary.energyCost], problems };
  }

  for (const [what, patch, numbers] of [
    [
      "a lifetime that a player gave the Kestrel's gunpod still counts in both modes",
      { primary: { lifetime: 0.8 } },
      [0.8, 1, 3],
    ],
    [
      'with that lifetime, a tweaked cost of the change of mode stays',
      { primary: { lifetime: 0.8 }, secondary: { energyCost: 5 } },
      [0.8, 1, 5],
    ],
    ["a player who left the gunpod's lifetime alone gets the longer range", { primary: { damage: 3 } }, [1.1, 0.5, 3]],
  ] as [string, Record<string, Json>, number[]][]) {
    test(`migration 34: ${what}`, async () => assert.deepEqual(kestrel(patch), { numbers, problems: [] }));
  }

  test('migration 34: a special of another type stays as it was, and the campaign goes without the signature for the one it had', () => {
    const gone = Object.fromEntries(
      ['modes', 'thrustMultiplier', 'maxSpeedMultiplier', 'turnMultiplier', 'damageMultiplier'].map((field) => [
        field,
        null,
      ]),
    );
    const { numbers, problems } = kestrel({
      primary: { lifetime: 0.8 },
      secondary: { ...gone, type: 'shield', duration: 1 },
    });
    assert.deepEqual(numbers, [0.8, undefined, 3]);
    assert.equal(problems.length, 1, problems.join());
    assert.match(problems[0], /variable_kestrel\.json: signature .*transform/);
  });

  test('migration 34: a special that was removed stays gone', () => {
    const none = { [file]: { primary: { lifetime: 0.8 }, secondary: null } };
    assert.deepEqual(migrateTweaks(none, 33).files, none);
  });
}

/** The migrations up to the one that took the signatures out of config/campaign.json. */
const LISTED = MIGRATIONS.slice(0, 47);

{
  const file = 'config/ships/ravager_hulk.json',
    signature = (change: Json) => ({
      ship: 'ravager_hulk',
      name: 'Jammed helm',
      description: 'A ship with boarders aboard turns and speeds up half as fast',
      change: { secondary: { type: 'summon', ...(change as object) } },
    });
  const other = {
    ship: 'iron_swarm',
    name: 'Mine',
    description: 'y',
    change: { secondary: { type: 'buff', kamikaze: 3 } },
  };
  const withHelm = () =>
    migrateTweaks(
      {
        [file]: { crew: 40, secondary: { helmMultiplier: 0.2 } },
        'config/campaign.json': { signatures: [signature({ helmMultiplier: 0.5 }), other] },
      },
      34,
      LISTED,
    );
  const moved = (list: Json[]) =>
    (
      migrateTweaks({ 'config/campaign.json': { signatures: list } }, 34, LISTED).files['config/campaign.json'] as {
        signatures: Json[];
      }
    ).signatures;

  test("migration 35: the setting for a boarded ship's helm goes, with a warning", () => {
    const { files, warnings } = withHelm();
    assert.deepEqual([files[file], warnings.length], [{ crew: 40 }, 1]);
    assertInOrder(warnings[0], 'helmMultiplier');
  });

  test('migration 35: the setting for the helm goes from the primary too', () => {
    assert.deepEqual(migrateTweaks({ [file]: { crew: 40, primary: { helmMultiplier: 0.2 } } }, 34).files[file], {
      crew: 40,
    });
  });

  test('migration 35: a list of signatures with the old one gets the new one, and keeps the others', () => {
    const {
      signatures: [taken, kept],
    } = withHelm().files['config/campaign.json'] as { signatures: Json[] };
    assert.deepEqual(
      [taken.name, taken.change, kept],
      ['Kidnappers', { secondary: { type: 'summon', captives: true } }, other],
    );
    assert.ok(taken.description.startsWith('Boarders carry off'), taken.description);
  });

  test('migration 35: a signature of the Hulk without the helm setting is left as it is', () => {
    assert.deepEqual(moved([signature({ crewPerSecond: 2 })]), [signature({ crewPerSecond: 2 })]);
  });

  test('migration 35: what a player made of the old signature stays', () => {
    const mine = { ...signature({ helmMultiplier: 0.2, crewPerSecond: 2 }), name: 'My own', description: 'x' };
    assert.deepEqual(moved([mine]), [
      { ...mine, change: { secondary: { type: 'summon', crewPerSecond: 2, captives: true } } },
    ]);
  });

  test("migration 35: another ship's signature loses the helm setting, and keeps the rest", () => {
    assert.deepEqual(moved([{ ...other, change: { primary: { type: 'summon', helmMultiplier: 0.2, count: 3 } } }]), [
      { ...other, change: { primary: { type: 'summon', count: 3 } } },
    ]);
  });
}

test('migration 35: a shield on one side becomes one on each', () => {
  const kestrel = (sideShield: Json, description: string, name = 'Guardian shield') => ({
    ship: 'variable_kestrel',
    name,
    description,
    change: { secondary: { type: 'transform', sideShield } },
  });
  const moved = (list: Json[]) =>
    (
      migrateTweaks({ 'config/campaign.json': { signatures: list } }, 34, LISTED).files['config/campaign.json'] as {
        signatures: Json[];
      }
    ).signatures;
  const [shipped, own] = moved([
    kestrel(
      { soaks: 3, middle: 60, arc: 180 },
      'A shield on its front and left in Guardian mode soaks up 3 damage, and is whole again after each change',
    ),
    kestrel({ soaks: 5, middle: 0, arc: 100 }, 'My own words'),
  ]);
  assert.deepEqual(
    [shipped.change.secondary.sideShield, own.change.secondary.sideShield, own.description],
    [{ soaks: 3, arc: 120 }, { soaks: 5, arc: 50 }, 'My own words'],
  );
  assert.ok(shipped.description.includes('left and right'), shipped.description);
  const file = 'config/ships/variable_kestrel.json';
  assert.deepEqual(
    migrateTweaks({ [file]: { secondary: { sideShield: { soaks: 2, middle: 90, arc: 90 } } } }, 34).files[file],
    { secondary: { sideShield: { soaks: 2, arc: 45 } } },
  );
});

test('migration 36: a gun that a player gave the Hulk in place of its drones still fires ahead', () => {
  const file = 'config/ships/ravager_hulk.json';
  const sides = (secondary: Record<string, Json>) => {
    const { files, warnings } = migrateTweaks({ [file]: { secondary } }, 35);
    assert.deepEqual(warnings, []);
    const { ships } = loadConfig(tweakedReadJson(fsRead, files), () => {});
    return (ships.find((s) => s.id === 'ravager_hulk')!.secondary as unknown as Record<string, Json>).sides;
  };
  assert.equal(sides({ type: 'projectile' }), undefined);
  assert.deepEqual(sides({ type: 'projectile', sides: [180] }), [180]);
  assert.deepEqual(sides({ count: 1 }), [90, -90]);
});

test('a migration that throws removes the tweaks with a warning', () => {
  const r = migrateTweaks({ x: 1 }, 1, [
    {
      note: 'broken',
      run: () => {
        throw new Error('boom');
      },
    },
  ]);
  assert.deepEqual(r.files, {});
  assert.ok(r.warnings[0].includes('broken: boom'), r.warnings[0]);
});

test('TweakStore migrates old saved tweaks once and saves them back', () => {
  const mem = new Map([
    [
      'starMelee.tweaks',
      JSON.stringify({ format: 'star-melee-tweaks', version: 1, files: { 'config/ships/old.json': { crew: 5 } } }),
    ],
  ]);
  const storage = memoryStorage(mem);
  const store = new TweakStore(storage, undefined, TEST_MIGRATIONS);
  assert.deepEqual(store.load(), { 'config/ships/new.json': { crew: 5 } });
  assert.equal(JSON.parse(mem.get('starMelee.tweaks')!).configVersion, 3);
  assert.deepEqual(parseTweaks(mem.get('starMelee.tweaks')!, TEST_MIGRATIONS).files, {
    'config/ships/new.json': { crew: 5 },
  });
});

/** Old saved tweaks that TEST_MIGRATIONS has an update for. */
const OLD_TWEAKS = JSON.stringify({
  format: 'star-melee-tweaks',
  version: 1,
  files: { 'config/ships/old.json': { crew: 5 } },
});

test('old tweaks are updated even when the browser has no room to save them back', () => {
  const mem = new Map([['starMelee.tweaks', OLD_TWEAKS]]);
  const full = {
    ...memoryStorage(mem),
    setItem: () => {
      throw new Error('The quota has been exceeded.');
    },
  };
  const store = new TweakStore(full, undefined, TEST_MIGRATIONS);
  assert.deepEqual(store.load(), { 'config/ships/new.json': { crew: 5 } });
  assert.equal(mem.get('starMelee.tweaks'), OLD_TWEAKS, 'still there for next time');
  assert.throws(() => store.save({ 'config/game.json': {} }), saying('would not save your tweaks: The quota'));
});

test('a browser that blocks saved data has no tweaks, and says so when asked to save some', (t) => {
  const before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    get: () => {
      throw new Error('Access is denied for this document.');
    },
  });
  t.after(() => {
    if (before) Object.defineProperty(globalThis, 'localStorage', before);
    else delete (globalThis as { localStorage?: unknown }).localStorage;
  });
  const store = new TweakStore();
  assert.deepEqual(store.load(), {});
  assert.throws(() => store.save({ 'config/game.json': {} }), /Allow it for this site/);
  store.save({});
  store.clear();
});

test('looking at saved tweaks from a newer build leaves them as they are', () => {
  const files = { 'config/game.json': { arena: { width: 5 } } };
  for (const saved of [
    exportTweaks(files, CONFIG_VERSION + 1),
    { ...exportTweaks(files), version: 2 },
    { format: 'star-melee-tweaks', version: 2, tweaks: [] },
  ]) {
    const newer = JSON.stringify(saved);
    const mem = new Map([['starMelee.tweaks', newer]]);
    const store = new TweakStore(memoryStorage(mem));
    assert.deepEqual(store.load(), {});
    assert.equal(store.newer, true);
    assert.ok(store.warnings[0].includes('newer version'), store.warnings[0]);
    assert.equal(mem.get('starMelee.tweaks'), newer);
  }
});

test('a store that held tweaks from a newer build can be saved to once they are gone', () => {
  const mem = new Map([
    [
      'starMelee.tweaks',
      JSON.stringify({ ...exportTweaks({ 'config/game.json': {} }), configVersion: CONFIG_VERSION + 1 }),
    ],
  ]);
  const store = new TweakStore(memoryStorage(mem));
  store.load();
  assert.equal(store.newer, true);
  mem.clear(); // reset in another tab
  store.load();
  assert.equal(store.newer, false);
});

test('saved tweaks with a number in place of a section of settings are refused by name', () => {
  for (const section of ['match', 'arena', 'centralBody', 'render']) {
    assert.throws(() => loadConfig(tweakedReadJson(fsRead, { 'config/game.json': { [section]: 5 } })), {
      message: `config/game.json: ${section} must be an object, not 5`,
    });
  }
});

test('migration 37: tweaked places of the campaign pay what they do now, but for what a player had changed', () => {
  const file = 'config/campaign.json',
    { places } = loadConfig(fsRead).campaign,
    worlds = ['barracks', 'reactor', 'shipyard-world', 'shield-world', 'rebel-world'];
  const before = (p: CampaignPlace) =>
    worlds.includes(p.id)
      ? { ...p, eachTurn: { crew: 8 } }
      : p.id === 'colony'
        ? { ...p, eachTurn: { crew: 10 } }
        : ['patrol', 'raiders'].includes(p.id)
          ? { ...p, options: p.options.map((o) => ({ ...o, gives: { metal: 20 } })) }
          : p;
  const migrated = (list: object[]) => migrateTweaks({ [file]: { places: list as Json[] } }, 36).files;
  assert.deepEqual(migrated(places.map(before)), { [file]: { places } });
  // (The first campaign had half as many people, which were doubled without a migration.)
  assert.deepEqual(
    migrated(places.map(before).map((p) => (p.eachTurn?.crew ? { ...p, eachTurn: { crew: p.eachTurn.crew / 2 } } : p))),
    { [file]: { places } },
  );
  const own = places.map((p) =>
    p.id === 'colony'
      ? { ...p, eachTurn: { crew: 12 } }
      : p.id === 'reactor'
        ? { ...p, eachTurn: { crew: 8, metal: 1 } }
        : p.id === 'patrol'
          ? { ...p, options: p.options.map((o) => ({ ...o, gives: { metal: 25 } })) }
          : p,
  );
  assert.deepEqual(migrated(own), { [file]: { places: own } });
});

test('migration 38: a tweaked list of quests gets the shower that turns into a storm, unless its arena was changed', () => {
  const file = 'config/campaign.json',
    list = loadConfig(fsRead).campaign.quests.list.filter((q) => q.id !== 'cold-start');
  const withSetting = (change: (setting: Record<string, unknown>) => object) =>
    list.map((q) =>
      q.id !== 'shower-season'
        ? q
        : {
            ...q,
            steps: q.steps.map((s) =>
              s.fight
                ? {
                    ...s,
                    fight: {
                      ...s.fight,
                      guards: { ...s.fight.guards, setting: change({ ...s.fight.guards.setting }) },
                    },
                  }
                : s,
            ),
          },
    );
  const migrated = (quests: object[]) =>
    (
      migrateTweaks({ [file]: { quests: { list: quests as Json[] } } }, 37).files[file] as unknown as {
        quests: { list: { id: string }[] };
      }
    ).quests.list.filter((q) => q.id !== 'cold-start');
  assert.deepEqual(migrated(withSetting(({ storm: _, ...rest }) => rest)), list);
  const own = withSetting(({ storm: _, ...rest }) => ({ ...rest, asteroids: 5 }));
  assert.deepEqual(migrated(own), own, "a number of the player's own stays, without a storm");
  for (const change of [{ shower: false }, { body: 'star' }]) {
    const other = withSetting(({ storm: _, ...rest }) => ({ ...rest, ...change }));
    assert.deepEqual(migrated(other), other, 'nor does any other arena of their own');
  }
  assert.deepEqual(migrated([{ id: 'shower-season' }]), [{ id: 'shower-season' }]);
});

{
  const file = 'config/campaign.json',
    { list } = loadConfig(fsRead).campaign.quests;
  const migrated = (quests: Json[]) =>
    (
      migrateTweaks({ [file]: { quests: { list: quests } } }, 38).files[file] as unknown as {
        quests: { list: { id?: string }[] };
      }
    ).quests.list.filter((q) => q.id !== 'cold-start'); // (a later one adds that)
  const before: Record<string, object[]> = {
    'last-duel': [{ ship: true }, { blueprint: true }],
    'borrowed-wings': [{ ship: true }],
    lifeboat: [{ crew: 30 }, { crew: 5, improvements: 1 }],
    'trojan-freighter': [{ weakens: 0.5 }],
    'smugglers-run': [{ metal: 45 }, { blueprints: 1, alarm: 2 }],
    'old-friends': [{ ship: true }],
    'shower-season': [{ crew: 30 }],
    egg: [{ ship: true }],
    'improbable-cargo': [{ blueprint: true }],
    tournament: [{ refits: 1 }],
    'ghost-signal': [{ rareImprovements: 1 }],
    'tow-job': [{ ship: true }],
  };
  /** The quests whose pay went up, paying what `pay` makes of their old pay. */
  const paying = (pay: (gives: object) => object) =>
    list
      .filter((q) => before[q.id])
      .map((q) => ({
        ...q,
        ...(q.gives ? { gives: pay(before[q.id][0]) } : {}),
        steps: q.steps.map((s) =>
          s.choose
            ? {
                ...s,
                choose: s.choose.map((e, i) => ({
                  ...e,
                  text: e.text.replace('Plans of ships', 'Plans of a ship'),
                  gives: pay(before[q.id][i]),
                })),
              }
            : s,
        ),
      })) as unknown as Json[];
  const only = (id: string) => paying((g) => g).filter((q) => (q as { id: string }).id === id);

  test('migration 39: a tweaked list of quests gets the higher pay', () => {
    assert.equal(paying((g) => g).length, 12);
    assert.deepEqual(
      migrated(paying((g) => g)),
      list.filter((q) => before[q.id]),
    );
  });

  test('migration 39: the old pay is known whatever order it is written in', () => {
    assert.deepEqual(
      migrated(paying((g) => Object.fromEntries(Object.entries(g).reverse()))),
      list.filter((q) => before[q.id]),
    );
  });

  test("migration 39: what the other ending paid is the player's own pay here, and stays", () => {
    const ending = (id: string, i: number, change: object) =>
      only(id).map((q) => {
        const [go, last] = (q as unknown as { steps: { choose: object[] }[] }).steps;
        return {
          ...(q as object),
          steps: [go, { ...last, choose: [last.choose[i]].map((e) => ({ ...e, ...change })) }],
        };
      }) as unknown as Json[];
    const swapped = [
      ...ending('smugglers-run', 0, { gives: { blueprints: 1, alarm: 2 } }),
      ...ending('lifeboat', 0, { gives: { crew: 5, improvements: 1 } }),
    ];
    assert.deepEqual(migrated(swapped), swapped);
  });

  test('migration 39: an ending whose own text speaks of one plan does not get two', () => {
    const [run] = only('smugglers-run') as unknown as { steps: { choose?: { text: string }[] }[] }[];
    run.steps[1].choose![1].text = 'One secret plan.';
    const [
      {
        steps: [, { choose }],
      },
    ] = migrated([run as unknown as Json]) as (typeof run)[];
    assert.deepEqual(choose![1], run.steps[1].choose![1]);
  });

  for (const [what, own] of [
    ['with something added to it', paying((g) => ({ ...g, probes: 1 }))],
    ['of another number', paying(() => ({ crew: 7 }))],
    [
      'in quests that are not as the game has them',
      [{ id: 'egg' }, { id: 'constructor', gives: { ship: true } }, 'egg'],
    ],
  ] as [string, Json[]][]) {
    test(`migration 39: a pay of the player's own ${what} stays`, () =>
      assert.deepEqual(
        migrated(own),
        JSON.parse(JSON.stringify(own).replaceAll('"refits"', '"mods"')) /* (since migration 53) */,
      ));
  }
}

test('migration 40: tweaked quests of the campaign get the ship to protect', () => {
  const file = 'config/campaign.json',
    { list } = loadConfig(fsRead).campaign.quests,
    card = list.find((q) => q.id === 'cold-start')!;
  const { files } = migrateTweaks(
    { [file]: { quests: { list: list.filter((q) => q !== card) } } } as unknown as Parameters<typeof migrateTweaks>[0],
    39,
  );
  assert.deepEqual(loadConfig(tweakedReadJson(fsRead, files)).campaign.quests.list.at(-1), card);
  assert.deepEqual(migrateTweaks(files, 39).files, files, 'and those that have it keep their own');
});

test('migration 41: drones with a fraction of a crew get a whole one, at least 1, which the game takes', () => {
  const carrier = 'config/ships/bastion_carrier.json',
    own = 'config/ships/mine.json';
  const { files } = migrateTweaks(
    { [carrier]: { secondary: { droneCrew: 1.5, count: 3 } }, [own]: { primary: { droneCrew: 0.2 }, crew: 9 } },
    40,
  );
  assert.deepEqual(files, {
    [carrier]: { secondary: { droneCrew: 2, count: 3 } },
    [own]: { primary: { droneCrew: 1 }, crew: 9 },
  });
  const { ships } = loadConfig(tweakedReadJson(fsRead, { [carrier]: files[carrier] }));
  assert.equal(ability(ships.find((x) => x.id === 'bastion_carrier')!, 'secondary', 'summon').droneCrew, 2);
  assert.throws(
    () => loadConfig(tweakedReadJson(fsRead, { [carrier]: { secondary: { droneCrew: 1.5 } } })),
    /droneCrew/,
  );
  const rules = 'config/campaign.json',
    signatures = (droneCrew: number): Json => [
      {
        ship: 'bastion_carrier',
        name: 'More',
        description: 'More',
        change: { crew: 9.5, secondary: { type: 'summon', droneCrew } },
      },
      { ship: 'mire_leech' },
    ];
  assert.deepEqual(migrateTweaks({ [rules]: { signatures: signatures(2.5) } }, 40, LISTED).files, {
    [rules]: { signatures: signatures(3) },
  });
});

/** What one migration alone makes of a tweaked list of the ark's parts, which a later one takes away. */
const partsAfter = (nth: number, refits: Json[]) =>
  (
    migrateTweaks({ [RULES]: { refits } }, nth - 1, MIGRATIONS.slice(0, nth - 1)).files[RULES] as {
      refits: { id: string; metal: number }[];
    }
  ).refits;
const RULES = 'config/campaign.json',
  DOCKS = { id: 'docks', metal: 15 };

test("migration 42: a tweaked list of the ark's parts gets the launch bays and the help in a battle", () => {
  const added = partsAfter(42, []);
  assert.deepEqual(
    added.map((r) => r.id),
    ['bay-2', 'bay-3', 'crates', 'guns', 'scramble', 'standby'],
  );
  assert.deepEqual(
    partsAfter(42, [DOCKS, { id: 'bay-2', metal: 99 }]),
    [...added.slice(1), DOCKS, { id: 'bay-2', metal: 99 }],
    "the player's own stay",
  );
});

test('migration 42: the sick bay costs more, unless the player has set a price', () => {
  assert.deepEqual(
    [15, 12].map((metal) => partsAfter(42, [{ id: 'sickbay', metal }]).at(-1)!.metal),
    [35, 12],
  );
});

test("migration 43: a tweaked list of the ark's parts gets the escape pods, unless it has them", () => {
  assert.deepEqual(
    partsAfter(43, [DOCKS]).map((r) => r.id),
    ['docks', 'pods'],
  );
  assert.deepEqual(partsAfter(43, [{ id: 'pods', metal: 1 }]), [{ id: 'pods', metal: 1 }]);
});

/** What the ark's mods (migration 54) make of a tweak to the campaign's rules from just before them. */
const withMods = (rules: { [key: string]: Json }) => migrateTweaks({ [RULES]: rules }, 54);

test("migration 54: a tweaked list of the ark's parts goes, and the player is told", () => {
  const { files, warnings } = withMods({ refits: [DOCKS], wing: 2 });
  assert.deepEqual(files[RULES], { wing: 2 });
  assert.equal(warnings.length, 1);
  assert.ok(warnings[0].includes('the ark has slots for mods in place of parts'), warnings[0]);
});

test('migration 54: parts that a place, a quest or a market gives are now a mod to pick', () => {
  const { files, warnings } = withMods({
    places: [
      {
        id: 'mine',
        options: [
          { name: 'Go', gives: { refits: 1, metal: 5 } },
          { name: 'Look', gives: { plans: 1 } },
          { name: 'Trade', market: { deals: [{ takes: { metal: 5 }, gives: { refit: true, crew: 2 } }] } },
        ],
      },
    ],
    quests: { list: [{ id: 'own', gives: { refits: 2 } }] },
  });
  assert.deepEqual(files[RULES], {
    places: [
      {
        id: 'mine',
        options: [
          { name: 'Go', gives: { mods: 1, metal: 5 } },
          { name: 'Look', gives: { mods: 1 } },
          { name: 'Trade', market: { deals: [{ takes: { metal: 5 }, gives: { mods: 1, crew: 2 } }] } },
        ],
      },
    ],
    quests: { list: [{ id: 'own', gives: { mods: 2 } }] },
  });
  assert.deepEqual(warnings, []);
});

test('migration 54: parts for a whole convoy are now mods to pick', () => {
  const { files } = withMods({
    places: [
      {
        id: 'own',
        options: [{ name: 'Stop them', guards: { convoy: { transports: 3, all: { refits: 1, plans: 1, aces: 1 } } } }],
      },
    ],
  });
  assert.deepEqual(files[RULES], {
    places: [
      { id: 'own', options: [{ name: 'Stop them', guards: { convoy: { transports: 3, all: { mods: 2, aces: 1 } } } }] },
    ],
  });
});

test('migration 54: a start with parts has the mods that they come to', () => {
  const { files } = withMods({
    starts: [
      {
        id: 'own',
        refits: ['bay-2', 'drive', 'sensors', 'probe'],
        unlock: { by: 'parts', count: 3, text: 'Three parts' },
      },
    ],
  });
  assert.deepEqual(files[RULES], {
    starts: [{ id: 'own', mods: ['bays', 'drive', 'sensors'], unlock: { by: 'mods', count: 3, text: 'Three parts' } }],
  });
});

test('migration 54: a tweaked list of the places as they were is that of today', () => {
  const { places } = loadConfig(fsRead).campaign,
    old = JSON.parse(JSON.stringify(places)) as {
      id: string;
      description: string;
      options: {
        name: string;
        holds?: boolean;
        left?: string;
        gives?: Record<string, number>;
        market?: { shop: { goods: Lot[] }; deals: Lot[] };
      }[];
    }[];
  type Lot = { takes: Record<string, number>; gives: Record<string, unknown> };
  for (const p of old)
    for (const o of p.options) {
      if (o.left === 'mod') Object.assign(o, { left: 'part', name: 'Take out the rare part' });
      if (p.id === 'shipyard')
        Object.assign(p, {
          description: p.description.replace(
            'Take a mod for the ark and be gone, or beat the guards and take what is in the stores too',
            'Copy the plans of a rare part and be gone, or beat the guards and have one fitted',
          ),
        });
      if (o.name === 'Take a mod') Object.assign(o, { name: 'Copy the plans', gives: { plans: 1 } });
      else if (o.gives?.mods) {
        delete o.gives.mods;
        if (!o.holds) o.gives.refits = 1;
      }
      if (o.name === 'Take the yard') delete o.gives!.metal;
      for (const lot of o.market ? [...o.market.shop.goods, ...o.market.deals] : [])
        if (lot.gives.mods)
          Object.assign(lot, {
            takes: lot.takes.crew ? { metal: 40, crew: 10 } : { metal: 60 },
            gives: { refit: true },
          });
    }
  assert.notDeepEqual(old, places);
  assert.deepEqual((withMods({ places: old as unknown as Json }).files[RULES] as { places: unknown }).places, places);
});

test('migration 44: tweaked places of the campaign get the relay stations, which take the place of a derelict and some wrecks', () => {
  const file = 'config/campaign.json',
    { places } = loadConfig(fsRead).campaign,
    relay = places.find((p) => p.id === 'relay')!;
  const migrated = (list: object[]) =>
    migrateTweaks({ [file]: { places: list as Json[] } }, 43).files[file] as unknown as { places: typeof places };
  const wreck = places.find((p) => p.id === 'last-ark')!; // (of a later migration)
  const before = places
      .filter((p) => p !== relay)
      .map((p) => (['derelict', 'wrecks'].includes(p.id) ? { ...p, count: 2 } : p)),
    now = migrated(before).places;
  assert.deepEqual(
    [...now].sort((a, b) => a.id.localeCompare(b.id)),
    [...places].sort((a, b) => a.id.localeCompare(b.id)),
  );
  const own = places.filter((p) => p.id === 'wrecks').map((p) => ({ ...p, count: 5 }));
  assert.deepEqual(migrated(own).places, [...own, relay, wreck], "a number of the player's own stays");
  assert.deepEqual(migrated([{ ...relay, count: 1 }, ...before]).places, [{ ...relay, count: 1 }, ...before]);
});

/** The rebels' world of the campaign, and what migration 45 makes of it with this description. */
function rebelWorld() {
  const world = loadConfig(fsRead).campaign.places.find((p) => p.lastBattle?.rebels)!;
  const migrated = (description: string) =>
    migrateTweaks({ 'config/campaign.json': { places: [{ ...world, description }] as unknown as Json[] } }, 44).files;
  return { world, migrated };
}

test('migration 45: the rebels keep the first of their tweaked colours', () => {
  const migrated = (render: { [key: string]: Json }) => migrateTweaks({ 'config/game.json': { render } }, 44).files;
  assert.deepEqual(migrated({ rebelColors: ['#112233', '#445566'], maxZoom: 2 }), {
    'config/game.json': { render: { rebelColor: '#112233', maxZoom: 2 } },
  });
  assert.deepEqual(migrated({ maxZoom: 2 }), { 'config/game.json': { render: { maxZoom: 2 } } });
});

test("migration 45: the rebels' world says that they come one at a time", () => {
  const { world, migrated } = rebelWorld();
  assert.deepEqual(
    migrated('This world never gave in. Free it, and three rebel ships fight on your side against the flagship.'),
    { 'config/campaign.json': { places: [world] } },
  );
});

test("migration 45: the player's own words for the rebels' world stay", () => {
  const { world, migrated } = rebelWorld();
  assert.deepEqual(migrated('Mine'), { 'config/campaign.json': { places: [{ ...world, description: 'Mine' }] } });
});

/** The places of the campaign, its colony as it was before migration 46, and what that makes of tweaked places. */
function colonyBefore() {
  const { places } = loadConfig(fsRead).campaign,
    colony = places.find((p) => p.id === 'colony')!,
    { homeworld: _, ...plain } = colony;
  const migrated = (list: object[]) =>
    (
      migrateTweaks({ 'config/campaign.json': { places: list as Json[] } }, 45).files[
        'config/campaign.json'
      ] as unknown as { places: typeof places }
    ).places;
  const before = { ...plain, count: 2, description: colony.description.replace('A world', 'A colony') };
  assert.notEqual(before.description, colony.description);
  return { places, colony, before, migrated };
}

test('migration 46: the colonies in tweaked places of the campaign are homeworlds, and there are three', () => {
  const { places, colony, before, migrated } = colonyBefore();
  assert.deepEqual(migrated(places.map((p) => (p === colony ? before : p))), places);
});

test('migration 46: the nest makes way for the faction of its name', () => {
  const { places, migrated } = colonyBefore(),
    nest = places.find((p) => p.id === 'nest')!;
  assert.deepEqual(migrated([{ ...nest, names: ['The Brood', 'Mother of Spores'] }]), [nest]);
});

test('migration 46: colonies keep the number and the words that the player gave them', () => {
  const { before, migrated } = colonyBefore(),
    own = { ...before, count: 5, description: 'Mine.' };
  assert.deepEqual(migrated([own]), [{ ...own, homeworld: true }]);
});

test('migration 46: a colony that the player made no homeworld stays none', () => {
  const { colony, migrated } = colonyBefore();
  assert.deepEqual(migrated([{ ...colony, homeworld: false }]), [{ ...colony, homeworld: false }]);
});

/** The places of the campaign, that of the last ark's wreck, and what migration 47 makes of tweaked places. */
function wreckPlaces() {
  const { places } = loadConfig(fsRead).campaign,
    wreck = places.find((p) => p.insteadOf)!;
  const migrated = (list: object[]) => migrateTweaks({ 'config/campaign.json': { places: list as Json[] } }, 46).files;
  return { places, wreck, migrated };
}

test('migration 47: tweaked places of the campaign get the wreck of the last ark', () => {
  const { places, wreck, migrated } = wreckPlaces(),
    others = places.filter((p) => p !== wreck);
  assert.deepEqual(migrated(others), { 'config/campaign.json': { places: [...others, wreck] } });
});

test('migration 47: tweaked places that have the wreck keep their own', () => {
  const { wreck, migrated } = wreckPlaces(),
    own = [{ id: wreck.insteadOf }, { ...wreck, count: 2 }];
  assert.deepEqual(migrated(own), { 'config/campaign.json': { places: own } });
});

test('migration 47: tweaked places without the wrecks that it stands in for do not get it', () => {
  const { migrated } = wreckPlaces();
  assert.deepEqual(migrated([{ id: 'mine', count: 1 }]), {
    'config/campaign.json': { places: [{ id: 'mine', count: 1 }] },
  });
});

/** The nest of the campaign, the same with this much extra crew for its beast, and what migration 48 makes of a tweaked one. */
function nestBefore() {
  const { places } = loadConfig(fsRead).campaign,
    nest = places.find((p) => p.id === 'nest')!;
  const crewed = (crew: number) => ({
    ...nest,
    options: nest.options.map((o) => ({ ...o, guards: { ...o.guards, multiply: { crew } } })),
  });
  const migrated = (place: object) =>
    (
      migrateTweaks({ 'config/campaign.json': { places: [place] as Json[] } }, 47).files[
        'config/campaign.json'
      ] as unknown as { places: typeof places }
    ).places;
  return { nest, crewed, migrated };
}

test('migration 48: the beast of a tweaked nest has less extra crew', () => {
  const { nest, crewed, migrated } = nestBefore();
  assert.deepEqual(
    migrated({
      ...crewed(2),
      description: nest.description.replace('harder to kill than', 'twice as hard to kill as'),
    }),
    [nest],
  );
});

test('migration 48: a nest keeps the extra crew and the words that the player gave it', () => {
  const { crewed, migrated } = nestBefore(),
    own = { ...crewed(3), description: 'Mine.' };
  assert.deepEqual(migrated(own), [own]);
});

{
  const file = 'config/campaign.json',
    TALON = 'config/ships/talon_interceptor.json';
  /** The signatures as the campaign listed them before migration 50. */
  const listed = () => Object.entries(structuredClone(SIGNATURES)).map(([ship, signature]) => ({ ship, ...signature }));
  const own = { name: 'Own', description: 'Own', change: { primary: { type: 'projectile', damage: 3 } } };
  const moved = (signatures: Json, files: TweakFiles = {}) => migrateTweaks({ ...files, [file]: { signatures } }, 49);
  /** The ship files with this in the Talon's in place of its own signature: as the game had them, or as a mod without any has them. */
  const served =
    (signature?: Json) =>
    (path: string): Json => {
      const file = fsRead(path);
      return path === TALON ? { ...file, signature } : file;
    };
  /** The Talon's signature on such a server, once a tweaked list with this one in it has been moved. */
  function talons(signature: Json, server?: Json) {
    const { files } = moved(listed().map((s) => (s.ship === 'talon_interceptor' ? { ship: s.ship, ...signature } : s)));
    return loadConfig(tweakedReadJson(served(server), files), (problems) =>
      assert.fail(describeProblems(problems)),
    ).ships.find((s) => s.id === 'talon_interceptor')!.signature;
  }

  test("migration 50: a list of signatures like the game's leaves no tweak", () => {
    assert.deepEqual(moved(listed()), {
      files: {},
      version: CONFIG_VERSION,
      warnings: [],
      changed: true,
      settings: {},
    });
  });

  test("migration 50: a changed signature moves to its ship's file, beside the other tweaks there", () => {
    const list = listed();
    list.find((s) => s.ship === 'talon_interceptor')!.name = 'Mine';
    assert.deepEqual(moved(list, { [TALON]: { crew: 9 } }).files, {
      [TALON]: { crew: 9, signature: { ...SIGNATURES.talon_interceptor, name: 'Mine' } },
    });
  });

  test('migration 50: a signature for the other ability keeps nothing of the one that the game had', () => {
    assert.deepEqual(talons(own, SIGNATURES.talon_interceptor), own);
  });

  test('migration 50: a changed signature is whole on a server whose ship has none', () => {
    const mine = { ...SIGNATURES.talon_interceptor, name: 'Mine' };
    assert.deepEqual(talons(mine), mine);
  });

  test('migration 50: a ship whose signature was taken out of the list stays without one', () => {
    assert.deepEqual(moved(listed().filter((s) => s.ship !== 'talon_interceptor')).files, {
      [TALON]: { signature: null },
    });
  });

  test('migration 50: of two signatures for one ship the first counts, as it did', () => {
    assert.deepEqual(moved([...listed(), { ...listed()[0], name: 'Second' }]).files, {});
  });

  test("migration 50: a list that was removed leaves the game's signatures", () => {
    assert.deepEqual(migrateTweaks({ [file]: { signatures: null } }, 49).files, {});
  });

  test('migration 50: the other tweaks of the campaign stay', () => {
    assert.deepEqual(migrateTweaks({ [file]: { signatures: listed(), retreat: 3 } }, 49).files, {
      [file]: { retreat: 3 },
    });
  });

  for (const [what, path, ship] of [
    ['has the name of its id', 'config/ships/raft.json', { id: 'raft', crew: 5 }],
    ['has another name', 'config/ships/my_raft.json', { id: 'raft', crew: 5 }],
  ] as const) {
    test(`migration 50: the signature of a ship that the player added goes to its file, which ${what}`, () => {
      assert.deepEqual(moved([...listed(), { ship: 'raft', ...own }], { [path]: ship }).files, {
        [path]: { ...ship, signature: own },
      });
    });
  }

  test('migration 50: a ship of the game that the player gave another id has the signature listed for that', () => {
    const list = listed().map((s) => (s.ship === 'talon_interceptor' ? { ...s, ship: 'talon2' } : s));
    assert.deepEqual(moved(list, { [TALON]: { id: 'talon2' } }).files, { [TALON]: { id: 'talon2' } });
  });

  test("migration 50: the signature of a ship that isn't in the tweaks, as a mod may have it, is kept for that", () => {
    assert.deepEqual(moved([...listed(), { ship: 'raft', ...own }]).files, {
      'config/ships/raft.json': { signature: own },
    });
  });

  test('migration 50: a signature for no ship leaves a file of that name, whose ship has another id, alone', () => {
    const files = {
      'config/ships/raft.json': { id: 'boat' },
      'config/ships/index.json': { ships: { added: ['raft'] } },
    };
    assert.deepEqual(moved([...listed(), { ship: 'raft', ...own }, { ship: 'index', ...own }], files).files, files);
  });

  for (const id of ['index', '../raft']) {
    test(`migration 50: a signature for "${id}", which can be no ship, goes`, () =>
      assert.deepEqual(moved([...listed(), { ship: id, ...own }]).files, {}));
  }

  test('migration 50: the ship list is no ship', () => {
    const list = { 'config/ships/index.json': { ships: { removed: ['hive_kraken'] } } };
    assert.deepEqual(moved(listed(), list).files, list);
  });
}

{
  const one = { thrust: 'KeyW', down: 'KeyS', left: 'KeyA', right: 'KeyD', primary: 'KeyF', secondary: 'KeyG' };
  const two = {
    thrust: 'ArrowUp',
    down: 'ArrowDown',
    left: 'ArrowLeft',
    right: 'ArrowRight',
    primary: 'Period',
    secondary: 'Slash',
  };
  const before = 1 + MIGRATIONS.findIndex(({ note }) => note.startsWith('the keys are picked')); // (the version)
  const move = (controls: Json, files = {}) => migrateTweaks({ ...files, 'config/controls.json': controls }, before);
  /** The keys that become the player's own, with no tweak left and nothing to tell them. */
  const own = (controls: Json) => {
    const m = move(controls);
    assert.deepEqual([m.files, m.warnings, m.settings.keyLayout], [{}, [], 'custom']);
    return m.settings.customKeys;
  };
  /** A word in place of one of player 2's keys, and one in place of the pause key. */
  const slips = () =>
    move(
      {
        players: [
          { ...one, thrust: 'KeyE' },
          { ...two, thrust: 'ArrowUpp' },
        ],
        pause: 'Esc',
      },
      { 'config/teams.json': { budgetStep: 10 } },
    );

  test("keys saved as a tweak become the player's own, as they were", () => {
    assert.deepEqual(own({ players: [{ ...one, thrust: 'KeyE', _old: 'KeyW' }, two], mute: 'KeyN' }), {
      players: [{ ...one, thrust: 'KeyE' }, two],
      mute: 'KeyN',
    });
  });

  test('players whose keys were not tweaked keep the ones they had then', () => {
    // Player 2 had the arrows then, so a key like this one did nothing else.
    assert.deepEqual(own({ pause: 'KeyI' }), { players: [one, two], pause: 'KeyI' });
  });

  test('a use that was saved with no key at all stays without one', () => {
    assert.deepEqual(own({ mute: null }), { players: [one, two], mute: null });
  });

  test('a saved word that is no key costs only the player who has it theirs', () => {
    const m = slips();
    assert.deepEqual(
      [m.files, m.settings.customKeys],
      [{ 'config/teams.json': { budgetStep: 10 } }, { players: [{ ...one, thrust: 'KeyE' }, two] }],
    );
  });

  test('a player is told of saved keys that do not exist', () => {
    assertWarns(slips().warnings, "Some of the keys in your tweaks don't exist");
  });

  test("when no saved key exists, none become the player's own, and they are told", () => {
    const none = move({ pause: 'Esc' });
    assert.deepEqual([none.settings, none.warnings.length], [{}, 1]);
  });

  test('tweaks without keys set none', () => {
    assert.deepEqual(migrateTweaks({}, before).settings, {});
  });

  for (const [what, version, mute] of [
    ['from before the Settings page had keys', before, 'KeyN'],
    ['of today', CONFIG_VERSION, 'KeyN'],
    ['of the first version, with a word that is no key', 1, 'Nope'],
  ] as const) {
    test(`keys in someone else's file ${what} do not become the player's own`, () => {
      const theirs = parseTweaks(JSON.stringify(exportTweaks({ 'config/controls.json': { mute } }, version)));
      assert.deepEqual(
        [theirs.files, theirs.warnings],
        [{}, ['The keys are picked on the Settings page now, which these leave as it is.']],
      );
    });
  }
}

test('migration 49: a saved friendlyFire goes on under its new name', () => {
  const r = migrateTweaks({ 'config/game.json': { combat: { friendlyFire: false } } }, 48),
    problems: string[] = [];
  const { game } = loadConfig(tweakedReadJson(fsRead, r.files), (ps) => problems.push(...ps.map((p) => p.message)));
  assert.deepEqual([game.combat.ownShotsHurt, problems, r.warnings], [false, [], []]);
});

{
  const CAMPAIGN = 'config/campaign.json',
    MISSIONS = 'config/missions.json';
  const before = 1 + MIGRATIONS.findIndex(({ note }) => note.startsWith('missions, the goals of two teams')); // (the version)
  const moved = (campaign: Json) => migrateTweaks({ [CAMPAIGN]: campaign }, before);

  test('saved tweaks of missions, goals, convoys, wrecks and ships to protect move to the file of the missions', () => {
    const { list } = loadConfig(fsRead).missions,
      parts = { goals: { tug: { wrecks: 3 } }, convoys: { speed: 90 }, tugs: { mass: 20 }, wards: { hp: 300 } };
    const { files, warnings } = moved({ missions: list.slice(1), ...parts });
    assert.deepEqual([files, warnings], [{ [MISSIONS]: { list: list.slice(1), ...parts } }, []]);
    // (The gauntlet has the mission that is gone, and says so.)
    const { missions } = loadConfig(tweakedReadJson(fsRead, files), (problems) =>
      assert.deepEqual(
        problems.filter((p) => !p.harmless),
        [],
      ),
    );
    assert.deepEqual(
      [missions.list.length, missions.goals.tug.wrecks, missions.convoys.speed, missions.tugs.mass, missions.wards.hp],
      [list.length - 1, 3, 90, 20, 300],
    );
  });

  test('saved tweaks of the rest of the campaign, its flagship, platforms and mines too, stay where they are', () => {
    const rest = { flagship: { name: 'Mine' }, platforms: { hp: 9 }, mines: { damage: 5 }, countdown: 2 };
    assert.deepEqual(moved({ ...rest, tugs: { mass: 20 } }).files, {
      [CAMPAIGN]: rest,
      [MISSIONS]: { tugs: { mass: 20 } },
    });
    assert.deepEqual(moved(rest).files, { [CAMPAIGN]: rest });
  });
}

{
  const TEAMS = 'config/teams.json';
  const before = 1 + MIGRATIONS.findIndex(({ note }) => note.startsWith('team battles are gone')); // (the version)

  test('a saved budget of the melee goes on as the only one there is', () => {
    const { files, warnings } = migrateTweaks({ [TEAMS]: { meleeBudget: 90, budgetStep: 10 } }, before);
    assert.deepEqual([files, warnings], [{ [TEAMS]: { defaultBudget: 90, budgetStep: 10 } }, []]);
  });

  test('saved tweaks of the team battles that are gone go, each with a warning', () => {
    const { files, warnings } = migrateTweaks(
      {
        [TEAMS]: {
          defaultBudget: 150,
          survivorKeepsCrew: false,
          survivorKeepsEnergy: true,
          intermissionSeconds: 9,
          minBudget: 10,
        },
      },
      before,
    );
    assert.deepEqual(files, { [TEAMS]: { minBudget: 10 } });
    assert.equal(warnings.length, 4);
    assert.ok(warnings[0].includes('team battles'), warnings[0]);
  });

  test('the budget of the melee does not get lost to that of a team battle', () => {
    assert.deepEqual(migrateTweaks({ [TEAMS]: { defaultBudget: 150, meleeBudget: 90 } }, before).files, {
      [TEAMS]: { defaultBudget: 90 },
    });
  });
}

{
  const LATTICE = 'config/ships/shard_lattice.json',
    before = 1 + MIGRATIONS.findIndex(({ note }) => note.startsWith('a leech drains a set amount')); // (the version)
  const moved = (files: Parameters<typeof migrateTweaks>[0]) => migrateTweaks(files, before);

  test('a saved time that a leech drains becomes the energy it drained in that time', () => {
    assert.deepEqual(moved({ [LATTICE]: { secondary: { drainTime: 10 } } }).files, {
      [LATTICE]: { secondary: { drainTotal: 40 } },
    });
  });

  test('a leech that a player made drain faster drains as much in all as it did', () => {
    assert.deepEqual(moved({ [LATTICE]: { secondary: { drainPerSecond: 7 } } }).files, {
      [LATTICE]: { secondary: { drainPerSecond: 7, drainTotal: 42 } },
    });
  });

  const leech = { type: 'summon', drone: 'leech' };
  /** What was saved of a ship, and the drainTotal that it needs for the same drain. */
  const LEECHES: Record<string, [file: string, saved: Record<string, unknown>, now: Record<string, unknown>]> = {
    'on another ship': [
      'iron_swarm',
      { primary: { ...leech, drainPerSecond: 5, drainTime: 3 } },
      { primary: { ...leech, drainPerSecond: 5, drainTotal: 15 } },
    ],
    'on another ship, for the usual time': [
      'iron_swarm',
      { secondary: { ...leech, drainPerSecond: 8 } },
      { secondary: { ...leech, drainPerSecond: 8, drainTotal: 48 } },
    ],
    'in a signature': [
      'iron_swarm',
      { signature: { change: { secondary: { ...leech, drainTime: 3 } } } },
      { signature: { change: { secondary: { ...leech, drainTotal: 12 } } } },
    ],
    'on another ship, faster in its signature': [
      'iron_swarm',
      { secondary: leech, signature: { change: { secondary: { drainPerSecond: 8 } } } },
      { secondary: leech, signature: { change: { secondary: { drainPerSecond: 8, drainTotal: 48 } } } },
    ],
    'faster in the signature of its own ship': [
      'shard_lattice',
      { signature: { change: { secondary: { drainPerSecond: 8 } } } },
      { signature: { change: { secondary: { drainPerSecond: 8, drainTotal: 48 } } } },
    ],
    'faster, and for longer in its signature': [
      'shard_lattice',
      { secondary: { drainPerSecond: 8 }, signature: { change: { secondary: { drainTime: 10 } } } },
      { secondary: { drainPerSecond: 8, drainTotal: 48 }, signature: { change: { secondary: { drainTotal: 80 } } } },
    ],
  };
  for (const [what, [id, saved, now]] of Object.entries(LEECHES)) {
    const file = `config/ships/${id}.json`;
    test(`a saved leech ${what} drains as much as it did`, () =>
      assert.deepEqual(moved({ [file]: saved }).files, { [file]: now }));
  }

  test('a saved tweak of something else about the leech leaves its drain to the game', () => {
    assert.deepEqual(moved({ [LATTICE]: { secondary: { energyCost: 9 } } }).files, {
      [LATTICE]: { secondary: { energyCost: 9 } },
    });
  });

  test('what a held ability of a ship costs by the second stays as it was saved', () => {
    const files = {
      'config/ships/dominion_wedge.json': { primary: { drainPerSecond: 3 }, secondary: { drainPerSecond: 3 } },
      [LATTICE]: { secondary: { type: 'channel', drainPerSecond: 3 } },
    };
    assert.deepEqual(moved(structuredClone(files)).files, files);
  });
}

test('saved jokes from when they were called roasts are kept', () => {
  const before = 1 + MIGRATIONS.findIndex(({ note }) => note.includes('are called jokes, not roasts')),
    lines = { topSpeedFraction: 0.2, asteroid: ['{ship} hit a rock'] };
  const { files, warnings } = migrateTweaks({ 'config/game.json': { roasts: lines } }, before);
  assert.deepEqual([files, warnings], [{ 'config/game.json': { jokes: lines } }, []]);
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
