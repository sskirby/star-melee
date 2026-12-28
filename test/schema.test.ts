// What the game accepts as config (src/schema.ts, schemas/): enough to be played with, and nothing
// that smuggles HTML in from outside (imported tweaks, an online host's tweaks).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { fromTweaks, loadConfig } from '../src/config.ts';
import { ABILITY_DEFAULTS } from '../src/config-defaults.ts';
import { checkFile, fillIn, checkValue, ConfigError, describeProblems, kindOf, type Problem, type Schema } from '../src/schema.ts';
import { asReported } from '../src/telemetry.ts';
import { World } from '../src/sim.ts';
import { AIPilot } from '../src/ai.ts';
import { makeRng } from '../src/util.ts';
import { configSchemas } from '../tools/config-schemas.ts';
import { tweakedReadJson, parseTweaks, exportTweaks, checkTweakFiles } from '../src/tweaks.ts';
import { cpuTime, shipById } from './helpers.ts';
import type { Json, TweakFiles } from '../src/types.ts';

const fsRead = async (path: string) => {
  let text: string;
  try { text = await readFile(new URL(`../${path}`, import.meta.url), 'utf8'); } catch { throw new Error(`Could not load ${path} (404)`); }
  return JSON.parse(text);
};
const load = (files: TweakFiles) => loadConfig(tweakedReadJson(fsRead, files));
const XSS = '<img src=x onerror=alert(1)>';
const TALON = 'config/ships/talon_interceptor.json';

const SINGULARITY = 'config/ships/singularity_frigate.json', GAME = 'config/game.json';
/** What loadConfig() says about tweaks that don't stop it. */
async function harmless(files: TweakFiles): Promise<string> {
  let found: Problem[] = [];
  await loadConfig(tweakedReadJson(fsRead, files), (problems) => { found = problems; });
  return describeProblems(found);
}

/** `text` says each of these parts, in this order. */
function assertInOrder(text: string, ...parts: string[]): void {
  let from = 0;
  for (const part of parts) {
    const at = text.indexOf(part, from);
    assert.ok(at >= 0, `"${part}" is not${text.includes(part) ? ' at that point' : ''} in: ${text}`);
    from = at + part.length;
  }
}
/** The tweaks can be played with, and what is pointed out says each of these, in this order. */
const assertPointsOut = async (files: TweakFiles, ...parts: string[]) => assertInOrder(await harmless(files), ...parts);
/** The config is not loaded, and why says each of these, in this order. */
const assertFails = (loading: Promise<unknown>, ...parts: string[]) => assert.rejects(loading, (e: Error) => { assertInOrder(e.message, ...parts); return true; });
const assertRefused = (files: TweakFiles, ...parts: string[]) => assertFails(load(files), ...parts);

test('a battle of the campaign to hold out in is said not to go with a convoy', async () => {
  const { places } = JSON.parse(readFileSync('config/campaign.json', 'utf8')) as { places: { id: string; options: { guards?: object }[] }[] }, at = places.findIndex((p) => p.id === 'convoy');
  const holdOut = places.flatMap((p) => p.options).map((o) => (o.guards as { holdOut?: object } | undefined)?.holdOut).find(Boolean);
  assert.ok(holdOut);
  Object.assign(places[at].options[0].guards!, { holdOut });
  await assertPointsOut({ 'config/campaign.json': { places } }, 'guards.holdOut does nothing with a convoy');
});

test('a ship whose limpets are not said to do anything is reported', async () => {
  await assertPointsOut({ 'config/ships/bastion_carrier.json': { secondary: { drone: 'limpet' } } }, 'bastion_carrier.json: secondary.limpet is missing');
});

test('the shipped config passes its own checks', async () => {
  assert.equal(await harmless({}), '');
});

test('schemas/ is up to date with the config types (mise run docs)', async () => {
  for (const [file, text] of Object.entries(configSchemas())) assert.equal(await readFile(new URL(`../schemas/${file}`, import.meta.url), 'utf8'), text, file);
});

test('the checker knows every keyword the schemas use', () => {
  // (Record: the type checker insists that this lists every keyword of Schema.)
  const known: Record<keyof Schema, true> = {
    $schema: true, $ref: true, definitions: true, description: true, type: true, const: true, enum: true, anyOf: true, properties: true, patternProperties: true,
    additionalProperties: true, required: true, minProperties: true, items: true, minItems: true, maxItems: true, uniqueItems: true, minimum: true, maximum: true, exclusiveMinimum: true, exclusiveMaximum: true, pattern: true,
  };
  const visit = (s: Schema, at: string) => {
    for (const key of Object.keys(s)) assert.ok(Object.hasOwn(known, key), `${at}: ${key}`);
    for (const [key, part] of [...Object.entries({ ...s.definitions, ...s.properties }), ...(s.anyOf ?? []).entries(), ['items', s.items], ['other', s.additionalProperties]] as [string, Schema | undefined][]) if (part) visit(part, `${at}.${key}`);
  };
  for (const [file, text] of Object.entries(configSchemas())) visit(JSON.parse(text), file);
});

/** The files as a mod's copy of the game has them, this one changed. */
const modded = (file: string, change: (value: Json) => Json) => async (path: string) => (path === file ? change(await fsRead(path)) : fsRead(path));

/** The game's config as shipped. */
const shipped = await load({});

test('a whole section of game.json that a tweak removes is put back as shipped', async () => {
  for (const key of ['physics', 'arena', 'centralBody', 'asteroids', 'variety', 'hazardMultipliers', 'collisions', 'roasts', 'combat', 'match', 'ai', 'render']) {
    assert.deepEqual((await load({ [GAME]: { [key]: null } })).game, shipped.game, key);
  }
});

test('a setting deep in game.json that a tweak removes is put back, and what else was tweaked stays', async () => {
  const { game } = await load({ [GAME]: { render: { camera: { margin: null, minViewHeight: 500 }, nebulaPalettes: null }, centralBody: { solarFlares: { interval: null, warning: 1 } } } });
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
  ['of a ship\'s gravity well', { [SINGULARITY]: { secondary: { well: { strength: null } } } }, 'ships'],
] as const) {
  test(`a setting ${what} that a tweak removes is put back as shipped`, async () => {
    const expected = part === 'net' ? { ...shipped.net, roomPrefix: 'x' } : shipped[part];
    assert.deepEqual((await load(files))[part], expected);
  });
}

test('a setting taken out of a file takes the value in the mod being played, not the game it came from', async () => {
  const read = modded(GAME, (game) => ({ ...game, render: { ...game.render, starCount: 7 } }));
  assert.equal((await loadConfig(tweakedReadJson(read, { [GAME]: { render: { starCount: null } } }))).game.render.starCount, 7);
});

/** The config of a mod whose game.json has only these two settings. */
const smallMod = () => loadConfig(modded(GAME, () => ({ arena: { width: 3000 }, render: { quality: { low: { maxPixelRatio: 1 } } } })));
/** The files as a mod has them that leaves this one out. */
const without = (file: string) => async (path: string) => { if (path === file) throw new Error(`Could not load ${path} (404)`); return fsRead(path); };

test('a mod can leave out what it does not change', async () => {
  const { game } = await smallMod();
  assert.deepEqual(game.arena, { ...shipped.game.arena, width: 3000 });
  assert.deepEqual(game.ai, shipped.game.ai);
  assert.deepEqual(Object.keys(game), Object.keys(shipped.game), 'in the order of the shipped file');
});

test('a mod that leaves out a quality level does not get the shipped one', async () => {
  const { game } = await smallMod();
  assert.deepEqual(game.render.quality, { low: { ...shipped.game.render.quality.low, maxPixelRatio: 1 } });
});

test('every config file is of a kind that the game knows', () => {
  for (const name of readdirSync('config').filter((file) => file.endsWith('.json'))) assert.equal(kindOf(`config/${name}`), name.slice(0, -'.json'.length));
});

test('a mod can leave out a whole file', async () => {
  for (const [kind, file] of [['sound', 'config/sound.json'], ['net', 'config/net.json'], ['teams', 'config/teams.json'], ['gauntlet', 'config/gauntlet.json'], ['campaign', 'config/campaign.json'], ['missions', 'config/missions.json']] as const) {
    assert.deepEqual((await loadConfig(without(file)))[kind], shipped[kind], kind);
  }
});

test('tweaks of a file that a mod leaves out still count', async () => {
  const { net } = await loadConfig(tweakedReadJson(without('config/net.json'), { 'config/net.json': { pingSeconds: 3 } }));
  assert.equal(net.pingSeconds, 3);
});

test('a setting the game needs that no shipped file has is missing', async () => {
  await assertRefused({ [GAME]: { match: { startPositions: [] } } }, 'startPositions needs at least 2 in its list, not 0');
  await assertRefused({ [GAME]: { render: { quality: { high: null, low: null } } } }, 'quality needs "high" or "low"');
  await assertFails(loadConfig(modded(SINGULARITY, (ship) => { delete ship.secondary.well.strength; return ship; })), 'singularity_frigate.json: secondary.well.strength is missing');
});

