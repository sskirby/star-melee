import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { checkTweakFiles, mergePatch, diffPatch, findNull, tweakedReadJson, TweakStore, TWEAKS_KEY, exportTweaks, parseTweaks, countFightFiles, applyTweak, tweakFor } from '../src/tweaks.ts';
import { browserReadJson, DownloadError, loadConfig, readJsonWithin } from '../src/config.ts';
import { MIGRATIONS, CONFIG_VERSION, migrateTweaks } from '../src/migrations.ts';
import type { Migration } from '../src/migrations.ts';
import type { CampaignPlace, GameConfig, Json } from '../src/types.ts';
import { rollTheme } from '../src/theme.ts';
import { ability, memoryStorage } from './helpers.ts';

const fsRead = async (path: string) => {
  let text: string;
  try { text = await readFile(new URL(`../${path}`, import.meta.url), 'utf8'); } catch { throw new Error(`Could not load ${path} (404)`); }
  try { return JSON.parse(text); } catch (e) { throw new Error(`${path} is not valid JSON: ${(e as Error).message}`); }
};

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

test('a key named __proto__ cannot slip in settings past the checks', async () => {
  // (JSON.parse, as for a saved or imported tweak: in an object literal, __proto__ is not a key.)
  const sneaky = JSON.parse('{"crew": 30, "__proto__": {"crewMax": "lots"}, "energy": {"__proto__": {"start": "full"}}}');
  const merged = mergePatch({ crew: 10, energy: { max: 5 } }, sneaky);
  assert.deepEqual([merged.crew, merged.crewMax, merged.energy.start], [30, undefined, undefined]);
  assert.equal(Object.getPrototypeOf(merged), Object.prototype);
  assert.equal(diffPatch({ crew: 10 }, JSON.parse('{"crew": 11, "__proto__": {"crewMax": 5}}')).crewMax, undefined);
  // Nor in a mod's own file.
  const talon = 'config/ships/talon_interceptor.json';
  const { ships } = await loadConfig(async (path) => (path === talon ? { ...(await fsRead(path)), ...JSON.parse('{"__proto__": {"extra": 1}}') } : fsRead(path)));
  assert.equal((ships.find((s) => s.id === 'talon_interceptor') as unknown as { extra?: number }).extra, undefined);
});

test('findNull points at nulls, which a merge patch would read as deletes', () => {
  assert.equal(findNull({ a: { b: [1, null] } }), 'a.b[1]');
  assert.equal(findNull({ a: 1 }), null);
});

test('tweakedReadJson applies tweaks to the real config, and can add a ship', async () => {
  const files = {
    'config/game.json': { arena: { width: 1000 } },
    'config/ships/index.json': { ships: ['talon_interceptor', 'my_ship'] },
    'config/ships/my_ship.json': { ...(await fsRead('config/ships/talon_interceptor.json')), id: 'my_ship', name: 'Mine', crew: 99 },
  };
  const config = await loadConfig(tweakedReadJson(fsRead, files));
  assert.equal(config.game.arena.width, 1000);
  assert.equal(config.game.arena.height, (await fsRead('config/game.json')).arena.height);
  assert.deepEqual(config.ships.map((s) => s.id), ['talon_interceptor', 'my_ship']);
  assert.equal(config.ships[1].crew, 99);
});

test('a ship list tweak says what was added, removed or moved, so ships the game gets later still show up', () => {
  const path = 'config/ships/index.json', later = { ships: ['new', 'a', 'b', 'c', 'newer'] };
  const cases: [saved: string[], tweak: object | undefined, later: string[]][] = [
    [['a', 'b', 'c'], undefined, ['new', 'a', 'b', 'c', 'newer']],
    [['a', 'b', 'c', 'mine'], { added: ['mine'] }, ['new', 'a', 'b', 'c', 'newer', 'mine']],
    [['a', 'c', 'mine'], { added: ['mine'], removed: ['b'] }, ['new', 'a', 'c', 'newer', 'mine']],
    [['mine', 'c', 'a'], { added: ['mine'], removed: ['b'], order: ['mine', 'c', 'a'] }, ['mine', 'c', 'a', 'new', 'newer']],
  ];
  for (const [ships, change, then] of cases) {
    const tweak = tweakFor(path, { ships: ['a', 'b', 'c'] }, { ships });
    assert.deepEqual(tweak, change && { ships: change });
    if (!tweak) continue;
    assert.deepEqual(applyTweak(path, { ships: ['a', 'b', 'c'] }, tweak), { ships });
    assert.deepEqual(applyTweak(path, later, tweak), { ships: then });
  }
  // A ship of the player's own that the game now has too is there once.
  assert.deepEqual(applyTweak(path, { ships: ['a', 'mine'] }, { ships: { added: ['mine'] } }), { ships: ['a', 'mine'] });
  // The same ship twice is left for the checks to refuse, and so is nonsense from an online host.
  assert.deepEqual(tweakFor(path, { ships: ['a'] }, { ships: ['a', 'a'] }), { ships: ['a', 'a'] });
  const nonsense = { ships: { added: 5, removed: {}, order: 'x' } };
  assert.deepEqual(applyTweak(path, { ships: ['a'] }, nonsense), nonsense);
});

test('a tweak that only removes settings the game needs is no tweak', () => {
  const game = { arena: { width: 1, height: 2 }, extra: 1 };
  assert.equal(tweakFor('config/game.json', game, { extra: 1 }), undefined);
  assert.deepEqual(tweakFor('config/game.json', game, { arena: { height: 3 } }), { arena: { height: 3 }, extra: null });
});

test('tweakedReadJson still reports broken JSON from the server', async () => {
  const read = tweakedReadJson(async () => { throw new Error('x.json is not valid JSON: oops'); }, { 'x.json': { a: 1 } });
  await assert.rejects(read('x.json'), /not valid JSON/);
});

test('TweakStore round-trips through storage, and export/import agree', () => {
  const mem = new Map<string, string>();
  const storage = memoryStorage(mem);
  const store = new TweakStore(storage);
  assert.deepEqual(store.load(), {});
  store.save({ 'config/game.json': { arena: { width: 5 } } });
  assert.deepEqual(store.load(), { 'config/game.json': { arena: { width: 5 } } });
  assert.deepEqual(parseTweaks(JSON.stringify(exportTweaks(store.load()))), { files: store.load(), warnings: [] });
  assert.equal(JSON.parse(mem.get('kirby-melee.tweaks')!).configVersion, CONFIG_VERSION);
  store.save({});
  assert.equal(mem.size, 0);
  storage.setItem('kirby-melee.tweaks', '{broken');
  assert.deepEqual(store.load(), {});
});

test('parseTweaks rejects files that are not tweak exports', () => {
  assert.throws(() => parseTweaks('nope'), /not valid JSON/);
  assert.throws(() => parseTweaks('{"a":1}'), /not a Star Melee tweaks export/);
  assert.throws(() => parseTweaks(JSON.stringify(exportTweaks({ '../evil.json': {} }))), /Unexpected file/);
  assert.throws(() => parseTweaks(JSON.stringify({ ...exportTweaks({}), version: 99 })), /newer version/);
  assert.throws(() => parseTweaks('{"format":"kirby-melee-tweaks","version":99,"tweaks":[]}'), /newer version/);
  assert.throws(() => parseTweaks(JSON.stringify(exportTweaks({ 'config/game.json': {} }, CONFIG_VERSION + 1))), /newer version/);
});

// Pretend the format changed twice since version 1.
const TEST_MIGRATIONS: Migration[] = [
  { note: 'colours -> colors, AI gets its own file', run: (m) => {
    m.rename('config/game.json', 'planet.colours', 'planet.colors');
    m.move('config/game.json', 'ai', 'config/ai.json', '');
  } },
  { note: 'turn rate halves, overcharge removed, ship renamed', run: (m) => {
    m.transform('config/ships/*.json', 'turnRate', (v) => v / 2);
    m.drop('config/ships/*.json', 'energy.overcharge', 'overcharge was removed');
    m.renameFile('config/ships/old.json', 'config/ships/new.json');
  } },
];

test('controls, sound, connection and campaign tweaks do not count as changing the fight', () => {
  assert.equal(countFightFiles(undefined), 0);
  assert.equal(countFightFiles({ 'config/controls.json': {}, 'config/sound.json': {}, 'config/net.json': {}, 'config/campaign.json': {} }), 0);
  for (const path of ['config/game.json', 'config/teams.json', 'config/gauntlet.json', 'config/ships/index.json', 'config/ships/my_ship.json']) assert.equal(countFightFiles({ [path]: {}, 'config/sound.json': {} }), 1, path);
});

test('tweaked signatures or grafts count as changing the fight, as the gauntlet has them', () => {
  assert.equal(countFightFiles({ 'config/campaign.json': { signatures: [] } }), 1);
  assert.equal(countFightFiles({ 'config/campaign.json': { blueprints: { grafts: { room: 1 } } } }), 1);
  assert.equal(countFightFiles({ 'config/campaign.json': { blueprints: { room: 1 } } }), 0);
});

test('tweaks to more files than any mod has are refused', () => {
  const files = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`config/ships/ship_${i}.json`, {}]));
  assert.doesNotThrow(() => checkTweakFiles(files(300)));
  assert.throws(() => checkTweakFiles(files(5000)), /more than 400 files/);
});

test('CONFIG_VERSION counts the migrations', () => {
  assert.equal(CONFIG_VERSION, 1 + MIGRATIONS.length);
  for (const m of MIGRATIONS) assert.equal(typeof m.run, 'function', m.note);
});

test('migration 9: a saved ship list becomes the ships added to it and removed from it', async () => {
  const path = 'config/ships/index.json', { ships } = await fsRead(path) as { ships: string[] };
  const migrated = (list: unknown) => migrateTweaks({ [path]: { ships: list } }, 8).files;
  assert.deepEqual(migrated([...ships, 'mine']), { [path]: { ships: { added: ['mine'] } } });
  assert.deepEqual(migrated(ships.slice(1)), { [path]: { ships: { removed: [ships[0]] } } });
  assert.deepEqual(migrated(ships), {}, 'nothing changed');
  const turned = ships.toReversed();
  assert.deepEqual(migrated(turned), { [path]: { ships: { order: turned } } });
  assert.deepEqual(migrated(['talon_interceptor']), { [path]: { ships: { removed: ships.filter((id) => id !== 'talon_interceptor') } } });
  // Saved when there were 24 ships: the 12 that came next were never taken out.
  const wave = ['grid_lightjet', 'variable_kestrel', 'psion_arbiter', 'formic_breaker', 'teardrop_probe', 'golden_improbability', 'red_marlin', 'ravager_hulk', 'hex_bloom', 'polite_disagreement', 'ragnarok_ark', 'nova_ascendant'];
  assert.deepEqual(migrated([...ships.filter((id) => !wave.includes(id)), 'mine']), { [path]: { ships: { added: ['mine'] } } });
  assert.deepEqual(migrated(null), { [path]: { ships: null } });
});

