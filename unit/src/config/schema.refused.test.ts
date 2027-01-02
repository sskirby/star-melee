// What the game doesn't accept as config (src/config/schema.ts, schemas/): it can't be played with.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../../../src/config/config.ts';
import type { Json, TweakFiles } from '../../../src/config/types.ts';
import { assertRefused, fsRead, GAME, load, SINGULARITY, TALON } from './schema.set-up.ts';
import { CAMPAIGN } from './tweaks.set-up.ts';

/** The game's config as shipped. */
const shipped = load({});

test('a setting the game needs that no shipped file has is missing', () => {
  assertRefused({ [GAME]: { match: { startPositions: [] } } }, 'startPositions needs at least 2 in its list, not 0');
  assertRefused({ [GAME]: { render: { quality: { high: null, low: null } } } }, 'quality needs "high" or "low"');
});

// A bad value is refused even where the shipped files have nothing to compare it with.
const SHOTS = 'config/sound.json';
for (const [what, files, ...says] of [
  [
    'a word for a number in a list',
    { [GAME]: { asteroids: { count: ['few', 20] } } },
    'asteroids.count[0] must be a whole number, not "few"',
  ],
  [
    'a word for a section',
    { [SINGULARITY]: { secondary: { homing: 'yes' } } },
    'secondary.homing must be an object, not "yes"',
  ],
  [
    'a drone that there is not',
    { [SINGULARITY]: { secondary: { type: 'summon', drone: 'dragon' } } },
    'secondary.drone must be "fighter", ',
    ' or "decoy", not "dragon"',
  ],
  [
    'a drone with a fraction of a crew',
    { [SINGULARITY]: { secondary: { type: 'summon', droneCrew: 1.5 } } },
    'secondary.droneCrew must be a whole number, not 1.5',
  ],
  [
    'a type of ability that there is not',
    { [SINGULARITY]: { secondary: { type: 'laser' } } },
    'secondary.type must be "projectile", ',
    ', not "laser"',
  ],
  [
    'a word for a frequency',
    { [SHOTS]: { sounds: { blaster: { layers: [{ freq: 'high' }] } } } },
    'sounds.blaster.layers[0].freq must be a number, a list of 2 or a list of 1, not "high"',
  ],
  [
    'a list of the wrong length for a frequency',
    { [SHOTS]: { sounds: { blaster: { freq: [1, 2, 3] } } } },
    'blaster.freq must be a number, a list of 2 or a list of 1, not a list of 3',
  ],
  [
    'a range with three ends',
    { [GAME]: { asteroids: { count: [1, 2, 3] } } },
    'asteroids.count needs 2 in its list, not 3',
  ],
  ['a name that goes on and on', { [TALON]: { name: 'x'.repeat(2001) } }, 'name is too long'],
  ['an endless number', { [TALON]: { crew: JSON.parse('1e999') } }, 'crew must be a number'],
] as [string, TweakFiles, ...string[]][]) {
  test(`a bad value is refused: ${what}`, () => assertRefused(files, ...says));
}

// (Online play rounds budgets, so with a fraction a melee never started.)
for (const field of ['defaultBudget', 'minBudget', 'maxBudget', 'budgetStep']) {
  test(`a fraction for ${field} is refused`, () =>
    assertRefused({ 'config/teams.json': { [field]: 60.4 } }, `${field} must be a whole number, not 60.4`));
}

for (const [what, files, says] of [
  [
    'a time step of nothing',
    { [GAME]: { physics: { timestep: 0 } } },
    'physics.timestep must be at least 0.001, not 0',
  ],
  [
    'a field of countless asteroids',
    { [GAME]: { asteroids: { count: [10, 100000] } } },
    'asteroids.count[1] must be at most 500',
  ],
  [
    'asteroids that split for ever',
    { [GAME]: { asteroids: { splitMinRadius: 0 } } },
    'splitMinRadius must be at least 5',
  ], // it froze the page
  ['a negative mass', { [TALON]: { mass: -6 } }, 'mass must be more than 0, not -6'],
  [
    'a claw that would whirl for ever',
    { 'config/ships/scrap_crusher.json': { secondary: { tether: { spin: { degPerSecond: -300 } } } } },
    'degPerSecond must be more than 0, not -300',
  ],
] as [string, TweakFiles, string][]) {
  test(`a number the game cannot work with is refused: ${what}`, () => assertRefused(files, says));
}

const gun = (primary: object) => ({ [TALON]: { primary } });
const MANY = { count: 25, spread: 90 };
const TOO_MANY =
  'talon_interceptor.json: primary makes 525 shots each time it is used (shards counted too), and must make at most 500';
for (const [by, primary] of [
  ['bursts', { ...MANY, muzzles: null, burst: { count: 20 } }], // 500 of each froze the page
  ['salvoes', { ...MANY, muzzles: null, salvo: { count: 21, interval: 0.001 } }],
  ['sides', { ...MANY, muzzles: null, sides: Array(21).fill(0) }],
  ['muzzles that fire together', { ...MANY, alternateMuzzles: false, muzzles: Array(21).fill({ x: 0, y: 0 }) }],
] as const) {
  test(`an ability whose shots are multiplied by ${by} to far too many is refused`, () =>
    assertRefused(gun(primary), TOO_MANY));
}

test('many shots are fine where they do not multiply to more than 500 at once', () => {
  load(gun({ ...MANY, muzzles: null, salvo: { count: 20, interval: 0.001 } }));
  load(gun({ ...MANY, muzzles: null, sides: Array(21).fill(0), maxActive: 100 }));
  load(gun({ ...MANY, alternateMuzzles: true, muzzles: Array(21).fill({ x: 0, y: 0 }) }));
});