const abilityShip = (primary: object) => ({ id: 'x', name: 'X', primary });
const withTrail = (type: string) => abilityShip({ type, trail: { duration: 2, damage: 1 } });

test('another type of ability is not given what the shipped one had', () => {
  const channel = abilityShip({ type: 'channel', trail: {} });
  assert.deepEqual(fillIn('ship', channel, withTrail('summon')), channel);
});

test('the same type of ability is given what the shipped one had', () => {
  assert.deepEqual(fillIn('ship', abilityShip({ type: 'channel', trail: {} }), withTrail('channel')), withTrail('channel'));
});

test('a setting the game can do without stays out when a tweak removes it', async () => {
  const { game, controls } = await load({ [GAME]: { centralBody: { solarFlares: null, ionJets: null, slingshot: null }, asteroids: { layouts: { belt: null, shower: null } } }, 'config/controls.json': { pause: null } });
  assert.deepEqual([game.centralBody.solarFlares, game.centralBody.ionJets, game.centralBody.slingshot, game.asteroids.layouts.belt, game.asteroids.layouts.shower, controls.pause], Array(6).fill(undefined));
});

test('one quality level can be removed', async () => {
  for (const key of ['high', 'low'] as const) assert.equal((await load({ [GAME]: { render: { quality: { [key]: null } } } })).game.render.quality[key], undefined);
});

/** What is wrong with a ship of one's own with these settings. */
const wrongWith = (ship: object) => checkFile('ship', { id: 'x', name: 'X', ...ship }, 'x.json');

test('an ability needs nothing but its type', () => {
  for (const type of Object.keys(ABILITY_DEFAULTS)) assert.deepEqual(wrongWith({ primary: { type } }), [], type);
});

test('the parts of a ship or an ability that are there can be filled in only partly', () => {
  assert.deepEqual(wrongWith({ energy: { max: 5 }, primary: { type: 'projectile', burst: { count: 3 } } }), []);
  const nested = { tether: { duration: 1 }, returns: { after: 1 }, holdCharge: { maxTime: 1, maxMultiplier: 2 } };
  for (const [field, value] of Object.entries(nested)) assert.deepEqual(wrongWith({ primary: { type: 'projectile', [field]: value } }), [], field);
  assert.deepEqual(wrongWith({ primary: { type: 'channel', trail: { duration: 1, damage: 1 } }, secondary: { type: 'improbability', effects: [{ kind: 'tea' }] } }), []);
});

// A bad value is refused even where the shipped files have nothing to compare it with.
const SHOTS = 'config/sound.json';
for (const [what, files, ...says] of [
  ['a word for a number in a list', { [GAME]: { asteroids: { count: ['few', 20] } } }, 'asteroids.count[0] must be a whole number, not "few"'],
  ['a word for a section', { [SINGULARITY]: { secondary: { homing: 'yes' } } }, 'secondary.homing must be an object, not "yes"'],
  ['a drone that there is not', { [SINGULARITY]: { secondary: { type: 'summon', drone: 'dragon' } } }, 'secondary.drone must be "fighter", ', ' or "decoy", not "dragon"'],
  ['a type of ability that there is not', { [SINGULARITY]: { secondary: { type: 'laser' } } }, 'secondary.type must be "projectile", ', ', not "laser"'],
  ['a word for a frequency', { [SHOTS]: { sounds: { blaster: { layers: [{ freq: 'high' }] } } } }, 'sounds.blaster.layers[0].freq must be a number, a list of 2 or a list of 1, not "high"'],
  ['a list of the wrong length for a frequency', { [SHOTS]: { sounds: { blaster: { freq: [1, 2, 3] } } } }, 'blaster.freq must be a number, a list of 2 or a list of 1, not a list of 3'],
  ['a range with three ends', { [GAME]: { asteroids: { count: [1, 2, 3] } } }, 'asteroids.count needs 2 in its list, not 3'],
  ['a name that goes on and on', { [TALON]: { name: 'x'.repeat(2001) } }, 'name is too long'],
  ['an endless number', { [TALON]: { crew: JSON.parse('1e999') } }, 'crew must be a number'],
] as [string, TweakFiles, ...string[]][]) {
  test(`a bad value is refused: ${what}`, () => assertRefused(files, ...says));
}

// (Online play rounds budgets, so with a fraction a melee never started.)
for (const field of ['defaultBudget', 'meleeBudget', 'minBudget', 'maxBudget', 'budgetStep']) {
  test(`a fraction for ${field} is refused`, () => assertRefused({ 'config/teams.json': { [field]: 60.4 } }, `${field} must be a whole number, not 60.4`));
}

for (const [what, files, says] of [
  ['a time step of nothing', { [GAME]: { physics: { timestep: 0 } } }, 'physics.timestep must be at least 0.001, not 0'],
  ['a field of countless asteroids', { [GAME]: { asteroids: { count: [10, 100000] } } }, 'asteroids.count[1] must be at most 500'],
  ['asteroids that split for ever', { [GAME]: { asteroids: { splitMinRadius: 0 } } }, 'splitMinRadius must be at least 5'], // it froze the page
  ['a negative mass', { [TALON]: { mass: -6 } }, 'mass must be more than 0, not -6'],
  ['a claw that would whirl for ever', { 'config/ships/scrap_krusha.json': { secondary: { tether: { spin: { degPerSecond: -300 } } } } }, 'degPerSecond must be more than 0, not -300'],
] as [string, TweakFiles, string][]) {
  test(`a number the game cannot work with is refused: ${what}`, () => assertRefused(files, says));
}

const gun = (primary: object) => ({ [TALON]: { primary } });
const MANY = { count: 25, spread: 90 };
const TOO_MANY = 'talon_interceptor.json: primary makes 525 shots each time it is used (shards counted too), and must make at most 500';
for (const [by, primary] of [
  ['bursts', { ...MANY, muzzles: null, burst: { count: 20 } }], // 500 of each froze the page
  ['salvoes', { ...MANY, muzzles: null, salvo: { count: 21, interval: 0.001 } }],
  ['sides', { ...MANY, muzzles: null, sides: Array(21).fill(0) }],
  ['muzzles that fire together', { ...MANY, alternateMuzzles: false, muzzles: Array(21).fill({ x: 0, y: 0 }) }],
] as const) {
  test(`an ability whose shots are multiplied by ${by} to far too many is refused`, () => assertRefused(gun(primary), TOO_MANY));
}

test('many shots are fine where they do not multiply to more than 500 at once', async () => {
  await load(gun({ ...MANY, muzzles: null, salvo: { count: 20, interval: 0.001 } }));
  await load(gun({ ...MANY, muzzles: null, sides: Array(21).fill(0), maxActive: 100 }));
  await load(gun({ ...MANY, alternateMuzzles: true, muzzles: Array(21).fill({ x: 0, y: 0 }) }));
});

test('shots that come one at a time are not multiplied, whatever `count` says', async () => {
  const oneByOne = { count: 100, salvo: { count: 6, interval: 0.1 }, maxActive: null };
  await load({ 'config/ships/ragnarok_ark.json': { secondary: oneByOne }, 'config/ships/polite_disagreement.json': { primary: oneByOne } });
});

test('a big number that costs nothing is fine, and so is an arena without a planet', async () => {
  await load({ [TALON]: { primary: { bounces: 9999 } }, 'config/teams.json': { duplicateGap: 9999, drawAttempts: 1000, minBudget: 0, defaultBudget: 0 }, [GAME]: { centralBody: { radius: 0, mass: 0 }, render: { explosion: { sparks: 2000 } } } });
});

test('a colour set too short to draw with is refused', async () => {
  const [star] = shipped.game.variety!.centralBodyTypes!.filter((t) => t.kind === 'star');
  await assertRefused({ [GAME]: { variety: { centralBodyTypes: [{ ...star, palettes: [['#ffffff', '#ff0000']] }] } } }, 'palettes[0] needs at least 4 in its list, not 2');
});

test('a sky can do without a nebula, or have one of one colour', async () => {
  for (const nebulaPalettes of [[], [[]], [['#ff0000']]]) await load({ [GAME]: { render: { nebulaPalettes } } });
});

for (const [what, files, says] of [
  ['with the name that was meant', { [SINGULARITY]: { secondary: { well: { strenght: 3 } } } }, `${SINGULARITY}: secondary.well.strenght is not a setting the game knows (did you mean "strength"?)`],
  ['by itself when no name is near', { [GAME]: { zzz: 3 } }, `${GAME}: zzz is not a setting the game knows`],
  ['also when every object has a property of its name', { [GAME]: { toString: 3 } }, `${GAME}: toString is not a setting the game knows`],
] as const) {
  test(`a setting the game does not know is pointed out ${what}`, async () => assert.equal(await harmless(files), says));
}

test('two letters swapped are one slip', async () => {
  await assertPointsOut({ [TALON]: { thurst: 3 } }, 'did you mean "thrust"');
});

test('the long name of a setting the game does not know is cut short', async () => {
  assert.ok((await harmless({ [GAME]: { ['k'.repeat(5000)]: 3 } })).length < 100);
});