test('migration 10: a setting removed to turn something off stays off', () => {
  const r = migrateTweaks({
    'config/game.json': { combat: { friendlyFire: null }, match: { startOrbiting: null, endDelay: null }, render: { showGravityRings: null, quality: { high: { multisample: null }, low: { bloom: null } }, showPlayerRings: null }, asteroids: { layouts: { shower: { spread: null } } } },
    'config/sound.json': { vary: null, master: { reverb: null, lowpass: null, bassBoost: null }, events: null },
  }, 9);
  assert.deepEqual(r.files, {
    'config/game.json': { combat: { friendlyFire: false }, match: { startOrbiting: false, endDelay: null }, render: { quality: { high: { multisample: false }, low: { bloom: false } }, showPlayerRings: null }, asteroids: { layouts: { shower: { spread: 0 } } } },
    'config/sound.json': { vary: false, master: { reverb: false, lowpass: 0, bassBoost: 0 }, events: null, enabled: false },
  });
  assert.deepEqual(r.settings, { gravityRings: false }); // (migration 13 then takes it out of the config)
  assert.match(r.warnings.join(), /all sound is switched off/);
  const sound = migrateTweaks({ 'config/sound.json': { master: null } }, 9);
  assert.deepEqual([sound.files, sound.warnings], [{ 'config/sound.json': { master: { reverb: false } } }, []]);
  assert.deepEqual(migrateTweaks({ ['config/ships/talon_interceptor.json']: { crew: 5 } }, 9).files, { ['config/ships/talon_interceptor.json']: { crew: 5 } });
});

test('migration 10: removed asteroid layouts and central body types stay as they played', async () => {
  const game = async (patch: object) => (await loadConfig(tweakedReadJson(fsRead, migrateTweaks({ 'config/game.json': patch }, 9).files))).game;
  const shipped = await game({});
  const { belt } = shipped.asteroids.layouts;
  assert.deepEqual((await game({ asteroids: { layouts: null } })).asteroids.layouts, {});
  assert.deepEqual((await game({ asteroids: { layouts: { shower: null } } })).asteroids.layouts, { belt });
  const look = ({ variety }: typeof shipped) => [variety.centralBodyTypes, variety.centralBodyRadiusMultiplier];
  assert.deepEqual(look(await game({ variety: null })), [[], [1, 1]]);
  assert.deepEqual(look(await game({ variety: { centralBodyTypes: null } })), [[], shipped.variety.centralBodyRadiusMultiplier]);
  assert.deepEqual(look(await game({ variety: { centralBodyRadiusMultiplier: null } })), [shipped.variety.centralBodyTypes, [1, 1]]);
});

test('migration 13: what each player now sets for themselves leaves the tweaks for their settings', () => {
  const r = migrateTweaks({ 'config/game.json': { render: { showShipGauges: false, showGravityRings: false, showWayOut: false, cameraFov: 40 }, roasts: { enabled: false } } }, 12);
  assert.deepEqual(r.files, { 'config/game.json': { render: { cameraFov: 40 } } });
  assert.deepEqual(r.settings, { shipGauges: false, gravityRings: false, wayOut: false, roasts: false });
  assert.deepEqual(r.warnings, [], 'nothing is lost');
  const removed = migrateTweaks({ 'config/game.json': { render: { showWayOut: null } } }, 12);
  assert.deepEqual([removed.files, removed.settings], [{}, {}], 'one that was removed was as shipped');
  assert.deepEqual(migrateTweaks({ 'config/game.json': { render: null, roasts: { asteroid: ['x'] } } }, 12).files, { 'config/game.json': { render: null, roasts: { asteroid: ['x'] } } });
});

test('the settings in old saved tweaks are found once, and those in a file to import only pointed out', () => {
  const files = { 'config/game.json': { roasts: { enabled: false } } };
  const storage = memoryStorage(new Map());
  const old = JSON.stringify(exportTweaks(files, 12));
  storage.setItem(TWEAKS_KEY, old);
  const store = new TweakStore(storage);
  assert.deepEqual([store.load(), store.settings], [{}, { roasts: false }]);
  assert.deepEqual([store.load(), store.settings], [{}, {}]);
  const imported = parseTweaks(old);
  assert.deepEqual(imported.files, {});
  assert.match(imported.warnings.join(), /Settings page/);
});

test('a slip in a ship list change written by hand is refused', async () => {
  for (const ships of [{ add: ['talon_interceptor'] }, { added: 'talon_interceptor' }]) {
    await assert.rejects(loadConfig(tweakedReadJson(fsRead, { 'config/ships/index.json': { ships } })), /ships must be a list, not an object/);
  }
});

test('migrations run in order from the saved version, and say what they dropped', () => {
  const v1 = {
    'config/game.json': { planet: { colours: ['#fff'] }, ai: { skill: 2 } },
    'config/ships/a.json': { turnRate: 200, energy: { overcharge: 3, max: 9 } },
    'config/ships/old.json': { crew: 5 },
  };
  const r = migrateTweaks(v1, 1, TEST_MIGRATIONS);
  assert.equal(r.version, 3);
  assert.ok(r.changed);
  assert.deepEqual(r.files, {
    'config/game.json': { planet: { colors: ['#fff'] } },
    'config/ai.json': { skill: 2 },
    'config/ships/a.json': { turnRate: 100, energy: { max: 9 } },
    'config/ships/new.json': { crew: 5 },
  });
  assert.equal(r.warnings.length, 1);
  assert.match(r.warnings[0], /energy\.overcharge in config\/ships\/a\.json: overcharge was removed/);
  // From version 2 only the second step runs.
  assert.deepEqual(migrateTweaks({ 'config/ships/a.json': { turnRate: 50 } }, 2, TEST_MIGRATIONS).files, { 'config/ships/a.json': { turnRate: 25 } });
  // Current tweaks pass straight through.
  assert.equal(migrateTweaks(v1, 3, TEST_MIGRATIONS).changed, false);
});

test('migration 2: an absolute roasts.minSpeed is dropped with a warning, the rest of roasts is kept', () => {
  const r = migrateTweaks({ 'config/game.json': { roasts: { minSpeed: 300, asteroid: ['Oops, {ship}.'] } } }, 1);
  assert.equal(r.version, CONFIG_VERSION);
  assert.deepEqual(r.files, { 'config/game.json': { roasts: { asteroid: ['Oops, {ship}.'] } } });
  assert.equal(r.warnings.length, 1);
  assert.match(r.warnings[0], /roasts\.minSpeed in config\/game\.json: .*topSpeedFraction/);
  assert.deepEqual(migrateTweaks({ 'config/game.json': { roasts: { minSpeed: 300 } } }, 1).files, {});
});

test('migration 3: ability cooldowns are dropped with a warning, the rest of the ability is kept', () => {
  const r = migrateTweaks({ 'config/ships/red_marlin.json': { primary: { cooldown: 0.5, damage: 3 }, secondary: { cooldown: 1 } } }, 2);
  assert.equal(r.version, CONFIG_VERSION);
  assert.deepEqual(r.files, { 'config/ships/red_marlin.json': { primary: { damage: 3 } } });
  assert.equal(r.warnings.length, 2);
  assert.match(r.warnings[0], /primary\.cooldown in config\/ships\/red_marlin\.json: .*energy/);
});

test('migration 4: asteroids.count becomes a range, and a tweaked variety.asteroidCount moves there', () => {
  const r = migrateTweaks({ 'config/game.json': { variety: { asteroidCount: [5, 8], planetSize: [1, 2] }, asteroids: { count: 30, minRadius: 10 } } }, 3);
  assert.equal(r.version, CONFIG_VERSION);
  assert.deepEqual(r.files, { 'config/game.json': { variety: { centralBodyRadiusMultiplier: [1, 2] }, asteroids: { count: [5, 8], minRadius: 10 } } }); // (migration 5 then renames planetSize)
  assert.equal(r.warnings.length, 0);
  // An exact count becomes [n, n].
  assert.deepEqual(migrateTweaks({ 'config/game.json': { asteroids: { count: 30 } } }, 3).files, { 'config/game.json': { asteroids: { count: [30, 30] } } });
  // The scattered layout's orbitalFraction has nowhere to go: dropped, with a warning.
  const dropped = migrateTweaks({ 'config/game.json': { asteroids: { orbitalFraction: [0.5, 1] } } }, 3);
  assert.deepEqual(dropped.files, {});
  assert.match(dropped.warnings[0], /asteroids\.orbitalFraction .*belt/);
  // A deleted variety.asteroidCount (null in a merge patch) is not carried over as a deleted asteroids.count.
  assert.deepEqual(migrateTweaks({ 'config/game.json': { variety: { asteroidCount: null } } }, 3).files['config/game.json'] ?? {}, {});
});

test('migrated asteroid tweaks from the old format load and type-check', async () => {
  for (const tweak of [{ asteroids: { count: 30 } }, { variety: { asteroidCount: null } }, { variety: { asteroidCount: [5, 8] } }]) {
    const { files } = migrateTweaks({ 'config/game.json': tweak }, 3);
    const { game } = await loadConfig(tweakedReadJson(fsRead, files));
    assert.ok(Array.isArray(game.asteroids.count) && game.asteroids.count.length === 2, JSON.stringify(tweak));
  }
});

test('migration 5: planet tweaks move to centralBody, with the fields named after it and the roast placeholder', () => {
  const r = migrateTweaks({
    'config/game.json': {
      planet: { mass: 9000000, slingshot: { radius: 3 } },
      variety: { planetSize: [1, 1.5], nebulaPalettes: 2 },
      ai: { planetSafetyMargin: 50, reactionTime: 0.2 },
      asteroids: { spawnMinDistanceFromPlanet: 400 },
      roasts: { planet: ['{ship} met {planet}. {planet} won.'], asteroid: ['{ship} hit a rock near {planet}.'] },
    },
    'config/ships/a.json': { planet: 1 },
  }, 4);
  assert.equal(r.version, CONFIG_VERSION);
  assert.deepEqual(r.warnings, []);
  assert.deepEqual(r.files, {
    'config/game.json': {
      centralBody: { mass: 9000000, slingshot: { radiusMultiplier: 3 } },
      variety: { centralBodyRadiusMultiplier: [1, 1.5], nebulaPalettes: 2 },
      ai: { centralBodySafetyMargin: 50, reactionTime: 0.2 },
      asteroids: { spawnMinDistanceFromCentralBody: 400 },
      roasts: { centralBody: ['{ship} met {body}. {body} won.'], asteroid: ['{ship} hit a rock near {body}.'] },
    },
    'config/ships/a.json': { planet: 1 }, // only game.json is touched
  });
});