test('shots that come one at a time are not multiplied, whatever `count` says', () => {
  const oneByOne = { count: 100, salvo: { count: 6, interval: 0.1 }, maxActive: null };
  load({
    'config/ships/ragnarok_ark.json': { secondary: oneByOne },
    'config/ships/polite_disagreement.json': { primary: oneByOne },
  });
});

test('a big number that costs nothing is fine, and so is an arena without a planet', () => {
  load({
    [TALON]: { primary: { bounces: 9999 } },
    'config/teams.json': { duplicateGap: 9999, drawAttempts: 1000, minBudget: 0, defaultBudget: 0 },
    [GAME]: { centralBody: { radius: 0, mass: 0 }, render: { explosion: { sparks: 2000 } } },
  });
});

test('a colour set too short to draw with is refused', () => {
  const [star] = shipped.game.variety!.centralBodyTypes!.filter((t) => t.kind === 'star');
  assertRefused(
    { [GAME]: { variety: { centralBodyTypes: [{ ...star, palettes: [['#ffffff', '#ff0000']] }] } } },
    'palettes[0] needs at least 4 in its list, not 2',
  );
});

test('a sky can do without a nebula, or have one of one colour', () => {
  for (const nebulaPalettes of [[], [[]], [['#ff0000']]]) load({ [GAME]: { render: { nebulaPalettes } } });
});

const [aPlace] = shipped.campaign.places,
  [anOption] = aPlace.options;
for (const [what, tweak, says] of [
  ['half a metal a turn', { ark: { eachTurn: { metal: 2.5 } } }, 'ark.eachTurn.metal must be a whole number'],
  ['half a crew to start with', { start: { crew: 0.5 } }, 'start.crew must be a whole number'],
  [
    'a blueprint twice',
    { blueprints: { upgrades: ['engine', 'engine'] } },
    'blueprints.upgrades[1] is in the list twice',
  ],
  [
    'a thousand million guards',
    { places: [{ ...aPlace, options: [{ ...anOption, guards: { ...anOption.guards, ships: [1, 1e9] } }] }] },
    'guards.ships[1]',
  ],
] as [string, Json, string][]) {
  test(`a campaign with ${what} is refused`, () => assertRefused({ [CAMPAIGN]: tweak }, says));
}

test('a ship file that holds no object is an error', () => {
  assert.throws(
    () => loadConfig((path) => (path === TALON ? null : fsRead(path))),
    /talon_interceptor\.json:? must be an object/,
  );
});

test('two ships cannot share an id', () => {
  const talon = fsRead(TALON),
    index = fsRead('config/ships/index.json');
  assertRefused(
    { 'config/ships/mine.json': talon, 'config/ships/index.json': { ships: [...index.ships, 'mine'] } },
    'mine.json: id must be this ship\'s own: config/ships/talon_interceptor.json has "talon_interceptor" too',
  );
});

test('a ship cannot be in the list twice', () => {
  assertRefused(
    { 'config/ships/index.json': { ships: ['talon_interceptor', 'talon_interceptor'] } },
    'ships[1] is in the list twice',
  );
});

const blaster = (patch: object) => ({ 'config/sound.json': { sounds: { blaster: patch } } });
for (const [what, files, ...says] of [
  ['a repeat that grows too fast', blaster({ repeat: { count: 64, decay: 5 } }), 'repeat.decay must be at most 2'],
  ['far too loud a variation', blaster({ vary: { volume: 1e40 } }), 'vary.volume must be at most 1000'],
  [
    'a kind of wave that needs more than a name',
    blaster({ wave: 'custom' }),
    'blaster.wave must be "sine", ',
    ', not "custom"',
  ],
  ['a pitch that varies to nothing', blaster({ vary: { pitch: 1 } }), 'vary.pitch must be less than 1, not 1'],
  ['a negative attack', blaster({ attack: -1 }), 'attack must be at least 0'],
  ['a negative step', blaster({ step: -1 }), 'step must be at least 0'],
  ['a negative fade', blaster({ fade: -1 }), 'fade must be at least 0'],
  ['a negative time between repeats', blaster({ repeat: { every: -1 } }), 'repeat.every must be at least 0'],
  ['a negative resonance', blaster({ resonate: { freqs: [1], q: -1 } }), 'resonate.q must be at least 0'],
  [
    'an echo that goes on for minutes',
    { 'config/sound.json': { master: { reverb: { seconds: 1000 } } } },
    'reverb.seconds must be at most 10',
  ],
] as [string, TweakFiles, ...string[]][]) {
  test(`a sound the browser cannot play is refused: ${what}`, () => assertRefused(files, ...says));
}

test('many repeats and a louder variation can be played', () => {
  load(blaster({ repeat: { count: 600 }, vary: { volume: 1.5 } }));
});

test('a note among the sounds is not checked, and cannot be played either', () => {
  const { sound } = load({ 'config/sound.json': { sounds: { _boom: { wave: 'custom' } }, events: { hit: '_boom' } } });
  assert.equal(sound.sounds?._boom, undefined);
  assert.ok(sound.sounds?.blaster);
});

test('numbers so big that ships and shots would end up nowhere are refused', () => {
  assertRefused({ [TALON]: { mass: 1e308 } }, 'talon_interceptor.json: mass is too big a number for the game: 1e+308');
  assertRefused({ [GAME]: { hazardMultipliers: { high: 1e31 } } }, 'hazardMultipliers.high is too big');
});

test('a list of more ships than the picker has room for is refused before any is read', () => {
  const ships = Array.from({ length: 5000 }, (_, i) => `ship_${i}`);
  assertRefused({ 'config/ships/index.json': { ships } }, 'ships needs at most 300 in its list, not 5000');
});