test('notes, which start with _, are fine anywhere', async () => {
  assert.equal(await harmless({ [GAME]: { _note: 'mine', physics: { _why: ['slower'] } }, [TALON]: { primary: { _old: 5 } }, 'config/sound.json': { sounds: { _why: 'loud' }, events: { _why: ['quiet'] } } }), '');
});

const NOVA = 'config/ships/nova_ascendant.json', CRESCENT = 'config/ships/veiled_crescent.json';
const [upgradeA, upgradeB] = shipped.gauntlet.upgrades, fight = shipped.gauntlet.fights[0], { multiply: _multiply, ...idle } = upgradeA;
const kinds = [{ name: 'Rage', weight: 1, color: '#ff0000', damageMultiplier: 3 }];
/** Lines of what is pointed out, all in the same file. */
const inFile = (file: string, ...lines: string[]) => lines.map((line) => `${file}: ${line}`);
// Settings that contradict each other are pointed out, but can be played with. These are all that is said of them:
for (const [what, files, lines] of [
  ['two ranges that are the wrong way round', { [GAME]: { asteroids: { minRadius: 50, count: [9, 3] } } }, inFile(GAME, 'asteroids.count[0] (9) must not be more than asteroids.count[1] (3)', 'asteroids.minRadius (50) must not be more than asteroids.maxRadius (34)')],
  ['a note where hazards are', { [GAME]: { hazardMultipliers: { _why: 0 } } }, []],
  ['auto-aim switched off', { [NOVA]: { primary: { autoAim: false } } }, inFile(NOVA, 'primary.everyShot does nothing without autoAim', 'primary.everyAsteroid does nothing without autoAim')],
  ['a glow without a charge', { [CRESCENT]: { primary: { chargeTime: 0, firesOnRelease: false } } }, inFile(CRESCENT, 'primary.glowRadius does nothing without chargeTime')],
  ['a price for a glow of no size', { [CRESCENT]: { primary: { glowRadius: 0 } } }, inFile(CRESCENT, 'primary.glowCost does nothing without glowRadius')],
  ['an arc for a beam that does no damage', { 'config/ships/concord_explorer.json': { primary: { damagePerSecond: 0 } } }, inFile('config/ships/concord_explorer.json', 'primary.trackArc does nothing without damagePerSecond, or with a trail')],
  ['a proximity beyond the blast', { [NOVA]: { secondary: { explode: { proximity: 300 } } } }, inFile(NOVA, 'secondary.explode.proximity (300) must not be more than explode.radius (240); the rest does nothing')],
  ['a proximity with a fuse', { [NOVA]: { secondary: { fuse: true } } }, inFile(NOVA, 'secondary.explode.proximity does nothing with a fuse')],
  ['two arena rules of one id, and one with the id of the surprise', { [GAME]: { arenaRules: ['fast', 'fast', 'surprise'].map((id) => ({ id, name: 'Fast', text: 'Faster.', multiply: { thrust: 2 } })) } },
    inFile(GAME, 'arenaRules[1].id is the same as arenaRules[0].id, which is then used for both', 'arenaRules[2].id is "surprise", which stands for any of them, so it is never the only one')],
  ['power-ups that are switched off, however they are', { [GAME]: { powerUps: { enabled: false, radius: 400 } } }, []],
  ['a power-up whose multipliers have no time', { [GAME]: { powerUps: { kinds } } }, inFile(GAME, 'powerUps.kinds[0] ("Rage") has multipliers that do nothing: they need seconds, how long they last')],
  ['power-ups that have their time', { [GAME]: { powerUps: { kinds: [{ ...kinds[0], seconds: 5 }, { name: 'Ward', weight: 1, color: '#ff0000', shieldSeconds: 3, thrustMultiplier: 2 }] } } }, []],
  ['a smallest budget above the others', { 'config/teams.json': { minBudget: 400 } }, inFile('config/teams.json', 'minBudget (400) must not be more than maxBudget (300)', 'minBudget (400) must not be more than defaultBudget (100)', 'minBudget (400) must not be more than meleeBudget (60)')],
  ['a melee above the largest budget', { 'config/teams.json': { meleeBudget: 400 } }, inFile('config/teams.json', 'meleeBudget (400) must not be more than maxBudget (300)')],
  ['a gauntlet fight and two upgrades of one name', { 'config/gauntlet.json': { fights: [{ ...fight, score: [20, 10] }], upgrades: [upgradeA, upgradeB, { ...upgradeB, id: upgradeA.id }] } },
    inFile('config/gauntlet.json', 'fights[0].score[0] (20) must not be more than fights[0].score[1] (10)', 'upgrades[2].id is the same as upgrades[0].id, so the two share one limit')],
  ['a boss and a mission that are not there', { 'config/gauntlet.json': { fights: [{ ...fight, stops: ['boss', 'mission'], boss: { id: 'borg', worth: 9 } }], missions: [{ id: 'picnic', worth: 9 }] } },
    inFile('config/gauntlet.json', ...[['missions[0]', 'picnic'], ['fights[0].boss', 'borg']].map(([at, id]) => `${at}.id ("${id}") is not a mission, so a plain fight comes in its place: one of convoy, tug, flagship, kraken, jump-ship, hold-out, storm`))],
  ['stops of a gauntlet for a boss and a mission that nothing says more of', { 'config/gauntlet.json': { fights: [{ ...fight, stops: ['boss', 'mission'] }], missions: [] } },
    inFile('config/gauntlet.json', 'fights[0].stops has a boss, but no `boss` says which, so a ship comes in its place', 'fights[0].stops has a mission, but there are no `missions`, so a ship comes in its place')],
  ['upgrades that change nothing', { 'config/gauntlet.json': { upgrades: [upgradeB, idle, { ...idle, id: 'c', fit: {} }] } },
    inFile('config/gauntlet.json', ...[1, 2].map((i) => `upgrades[${i}] ("${upgradeA.name}") does nothing, so it is never offered: it needs multiply or fit`))],
] as [string, TweakFiles, string[]][]) {
  test(`settings that contradict each other are pointed out: ${what}`, async () => assert.equal(await harmless(files), lines.join('\n')));
}

// And these are among what is said:
for (const [what, files, says] of [
  ['a gate that opens for longer than it waits', { [GAME]: { match: { gate: { waitSeconds: 1 } } } }, 'match.gate.openSeconds (1.5) must not be more than match.gate.waitSeconds (1)'],
  ['a camera whose least view is its largest', { [GAME]: { render: { camera: { maxViewHeight: 600 } } } }, 'minViewHeight (700) must not be more than render.camera.maxViewHeight (600)'],
  ['an input delay above the largest', { 'config/net.json': { minInputDelayMs: 500 } }, 'minInputDelayMs (500) must not be more than maxInputDelayMs (400)'],
  ['solar flares the wrong way round', { [GAME]: { centralBody: { solarFlares: { interval: [9, 2] } } } }, 'solarFlares.interval[0] (9) must not be more than'],
  ['the time between power-ups the wrong way round', { [GAME]: { powerUps: { interval: [9, 2] } } }, 'powerUps.interval[0] (9) must not be more than'],
  ['the time to the first power-up the wrong way round', { [GAME]: { powerUps: { firstInterval: [9, 2] } } }, 'powerUps.firstInterval[0] (9) must not be more than'],
  ['power-up orbits the wrong way round', { [GAME]: { powerUps: { orbitRadii: [4, 3] } } }, 'powerUps.orbitRadii[0] (4) must not be more than'],
  // Power-ups that would be gone as they arrive.
  ['power-ups that orbit too near the central body', { [GAME]: { powerUps: { orbitRadii: [1, 3] } } }, 'powerUps.orbitRadii[0] (1) is so near the central body that a power-up can touch it'],
  ['power-ups too big for their orbits', { [GAME]: { powerUps: { radius: 400 } } }, 'powerUps.orbitRadii[0] ', 'can touch it'],
  ['power-ups round a body of no size', { [GAME]: { centralBody: { radius: 0, mass: 0 } } }, 'can touch it'],
  ['boulders of a storm the wrong way round', { 'config/campaign.json': { flagship: { escorts: { setting: { storm: { seconds: 9, asteroids: 2, speed: 2, boulders: { share: 0.1, radius: [75, 50] } } } } } } }, 'flagship.escorts.setting.storm.boulders.radius[0] (75) must not be more than'],
] as [string, TweakFiles, ...string[]][]) {
  test(`settings that contradict each other are pointed out: ${what}`, () => assertPointsOut(files, ...says));
}

const CONTROLS = 'config/controls.json';
const [one, two] = shipped.controls.players;
/** Player 1 with these keys. */
const withKeys = (keys: Json) => harmless({ [CONTROLS]: { players: [{ ...one, ...keys as object }, two] } });

test('a key that does not exist is pointed out, with the one that was meant', async () => {
  assert.equal(await harmless({ [CONTROLS]: { pause: 'Esc' } }), `${CONTROLS}: pause is "Esc", which is not the name of a key (did you mean "Escape"?)`);
});

