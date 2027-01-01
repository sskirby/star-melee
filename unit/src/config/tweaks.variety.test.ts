// Migration 7 of saved tweaks: variety can no longer be switched off, and what that does to tweaks of the central
// body's look.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG_VERSION, migrateTweaks } from '../../../src/config/migrations.ts';
import type { Json } from '../../../src/config/types.ts';
import { assertWarns } from './tweaks.set-up.ts';
import { assertSays } from '../../support/says.ts';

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
  assertSays(warnings[0], 'can no longer be switched off');
});

test('migration 7: switching variety back on alone leaves nothing', () => {
  assert.deepEqual(fromSix({ variety: { enabled: true } }).files, {});
});

/** The `variety` of game.json that migration 7 makes of this one. */
const varietyFromSix = (variety: Json) =>
  (
    fromSix({ variety }).files['config/game.json'] as {
      variety: { centralBodyTypes: { names: string[] }[]; centralBodyRadiusMultiplier: number[] };
    }
  ).variety;

for (const [what, variety] of [
  ['a deleted variety', null],
  ['an emptied list of types', { centralBodyTypes: [] }],
  ['a deleted list of types', { centralBodyTypes: null }],
] as const) {
  test(`migration 7: ${what} gave the fixed body, which becomes the only type`, () => {
    const v = varietyFromSix(variety as Json);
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