test('migration 5: a tweaked list of planet types is kept, with a warning that it has no stars or black holes', () => {
  // Arrays in a tweak replace the shipped list whole, so the new star and black hole types aren't in it.
  const r = migrateTweaks({ 'config/game.json': { variety: { planetTypes: [{ type: 'ice' }] } } }, 4);
  assert.deepEqual(r.files, { 'config/game.json': { variety: { centralBodyTypes: [{ type: 'ice' }] } } });
  assert.equal(r.warnings.length, 1);
  assert.match(r.warnings[0], /no stars or black holes/);
});

test('migration 6: tweaked "_doc" notes and combat.respawnInvulnerability are dropped, with a warning', () => {
  const r = migrateTweaks({
    'config/game.json': { _doc: 'mine', centralBody: { slingshot: { _doc: 'x', radius: 3 } }, render: { quality: { _doc: 'y' } }, hazardLevels: { _doc: 'h' }, combat: { respawnInvulnerability: 2, repeatsPerSecond: 6 } },
    'config/teams.json': { _doc: 'z' },
    'config/net.json': { maxSpectators: 2 },
  }, 5);
  assert.equal(r.version, CONFIG_VERSION);
  assert.deepEqual(r.files, {
    'config/game.json': { centralBody: { slingshot: { radiusMultiplier: 3 } }, combat: { repeatsPerSecond: 6 } },
    'config/net.json': { maxSpectators: 2 },
  });
  assert.equal(r.warnings.length, 6);
  assert.match(r.warnings.join('\n'), /_doc in config\/teams\.json/);
  assert.match(r.warnings.join('\n'), /respawnInvulnerability/);
});

test('migration 7: the central body\'s look tweaks are dropped, and switching variety off becomes a single type at size 1', () => {
  // Variety on: the look fields were ignored (or a fallback no shipped type needed), so they go (with a warning each); variety.enabled: true goes quietly.
  const on = migrateTweaks({ 'config/game.json': { centralBody: { name: 'Mine', clouds: 0.2, mass: 9000000 }, asteroids: { color: '#123456', count: [3, 4] }, variety: { enabled: true } } }, 6);
  assert.equal(on.version, CONFIG_VERSION);
  assert.deepEqual(on.files, { 'config/game.json': { centralBody: { mass: 9000000 }, asteroids: { count: [3, 4] } } });
  assert.equal(on.warnings.length, 3);
  assert.match(on.warnings.join('\n'), /centralBody\.name.*variety\.centralBodyTypes/);

  // Variety off: their fixed body, their tweaks over what shipped, becomes the only type.
  const off = migrateTweaks({ 'config/game.json': { centralBody: { name: 'Mine', look: 'ice', kind: 'star', seed: 3, radius: 80 }, asteroids: { color: '#123456' }, variety: { enabled: false } } }, 6);
  assert.deepEqual(off.files, {
    'config/game.json': {
      centralBody: { radius: 80 },
      variety: {
        centralBodyTypes: [{
          type: 'ice', kind: 'star', names: ['Mine'], palettes: [['#2b6fb3', '#3f8f5a', '#c9b27a', '#e8e8f0']], atmosphereColors: ['#6ab8ff'],
          clouds: 0.75, rotationSpeed: 6, asteroidColors: ['#123456'],
        }],
        centralBodyRadiusMultiplier: [1, 1],
      },
    },
  });
  assert.equal(off.warnings.length, 1);
  assert.match(off.warnings[0], /can no longer be switched off/);

  // Switching it back on alone leaves nothing.
  assert.deepEqual(migrateTweaks({ 'config/game.json': { variety: { enabled: true } } }, 6).files, {});

  // A deleted variety, or an emptied (or deleted) list of types, also gave the fixed body.
  for (const variety of [null, { centralBodyTypes: [] }, { centralBodyTypes: null }]) {
    const r = migrateTweaks({ 'config/game.json': { variety } }, 6);
    const v = (r.files['config/game.json'] as { variety: { centralBodyTypes: { names: string[] }[]; centralBodyRadiusMultiplier: number[] } }).variety;
    assert.deepEqual(v.centralBodyTypes.map((t) => t.names), [['Kirby Prime']], JSON.stringify(variety));
    assert.deepEqual(v.centralBodyRadiusMultiplier, [1, 1]);
  }

  // Tweaks the switch made dormant, and that the fixed body replaces, are named in a warning.
  const lost = migrateTweaks({ 'config/game.json': { variety: { enabled: false, centralBodyTypes: [{ type: 'mine' }], centralBodySize: [2, 3] } } }, 6);
  assert.equal(lost.warnings.length, 3);
  assert.match(lost.warnings.join('\n'), /variety\.centralBodyTypes list was replaced/);
  assert.match(lost.warnings.join('\n'), /variety\.centralBodySize \(now variety\.centralBodyRadiusMultiplier\) was set to \[1, 1\]/);
});

test('migration 7: variety.centralBodySize becomes centralBodyRadiusMultiplier', () => {
  const r = migrateTweaks({ 'config/game.json': { variety: { centralBodySize: [0.5, 2], nebulaPalettes: 2 } } }, 6);
  assert.deepEqual(r.files, { 'config/game.json': { variety: { centralBodyRadiusMultiplier: [0.5, 2], nebulaPalettes: 2 } } });
  assert.deepEqual(r.warnings, []);
});

test('migration 7: centralBody.slingshot.radius becomes radiusMultiplier and hazardLevels becomes hazardMultipliers', () => {
  const r = migrateTweaks({ 'config/game.json': { centralBody: { slingshot: { radius: 3, maxSpeedMultiplier: 2 } }, hazardLevels: { high: 3 } } }, 6);
  assert.deepEqual(r.files, { 'config/game.json': { centralBody: { slingshot: { radiusMultiplier: 3, maxSpeedMultiplier: 2 } }, hazardMultipliers: { high: 3 } } });
  assert.deepEqual(r.warnings, []);
});

test('migration 7: a tweaked type\'s density becomes densityMultiplier', () => {
  const r = migrateTweaks({ 'config/game.json': { variety: { centralBodyTypes: [{ type: 'star', kind: 'star', density: 2 }, { type: 'ice' }] } } }, 6);
  assert.deepEqual(r.files, { 'config/game.json': { variety: { centralBodyTypes: [{ type: 'star', kind: 'star', densityMultiplier: 2 }, { type: 'ice' }] } } });
  assert.deepEqual(r.warnings, []);
});

test('migration 7: a player who switched variety off still gets their old fixed body every match', async () => {
  const shipped = await fsRead('config/game.json') as GameConfig;
  const mine = { centralBody: { kind: 'star', mass: 10000000, clouds: null }, variety: { enabled: false } };
  const game = mergePatch(shipped, migrateTweaks({ 'config/game.json': mine }, 6).files['config/game.json']) as GameConfig;
  for (const seed of [1, 2, 3]) {
    const b = rollTheme(game, seed).centralBody;
    assert.deepEqual(
      { name: b.name, kind: b.kind, look: b.look, radius: b.radius, mass: b.mass, colors: b.colors, atmosphereColor: b.atmosphereColor, clouds: b.clouds, rotationSpeed: b.rotationSpeed },
      { name: 'Kirby Prime', kind: 'star', look: 'terran', radius: 90, mass: 10000000, colors: ['#2b6fb3', '#3f8f5a', '#c9b27a', '#e8e8f0'], atmosphereColor: '#6ab8ff', clouds: 0.75, rotationSpeed: 6 },
    );
    assert.equal(rollTheme(game, seed).asteroidColor, '#8a8178');
  }
});

test('migration 8: a tweak to the removed "flame" sound, which nothing plays, is dropped with a warning', () => {
  const r = migrateTweaks({ 'config/sound.json': { sounds: { flame: { reverb: 1 } }, events: { over: 'transporter' } } }, 7);
  assert.deepEqual(r.files['config/sound.json'], { events: { over: 'transporter' } });
  assert.equal(r.warnings.length, 1);
  assert.deepEqual(migrateTweaks({ 'config/sound.json': { sounds: { flame: { reverb: 1 } } } }, 7).files, {});
});

test('migration 8: tweaks that play the removed "flame" sound keep it, with their own changes', async () => {
  const shipped = JSON.parse(await readFile(new URL('../config/sound.json', import.meta.url), 'utf8'));
  const uses = [
    { 'config/sound.json': { events: { bump: 'flame' } } },
    { 'config/sound.json': { sounds: { flameRoar: { start: 'flame' } } } },
    { 'config/ships/ravager_hulk.json': { primary: { sound: 'flame' } } },
  ];
  for (const files of uses) {
    const r = migrateTweaks(structuredClone(files), 7);
    const sound = mergePatch(shipped, r.files['config/sound.json']) as { sounds: Record<string, { reverb?: number; layers?: unknown[] }> };
    assert.equal(sound.sounds.flame.layers?.length, 2, JSON.stringify(files));
    assert.deepEqual(r.warnings, []);
  }
  const reworked = migrateTweaks({ 'config/sound.json': { sounds: { flame: { reverb: 1 } }, events: { bump: 'flame' } } }, 7);
  assert.equal((reworked.files['config/sound.json'] as { sounds: { flame: { reverb: number } } }).sounds.flame.reverb, 1);
});

test('migration 8: a tweak that deleted the "flame" sound, or every sound, does not get it back', () => {
  for (const sounds of [{ flame: null }, null]) {
    const files = { 'config/sound.json': { sounds, events: { bump: 'flame' } } };
    // (No sounds at all: migration 10 turns sound off, as the game would put them back.)
    const kept = sounds ? files : { 'config/sound.json': { ...files['config/sound.json'], enabled: false } };
    assert.deepEqual(migrateTweaks(structuredClone(files), 7).files, kept);
  }
});