for (const [typed, meant] of [['w', 'KeyW'], ['7', 'Digit7'], ['up', 'ArrowUp'], ['keyw', 'KeyW'], ['Shift', 'ShiftLeft'], ['Spcae', 'Space']]) {
  test(`a key typed as "${typed}" is said to be meant as ${meant}`, async () => assertInOrder(await withKeys({ thrust: typed }), `thrust is "${typed}", `, ` mean "${meant}"`));
}

test('no key is suggested for a word that is like none', async () => {
  const said = await withKeys({ thrust: 'zzzzzz' });
  assert.ok(said.endsWith('not the name of a key'), said);
});

for (const [what, said, lines] of [
  ['of both players', () => withKeys({ thrust: 'KeyI' }), 'players[1].thrust is "KeyI", the same key as players[0].thrust'],
  ['of one player', () => withKeys({ secondary: 'KeyF' }), 'players[0].secondary is "KeyF", the same key as players[0].primary'],
  ['that changes the mode and mutes', () => harmless({ [CONTROLS]: { mute: 'KeyT' } }), 'mode is "KeyT", the same key as mute'],
  ['that replays and changes the mode', () => harmless({ [CONTROLS]: { mode: 'KeyR' } }), 'replay is "KeyR", the same key as mode'],
  ['that opens the settings and mutes', () => harmless({ [CONTROLS]: { mute: 'F10' } }), 'settings is "F10", the same key as mute'],
  ['that always pauses, given to a ship', () => harmless({ [CONTROLS]: { pause: 'KeyP', players: [{ ...one, primary: 'Escape' }, two] } }), 'players[0].primary is "Escape", which always pauses too'],
] as const) {
  test(`a key with two uses is pointed out: one ${what}`, async () => assert.equal(await said(), `${CONTROLS}: ${lines}`));
}

test('real keys, keys left out and notes are not remarked on', async () => {
  assert.equal(await withKeys({ thrust: 'NumpadAdd', down: 'F13', left: 'IntlBackslash', right: 'ControlRight', _was: 'Esc' }), '');
  assert.equal(await withKeys({ primary: 'MediaPause' }), '');
  assert.equal(await harmless({ [CONTROLS]: { pause: null, mode: null } }), '');
});

test('a use of a key that there is not is said once, and no working key is blamed', async () => {
  for (const turbo of [5, true, ['KeyW'], {}, 'KeyF', 'Esc']) assert.equal(await withKeys({ turbo }), `${CONTROLS}: players[0].turbo is not a setting the game knows`);
});

test('any range the wrong way round is pointed out, wherever it is', async () => {
  const { campaign } = await load({}), { places, quests, flagship } = campaign, file = 'config/campaign.json';
  const guarded = places.findIndex((p) => p.options[0]?.guards), hunt = quests.list.findIndex((q) => q.steps[0].fight);
  for (const field of ['debrisSpeed', 'debrisSpin', 'debrisLife']) {
    assert.equal(await harmless({ [GAME]: { render: { explosion: { [field]: [9, 2] } } } }), `${GAME}: render.explosion.${field}[0] (9) must not be more than render.explosion.${field}[1] (2)`);
  }
  // (How many guards there are goes from the one number to the other, so there may be fewer further on.)
  const fewer = structuredClone({ places, quests, flagship });
  fewer.places[guarded].options[0].guards!.ships = fewer.quests.list[hunt].steps[0].fight!.guards.ships = fewer.flagship.escorts.ships = [3, 1];
  assert.equal(await harmless({ [file]: fewer }), '');
  assert.equal(await harmless({ [GAME]: { asteroids: { count: [4, 4] } } }), '', 'the same number twice');
  await assertRefused({ [GAME]: { asteroids: { count: ['9', 3] } } }, 'asteroids.count[0] must be a whole number');
  await assertRefused({ [GAME]: { asteroids: { count: [{ toString: 1 }, 3] } } }, 'asteroids.count[0] must be a whole number, not an object');
});

test('every pair of numbers in the config is a type whose name ends in Range, so that the checker knows it for one, or in Ends', () => {
  // (But in sound.json, where any frequency may go from high to low.)
  const pairs: string[] = [];
  const visit = (s: unknown, at: string, root: Schema) => {
    if (typeof s !== 'object' || s === null) return;
    const { type, minItems, maxItems, items } = s as Schema;
    const of = items?.$ref ? root.definitions![items.$ref.replace('#/definitions/', '')].type : items?.type;
    if (type === 'array' && minItems === 2 && maxItems === 2 && of !== 'string' && !/\.definitions\.\w*(Range|Ends)$/.test(at)) pairs.push(at);
    for (const [key, part] of Object.entries(s)) visit(part, `${at}.${key}`, root);
  };
  for (const [file, text] of Object.entries(configSchemas())) if (file !== 'sound.json') visit(JSON.parse(text), file, JSON.parse(text));
  assert.deepEqual(pairs, []);
});

test('a hull the game does not have is pointed out, but can be played with', async () => {
  assert.equal(await harmless({ [TALON]: { model: { type: 'crusier' } } }), `${TALON}: model.type is "crusier", which is not a hull the game has, so the ship looks like a fighter (did you mean "cruiser"?)`);
  assert.equal(await harmless({ [TALON]: { model: { type: 'toString' } } }), `${TALON}: model.type is "toString", which is not a hull the game has, so the ship looks like a fighter`);
});

const CAMPAIGN = 'config/campaign.json';
const [aPlace] = shipped.campaign.places, [anOption] = aPlace.options;
for (const [what, tweak, says] of [
  ['half a metal a turn', { ark: { eachTurn: { metal: 2.5 } } }, 'ark.eachTurn.metal must be a whole number'],
  ['half a crew to start with', { start: { crew: 0.5 } }, 'start.crew must be a whole number'],
  ['a blueprint twice', { blueprints: { upgrades: ['engine', 'engine'] } }, 'blueprints.upgrades[1] is in the list twice'],
  ['a thousand million guards', { places: [{ ...aPlace, options: [{ ...anOption, guards: { ...anOption.guards, ships: [1, 1e9] } }] }] }, 'guards.ships[1]'],
] as [string, Json, string][]) {
  test(`a campaign with ${what} is refused`, () => assertRefused({ [CAMPAIGN]: tweak }, says));
}

// Settings of missions, goals and what they have in them that can not go together are pointed out, but can be played with.
{
  const { missions } = shipped, { list } = missions, MISSIONS = 'config/missions.json';
  // (A gauntlet that has some of them says so if they are gone.)
  const NO_MAP = { 'config/gauntlet.json': { missions: [], fights: shipped.gauntlet.fights.map(({ stops, boss, ...plain }) => plain) } };
  const says = (what: string, tweak: object, line: string) => test(`the missions point out ${what}`, async () => assert.equal(await harmless({ [MISSIONS]: tweak, ...NO_MAP }), `${MISSIONS}: ${line}`));
  const mission = (id: string) => list.find((m) => m.id === id)!, without = (id: string, field: string) => ({ list: [Object.fromEntries(Object.entries(mission(id)).filter(([key]) => key !== field))] });
  says('more transports to stop than there are', { goals: { ...missions.goals, convoy: { ...missions.goals.convoy, stop: 6 } } }, 'goals.convoy.stop (6) is more than goals.convoy.transports (5), so the attackers have to stop them all');
  says('more wrecks to burn up than there are', { goals: { ...missions.goals, tow: { wrecks: 3, burned: 4 } } }, 'goals.tow.burned (4) is more than goals.tow.wrecks (3), so all of them have to burn up');
  says('two missions of one id', { list: [mission('kraken'), { ...mission('storm'), id: 'kraken' }] }, 'list[1].id is the same as list[0].id, which is then used for both');
  says('a mission against a monster without one', without('kraken', 'monster'), 'list[0].monster is missing, so there is none to beat');
  says('a monster that is no ship', { list: [{ ...mission('kraken'), monster: { ship: 'nope', size: 2 } }] }, 'list[0].monster.ship is "nope", which is not a ship in the ship list');
  for (const id of ['hold-out', 'storm', 'jump-ship']) says(`the mission "${id}" without a time to last`, without(id, 'seconds'), 'list[0].seconds is missing, so the mission is over at once');
  says('a storm without how it gets worse', without('storm', 'storm'), 'list[0].storm is missing, so the shower never gets worse');
  says('when the first enemy of a mission comes, if nothing says when the next do', without('hold-out', 'every'), 'list[0].first does nothing without every');
  says('rocks whose speeds are the wrong way round', { wards: { rocks: { speed: [9, 8] } } }, 'wards.rocks.speed[0] (9) must not be more than wards.rocks.speed[1] (8)');
  const reach = Math.max(missions.tugs.line, missions.tugs.radius + missions.tugs.reach) + Math.max(...shipped.ships.map((s) => s.radius));
  says('a tug line that snaps as soon as it pulls', { tugs: { ...missions.tugs, snaps: reach } }, `tugs.snaps (${reach}) must be more than ${reach}, for this line, reach and radius and the biggest ship, or the line snaps as soon as it pulls`);
  says('a ship to protect that is not in the list', { wards: { ship: 'raft' } }, 'wards.ship is "raft", which is not a ship in the ship list');
}

