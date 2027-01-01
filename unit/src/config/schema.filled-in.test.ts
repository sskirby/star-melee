// What the game fills in where a file or a tweak leaves a setting out (src/config/schema.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ABILITY_DEFAULTS } from '../../../src/config/config-defaults.ts';
import { checkFile, fillIn } from '../../../src/config/schema.ts';
import { shipById } from '../../support/helpers.ts';
import { GAME, load, SINGULARITY, TALON } from './schema.set-up.ts';

/** The game's config as shipped. */
const shipped = load({});

test('a whole section of game.json that a tweak removes is put back as shipped', () => {
  for (const key of [
    'physics',
    'arena',
    'centralBody',
    'asteroids',
    'variety',
    'hazardMultipliers',
    'collisions',
    'jokes',
    'combat',
    'match',
    'ai',
    'render',
  ]) {
    assert.deepEqual(load({ [GAME]: { [key]: null } }).game, shipped.game, key);
  }
});

test('a setting deep in game.json that a tweak removes is put back, and what else was tweaked stays', () => {
  const { game } = load({
    [GAME]: {
      render: { camera: { margin: null, minViewHeight: 500 }, nebulaPalettes: null },
      centralBody: { solarFlares: { interval: null, warning: 1 } },
    },
  });
  assert.deepEqual(game.render.camera, { ...shipped.game.render.camera, minViewHeight: 500 });
  assert.deepEqual(game.render.nebulaPalettes, shipped.game.render.nebulaPalettes);
  assert.deepEqual(game.centralBody.solarFlares, { ...shipped.game.centralBody.solarFlares, warning: 1 });
});

for (const [what, files, part] of [
  ['of net.json', { 'config/net.json': { pingSeconds: null, roomPrefix: 'x' } }, 'net'],
  ['of teams.json', { 'config/teams.json': { drawSlack: null } }, 'teams'],
  ['of sound.json', { 'config/sound.json': { master: { reverb: { send: null } }, events: null } }, 'sound'],
  ['of the ship list', { 'config/ships/index.json': { ships: null } }, 'ships'],
  // Issue 129: a well without a strength used to be accepted, and turned positions into NaN once it opened.
  ["of a ship's gravity well", { [SINGULARITY]: { secondary: { well: { strength: null } } } }, 'ships'],
] as const) {
  test(`a setting ${what} that a tweak removes is put back as shipped`, () => {
    const expected = part === 'net' ? { ...shipped.net, roomPrefix: 'x' } : shipped[part];
    assert.deepEqual(load(files)[part], expected);
  });
}

test('a setting the game can do without stays out when a tweak removes it', () => {
  const { game, controls } = load({
    [GAME]: {
      centralBody: { solarFlares: null, ionJets: null, slingshot: null },
      asteroids: { layouts: { belt: null, shower: null } },
    },
    'config/controls.json': { pause: null },
  });
  assert.deepEqual(
    [
      game.centralBody.solarFlares,
      game.centralBody.ionJets,
      game.centralBody.slingshot,
      game.asteroids.layouts.belt,
      game.asteroids.layouts.shower,
      controls.pause,
    ],
    Array(6).fill(undefined),
  );
});

test('one quality level can be removed', () => {
  for (const key of ['high', 'low'] as const)
    assert.equal(load({ [GAME]: { render: { quality: { [key]: null } } } }).game.render.quality[key], undefined);
});

const abilityShip = (primary: object) => ({ id: 'x', name: 'X', primary });
const withTrail = (type: string) => abilityShip({ type, trail: { duration: 2, damage: 1 } });

test('another type of ability is not given what the shipped one had', () => {
  const channel = abilityShip({ type: 'channel', trail: {} });
  assert.deepEqual(fillIn('ship', channel, withTrail('summon')), channel);
});

test('the same type of ability is given what the shipped one had', () => {
  assert.deepEqual(
    fillIn('ship', abilityShip({ type: 'channel', trail: {} }), withTrail('channel')),
    withTrail('channel'),
  );
});

/** What is wrong with a ship of one's own with these settings. */
const wrongWith = (ship: object) => checkFile('ship', { id: 'x', name: 'X', ...ship }, 'x.json');

test('an ability needs nothing but its type', () => {
  for (const type of Object.keys(ABILITY_DEFAULTS)) assert.deepEqual(wrongWith({ primary: { type } }), [], type);
});

test('the parts of a ship or an ability that are there can be filled in only partly', () => {
  assert.deepEqual(wrongWith({ energy: { max: 5 }, primary: { type: 'projectile', burst: { count: 3 } } }), []);
  const nested = { tether: { duration: 1 }, returns: { after: 1 }, holdCharge: { maxTime: 1, maxMultiplier: 2 } };
  for (const [field, value] of Object.entries(nested))
    assert.deepEqual(wrongWith({ primary: { type: 'projectile', [field]: value } }), [], field);
  assert.deepEqual(
    wrongWith({
      primary: { type: 'channel', trail: { duration: 1, damage: 1 } },
      secondary: { type: 'improbability', effects: [{ kind: 'tea' }] },
    }),
    [],
  );
});

/** The Talon with these tweaks. */
const talonWith = (patch: object) => shipById(load({ [TALON]: patch }).ships, 'talon_interceptor');

test('what a tweak leaves out of a setting of a ship is filled in', () => {
  const { primary } = talonWith({ primary: { burst: { count: 3 } } });
  assert.deepEqual(primary?.type === 'projectile' && primary.burst, { count: 3, damage: 1, speed: 300, lifetime: 0.5 });
});

test('more crew than a ship had room for brings room for them', () => {
  assert.equal(talonWith({ crew: 30 }).crewMax, 30);
  assert.equal(talonWith({ crew: 3 }).crewMax, 12);
});