test('tweaks from a newer build are switched off, not overwritten', () => {
  const r = migrateTweaks({ 'config/game.json': { a: 1 } }, 9, TEST_MIGRATIONS);
  assert.ok(r.newer);
  assert.deepEqual(r.files, {});
  assert.match(r.warnings[0], /newer version/);
});

test('migration 11: team budgets with a fraction become whole numbers that the game takes', async () => {
  const teams = async (patch: Json) => {
    const { files, warnings } = migrateTweaks({ 'config/teams.json': patch }, 10);
    assert.deepEqual(warnings, []);
    return (await loadConfig(tweakedReadJson(fsRead, files))).teams;
  };
  const { defaultBudget, meleeBudget, minBudget, maxBudget, budgetStep, drawSlack } = await teams({ defaultBudget: 99.5, meleeBudget: 60.4, minBudget: 0.2, maxBudget: 250.7, budgetStep: 2.5, drawSlack: 1.5 });
  assert.deepEqual([defaultBudget, meleeBudget, minBudget, maxBudget, budgetStep, drawSlack], [100, 60, 0, 251, 3, 1.5]);
  // A step of 0 would leave the budget where it is.
  assert.equal((await teams({ budgetStep: 0.25 })).budgetStep, 1);
  // What was taken out comes back as shipped.
  assert.equal((await teams({ meleeBudget: null })).meleeBudget, 60);
});

test('migration 12: tweaks to the shots of the Concord Explorer\'s old beam are dropped, and the rest of its tweaks kept', async () => {
  const file = 'config/ships/concord_explorer.json';
  const { files, warnings } = migrateTweaks({ [file]: { crew: 30, primary: { damage: 5, energyCost: 1, range: 600, look: 'tendril', sound: false } } }, 11);
  assert.deepEqual(files, { [file]: { crew: 30, primary: { range: 600 } } });
  assert.equal(warnings.length, 4);
  assert.match(warnings[0], /primary\.damagePerSecond/);
  const tweaked = (await loadConfig(tweakedReadJson(fsRead, files))).ships.find((s) => s.id === 'concord_explorer')!;
  assert.deepEqual([tweaked.primary!.type, (tweaked.primary as { range: number }).range], ['channel', 600]);
  assert.deepEqual(migrateTweaks({ [file]: { primary: { damage: 5 } } }, 11).files, {});
});