// Campaign settings that can not go together are pointed out, but can be played with: all that is said of each tweak.
{
  const { campaign } = shipped, [a, b] = campaign.places, raiders = campaign.places.find((p) => p.id === 'raiders')!, [option] = a.options;
  const odd = [{ ...a, where: [1, 0], options: [{ ...option, guards: { ...option.guards, score: [20, 10] } }] }, { ...b, id: a.id }, raiders];
  // (Without the quests that speak of places and terrain, unless the tweak has quests.)
  const list = campaign.quests.list.filter((q) => !q.chased);
  const says = (what: string, tweak: object, ...lines: string[]) => test(`the campaign settings point out ${what}`, async () => assert.equal(await harmless({ [CAMPAIGN]: { quests: { list }, ...tweak } }), lines.map((line) => `${CAMPAIGN}: ${line}`).join('\n')));
  says('a place\'s ranges the wrong way round, and two places of one id', { places: odd },
    'places[0].where[0] (1) must not be more than places[0].where[1] (0)',
    'places[0].options[0].guards.score[0] (20) must not be more than places[0].options[0].guards.score[1] (10)',
    'places[1].id is the same as places[0].id, which is then used for both');
  const twist = (id: string) => { const p = campaign.places.find((x) => x.id === id)!, [o] = p.options; return { ...p, options: [{ ...o, guards: { ...o.guards, ambush: true } }] }; };
  says('an ambush on top of another twist', { places: [twist('station'), twist('convoy'), raiders] },
    'places[0].options[0].guards.ambush does nothing with holdOut: a battle has one twist at a time',
    'places[1].options[0].guards.ambush does nothing with a convoy: a battle has one twist at a time');
  const convoy = campaign.places.find((x) => x.id === 'convoy')!, [stop] = convoy.options;
  says('a tug on top of another twist', { places: [twist('tug'), { ...convoy, options: [{ ...stop, guards: { ...stop.guards, tug: { falls: false } } }] }, raiders] },
    'places[0].options[0].guards.ambush does nothing with tug: a battle has one twist at a time',
    'places[1].options[0].guards.tug does nothing with a convoy: a battle has one twist at a time');
  const { ambush: _, ...tugs } = twist('tug').options[0].guards, alone = (guards: object) => ({ places: [{ ...twist('tug'), options: [{ guards: { ...tugs, ...guards }, name: 'Go', gives: { metal: 1 } }] }, raiders] });
  says('a falling tug at a place', alone({ tug: { falls: true } }), 'places[0].options[0].guards.tug.falls does nothing at a place, only in a quest');
  const single = { duel: true, ships: [1, 1] };
  says('guards who cannot join', alone({ ...single, joins: true }), 'places[0].options[0].guards.joins needs a place without `moves`, `duel` and one ship ([1, 1]), and no `chance`, `same`, `holdOut`, `tug` or `convoy`, or it does nothing');
  says('guards who cannot lend their ship', alone({ ...single, lends: true }), 'places[0].options[0].guards.lends needs a place without `moves`, `duel` and one ship ([1, 1]), and no `holds`, `chance`, `same`, `joins`, `multiply`, `platforms`, `ambush`, `holdOut`, `tug` or `convoy`, or it does nothing');
  const job = list.findIndex((q) => q.id === 'tow-job'), late = { holdOut: { seconds: 9, first: 0, every: 0 }, ambush: true };
  says('twists on top of another in a quest\'s fight', { quests: { list: list.map((q, i) => (i === job ? { ...q, steps: q.steps.map((s) => (s.fight ? { ...s, fight: { ...s.fight, guards: { ...s.fight.guards, ...late } } } : s)) } : q)) } },
    `quests.list[${job}].steps[1].fight.guards.tug does nothing with holdOut: a battle has one twist at a time`,
    `quests.list[${job}].steps[1].fight.guards.ambush does nothing with holdOut: a battle has one twist at a time`);
  const cold = list.findIndex((q) => q.id === 'cold-start'), { ward: _ward, ...rest } = list[cold].steps[1].fight!.guards, short = { ...rest, ward: true, holdOut: { ...rest.holdOut!, toTheEnd: false } };
  says('a ward that is not held out for to the end', { quests: { list: list.map((q, i) => (i === cold ? { ...q, steps: [q.steps[0], { ...q.steps[1], fight: { ...q.steps[1].fight, guards: short } }] } : q)) } }, `quests.list[${cold}].steps[1].fight.guards.ward needs holdOut with toTheEnd, or there is no ship to protect`);
  const { tug: _tug, ...bare } = tugs;
  says('a ward at a place', { places: [{ ...twist('tug'), options: [{ guards: { ...bare, ward: true }, name: 'Go', gives: { metal: 1 } }] }, raiders] }, 'places[0].options[0].guards.ward does nothing at a place, only in a quest');
  says('an ambush warned of for longer than it takes', { ambushes: { warning: 9 } }, `ambushes.warning (9) must not be more than ambushes.after (${campaign.ambushes.after})`);
  const { places } = shipped.campaign, world = places.findIndex((p) => p.lastBattle?.rebels);
  says('rebels\' scores the wrong way round', { places: places.map((p, i) => (i === world ? { ...p, lastBattle: { rebels: { ...p.lastBattle!.rebels!, score: [20, 14] } } } : p)) }, `places[${world}].lastBattle.rebels.score[0] (20) must not be more than places[${world}].lastBattle.rebels.score[1] (14)`);
  const [, wing] = shipped.campaign.starts;
  says('a second start of the same id, with a refit that there is not and an ace without a ship', { starts: [wing, { ...wing, ships: [], ace: true, refits: ['nothing'] }] },
    `starts[1].id is "${wing.id}", which another start has, so this one is left out`, 'starts[1].refits[0] is "nothing", which is not the id of one of the refits', 'starts[1].ace needs a ship in ships');
  says('a start called "first", with a ship that is not in the list', { starts: [{ ...wing, id: 'first', ships: ['raft'] }] }, 'starts[0].id is "first", which another start has, so this one is left out', 'starts[0].ships[0] is "raft", which is not a ship in the ship list');
  says('a start with a faction that there is not', { starts: [{ ...wing, patron: 'nobody' }] }, 'starts[0].patron is "nobody", which is not the id of one of factions.list, so this start is left out');
  says('nothing about the faction of a start in a campaign without factions', { starts: [{ ...wing, patron: 'alliance' }], factions: { ...campaign.factions, list: [] } });
  says('a start unlocked by trust that does not say whose', { starts: [{ ...wing, unlock: { by: 'trust', count: 3, text: 'Be trusted' } }] }, 'starts[0].unlock.by is "trust", which needs a patron to say whose');
  says('escorts\' scores the wrong way round', { flagship: { escorts: { score: [9, 8] } } }, 'flagship.escorts.score[0] (9) must not be more than flagship.escorts.score[1] (8)');
  says('a great ship that is not in the list', { sizes: { great: { dominion: ['raft'] } } }, 'sizes.great.dominion[0] is "raft", which is not a ship in the ship list');
  says('ships of the start, the Dominion and the flagship that are not in the list', { dominion: ['nobody'], start: { ships: ['somebody'] }, flagship: { ship: 'ghost' } },
    'start.ships[0] is "somebody", which is not a ship in the ship list',
    'dominion[0] is "nobody", which is not a ship in the ship list',
    'flagship.ship is "ghost", which is not a ship in the ship list');
  says('guards that are the same as none before, and one not in the list', { places: [{ ...a, options: [{ ...option, guards: { ...option.guards, from: ['iron_swarm', 'raft'], same: true } }] }, b, raiders] },
    'places[0].options[0].guards.same does nothing, as there is no option with guards before it',
    'places[0].options[0].guards.from[1] is "raft", which is not a ship in the ship list');
  says('raiders from a place that sends none', { raids: { by: 'mine' } }, 'raids.by is "mine", which is not a place with moves and guards, so no raiders come');
  const [star, hole] = campaign.terrain, [, ...oneGate] = campaign.places;
  says('terrain the wrong way round, and two of one id', { terrain: [{ ...star, where: [1, 0] }, { ...hole, id: star.id }] }, 'terrain[0].where[0] (1) must not be more than terrain[0].where[1] (0)', 'terrain[1].id is the same as terrain[0].id, which is then used for both');
  says('drifting terrain that the ark cannot be in', { terrain: [{ ...hole, drifts: 1 }] }, 'terrain[0].drifts does nothing with blocks or leads: only what the ark can be in drifts');
  const wreck = campaign.places.find((p) => p.insteadOf)!, wrecks = campaign.places.find((p) => p.id === wreck.insteadOf)!;
  says('a place that stands in for one that there is not', { places: [a, b, raiders, { ...wreck, insteadOf: 'nowhere' }] }, 'places[3].insteadOf is "nowhere", which is not a place that every map has and that is no homeworld, so this one never comes');
  for (const [what, change] of [['may be on no map', { count: 0 }], ['is rare', { rare: true }], ['is a homeworld', { homeworld: true }]] as const) {
    says(`a place that stands in for one that ${what}`, { places: [a, b, raiders, { ...wrecks, ...change }, wreck] }, 'places[4].insteadOf is "wrecks", which is not a place that every map has and that is no homeworld, so this one never comes');
  }
  says('more than one of a place that stands in for another', { places: [a, b, raiders, wrecks, { ...wreck, count: 2 }] }, 'places[4].count does nothing beside insteadOf, as there is one wreck at most');
  says('two places that stand in for the same one', { places: [a, b, raiders, wrecks, wreck, { ...wreck, id: 'another' }] }, 'places[5].insteadOf does nothing, as another place has it already');
  says('an option for what a last ark left, at a place without one', { places: [{ ...a, options: [{ ...option, left: 'ace' }] }, b, raiders] }, 'places[0].options[0].left does nothing at a place without insteadOf, so the option is never there');
  says('a gate with one end', { places: oneGate }, 'places have 1 with `gate`, and a gate has two ends');
  const [part] = campaign.refits;
  says('a refit twice', { starts: [], refits: [part, part] }, `refits[1].id is the same as refits[0].id, which is then the only one of them`);
  says('a refit after one that there is not', { starts: [], refits: [{ ...part, after: ['garage'] }] }, 'refits[0].after[0] is "garage", which is not the id of one of the refits');
  says('two enemy wings being likelier than three', { enemyWing: { two: 0.9, three: 0.5 } }, 'enemyWing.two (0.9) must not be more than enemyWing.three (0.5)');
  const [own] = campaign.improvements;
  says('nothing about blueprints of upgrades', { blueprints: { upgrades: ['engine', 'mass'] } });
  says('improvements that share an id', { improvements: [{ ...own, id: 'engine' }, own, own] },
    'improvements[0].id is "engine", which another improvement has, and that one is then used for both',
    'improvements[2].id is "automation", which another improvement has, and that one is then used for both');
  const [duel, , boat] = campaign.quests.list, [go, , end] = duel.steps, quests = (...all: object[]) => ({ quests: { list: all } });
  says('two quests of one id', quests(duel, { ...boat, id: duel.id }), 'quests.list[1].id is the same as quests.list[0].id, which is then used for both');
  const [, wings] = campaign.quests.list, [fly] = wings.steps;
  says('a quest\'s scores the wrong way round', quests({ ...wings, score: [28, 18] }), 'quests.list[0].score[0] (28) must not be more than quests.list[0].score[1] (18)');
  says('how far to go the wrong way round', quests({ ...wings, steps: [{ ...go, go: { distance: [5, 2] } }] }), 'quests.list[0].steps[0].go.distance[0] (5) must not be more than quests.list[0].steps[0].go.distance[1] (2)');
  says('how far to track the wrong way round', quests({ ...boat, steps: [{ text: '', track: { distance: [5, 2] } }] }), 'quests.list[0].steps[0].track.distance[0] (5) must not be more than quests.list[0].steps[0].track.distance[1] (2)');
  says('the scores of a fight\'s guards the wrong way round', quests({ ...wings, steps: [{ ...fly, fight: { ...fly.fight!, guards: { ...fly.fight!.guards, score: [9, 8] } } }] }), 'quests.list[0].steps[0].fight.guards.score[0] (9) must not be more than quests.list[0].steps[0].fight.guards.score[1] (8)');
  const several = (flown: string | undefined, score: number[]) => quests({ ...wings, steps: [{ text: '', fight: { name: '', guards: wings.steps[0].fight!.guards, ...(flown ? { fly: flown } : {}), rounds: [{ score, skill: 'easy' }] } }] });
  says('the scores of a round the wrong way round', several('first', [9, 8]), 'quests.list[0].steps[0].fight.rounds[0].score[0] (9) must not be more than quests.list[0].steps[0].fight.rounds[0].score[1] (8)');
  says('rounds without the first ship flying', several(undefined, [8, 9]), 'quests.list[0].steps[0].fight.rounds needs fly to be "first", so the quest never comes up');
  says('a quest for a ship that there is not', quests({ ...duel, ship: 'raft' }), 'quests.list[0].ship is "raft", which is not a ship in the ship list, so the quest never comes up');
  says('a quest that speaks of a ship it does not name', quests({ ...boat, gives: { ship: true } }), 'quests.list[0].ship is missing, but the quest speaks of one, so it never comes up');
  says('a step that asks too much, and steps after the end', quests({ ...duel, steps: [{ ...go, lend: 2 }, end, go] }),
    'quests.list[0].steps[0] needs one of go, track, give, fight, lend, hold and choose, so the quest never comes up',
    'quests.list[0].steps[1].choose ends the quest, so the steps after it are never played');
  const egg = campaign.quests.list.find((q) => q.id === 'egg')!, to = (terrain: string) => quests({ ...egg, steps: [{ ...egg.steps[0], go: { distance: [2, 8], terrain } }] });
  says('a chaser that does not move', quests({ ...egg, chased: { by: 'mine', every: 2 } }), 'quests.list[0].chased.by is "mine", which is not a place with moves and guards, so nobody comes');
  says('a chaser that is peaceful', quests({ ...egg, chased: { by: 'convoy', every: 2 } }), 'quests.list[0].chased.by is "convoy", which is peaceful, so it never attacks the ark');
  const from = (id: string) => ({ ...option, guards: { ...option.guards, from: ['hive_kraken', id] } });
  says('a place\'s guard that is not in the list', { places: [{ ...a, options: [from('krakn')] }, ...campaign.places.slice(1)] }, 'places[0].options[0].guards.from[1] is "krakn", which is not a ship in the ship list');
  says('a quest\'s guard that is not in the list', quests({ ...duel, steps: [{ text: '', fight: { name: '', guards: from('krakn').guards } }] }), 'quests.list[0].steps[0].fight.guards.from[1] is "krakn", which is not a ship in the ship list');
  const cargo = campaign.quests.list.find((q) => q.id === 'improbable-cargo')!;
  says('an odd quest without oddities', { quests: { list: [cargo], oddities: [] } }, 'quests.list[0].odd does nothing without quests.oddities');
  says('terrain to go to that there is not', to('swamp'), 'quests.list[0].steps[0].go.terrain is "swamp", which is not in terrain, so the quest never comes up');
  says('terrain to go to that the ark cannot enter', to('star'), 'quests.list[0].steps[0].go.terrain is "star", which the ark can\'t enter');
  says('terrain to go to that drifts away', to('storm'), 'quests.list[0].steps[0].go.terrain is "storm", which drifts away from where the map marks it');
  says('an escort that is not in the list', { flagship: { escorts: { ...campaign.flagship.escorts, from: ['krakn'] } } }, 'flagship.escorts.from[0] is "krakn", which is not a ship in the ship list');
  says('an ark that is not in the list', { ark: { ship: 'raft' } }, 'ark.ship is "raft", which is not a ship in the ship list');
}

