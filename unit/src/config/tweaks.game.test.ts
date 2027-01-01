// The migrations of saved tweaks to config/game.json: its jokes, asteroids, central body and combat.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MIGRATIONS, CONFIG_VERSION, migrateTweaks } from '../../../src/config/migrations.ts';
import type { Json } from '../../../src/config/types.ts';
import { assertWarns, loadTweaked } from './tweaks.set-up.ts';
import { assertSays } from '../../support/says.ts';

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
  assertSays(warnings[0], 'roasts.minSpeed in config/game.json: ', 'jokes.topSpeedFraction');
});

test('migration 2: a tweak of roasts.minSpeed alone leaves nothing', () => {
  assert.deepEqual(migrateTweaks({ 'config/game.json': { roasts: { minSpeed: 300 } } }, 1).files, {});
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
  assertSays(r.warnings[0], 'asteroids.orbitalFraction ', 'belt');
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
    const { game } = loadTweaked(files).config;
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

/** game.json as it plays with a tweak of it that was saved at version 9. */
const playedFromNine = (patch: object) =>
  loadTweaked(migrateTweaks({ 'config/game.json': patch }, 9).files).config.game;

test('migration 10: removed asteroid layouts stay removed', () => {
  const { belt } = playedFromNine({}).asteroids.layouts;
  assert.deepEqual(playedFromNine({ asteroids: { layouts: null } }).asteroids.layouts, {});
  assert.deepEqual(playedFromNine({ asteroids: { layouts: { shower: null } } }).asteroids.layouts, { belt });
});

test('migration 10: removed central body types stay as they played', () => {
  const shipped = playedFromNine({});
  const look = ({ variety }: typeof shipped) => [variety.centralBodyTypes, variety.centralBodyRadiusMultiplier];
  assert.deepEqual(look(playedFromNine({ variety: null })), [[], [1, 1]]);
  assert.deepEqual(look(playedFromNine({ variety: { centralBodyTypes: null } })), [
    [],
    shipped.variety.centralBodyRadiusMultiplier,
  ]);
  assert.deepEqual(look(playedFromNine({ variety: { centralBodyRadiusMultiplier: null } })), [
    shipped.variety.centralBodyTypes,
    [1, 1],
  ]);
});

test('migration 22: a speed for every ship out of a gate is dropped with a warning, the rest of the gate is kept', () => {
  const r = migrateTweaks({ 'config/game.json': { match: { gate: { speed: 300, waitSeconds: 5 } } } }, 21);
  assert.deepEqual(r.files, { 'config/game.json': { match: { gate: { waitSeconds: 5 } } } });
  assertWarns(r.warnings, 'match.gate.speed in config/game.json: ', 'topSpeedFraction');
});

test('migration 49: a saved friendlyFire goes on under its new name', () => {
  const r = migrateTweaks({ 'config/game.json': { combat: { friendlyFire: false } } }, 48);
  const { config, problems } = loadTweaked(r.files);
  assert.deepEqual([config.game.combat.ownShotsHurt, problems, r.warnings], [false, [], []]);
});

test('saved jokes from when they were called roasts are kept', () => {
  const before = 1 + MIGRATIONS.findIndex(({ note }) => note.includes('are called jokes, not roasts')),
    lines = { topSpeedFraction: 0.2, asteroid: ['{ship} hit a rock'] };
  const { files, warnings } = migrateTweaks({ 'config/game.json': { roasts: lines } }, before);
  assert.deepEqual([files, warnings], [{ 'config/game.json': { jokes: lines } }, []]);
});