test('migration 14: tweaked places of the campaign get patrols that move and raiders', async () => {
  const file = 'config/campaign.json', { places } = (await loadConfig(fsRead)).campaign;
  const old = places.filter((p) => !['raiders', 'kraken'].includes(p.id)).map(({ moves, ...p }) => ({ ...p, count: p.gate || p.insteadOf ? p.count : 2 })) as unknown as Json[];
  const { files } = migrateTweaks({ [file]: { places: old } }, 13), problems: string[] = [];
  const { campaign } = await loadConfig(tweakedReadJson(fsRead, files), (ps) => problems.push(...ps.map((p) => p.message)));
  assert.deepEqual(campaign.places.filter((p) => p.moves).map((p) => [p.id, p.count]), [['patrol', 2], ['raiders', 0], ['kraken', 0]]);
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

test('migration 15: tweaked places of the campaign get research stations, and patrols that give scans alone', async () => {
  const file = 'config/campaign.json', { places } = (await loadConfig(fsRead)).campaign, flying = ['patrol', 'raiders'];
  const old = places.filter((p) => p.id !== 'station').map((p) => ({
    ...p, count: p.gate || p.insteadOf ? p.count : 2, ...(flying.includes(p.id) ? { description: p.description.replace('for scans of their ships', 'the plans of one of their ships'), options: p.options.map((o) => ({ ...o, gives: { ...o.gives, blueprints: 1 } })) } : {}),
  }));
  const { files } = migrateTweaks({ [file]: { places: old as unknown as Json[] } }, 14), problems: string[] = [];
  const { campaign } = await loadConfig(tweakedReadJson(fsRead, files), (ps) => problems.push(...ps.map((p) => p.message)));
  const of = (from: typeof places, id: string) => from.find((p) => p.id === id)!;
  assert.deepEqual(of(campaign.places, 'station'), asFirst(of(places, 'station')));
  for (const id of flying) assert.deepEqual(of(campaign.places, id), { ...of(places, id), count: 2 });
  assert.equal(of(campaign.places, 'derelict').options[0].gives?.blueprints, of(places, 'derelict').options[0].gives?.blueprints);
  assert.deepEqual(problems, []);
  const own = [{ id: 'patrol', options: [{ gives: { blueprints: 2 } }] }, null] as Json[];
  assert.deepEqual((migrateTweaks({ [file]: { places: own } }, 14).files[file] as { places: Json[] }).places.slice(0, 2), own, 'a number of the player\'s own stays');
  assert.deepEqual(migrateTweaks(files, 14).files, files, 'and those that have them keep their own');
});

test('migration 16: tweaked places of the campaign get calls for help', async () => {
  const file = 'config/campaign.json', { places } = (await loadConfig(fsRead)).campaign, call = places.find((p) => p.id === 'call')!;
  const old = places.filter((p) => p !== call).map((p) => ({ ...p, count: Math.min(p.count, 1) })) as unknown as Json[], { files } = migrateTweaks({ [file]: { places: old } }, 15), problems: string[] = [];
  const { campaign } = await loadConfig(tweakedReadJson(fsRead, files), (ps) => problems.push(...ps.map((p) => p.message)));
  assert.deepEqual(campaign.places, [...old, call]);
  assert.deepEqual(problems, []);
  assert.deepEqual(migrateTweaks(files, 15).files, files, 'and those that have them keep their own');
});

test('migration 18: tweaked places of the campaign get the two gates', async () => {
  const file = 'config/campaign.json', { places } = (await loadConfig(fsRead)).campaign, gates = places.filter((p) => p.gate);
  const old = places.filter((p) => !p.gate).map((p) => ({ ...p, count: Math.min(p.count, 1) })) as unknown as Json[], { files } = migrateTweaks({ [file]: { places: old } }, 17), problems: string[] = [];
  const { campaign } = await loadConfig(tweakedReadJson(fsRead, files), (ps) => problems.push(...ps.map((p) => p.message)));
  assert.deepEqual([gates.length, campaign.places], [2, [...old, ...gates]]);
  assert.deepEqual(problems, []);
  assert.deepEqual(migrateTweaks(files, 17).files, files, 'and those that have them keep their own');
});

test('migration 19: tweaked places of the campaign get the old shipyards', async () => {
  const file = 'config/campaign.json', { places } = (await loadConfig(fsRead)).campaign, yard = places.find((p) => p.id === 'shipyard')!;
  const old = places.filter((p) => p !== yard) as unknown as Json[], { files } = migrateTweaks({ [file]: { places: old } }, 18), problems: string[] = [];
  const { campaign } = await loadConfig(tweakedReadJson(fsRead, files), (ps) => problems.push(...ps.map((p) => p.message)));
  assert.deepEqual([campaign.places, problems], [[...old, asFirst(yard)], []]);
  assert.deepEqual(migrateTweaks(files, 18).files, files, 'and those that have them keep their own');
});

test('migration 20: tweaked places of the campaign get stations to hold, and tweaked quests the one in a shower', async () => {
  const file = 'config/campaign.json', { places, quests } = (await loadConfig(fsRead)).campaign, list = quests.list.filter((q) => !['egg', 'improbable-cargo', 'tow-job', 'tournament', 'ghost-signal'].includes(q.id)), station = places.find((p) => p.id === 'station')!;
  const guards = { ships: [1, 3], score: [14, 22], skill: 'normal', hazards: 'low' };
  const old = { ...station, count: 2, description: station.description.replace('Hold its ships off while they pack', 'Get them out'), options: [{ ...station.options[0], guards }] };
  const from = (s: object, had = list.filter((q) => q.id !== 'shower-season')) => ({ [file]: { places: [s], quests: { list: had } } }) as unknown as Parameters<typeof migrateTweaks>[0];
  const run = (tweaks: ReturnType<typeof from>) => {
    const now = migrateTweaks(tweaks, 19).files[file] as unknown as { places: typeof places; quests: { list: typeof list } };
    return { ...now, places: now.places.filter((p) => !['convoy', 'kraken', 'tug', 'relay', 'last-ark'].includes(p.id) && !p.rare && !p.lastBattle), quests: { list: now.quests.list.filter((q) => !['egg', 'improbable-cargo', 'tow-job', 'tournament', 'ghost-signal'].includes(q.id)) } }; // (those are of later migrations)
  };
  const now = run(from(old));
  assert.deepEqual(now, { places: [{ ...asFirst(station), count: 2 }], quests: { list: [...list.filter((q) => q.id !== 'shower-season'), asFirst(list.find((q) => q.id === 'shower-season'))] } });
  const own = { ...old, options: [{ ...station.options[0], guards: { ...guards, ships: [1, 1] } }] };
  assert.deepEqual(run(from(own)).places, [own], 'guards of the player\'s own stay');
  assert.deepEqual(run(from(station, list)), { places: [station], quests: { list } }, 'and what is there already is left alone');
});

test('migration 21: tweaked places of the campaign get the convoy', async () => {
  const file = 'config/campaign.json', { places } = (await loadConfig(fsRead)).campaign, convoy = places.find((p) => p.id === 'convoy')!;
  const old = places.filter((p) => p !== convoy) as unknown as Json[], { files } = migrateTweaks({ [file]: { places: old } }, 20), problems: string[] = [];
  const { campaign } = await loadConfig(tweakedReadJson(fsRead, files), (ps) => problems.push(...ps.map((p) => p.message)));
  assert.deepEqual([campaign.places, problems], [[...old, convoy], []]);
  assert.deepEqual(migrateTweaks(files, 20).files, files, 'and those that have one keep their own');
});

test('migration 22: a speed for every ship out of a gate is dropped with a warning, the rest of the gate is kept', () => {
  const r = migrateTweaks({ 'config/game.json': { match: { gate: { speed: 300, waitSeconds: 5 } } } }, 21);
  assert.deepEqual(r.files, { 'config/game.json': { match: { gate: { waitSeconds: 5 } } } });
  assert.match(r.warnings.join(), /match\.gate\.speed in config\/game\.json: .*topSpeedFraction/);
});

test('migration 23: tweaked places of the campaign get the rare ones', async () => {
  const file = 'config/campaign.json', { places } = (await loadConfig(fsRead)).campaign, rare = places.filter((p) => p.rare); // (with the market of migration 25)
  const old = places.filter((p) => !p.rare) as unknown as Json[], { files } = migrateTweaks({ [file]: { places: old } }, 22), problems: string[] = [];
  const { campaign } = await loadConfig(tweakedReadJson(fsRead, files), (ps) => problems.push(...ps.map((p) => p.message)));
  assert.deepEqual([campaign.places, problems], [[...old, ...rare], []]);
  assert.deepEqual(migrateTweaks(files, 22).files, files, 'and those that have them keep their own');
});

test('migration 24: tweaked quests of the campaign get the egg, and tweaked places the Krakens after it', async () => {
  const file = 'config/campaign.json', { places, quests: { list } } = (await loadConfig(fsRead)).campaign, kraken = places.find((p) => p.id === 'kraken')!, egg = list.find((q) => q.id === 'egg')!, later = ['improbable-cargo', 'tournament', 'ghost-signal', 'tow-job'];
  const old = { [file]: { places: places.filter((p) => p !== kraken), quests: { list: list.filter((q) => q !== egg && !later.includes(q.id)) } } } as unknown as Parameters<typeof migrateTweaks>[0];
  const { files } = migrateTweaks(old, 23), problems: string[] = [];
  const { campaign } = await loadConfig(tweakedReadJson(fsRead, files), (ps) => problems.push(...ps.map((p) => p.message)));
  assert.deepEqual([campaign.places.at(-1), campaign.quests.list.filter((q) => !later.includes(q.id)).at(-1), problems], [kraken, egg, []]);
  assert.deepEqual(migrateTweaks(files, 23).files, files, 'and those that have them keep their own');
});

test('migration 25: tweaked places of the campaign get the smugglers\' market', async () => {
  const file = 'config/campaign.json', { places } = (await loadConfig(fsRead)).campaign, market = places.filter((p) => p.id === 'market');
  const old = places.filter((p) => p.id !== 'market') as unknown as Json[], { files } = migrateTweaks({ [file]: { places: old } }, 24), problems: string[] = [];
  const { campaign } = await loadConfig(tweakedReadJson(fsRead, files), (ps) => problems.push(...ps.map((p) => p.message)));
  assert.deepEqual([campaign.places, problems], [[...old, ...market], []]);
  assert.deepEqual(migrateTweaks(files, 24).files, files, 'and those that have it keep their own');
});

test('migration 26: tweaked places of the campaign get the other worlds that weaken the flagship', async () => {
  const file = 'config/campaign.json', { places } = (await loadConfig(fsRead)).campaign, worlds = places.filter((p) => ['shipyard-world', 'shield-world', 'rebel-world'].includes(p.id));
  const old = places.filter((p) => !worlds.includes(p)) as unknown as Json[], { files } = migrateTweaks({ [file]: { places: old } }, 25), problems: string[] = [];
  const { campaign } = await loadConfig(tweakedReadJson(fsRead, files), (ps) => problems.push(...ps.map((p) => p.message)));
  assert.deepEqual([worlds.length, campaign.places, problems], [3, [...old, ...worlds], []]);
  assert.deepEqual(migrateTweaks(files, 25).files, files, 'and those that have them keep their own');
});

test('migration 27: tweaked places of the campaign get the rival captain', async () => {
  const file = 'config/campaign.json', { places } = (await loadConfig(fsRead)).campaign, rival = places.filter((p) => p.id === 'rival');
  const old = places.filter((p) => p.id !== 'rival') as unknown as Json[], { files } = migrateTweaks({ [file]: { places: old } }, 26), problems: string[] = [];
  const { campaign } = await loadConfig(tweakedReadJson(fsRead, files), (ps) => problems.push(...ps.map((p) => p.message)));
  assert.deepEqual([campaign.places, problems], [[...old, ...rival], []]);
  assert.deepEqual(migrateTweaks(files, 26).files, files, 'and those that have it keep their own');
});

test('migration 28: tweaked quests of the campaign get the improbable cargo', async () => {
  const file = 'config/campaign.json', list = (await loadConfig(fsRead)).campaign.quests.list.filter((q) => !['tournament', 'ghost-signal'].includes(q.id)), cargo = list.find((q) => q.id === 'improbable-cargo')!;
  const { files } = migrateTweaks({ [file]: { quests: { list: list.filter((q) => q !== cargo) } } } as unknown as Parameters<typeof migrateTweaks>[0], 27);
  assert.deepEqual((await loadConfig(tweakedReadJson(fsRead, files))).campaign.quests.list.find((q) => q.id === cargo.id), cargo);
  assert.deepEqual(migrateTweaks(files, 27).files, files, 'and those that have it keep their own');
});

test('migration 29: tweaked places of the campaign get the vault', async () => {
  const file = 'config/campaign.json', { places } = (await loadConfig(fsRead)).campaign, vault = places.filter((p) => p.id === 'vault');
  const old = places.filter((p) => p.id !== 'vault') as unknown as Json[], { files } = migrateTweaks({ [file]: { places: old } }, 28), problems: string[] = [];
  const { campaign } = await loadConfig(tweakedReadJson(fsRead, files), (ps) => problems.push(...ps.map((p) => p.message)));
  assert.deepEqual([campaign.places, problems], [[...old, ...vault], []]);
  assert.deepEqual(migrateTweaks(files, 28).files, files, 'and those that have it keep their own');
});

test('migration 30: tweaked quests of the campaign get the tournament', async () => {
  const file = 'config/campaign.json', { list } = (await loadConfig(fsRead)).campaign.quests, tournament = list.find((q) => q.id === 'tournament')!;
  const { files } = migrateTweaks({ [file]: { quests: { list: list.filter((q) => q !== tournament) } } } as unknown as Parameters<typeof migrateTweaks>[0], 29);
  assert.deepEqual((await loadConfig(tweakedReadJson(fsRead, files))).campaign.quests.list.find((q) => q.id === tournament.id), tournament);
  assert.deepEqual(migrateTweaks(files, 29).files, files, 'and those that have it keep their own');
});

test('migration 32: tweaked quests of the campaign get the ghost signal', async () => {
  const file = 'config/campaign.json', { list } = (await loadConfig(fsRead)).campaign.quests, signal = list.find((q) => q.id === 'ghost-signal')!;
  const { files } = migrateTweaks({ [file]: { quests: { list: list.filter((q) => q !== signal) } } } as unknown as Parameters<typeof migrateTweaks>[0], 31);
  assert.deepEqual((await loadConfig(tweakedReadJson(fsRead, files))).campaign.quests.list.at(-1), signal);
  assert.deepEqual(migrateTweaks(files, 31).files, files, 'and those that have it keep their own');
});

test('migration 33: tweaked places of the campaign get the wreck to tow, and tweaked quests the tow job', async () => {
  const file = 'config/campaign.json', { places, quests: { list } } = (await loadConfig(fsRead)).campaign, wreck = places.find((p) => p.id === 'tug')!, job = list.find((q) => q.id === 'tow-job')!;
  const old = { [file]: { places: places.filter((p) => p !== wreck), quests: { list: list.filter((q) => q !== job) } } } as unknown as Parameters<typeof migrateTweaks>[0];
  const { files } = migrateTweaks(old, 32), problems: string[] = [];
  const { campaign } = await loadConfig(tweakedReadJson(fsRead, files), (ps) => problems.push(...ps.map((p) => p.message)));
  assert.deepEqual([campaign.places.at(-1), campaign.quests.list.at(-1), problems], [wreck, job, []]);
  assert.deepEqual(migrateTweaks(files, 32).files, files, 'and those that have them keep their own');
});

test('migration 12: a gun of another type that a player gave the Concord Explorer stays as it was', async () => {
  const file = 'config/ships/concord_explorer.json';
  const load = async (primary: Record<string, Json>) => {
    const { files, warnings } = migrateTweaks({ [file]: { primary } }, 11);
    assert.deepEqual(warnings, []);
    let problems = '';
    const { ships } = await loadConfig(tweakedReadJson(fsRead, files), (found) => { problems = found.map((p) => p.where).join(); });
    assert.equal(problems, '');
    return ships.find((s) => s.id === 'concord_explorer')!.primary as unknown as Record<string, Json>;
  };
  const gun = await load({ type: 'projectile', speed: 500, lifetime: 1, radius: 3, width: null, duration: null, look: null });
  assert.deepEqual([gun.energyCost, gun.damage, gun.speed, 'trackArc' in gun, 'drainPerSecond' in gun], [4, 2, 500, false, false]);
  const tractor = await load({ type: 'channel', pullForce: 9000, damage: null, duration: null, look: 'tractor' });
  assert.deepEqual([tractor.pullForce, tractor.damagePerSecond, tractor.trackArc], [9000, 0, 0]);
  assert.equal((await load({ type: 'blink', damage: null, duration: null, range: null, width: null, look: null })).energyCost, 4);
});

test('migration 30: tweaks to the Mire Leech\'s mines are dropped, and what they share with its limpets is kept', async () => {
  const file = 'config/ships/mire_leech.json';
  const { files, warnings } = migrateTweaks({ [file]: { crew: 30, secondary: { energyCost: 3, damage: 9, drift: { maxSpeed: 300 } } } }, 30);
  assert.deepEqual([files, warnings.length], [{ [file]: { crew: 30, secondary: { energyCost: 3 } } }, 2]);
  assert.match(warnings[0], /secondary\.limpet/);
  assert.deepEqual(migrateTweaks({ [file]: { secondary: { damage: 5 } } }, 30).files, {});

  // A special of another type that a player gave it stays as it was.
  const load = async (secondary: Record<string, Json>) => {
    const moved = migrateTweaks({ [file]: { secondary } }, 30), problems: string[] = [];
    const { ships } = await loadConfig(tweakedReadJson(fsRead, moved.files), (found) => problems.push(...found.map((p) => p.where)));
    assert.deepEqual([moved.warnings, problems], [[], []]);
    return ships.find((s) => s.id === 'mire_leech')!.secondary as unknown as Record<string, Json>;
  };
  const mines = await load({ type: 'projectile', damage: 9 });
  assert.deepEqual([mines.name, mines.damage, mines.energyCost, mines.triggerRadius, mines.maxActive, 'limpet' in mines, 'drone' in mines], ['Spore Mine', 9, 8, 80, 5, false, false]);
  const gone = Object.fromEntries(['speed', 'inheritVelocity', 'inheritFraction', 'muzzles', 'damage', 'lifetime', 'radius', 'mass', 'gravity', 'drift', 'look', 'shootable', 'triggerRadius', 'maxActive'].map((field) => [field, null]));
  assert.equal((await load({ ...gone, type: 'shield' })).energyCost, 8);
});

test('migration 34: a lifetime that a player gave the Kestrel\'s gunpod still counts in both modes', async () => {
  const file = 'config/ships/variable_kestrel.json';
  const load = async (patch: Record<string, Json>, said: RegExp[] = []) => {
    const { files, warnings } = migrateTweaks({ [file]: patch }, 33), problems: string[] = [];
    const { ships } = await loadConfig(tweakedReadJson(fsRead, files), (found) => problems.push(...found.map((p) => `${p.where} ${p.message}`)));
    assert.deepEqual([warnings, problems.length], [[], said.length], problems.join());
    said.forEach((what, i) => assert.match(problems[i], what));
    const { primary, secondary } = ships.find((s) => s.id === 'variable_kestrel')! as unknown as Record<string, Record<string, Json>>;
    return [primary.lifetime, secondary.lifetimeMultiplier, secondary.energyCost];
  };
  assert.deepEqual(await load({ primary: { lifetime: 0.8 } }), [0.8, 1, 3]);
  assert.deepEqual(await load({ primary: { lifetime: 0.8 }, secondary: { energyCost: 5 } }), [0.8, 1, 5]);
  assert.deepEqual(await load({ primary: { damage: 3 } }), [1.1, 0.5, 3], 'and one who left it alone gets the longer range');
  const gone = Object.fromEntries(['modes', 'thrustMultiplier', 'maxSpeedMultiplier', 'turnMultiplier', 'damageMultiplier'].map((field) => [field, null]));
  assert.deepEqual(await load({ primary: { lifetime: 0.8 }, secondary: { ...gone, type: 'shield', duration: 1 } }, [/signatures\[\d+\].*transform/]), [0.8, undefined, 3], 'a special of another type stays as it was, and the campaign goes without the signature for the one it had');
  const none = { [file]: { primary: { lifetime: 0.8 }, secondary: null } };
  assert.deepEqual(migrateTweaks(none, 33).files, none, 'and one that was removed stays gone');
});

test('migration 35: the setting for a boarded ship\'s helm goes, and a list of signatures with the old one gets the new one', () => {
  const file = 'config/ships/ravager_hulk.json', signature = (change: Json) => ({ ship: 'ravager_hulk', name: 'Jammed helm', description: 'A ship with boarders aboard turns and speeds up half as fast', change: { secondary: { type: 'summon', ...(change as object) } } });
  const other = { ship: 'iron_swarm', name: 'Mine', description: 'y', change: { secondary: { type: 'buff', kamikaze: 3 } } };
  const { files, warnings } = migrateTweaks({ [file]: { crew: 40, secondary: { helmMultiplier: 0.2 } }, 'config/campaign.json': { signatures: [signature({ helmMultiplier: 0.5 }), other] } }, 34);
  assert.deepEqual([files[file], warnings.length], [{ crew: 40 }, 1]);
  assert.deepEqual(migrateTweaks({ [file]: { crew: 40, primary: { helmMultiplier: 0.2 } } }, 34).files[file], { crew: 40 });
  assert.match(warnings[0], /helmMultiplier/);
  const { signatures: [taken, kept] } = files['config/campaign.json'] as { signatures: Json[] };
  assert.deepEqual([taken.name, /^Boarders carry off/.test(taken.description), taken.change, kept], ['Kidnappers', true, { secondary: { type: 'summon', captives: true } }, other]);
  const moved = (list: Json[]) => (migrateTweaks({ 'config/campaign.json': { signatures: list } }, 34).files['config/campaign.json'] as { signatures: Json[] }).signatures;
  assert.deepEqual(moved([signature({ crewPerSecond: 2 })]), [signature({ crewPerSecond: 2 })]);
  const mine = { ...signature({ helmMultiplier: 0.2, crewPerSecond: 2 }), name: 'My own', description: 'x' };
  assert.deepEqual(moved([mine]), [{ ...mine, change: { secondary: { type: 'summon', crewPerSecond: 2, captives: true } } }], 'what a player made of it stays');
  assert.deepEqual(moved([{ ...other, change: { primary: { type: 'summon', helmMultiplier: 0.2, count: 3 } } }]), [{ ...other, change: { primary: { type: 'summon', count: 3 } } }], 'and another ship keeps its own');
});

test('migration 35: a shield on one side becomes one on each', () => {
  const kestrel = (sideShield: Json, description: string, name = 'Guardian shield') => ({ ship: 'variable_kestrel', name, description, change: { secondary: { type: 'transform', sideShield } } });
  const moved = (list: Json[]) => (migrateTweaks({ 'config/campaign.json': { signatures: list } }, 34).files['config/campaign.json'] as { signatures: Json[] }).signatures;
  const [shipped, own] = moved([kestrel({ soaks: 3, middle: 60, arc: 180 }, 'A shield on its front and left in Guardian mode soaks up 3 damage, and is whole again after each change'), kestrel({ soaks: 5, middle: 0, arc: 100 }, 'My own words')]);
  assert.deepEqual([shipped.change.secondary.sideShield, own.change.secondary.sideShield, own.description], [{ soaks: 3, arc: 120 }, { soaks: 5, arc: 50 }, 'My own words']);
  assert.match(shipped.description, /left and right/);
  const file = 'config/ships/variable_kestrel.json';
  assert.deepEqual(migrateTweaks({ [file]: { secondary: { sideShield: { soaks: 2, middle: 90, arc: 90 } } } }, 34).files[file], { secondary: { sideShield: { soaks: 2, arc: 45 } } });
});

test('migration 36: a gun that a player gave the Hulk in place of its drones still fires ahead', async () => {
  const file = 'config/ships/ravager_hulk.json';
  const sides = async (secondary: Record<string, Json>) => {
    const { files, warnings } = migrateTweaks({ [file]: { secondary } }, 35);
    assert.deepEqual(warnings, []);
    const { ships } = await loadConfig(tweakedReadJson(fsRead, files), () => {});
    return (ships.find((s) => s.id === 'ravager_hulk')!.secondary as unknown as Record<string, Json>).sides;
  };
  assert.equal(await sides({ type: 'projectile' }), undefined);
  assert.deepEqual(await sides({ type: 'projectile', sides: [180] }), [180]);
  assert.deepEqual(await sides({ count: 1 }), [90, -90]);
});

test('a migration that throws removes the tweaks with a warning', () => {
  const r = migrateTweaks({ x: 1 }, 1, [{ note: 'broken', run: () => { throw new Error('boom'); } }]);
  assert.deepEqual(r.files, {});
  assert.match(r.warnings[0], /broken: boom/);
});

test('TweakStore migrates old saved tweaks once and saves them back', () => {
  const mem = new Map([['kirby-melee.tweaks', JSON.stringify({ format: 'kirby-melee-tweaks', version: 1, files: { 'config/ships/old.json': { crew: 5 } } })]]);
  const storage = memoryStorage(mem);
  const store = new TweakStore(storage, undefined, TEST_MIGRATIONS);
  assert.deepEqual(store.load(), { 'config/ships/new.json': { crew: 5 } });
  assert.equal(JSON.parse(mem.get('kirby-melee.tweaks')!).configVersion, 3);
  assert.deepEqual(parseTweaks(mem.get('kirby-melee.tweaks')!, TEST_MIGRATIONS).files, { 'config/ships/new.json': { crew: 5 } });
});

/** Old saved tweaks that TEST_MIGRATIONS has an update for. */
const OLD_TWEAKS = JSON.stringify({ format: 'kirby-melee-tweaks', version: 1, files: { 'config/ships/old.json': { crew: 5 } } });

test('old tweaks are updated even when the browser has no room to save them back', () => {
  const mem = new Map([['kirby-melee.tweaks', OLD_TWEAKS]]);
  const full = { ...memoryStorage(mem), setItem: () => { throw new Error('The quota has been exceeded.'); } };
  const store = new TweakStore(full, undefined, TEST_MIGRATIONS);
  assert.deepEqual(store.load(), { 'config/ships/new.json': { crew: 5 } });
  assert.equal(mem.get('kirby-melee.tweaks'), OLD_TWEAKS, 'still there for next time');
  assert.throws(() => store.save({ 'config/game.json': {} }), /would not save your tweaks: The quota/);
});

test('a browser that blocks saved data has no tweaks, and says so when asked to save some', (t) => {
  const before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get: () => { throw new Error('Access is denied for this document.'); } });
  t.after(() => { if (before) Object.defineProperty(globalThis, 'localStorage', before); else delete (globalThis as { localStorage?: unknown }).localStorage; });
  const store = new TweakStore();
  assert.deepEqual(store.load(), {});
  assert.throws(() => store.save({ 'config/game.json': {} }), /Allow it for this site/);
  store.save({});
  store.clear();
});