const TWINS = { name: 'Twins', description: 'Torpedoes in pairs', change: { secondary: { type: 'projectile', count: 2 } } };
/** The Talon has this for a signature, in place of its own. */
const signed = (signature: { change: object }): TweakFiles => ({ [TALON]: { signature: { ...signature, change: { ...signature.change } } } });
const talonsOwn = async (files: TweakFiles) => shipById((await load(files)).ships, 'talon_interceptor').signature;
/** The tweaks load, this is pointed out, and the Talon has no signature. */
async function assertLeftOut(files: TweakFiles, ...says: string[]): Promise<void> {
  await assertPointsOut(files, ...says);
  assert.equal(await talonsOwn(files), undefined);
}

test('a signature that goes with its ship stays', async () => {
  assert.equal((await talonsOwn(signed(TWINS)))!.name, 'Twins');
});

test('a signature for a type of ability that the ship no longer has is left out', async () => {
  // The player gave the Talon a cloak in place of its torpedoes.
  const cloak = { type: 'cloak', name: 'Cloak', energyCost: 6, color: '#88ffcc' }, talon = (await fsRead(TALON)).secondary;
  const files = { [TALON]: { ...signed(TWINS)[TALON], secondary: { ...Object.fromEntries(Object.keys(talon).map((k) => [k, null])), ...cloak } } };
  await assertLeftOut(files, 'talon_interceptor.json: signature is for an ability of the type "projectile", and the ship has a secondary of the type "cloak", so it goes without');
});

test('a signature that is not whole is left out, and doesn\'t keep the game from starting', async () => {
  await assertLeftOut({ [TALON]: { signature: { change: { primary: { damage: 2 } } } } }, 'talon_interceptor.json: signature.change.primary.type');
});

test('mistakes in a signature hide none in the rest of the ship\'s file', async () => {
  const many = Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`k${i}`, 1e31]));
  await assert.rejects(load({ [TALON]: { signature: { change: { primary: { type: 'projectile', ...many } } }, ai: { preferredRange: 'far' } } }), /ai\.preferredRange must be a number/);
});