test('looking at saved tweaks from a newer build leaves them as they are', () => {
  const files = { 'config/game.json': { arena: { width: 5 } } };
  for (const saved of [exportTweaks(files, CONFIG_VERSION + 1), { ...exportTweaks(files), version: 2 }, { format: 'kirby-melee-tweaks', version: 2, tweaks: [] }]) {
    const newer = JSON.stringify(saved);
    const mem = new Map([['kirby-melee.tweaks', newer]]);
    const store = new TweakStore(memoryStorage(mem));
    assert.deepEqual(store.load(), {});
    assert.equal(store.newer, true);
    assert.match(store.warnings[0], /newer version/);
    assert.equal(mem.get('kirby-melee.tweaks'), newer);
  }
});

test('a store that held tweaks from a newer build can be saved to once they are gone', () => {
  const mem = new Map([['kirby-melee.tweaks', JSON.stringify({ ...exportTweaks({ 'config/game.json': {} }), configVersion: CONFIG_VERSION + 1 })]]);
  const store = new TweakStore(memoryStorage(mem));
  store.load();
  assert.equal(store.newer, true);
  mem.clear(); // reset in another tab
  store.load();
  assert.equal(store.newer, false);
});

test('saved tweaks with a number in place of a section of settings are refused by name', async () => {
  for (const section of ['match', 'arena', 'centralBody', 'render']) {
    await assert.rejects(loadConfig(tweakedReadJson(fsRead, { 'config/game.json': { [section]: 5 } })), { message: `config/game.json: ${section} must be an object, not 5` });
  }
});