test('a ship can do without a signature', async () => {
  assert.equal(await talonsOwn({ [TALON]: { signature: null } }), undefined);
  await loadConfig(tweakedReadJson(fsRead, { [TALON]: { signature: null } }), (problems) => assert.fail(describeProblems(problems)));
});

for (const [what, secondary, says] of [
  ['a count of less than none', { type: 'projectile', count: -1 }, 'count'],
  ['far too many shots', { type: 'projectile', count: 500, salvo: { count: 20, interval: 0.1 } }, 'shots'],
] as const) {
  test(`a signature that would give its ship ${what} is left out`, () => assertLeftOut(signed({ ...TWINS, change: { secondary } }), 'talon_interceptor.json: signature doesn\'t go with', says));
}

test('a broken file is an error, even one the game can do without', async () => {
  for (const file of ['config/sound.json', 'config/net.json', 'config/teams.json', 'config/gauntlet.json', 'config/campaign.json', 'config/missions.json']) {
    const broken = (message: string) => loadConfig(async (path) => { if (path === file) throw new Error(message); return fsRead(path); });
    await assertFails(broken(`${file} is not valid JSON: oops`), 'not valid JSON');
    await broken(`Could not load ${file} (404)`);
  }
});

test('a ship file that holds no object is an error', async () => {
  await assert.rejects(loadConfig(async (path) => (path === TALON ? null : fsRead(path))), /talon_interceptor\.json:? must be an object/);
});

test('two ships cannot share an id', async () => {
  const talon = await fsRead(TALON), index = await fsRead('config/ships/index.json');
  await assertRefused({ 'config/ships/mine.json': talon, 'config/ships/index.json': { ships: [...index.ships, 'mine'] } }, 'mine.json: id must be this ship\'s own: config/ships/talon_interceptor.json has "talon_interceptor" too');
});

test('a ship cannot be in the list twice', async () => {
  await assertRefused({ 'config/ships/index.json': { ships: ['talon_interceptor', 'talon_interceptor'] } }, 'ships[1] is in the list twice');
});

test('what a file leaves out is filled in, and more crew brings room for them', async () => {
  const ship = async (patch: object) => (await load({ [TALON]: patch })).ships.find((s) => s.id === 'talon_interceptor')!;
  const { primary } = await ship({ primary: { burst: { count: 3 } } });
  assert.deepEqual(primary?.type === 'projectile' && primary.burst, { count: 3, damage: 1, speed: 300, lifetime: 0.5 });
  assert.equal((await ship({ crew: 30 })).crewMax, 30);
  assert.equal((await ship({ crew: 3 })).crewMax, 12);
});

const blaster = (patch: object) => ({ 'config/sound.json': { sounds: { blaster: patch } } });
for (const [what, files, ...says] of [
  ['a repeat that grows too fast', blaster({ repeat: { count: 64, decay: 5 } }), 'repeat.decay must be at most 2'],
  ['far too loud a variation', blaster({ vary: { volume: 1e40 } }), 'vary.volume must be at most 1000'],
  ['a kind of wave that needs more than a name', blaster({ wave: 'custom' }), 'blaster.wave must be "sine", ', ', not "custom"'],
  ['a pitch that varies to nothing', blaster({ vary: { pitch: 1 } }), 'vary.pitch must be less than 1, not 1'],
  ['a negative attack', blaster({ attack: -1 }), 'attack must be at least 0'],
  ['a negative step', blaster({ step: -1 }), 'step must be at least 0'],
  ['a negative fade', blaster({ fade: -1 }), 'fade must be at least 0'],
  ['a negative time between repeats', blaster({ repeat: { every: -1 } }), 'repeat.every must be at least 0'],
  ['a negative resonance', blaster({ resonate: { freqs: [1], q: -1 } }), 'resonate.q must be at least 0'],
  ['an echo that goes on for minutes', { 'config/sound.json': { master: { reverb: { seconds: 1000 } } } }, 'reverb.seconds must be at most 10'],
] as [string, TweakFiles, ...string[]][]) {
  test(`a sound the browser cannot play is refused: ${what}`, () => assertRefused(files, ...says));
}

test('many repeats and a louder variation can be played', async () => {
  await load(blaster({ repeat: { count: 600 }, vary: { volume: 1.5 } }));
});

test('a note among the sounds is not checked, and cannot be played either', async () => {
  const { sound } = await load({ 'config/sound.json': { sounds: { _boom: { wave: 'custom' } }, events: { hit: '_boom' } } });
  assert.equal(sound.sounds?._boom, undefined);
  assert.ok(sound.sounds?.blaster);
});

test('problems the files have without the tweaks are not put down to the tweaks', async () => {
  const mod = modded(GAME, (game) => ({ ...game, modField: 1 }));
  let found: Problem[] = [];
  await loadConfig(tweakedReadJson(mod, { [GAME]: { zzz: 3 } }), (problems) => { found = problems; });
  assert.equal(found.length, 2);
  assert.equal(describeProblems(await fromTweaks(found, mod)), `${GAME}: zzz is not a setting the game knows`);
});

test('a big file is checked quickly, and what is wrong with it is not lost', async () => {
  // (one test: the files are big)
  const start = cpuTime();
  const many = <T>(n: number, make: (i: number) => T) => Array.from({ length: n }, (_, i) => make(i));
  await harmless({ [TALON]: { primary: Object.fromEntries(many(40_000, (i) => [`k${i}abcd`, 1])) } });
  await assertRefused({ 'config/ships/index.json': { ships: many(75_000, (i) => `s${i}`) } }, 'ships needs at most 300 in its list, not 75000');
  await assertRefused({ 'config/sound.json': { sounds: { blaster: { layers: many(170_000, () => 0) } } } }, 'layers[0] must be an object, not 0');
  const took = cpuTime() - start;
  assert.ok(took < 4000, `${took} ms`); // (6 seconds and more, if it looks for a likely name for every unknown setting)
  // A serious problem still counts after a hundred harmless ones; after a hundred serious ones, it stops looking.
  const { turnRate: _, ...talon } = await fsRead(TALON);
  const found = checkFile('ship', { ...talon, ...Object.fromEntries(many(200, (i) => [`k${i}`, 1])), turnRate: 'fast' }, TALON);
  assertInOrder(describeProblems(found.filter((p) => !p.harmless)), 'turnRate must be a number');
  assert.equal(checkFile('shipList', { ships: many(300, () => 0) }, 'x.json').length, 100);
});

test('a long list of problems is cut short', () => {
  const problems = checkValue({}, { type: 'object', required: ['a', 'b', 'c', 'd', 'e'] }, 'f.json');
  assert.equal(describeProblems(problems), 'f.json: a is missing, and the game needs it\nf.json: b is missing, and the game needs it\nf.json: c is missing, and the game needs it\n(and 2 more)');
});

/** Every object, list and value inside `v`, by path. */
function* pathsIn(v: Json, path: (string | number)[] = []): Generator<(string | number)[]> {
  if (path.length) yield path;
  if (v && typeof v === 'object') for (const k of Object.keys(v)) yield* pathsIn(v[k], [...path, Array.isArray(v) ? Number(k) : k]);
}