test('the editor gives up on a config file that never comes, and says which', async (t) => {
  t.mock.method(globalThis, 'fetch', (_path: string, { signal }: RequestInit) => new Promise((_, reject) => { signal!.addEventListener('abort', () => reject(signal!.reason)); }));
  const alive = setTimeout(() => {}, 5000); // the time limit alone doesn't keep Node running
  await assert.rejects(readJsonWithin(0.01)('config/net.json'), (e: Error) => e instanceof DownloadError && /config\/net\.json: no answer for 0\.01 seconds/.test(e.message));
  clearTimeout(alive);
  t.mock.method(globalThis, 'fetch', async () => new Response('{"a":1}'));
  assert.deepEqual(await readJsonWithin(5)('config/net.json'), { a: 1 });
});

/** Stands in for the network: answers each request for `path` with the next of `answers` (then the last again), and for other files with their real text. */
function network(t: TestContext, path: string, answers: (() => Response)[]): { asked: number } {
  const seen = { asked: 0 };
  t.mock.method(globalThis, 'fetch', async (asked: string) => (asked === path ? answers[Math.min(seen.asked++, answers.length - 1)]() : new Response(JSON.stringify(await fsRead(asked)))));
  // The waits between tries take no time.
  t.mock.method(globalThis, 'setTimeout', (run: () => void) => { queueMicrotask(run); });
  return seen;
}
const dropped = (): Response => { throw new TypeError('Failed to fetch'); };
/** The connection drops halfway through the file. */
const cutShort = () => new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('{"a":')); c.error(new TypeError('network error')); } }));
const status = (status: number) => () => new Response('', { status });

test('a config file that does not arrive is asked for twice more', async (t) => {
  const seen = network(t, 'config/net.json', [dropped, cutShort, () => new Response('{"a":1}')]);
  assert.deepEqual(await browserReadJson('config/net.json'), { a: 1 });
  assert.equal(seen.asked, 3);
});

test('a config file that never arrives stops the load by name, even one the game could do without or with tweaks for it', async (t) => {
  for (const [path, answer, why] of [['config/game.json', dropped, 'Failed to fetch'], ['config/sound.json', status(503), '503']] as const) {
    const seen = network(t, path, [answer]);
    const says = (e: Error) => e instanceof DownloadError && e.message === `Could not download ${path} (${why})`;
    await assert.rejects(loadConfig(browserReadJson), says);
    assert.equal(seen.asked, 3);
    await assert.rejects(loadConfig(tweakedReadJson(browserReadJson, { [path]: { enabled: false } })), says);
    t.mock.restoreAll();
  }
});

test('a server too busy to answer is asked again', async (t) => {
  for (const code of [408, 429, 500]) {
    const seen = network(t, 'config/net.json', [status(code), () => new Response('{"a":1}')]);
    assert.deepEqual(await browserReadJson('config/net.json'), { a: 1 });
    assert.equal(seen.asked, 2);
    t.mock.restoreAll();
  }
});

test('a config file that is missing or broken is not asked for again', async (t) => {
  for (const [answer, says] of [[status(404), /Could not load config\/net\.json \(404\)/], [() => new Response('{'), /config\/net\.json is not valid JSON/]] as const) {
    const seen = network(t, 'config/net.json', [answer]);
    await assert.rejects(browserReadJson('config/net.json'), says);
    assert.equal(seen.asked, 1);
    t.mock.restoreAll();
  }
});

test('migration 37: tweaked places of the campaign pay what they do now, but for what a player had changed', async () => {
  const file = 'config/campaign.json', { places } = (await loadConfig(fsRead)).campaign, worlds = ['barracks', 'reactor', 'shipyard-world', 'shield-world', 'rebel-world'];
  const before = (p: CampaignPlace) => (worlds.includes(p.id) ? { ...p, eachTurn: { crew: 8 } } : p.id === 'colony' ? { ...p, eachTurn: { crew: 10 } }
    : ['patrol', 'raiders'].includes(p.id) ? { ...p, options: p.options.map((o) => ({ ...o, gives: { metal: 20 } })) } : p);
  const migrated = (list: object[]) => migrateTweaks({ [file]: { places: list as Json[] } }, 36).files;
  assert.deepEqual(migrated(places.map(before)), { [file]: { places } });
  // (The first campaign had half as many people, which were doubled without a migration.)
  assert.deepEqual(migrated(places.map(before).map((p) => (p.eachTurn?.crew ? { ...p, eachTurn: { crew: p.eachTurn.crew / 2 } } : p))), { [file]: { places } });
  const own = places.map((p) => (p.id === 'colony' ? { ...p, eachTurn: { crew: 12 } } : p.id === 'reactor' ? { ...p, eachTurn: { crew: 8, metal: 1 } } : p.id === 'patrol' ? { ...p, options: p.options.map((o) => ({ ...o, gives: { metal: 25 } })) } : p));
  assert.deepEqual(migrated(own), { [file]: { places: own } });
});

test('migration 38: a tweaked list of quests gets the shower that turns into a storm, unless its arena was changed', async () => {
  const file = 'config/campaign.json', list = (await loadConfig(fsRead)).campaign.quests.list.filter((q) => q.id !== 'cold-start');
  const withSetting = (change: (setting: Record<string, unknown>) => object) => list.map((q) => (q.id !== 'shower-season' ? q : { ...q, steps: q.steps.map((s) => (s.fight ? { ...s, fight: { ...s.fight, guards: { ...s.fight.guards, setting: change({ ...s.fight.guards.setting }) } } } : s)) }));
  const migrated = (quests: object[]) => (migrateTweaks({ [file]: { quests: { list: quests as Json[] } } }, 37).files[file] as unknown as { quests: { list: { id: string }[] } }).quests.list.filter((q) => q.id !== 'cold-start');
  assert.deepEqual(migrated(withSetting(({ storm: _, ...rest }) => rest)), list);
  const own = withSetting(({ storm: _, ...rest }) => ({ ...rest, asteroids: 5 }));
  assert.deepEqual(migrated(own), own, 'a number of the player\'s own stays, without a storm');
  for (const change of [{ shower: false }, { body: 'star' }]) {
    const other = withSetting(({ storm: _, ...rest }) => ({ ...rest, ...change }));
    assert.deepEqual(migrated(other), other, 'nor does any other arena of their own');
  }
  assert.deepEqual(migrated([{ id: 'shower-season' }]), [{ id: 'shower-season' }]);
});

test('migration 39: a tweaked list of quests gets the higher pay, except where the player has set another', async () => {
  const file = 'config/campaign.json', { list } = (await loadConfig(fsRead)).campaign.quests;
  const migrated = (quests: Json[]) => (migrateTweaks({ [file]: { quests: { list: quests } } }, 38).files[file] as unknown as { quests: { list: { id?: string }[] } }).quests.list.filter((q) => q.id !== 'cold-start'); // (a later one adds that)
  const before: Record<string, object[]> = {
    'last-duel': [{ ship: true }, { blueprint: true }], 'borrowed-wings': [{ ship: true }], lifeboat: [{ crew: 30 }, { crew: 5, improvements: 1 }], 'trojan-freighter': [{ weakens: 0.5 }],
    'smugglers-run': [{ metal: 45 }, { blueprints: 1, alarm: 2 }], 'old-friends': [{ ship: true }], 'shower-season': [{ crew: 30 }], egg: [{ ship: true }], 'improbable-cargo': [{ blueprint: true }],
    tournament: [{ refits: 1 }], 'ghost-signal': [{ rareImprovements: 1 }], 'tow-job': [{ ship: true }],
  };
  const paying = (pay: (gives: object) => object) => list.filter((q) => before[q.id]).map((q) => ({
    ...q, ...(q.gives ? { gives: pay(before[q.id][0]) } : {}),
    steps: q.steps.map((s) => (s.choose ? { ...s, choose: s.choose.map((e, i) => ({ ...e, text: e.text.replace('Plans of ships', 'Plans of a ship'), gives: pay(before[q.id][i]) })) } : s)),
  })) as unknown as Json[];
  assert.equal(paying((g) => g).length, 12);
  assert.deepEqual(migrated(paying((g) => g)), list.filter((q) => before[q.id]));
  assert.deepEqual(migrated(paying((g) => Object.fromEntries(Object.entries(g).reverse()))), list.filter((q) => before[q.id]), 'in any order');
  const ending = (id: string, i: number, change: object) => paying((g) => g).filter((q) => (q as { id: string }).id === id).map((q) => { const [go, last] = (q as unknown as { steps: { choose: object[] }[] }).steps; return { ...q as object, steps: [go, { ...last, choose: [last.choose[i]].map((e) => ({ ...e, ...change })) }] }; }) as unknown as Json[];
  const swapped = [...ending('smugglers-run', 0, { gives: { blueprints: 1, alarm: 2 } }), ...ending('lifeboat', 0, { gives: { crew: 5, improvements: 1 } })];
  assert.deepEqual(migrated(swapped), swapped, 'what the other ending paid is their own pay here');
  const [run] = paying((g) => g).filter((q) => (q as { id: string }).id === 'smugglers-run') as unknown as { steps: { choose?: { text: string }[] }[] }[];
  run.steps[1].choose![1].text = 'One secret plan.';
  const [{ steps: [, { choose }] }] = migrated([run as unknown as Json]) as (typeof run)[];
  assert.deepEqual(choose![1], run.steps[1].choose![1], 'nor two plans where their own text says one');
  for (const own of [paying((g) => ({ ...g, probes: 1 })), paying(() => ({ crew: 7 })), [{ id: 'egg' }, { id: 'constructor', gives: { ship: true } }, 'egg']]) assert.deepEqual(migrated(own), own);
});

test('migration 40: tweaked quests of the campaign get the ship to protect', async () => {
  const file = 'config/campaign.json', { list } = (await loadConfig(fsRead)).campaign.quests, card = list.find((q) => q.id === 'cold-start')!;
  const { files } = migrateTweaks({ [file]: { quests: { list: list.filter((q) => q !== card) } } } as unknown as Parameters<typeof migrateTweaks>[0], 39);
  assert.deepEqual((await loadConfig(tweakedReadJson(fsRead, files))).campaign.quests.list.at(-1), card);
  assert.deepEqual(migrateTweaks(files, 39).files, files, 'and those that have it keep their own');
});

test('migration 41: drones with a fraction of a crew get a whole one, at least 1, which the game takes', async () => {
  const carrier = 'config/ships/bastion_carrier.json', own = 'config/ships/mine.json';
  const { files } = migrateTweaks({ [carrier]: { secondary: { droneCrew: 1.5, count: 3 } }, [own]: { primary: { droneCrew: 0.2 }, crew: 9 } }, 40);
  assert.deepEqual(files, { [carrier]: { secondary: { droneCrew: 2, count: 3 } }, [own]: { primary: { droneCrew: 1 }, crew: 9 } });
  const { ships } = await loadConfig(tweakedReadJson(fsRead, { [carrier]: files[carrier] }));
  assert.equal(ability(ships.find((x) => x.id === 'bastion_carrier')!, 'secondary', 'summon').droneCrew, 2);
  await assert.rejects(loadConfig(tweakedReadJson(fsRead, { [carrier]: { secondary: { droneCrew: 1.5 } } })), /droneCrew/);
  const rules = 'config/campaign.json', signatures = (droneCrew: number): Json => [{ ship: 'bastion_carrier', name: 'More', description: 'More', change: { crew: 9.5, secondary: { type: 'summon', droneCrew } } }, { ship: 'mire_leech' }];
  assert.deepEqual(migrateTweaks({ [rules]: { signatures: signatures(2.5) } }, 40).files, { [rules]: { signatures: signatures(3) } });
});

test('migration 42: a tweaked list of the ark\'s parts gets the launch bays and the help in a battle', async () => {
  const file = 'config/campaign.json', { refits } = (await loadConfig(fsRead)).campaign, added = refits.filter((r) => r.help || r.adds?.wing || r.adds?.calls);
  const migrated = (list: object[]) => migrateTweaks({ [file]: { refits: list as Json[] } }, 41).files;
  assert.equal(added.length, 6);
  assert.deepEqual(migrated(refits.filter((r) => !added.includes(r))), { [file]: { refits } });
  const own = [{ ...refits.at(-1)!, metal: 1 }, { ...added[0], metal: 99 }, refits.find((r) => r.pods)!];
  assert.deepEqual(migrated(own), { [file]: { refits: [...added.slice(1), ...own] } }, 'the player\'s own stay');
  const sickbay = refits.find((r) => r.id === 'sickbay')!, priced = (metal: number) => (migrated([...added, { ...sickbay, metal }])[file] as unknown as { refits: { id: string; metal: number }[] }).refits.find((r) => r.id === 'sickbay')!.metal;
  assert.deepEqual([priced(15), priced(12)], [sickbay.metal, 12], 'the sick bay costs more, unless the player has set a price');
});

test('migration 43: a tweaked list of the ark\'s parts gets the escape pods', async () => {
  const file = 'config/campaign.json', { refits } = (await loadConfig(fsRead)).campaign, pods = refits.find((r) => r.pods)!, others = refits.filter((r) => r !== pods);
  const migrated = (list: object[]) => migrateTweaks({ [file]: { refits: list as Json[] } }, 42).files;
  assert.deepEqual(migrated(others), { [file]: { refits: [...others, pods] } });
  assert.deepEqual(migrated([{ ...pods, metal: 1 }]), { [file]: { refits: [{ ...pods, metal: 1 }] } });
});

test('migration 44: tweaked places of the campaign get the relay stations, which take the place of a derelict and some wrecks', async () => {
  const file = 'config/campaign.json', { places } = (await loadConfig(fsRead)).campaign, relay = places.find((p) => p.id === 'relay')!;
  const migrated = (list: object[]) => migrateTweaks({ [file]: { places: list as Json[] } }, 43).files[file] as unknown as { places: typeof places };
  const wreck = places.find((p) => p.id === 'last-ark')!; // (of a later migration)
  const before = places.filter((p) => p !== relay).map((p) => (['derelict', 'wrecks'].includes(p.id) ? { ...p, count: 2 } : p)), now = migrated(before).places;
  assert.deepEqual([...now].sort((a, b) => a.id.localeCompare(b.id)), [...places].sort((a, b) => a.id.localeCompare(b.id)));
  const own = places.filter((p) => p.id === 'wrecks').map((p) => ({ ...p, count: 5 }));
  assert.deepEqual(migrated(own).places, [...own, relay, wreck], 'a number of the player\'s own stays');
  assert.deepEqual(migrated([{ ...relay, count: 1 }, ...before]).places, [{ ...relay, count: 1 }, ...before]);
});

test('migration 45: the rebels keep the first of their tweaked colours, and their world says that they come one at a time', async () => {
  const migrated = (render: { [key: string]: Json }) => migrateTweaks({ 'config/game.json': { render } }, 44).files;
  assert.deepEqual(migrated({ rebelColors: ['#112233', '#445566'], maxZoom: 2 }), { 'config/game.json': { render: { rebelColor: '#112233', maxZoom: 2 } } });
  assert.deepEqual(migrated({ maxZoom: 2 }), { 'config/game.json': { render: { maxZoom: 2 } } });
  const file = 'config/campaign.json', { places } = (await loadConfig(fsRead)).campaign, world = places.find((p) => p.lastBattle?.rebels)!, told = (description: string) => migrateTweaks({ [file]: { places: [{ ...world, description }] as unknown as Json[] } }, 44).files;
  assert.deepEqual(told('This world never gave in. Free it, and three rebel ships fight on your side against the flagship.'), { [file]: { places: [world] } });
  assert.deepEqual(told('Mine'), { [file]: { places: [{ ...world, description: 'Mine' }] } }, 'words of the player\'s own stay');
});

test('migration 47: tweaked places of the campaign get the wreck of the last ark, unless they have one', async () => {
  const file = 'config/campaign.json', { places } = (await loadConfig(fsRead)).campaign, wreck = places.find((p) => p.insteadOf)!, others = places.filter((p) => p !== wreck);
  const migrated = (list: object[]) => migrateTweaks({ [file]: { places: list as Json[] } }, 46).files;
  assert.deepEqual(migrated(others), { [file]: { places: [...others, wreck] } });
  assert.deepEqual(migrated([{ ...wreck, count: 2 }]), { [file]: { places: [{ ...wreck, count: 2 }] } });
});

test('migration 47: tweaked places without the wrecks that it stands in for do not get it', async () => {
  const places = [{ id: 'mine', count: 1 }] as unknown as Json[];
  assert.deepEqual(migrateTweaks({ 'config/campaign.json': { places } }, 46).files, { 'config/campaign.json': { places } });
});

test('migration 46: the colonies in tweaked places of the campaign are homeworlds, and there are three, unless the player has set another number', async () => {
  const file = 'config/campaign.json', { places } = (await loadConfig(fsRead)).campaign, colony = places.find((p) => p.id === 'colony')!, { homeworld: _, ...plain } = colony;
  const migrated = (list: object[]) => migrateTweaks({ [file]: { places: list as Json[] } }, 45).files[file] as unknown as { places: typeof places };
  const before = { ...plain, count: 2, description: colony.description.replace('A world', 'A colony') };
  assert.notEqual(before.description, colony.description);
  assert.deepEqual(migrated(places.map((p) => (p === colony ? before : p))).places, places);
  const nest = places.find((p) => p.id === 'nest')!;
  assert.deepEqual(migrated([{ ...nest, names: ['The Brood', 'Mother of Spores'] }]).places, [nest], 'the nest makes way for the faction of that name');
  const own = { ...before, count: 5, description: 'Mine.' };
  assert.deepEqual(migrated([own]).places, [{ ...own, homeworld: true }]);
  assert.deepEqual(migrated([{ ...colony, homeworld: false }]).places, [{ ...colony, homeworld: false }]);
});

test('migration 48: the beast of a tweaked nest has less extra crew, unless the player has set another number', async () => {
  const file = 'config/campaign.json', { places } = (await loadConfig(fsRead)).campaign, nest = places.find((p) => p.id === 'nest')!;
  const crewed = (crew: number) => ({ ...nest, options: nest.options.map((o) => ({ ...o, guards: { ...o.guards, multiply: { crew } } })) });
  const migrated = (place: object) => migrateTweaks({ [file]: { places: [place] as Json[] } }, 47).files[file] as unknown as { places: typeof places };
  assert.deepEqual(migrated({ ...crewed(2), description: nest.description.replace('harder to kill than', 'twice as hard to kill as') }).places, [nest]);
  assert.deepEqual(migrated({ ...crewed(3), description: 'Mine.' }).places, [{ ...crewed(3), description: 'Mine.' }]);
});

test('keys saved as a tweak become the player\'s own, as they were, but not from someone else\'s file', () => {
  const one = { thrust: 'KeyW', down: 'KeyS', left: 'KeyA', right: 'KeyD', primary: 'KeyF', secondary: 'KeyG' };
  const two = { thrust: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', primary: 'Period', secondary: 'Slash' };
  const before = 1 + MIGRATIONS.findIndex(({ note }) => note.startsWith('the keys are picked')); // (the version)
  const move = (controls: Json, files = {}) => migrateTweaks({ ...files, 'config/controls.json': controls }, before);
  const own = (controls: Json) => { const m = move(controls); assert.deepEqual([m.files, m.warnings], [{}, []]); assert.equal(m.settings.keyLayout, 'custom'); return m.settings.customKeys; };
  assert.deepEqual(own({ players: [{ ...one, thrust: 'KeyE', _old: 'KeyW' }, two], mute: 'KeyN' }), { players: [{ ...one, thrust: 'KeyE' }, two], mute: 'KeyN' });
  // Player 2 had the arrows then, so a key like this one did nothing else.
  assert.deepEqual(own({ pause: 'KeyI' }), { players: [one, two], pause: 'KeyI' });
  assert.deepEqual(own({ mute: null }), { players: [one, two], mute: null }, 'no key at all');
  // What is no key costs only the player who has it theirs, and they are told.
  const m = move({ players: [{ ...one, thrust: 'KeyE' }, { ...two, thrust: 'ArrowUpp' }], pause: 'Esc' }, { 'config/teams.json': { budgetStep: 10 } });
  assert.deepEqual([m.files, m.settings.customKeys], [{ 'config/teams.json': { budgetStep: 10 } }, { players: [{ ...one, thrust: 'KeyE' }, two] }]);
  assert.match(m.warnings.join(), /Some of the keys in your tweaks don't exist/);
  const none = move({ pause: 'Esc' });
  assert.deepEqual([none.settings, none.warnings.length], [{}, 1]);
  assert.deepEqual(migrateTweaks({}, before).settings, {});
  for (const [version, mute] of [[before, 'KeyN'], [CONFIG_VERSION, 'KeyN'], [1, 'Nope']] as const) {
    const theirs = parseTweaks(JSON.stringify(exportTweaks({ 'config/controls.json': { mute } }, version)));
    assert.deepEqual([theirs.files, theirs.warnings], [{}, ['The keys are picked on the Settings page now, which these leave as it is.']]);
  }
});