test('whatever the checks let through can be fought with', async () => {
  // One thing changed at a time, picked at random (from a fixed seed): left out, or a number at an extreme.
  const index = await fsRead('config/ships/index.json'), { ships } = await load({});
  const rng = makeRng(129), any = <T>(list: readonly T[]) => list[Math.floor(rng() * list.length)];
  let fights = 0;
  for (let i = 0; fights < 150; i++) {
    const id: string = any(index.ships), file = i % 3 ? `config/ships/${id}.json` : GAME;
    const changed = await fsRead(file);
    // (Looks don't change a fight.)
    const path = any([...pathsIn(changed)].filter(([top]) => !['render', 'roasts', 'model'].includes(String(top))));
    const parent = path.slice(0, -1).reduce((v, k) => v[k], changed), key = path.at(-1)!;
    const value = typeof parent[key] === 'number' ? any([undefined, 0, 1e-6, 5, -parent[key], 500, 1e6]) : undefined;
    if (value !== undefined) parent[key] = value;
    else if (Array.isArray(parent)) parent.splice(Number(key), 1);
    else delete parent[key];

    const what = `${file} ${path.join('.')} = ${value}`;
    // (With the one ship on the list, as reading and checking all of them every time takes longer than the fight.)
    const config = await loadConfig(async (p) => (p === file ? changed : p === 'config/ships/index.json' ? { ...index, ships: [id] } : fsRead(p))).catch((e) => { assert.equal(e.name === 'Error' && /^config\//.test(e.message), true, `${what}: ${e.stack}`); return null; });
    if (!config) continue;
    fights++;
    const [ship] = config.ships, foe = any(ships);
    const world = new World(config.game, [ship, foe.id === id ? ship : foe], { seed: i });
    const pilots = world.ships.map((s) => new AIPilot(world, s));
    for (let i = 0; i < 2000 && world.time < 6; i++) world.step(pilots.map((p) => p.update()));
    assert.ok(world.time >= 6, `${what}: the clock stands still`);
    for (const o of [...world.ships, ...world.asteroids, ...world.projectiles, ...world.drones]) assert.ok([o.x, o.y, o.vx, o.vy].every(Number.isFinite), `${what}: a ${o.kind} is nowhere`);
  }
});

test('numbers so big that ships and shots would end up nowhere are refused', async () => {
  await assertRefused({ [TALON]: { mass: 1e308 } }, 'talon_interceptor.json: mass is too big a number for the game: 1e+308');
  await assertRefused({ [GAME]: { hazardMultipliers: { high: 1e31 } } }, 'hazardMultipliers.high is too big');
});

test('the biggest numbers allowed can be fought with', async () => {
  for (const patch of [{ mass: 1e30 }, { thrust: 1e30 }, { radius: 1e30 }, { primary: { mass: 1e30 } }]) {
    const { game, ships } = await load({ [TALON]: patch });
    const ship = ships.find((s) => s.id === 'talon_interceptor')!;
    const world = new World(game, [ship, ship], { seed: 2 }), pilots = world.ships.map((s) => new AIPilot(world, s));
    for (let i = 0; i < 2000; i++) world.step(pilots.map((p) => p.update()));
    for (const o of [...world.ships, ...world.asteroids, ...world.projectiles]) assert.ok([o.x, o.y].every(Number.isFinite), `${JSON.stringify(patch)}: a ${o.kind} is nowhere`);
  }
});

for (const [files, says] of [
  [{ [TALON]: { score: XSS } }, 'talon_interceptor.json: score must be a number'],
  [{ [TALON]: { energy: { max: XSS } } }, 'energy.max must be a number'],
  [{ 'config/game.json': { arena: { width: XSS } } }, 'arena.width must be a number'],
  [{ 'config/teams.json': { maxBudget: XSS } }, 'maxBudget must be a whole number'],
] as [TweakFiles, string][]) {
  test(`a number field cannot become a string of HTML: ${says}`, () => assertRefused(files, says));
}

test('a new ship file is checked too', async () => {
  const index = await fsRead('config/ships/index.json');
  const ship = { ...(await fsRead(TALON)), id: 'evil', crew: XSS };
  await assertRefused({ 'config/ships/index.json': { ships: [...index.ships, 'evil'] }, 'config/ships/evil.json': ship }, 'evil.json: crew must be a number');
  await assertRefused({ 'config/ships/evil.json': { ...ship, crew: 5, primary: { ...ship.primary, damage: XSS } }, 'config/ships/index.json': { ships: ['evil'] } }, 'primary.damage must be a number');
});

test('a list of more ships than the picker has room for is refused before any is read', async () => {
  const ships = Array.from({ length: 5000 }, (_, i) => `ship_${i}`);
  await assertRefused({ 'config/ships/index.json': { ships } }, 'ships needs at most 300 in its list, not 5000');
});

test('colors lose their transparency, which the 3D scene cannot draw, wherever they are', async () => {
  const { game, ships } = await load({
    [GAME]: { render: { playerColors: ['#4fd1ff80', '#f75c'] }, powerUps: { kinds: [{ name: '#beef', weight: 1, color: '#ff0000ff', shieldSeconds: 3 }] } },
    [TALON]: { model: { color: '#12345678' }, primary: { color: '#abcd' } },
  });
  assert.deepEqual(game.render.playerColors, ['#4fd1ff', '#f75']);
  assert.deepEqual(game.powerUps.kinds.map(({ name, color }) => [name, color]), [['#beef', '#ff0000']], 'only colors');
  const talon = ships.find((s) => s.id === 'talon_interceptor')!;
  assert.deepEqual([talon.model.color, talon.primary!.color], ['#123456', '#abc']);
});

test('colors must be #hex', async () => {
  await assertRefused({ 'config/game.json': { render: { playerColors: ['red;background:url(x)', '#fff'] } } }, 'playerColors[0] must be a color');
  await assertRefused({ [TALON]: { model: { color: '"><script>' } } }, 'model.color must be a color');
});

test('ship ids and key codes are plain words', async () => {
  await assertRefused({ 'config/ships/index.json': { ships: ['talon_interceptor', '../evil'] } }, 'ships[1] must be a ship id', 'evil');
  await assertRefused({ 'config/ships/index.json': { ships: ['x" onmouseover="alert(1)'] } }, 'ships[0] must be a ship id made of letters, digits');
  await assertRefused({ 'config/controls.json': { pause: XSS } }, 'controls.json: pause must be a key code');
});

test('a player without one of the flight keys is refused', async () => {
  const { secondary: _, ...noSecondary } = one;
  await assertRefused({ 'config/controls.json': { players: [noSecondary, two] } }, 'players[0].secondary is missing');
});

test('a player can do without a key to go down with', async () => {
  const { down: _, ...noDown } = one;
  await load({ 'config/controls.json': { players: [noDown, two] } });
});

test('free text stays allowed (it is escaped when shown)', async () => {
  const config = await load({ [TALON]: { name: XSS } });
  assert.equal(config.ships.find((s) => s.id === 'talon_interceptor')?.name, XSS);
});

for (const [what, check, says] of [
  ['a file outside config/', () => checkTweakFiles({ 'config/../index.html': {} }), /Unexpected file/],
  ['a file of the code', () => checkTweakFiles({ 'src/main.ts': {} }), /Unexpected file/],
  ['a number for a file', () => checkTweakFiles({ 'config/game.json': 5 }), /must be an object/],
  ['a list for the files', () => checkTweakFiles([]), /must be an object/],
  ['more than a browser should keep', () => checkTweakFiles({ 'config/game.json': { pad: 'x'.repeat(600 * 1024) } }), /too big/],
  ['a word for a file in an export', () => parseTweaks(JSON.stringify(exportTweaks({ 'config/game.json': 'nope' }))), /must be an object/],
] as const) {
  test(`imported and online tweaks cannot have ${what}`, () => assert.throws(check, says));
}

/** What loading these tweaks throws. */
const refusal = (files: TweakFiles) => load(files).then(() => assert.fail('should be refused'), (e: unknown) => e as Error);
const TYPED = /some[ _]words/;

for (const [what, files, ...where] of [
  ['a number', { [TALON]: { crew: 'some words' } }, 'crew must be a number, not (typed text)'],
  ['a type', { [TALON]: { primary: { type: 'some words' } } }, 'primary.type must be ', ', not (typed text)'],
  ['an id', { [TALON]: { id: 'some_words' }, [SINGULARITY]: { id: 'some_words' } }, 'id must be this ship\'s own: ', ' has (typed text) too'],
] as [string, TweakFiles, ...string[]][]) {
  test(`an error report leaves out what was typed for ${what}, which the player is still told`, async () => {
    const err = await refusal(files);
    assert.ok(err instanceof ConfigError);
    assert.match(err.message, /"some[ _]words"/);
    const reported = asReported(err) as Error;
    assertInOrder(reported.message, ...where);
    assert.doesNotMatch(`${reported.name} ${reported.message} ${reported.stack}`, TYPED);
  });
}

const reportOf = async (files: TweakFiles) => (asReported(await refusal(files)) as Error).message;

test('an error report leaves out names typed as keys', async () => {
  for (const sounds of [{ sounds: { 'some words': 5 } }, { events: { 'some words': 5 } }, { sounds: { json: 5 } }]) {
    const message = await reportOf({ 'config/sound.json': sounds });
    assert.match(message, /^config\/sound\.json: (sounds|events)\.\(name\) must be/);
    assert.ok(!message.includes('some words'), message);
  }
});

test('an error report leaves out the name of a note, which is made up too', async () => {
  const message = await reportOf({ 'config/sound.json': { sounds: { '_some words': 'x'.repeat(2001) } } });
  assert.ok(message.startsWith('config/sound.json: sounds.(name) is too long'), message);
});

test('an error report leaves out what was typed even when the message\'s own words have it too', async () => {
  // The quote at its end is what was typed.
  const [first] = Object.keys((await fsRead('config/sound.json') as { sounds: Record<string, unknown> }).sounds);
  assert.match(await reportOf({ 'config/sound.json': { sounds: { [first]: { wave: ' or ' } } } }), / or "[a-z]+", not \(typed text\)$|, not \(typed text\)$/m);
});

test('limits set on one field count, on top of those of its type', () => {
  const root: Schema = { definitions: { Count: { type: 'integer', minimum: 0 } }, type: 'object', properties: { shots: { $ref: '#/definitions/Count', minimum: 3, maximum: 9 }, any: { $ref: '#/definitions/Count' } } };
  const wrong = (value: unknown) => checkValue(value, root, 'f.json').length;
  assert.deepEqual([{ shots: 2 }, { shots: 10 }, { shots: 3.5 }, { any: -1 }].map(wrong), [1, 1, 1, 1]);
  assert.deepEqual([{ shots: 3 }, { shots: 9 }, { any: 0 }, { any: 10 }].map(wrong), [0, 0, 0, 0]);
});
