// What the game accepts as config (src/schema.ts, schemas/): enough to be played with, and nothing
// that smuggles HTML in from outside (imported tweaks, an online host's tweaks).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { fromTweaks, loadConfig } from '../src/config.ts';
import { ABILITY_DEFAULTS } from '../src/config-defaults.ts';
import { checkFile, fillIn, checkValue, ConfigError, describeProblems, type Problem, type Schema } from '../src/schema.ts';
import { asReported } from '../src/telemetry.ts';
import { World } from '../src/sim.ts';
import { AIPilot } from '../src/ai.ts';
import { makeRng } from '../src/util.ts';
import { configSchemas } from '../tools/config-schemas.ts';
import { tweakedReadJson, parseTweaks, exportTweaks, checkTweakFiles } from '../src/tweaks.ts';
import { cpuTime } from './helpers.ts';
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

test('a battle of the campaign to hold out in is said not to go with a convoy', async () => {
  const { places } = JSON.parse(readFileSync('config/campaign.json', 'utf8')) as { places: { id: string; options: { guards?: object }[] }[] }, at = places.findIndex((p) => p.id === 'convoy');
  const holdOut = places.flatMap((p) => p.options).map((o) => (o.guards as { holdOut?: object } | undefined)?.holdOut).find(Boolean);
  assert.ok(holdOut);
  Object.assign(places[at].options[0].guards!, { holdOut });
  assert.match(await harmless({ 'config/campaign.json': { places } }), /guards\.holdOut does nothing with a convoy/);
});

test('a ship whose limpets are not said to do anything is reported', async () => {
  assert.match(await harmless({ 'config/ships/bastion_carrier.json': { secondary: { drone: 'limpet' } } }), /bastion_carrier\.json: secondary\.limpet is missing/);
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

test('a setting the game needs is put back as shipped when a tweak removes it, however deep it is', async () => {
  const shipped = await load({});
  for (const key of ['physics', 'arena', 'centralBody', 'asteroids', 'variety', 'hazardMultipliers', 'collisions', 'roasts', 'combat', 'match', 'ai', 'render']) {
    assert.deepEqual((await load({ [GAME]: { [key]: null } })).game, shipped.game, key);
  }
  const { game } = await load({ [GAME]: { render: { camera: { margin: null, minViewHeight: 500 }, nebulaPalettes: null }, centralBody: { solarFlares: { interval: null, warning: 1 } } } });
  assert.deepEqual(game.render.camera, { ...shipped.game.render.camera, minViewHeight: 500 });
  assert.deepEqual(game.render.nebulaPalettes, shipped.game.render.nebulaPalettes);
  assert.deepEqual(game.centralBody.solarFlares, { ...shipped.game.centralBody.solarFlares, warning: 1 });
  assert.deepEqual((await load({ 'config/net.json': { pingSeconds: null, roomPrefix: 'x' } })).net, { ...shipped.net, roomPrefix: 'x' });
  assert.deepEqual((await load({ 'config/teams.json': { drawSlack: null } })).teams, shipped.teams);
  assert.deepEqual((await load({ 'config/sound.json': { master: { reverb: { send: null } }, events: null } })).sound, shipped.sound);
  assert.deepEqual((await load({ 'config/ships/index.json': { ships: null } })).ships, shipped.ships);
  // Issue 129: a well without a strength used to be accepted, and turned positions into NaN once it opened.
  assert.deepEqual((await load({ [SINGULARITY]: { secondary: { well: { strength: null } } } })).ships, shipped.ships);
});

test('a setting taken out of a file takes the value in the mod being played, not the game it came from', async () => {
  const read = modded(GAME, (game) => ({ ...game, render: { ...game.render, starCount: 7 } }));
  assert.equal((await loadConfig(tweakedReadJson(read, { [GAME]: { render: { starCount: null } } }))).game.render.starCount, 7);
});

test('a mod can leave out what it does not change, or a whole file', async () => {
  const shipped = await load({});
  const { game } = await loadConfig(modded(GAME, () => ({ arena: { width: 3000 }, render: { quality: { low: { maxPixelRatio: 1 } } } })));
  assert.deepEqual(game.arena, { ...shipped.game.arena, width: 3000 });
  assert.deepEqual(game.render.quality, { low: { ...shipped.game.render.quality.low, maxPixelRatio: 1 } });
  assert.deepEqual(game.ai, shipped.game.ai);
  assert.deepEqual(Object.keys(game), Object.keys(shipped.game), 'in the order of the shipped file');
  for (const [kind, file] of [['sound', 'config/sound.json'], ['net', 'config/net.json'], ['teams', 'config/teams.json'], ['gauntlet', 'config/gauntlet.json'], ['campaign', 'config/campaign.json']] as const) {
    const gone = async (path: string) => { if (path === file) throw new Error(`Could not load ${path} (404)`); return fsRead(path); };
    assert.deepEqual((await loadConfig(gone))[kind], shipped[kind], kind);
  }
  assert.equal((await loadConfig(tweakedReadJson(async (path) => { if (path === 'config/net.json') throw new Error('(404)'); return fsRead(path); }, { 'config/net.json': { pingSeconds: 3 } }))).net.pingSeconds, 3);
});

test('a setting the game needs that no shipped file has is missing', async () => {
  await assert.rejects(load({ [GAME]: { match: { startPositions: [] } } }), /startPositions needs at least 2 in its list, not 0/);
  await assert.rejects(load({ [GAME]: { render: { quality: { high: null, low: null } } } }), /quality needs "high" or "low"/);
  await assert.rejects(loadConfig(modded(SINGULARITY, (ship) => { delete ship.secondary.well.strength; return ship; })), /singularity_frigate\.json: secondary\.well\.strength is missing/);
  // Another type of ability doesn't get what the shipped one had.
  const ship = (primary: object) => ({ id: 'x', name: 'X', primary });
  const channel = ship({ type: 'channel', trail: {} });
  assert.deepEqual(fillIn('ship', channel, ship({ type: 'summon', trail: { duration: 2, damage: 1 } })), channel);
  assert.deepEqual(fillIn('ship', channel, ship({ type: 'channel', trail: { duration: 2, damage: 1 } })), ship({ type: 'channel', trail: { duration: 2, damage: 1 } }));
});

test('a setting the game can do without stays out', async () => {
  const { game, controls } = await load({ [GAME]: { centralBody: { solarFlares: null, ionJets: null, slingshot: null }, asteroids: { layouts: { belt: null, shower: null } } }, 'config/controls.json': { pause: null } });
  assert.deepEqual([game.centralBody.solarFlares, game.centralBody.ionJets, game.centralBody.slingshot, game.asteroids.layouts.belt, game.asteroids.layouts.shower, controls.pause], Array(6).fill(undefined));
  for (const key of ['high', 'low'] as const) assert.equal((await load({ [GAME]: { render: { quality: { [key]: null } } } })).game.render.quality[key], undefined);
  for (const type of Object.keys(ABILITY_DEFAULTS)) assert.deepEqual(checkFile('ship', { id: 'x', name: 'X', primary: { type } }, 'x.json'), [], type);
  assert.deepEqual(checkFile('ship', { id: 'x', name: 'X', energy: { max: 5 }, primary: { type: 'projectile', burst: { count: 3 } } }, 'x.json'), []);
  const nested = { tether: { duration: 1 }, returns: { after: 1 }, holdCharge: { maxTime: 1, maxMultiplier: 2 } };
  for (const [field, value] of Object.entries(nested)) assert.deepEqual(checkFile('ship', { id: 'x', name: 'X', primary: { type: 'projectile', [field]: value } }, 'x.json'), [], field);
  assert.deepEqual(checkFile('ship', { id: 'x', name: 'X', primary: { type: 'channel', trail: { duration: 1, damage: 1 } }, secondary: { type: 'improbability', effects: [{ kind: 'tea' }] } }, 'x.json'), []);
});

test('a bad value is refused even where the shipped files have nothing to compare it with', async () => {
  await assert.rejects(load({ [GAME]: { asteroids: { count: ['few', 20] } } }), /asteroids\.count\[0\] must be a whole number, not "few"/);
  // (Online play rounds budgets, so with a fraction a melee never started.)
  for (const field of ['defaultBudget', 'meleeBudget', 'minBudget', 'maxBudget', 'budgetStep']) {
    await assert.rejects(load({ 'config/teams.json': { [field]: 60.4 } }), new RegExp(`${field} must be a whole number, not 60\\.4`));
  }
  await assert.rejects(load({ [SINGULARITY]: { secondary: { homing: 'yes' } } }), /secondary\.homing must be an object, not "yes"/);
  await assert.rejects(load({ [SINGULARITY]: { secondary: { type: 'summon', drone: 'dragon' } } }), /secondary\.drone must be "fighter", .* or "decoy", not "dragon"/);
  await assert.rejects(load({ [SINGULARITY]: { secondary: { type: 'laser' } } }), /secondary\.type must be "projectile", .*, not "laser"/);
  await assert.rejects(load({ 'config/sound.json': { sounds: { blaster: { layers: [{ freq: 'high' }] } } } }), /sounds\.blaster\.layers\[0\]\.freq must be a number, a list of 2 or a list of 1, not "high"/);
  await assert.rejects(load({ 'config/sound.json': { sounds: { blaster: { freq: [1, 2, 3] } } } }), /blaster\.freq must be a number, a list of 2 or a list of 1, not a list of 3/);
  await assert.rejects(load({ [GAME]: { asteroids: { count: [1, 2, 3] } } }), /asteroids\.count needs 2 in its list, not 3/);
  await assert.rejects(load({ [TALON]: { name: 'x'.repeat(2001) } }), /name is too long/);
  await assert.rejects(load({ [TALON]: { crew: JSON.parse('1e999') } }), /crew must be a number/);
});

test('a number the game cannot work with is refused', async () => {
  await assert.rejects(load({ [GAME]: { physics: { timestep: 0 } } }), /physics\.timestep must be at least 0\.001, not 0/);
  await assert.rejects(load({ [GAME]: { asteroids: { count: [10, 100000] } } }), /asteroids\.count\[1\] must be at most 500/);
  await assert.rejects(load({ [GAME]: { asteroids: { splitMinRadius: 0 } } }), /splitMinRadius must be at least 5/); // it froze the page
  await assert.rejects(load({ [TALON]: { mass: -6 } }), /mass must be more than 0, not -6/);
  await assert.rejects(load({ 'config/ships/scrap_krusha.json': { secondary: { tether: { spin: { degPerSecond: -300 } } } } }), /degPerSecond must be more than 0, not -300/, 'or the claw would whirl for ever');
});

test('an ability whose numbers of shots multiply to far too many is refused', async () => {
  const gun = (primary: object) => load({ [TALON]: { primary } });
  const many = { count: 25, spread: 90 }, message = /talon_interceptor\.json: primary makes 525 shots each time it is used \(shards counted too\), and must make at most 500/;
  await assert.rejects(gun({ ...many, muzzles: null, burst: { count: 20 } }), message); // 500 of each froze the page
  await assert.rejects(gun({ ...many, muzzles: null, salvo: { count: 21, interval: 0.001 } }), message);
  await assert.rejects(gun({ ...many, muzzles: null, sides: Array(21).fill(0) }), message);
  await assert.rejects(gun({ ...many, alternateMuzzles: false, muzzles: Array(21).fill({ x: 0, y: 0 }) }), message);
  await gun({ ...many, muzzles: null, salvo: { count: 20, interval: 0.001 } });
  await gun({ ...many, muzzles: null, sides: Array(21).fill(0), maxActive: 100 });
  await gun({ ...many, alternateMuzzles: true, muzzles: Array(21).fill({ x: 0, y: 0 }) });
  // These come one at a time, whatever `count` says.
  const oneByOne = { count: 100, salvo: { count: 6, interval: 0.1 }, maxActive: null };
  await load({ 'config/ships/ragnarok_ark.json': { secondary: oneByOne }, 'config/ships/polite_disagreement.json': { primary: oneByOne } });
});

test('a big number that costs nothing is fine, and so is an arena without a planet', async () => {
  await load({ [TALON]: { primary: { bounces: 9999 } }, 'config/teams.json': { duplicateGap: 9999, drawAttempts: 1000, minBudget: 0, defaultBudget: 0 }, [GAME]: { centralBody: { radius: 0, mass: 0 }, render: { explosion: { sparks: 2000 } } } });
});

test('a colour set too short to draw with is refused', async () => {
  const { game } = await load({});
  const [star] = game.variety!.centralBodyTypes!.filter((t) => t.kind === 'star');
  await assert.rejects(load({ [GAME]: { variety: { centralBodyTypes: [{ ...star, palettes: [['#ffffff', '#ff0000']] }] } } }), /palettes\[0\] needs at least 4 in its list, not 2/);
  for (const nebulaPalettes of [[], [[]], [['#ff0000']]]) await load({ [GAME]: { render: { nebulaPalettes } } }); // (a sky without a nebula, or with one colour)
});

test('a setting the game does not know is pointed out, but can be played with', async () => {
  assert.equal(await harmless({ [SINGULARITY]: { secondary: { well: { strenght: 3 } } } }), `${SINGULARITY}: secondary.well.strenght is not a setting the game knows (did you mean "strength"?)`);
  assert.match(await harmless({ [TALON]: { thurst: 3 } }), /did you mean "thrust"/); // (two letters swapped is one slip)
  assert.equal(await harmless({ [GAME]: { zzz: 3 } }), `${GAME}: zzz is not a setting the game knows`);
  assert.equal(await harmless({ [GAME]: { toString: 3 } }), `${GAME}: toString is not a setting the game knows`);
  assert.ok((await harmless({ [GAME]: { ['k'.repeat(5000)]: 3 } })).length < 100, 'a long name is cut short');
  assert.equal(await harmless({ [GAME]: { _note: 'mine', physics: { _why: ['slower'] } }, [TALON]: { primary: { _old: 5 } }, 'config/sound.json': { sounds: { _why: 'loud' }, events: { _why: ['quiet'] } } }), '', 'notes are fine anywhere');
});

test('settings that contradict each other are pointed out, but can be played with', async () => {
  assert.equal(await harmless({ [GAME]: { asteroids: { minRadius: 50, count: [9, 3] } } }), `${GAME}: asteroids.count[0] (9) must not be more than asteroids.count[1] (3)\n${GAME}: asteroids.minRadius (50) must not be more than asteroids.maxRadius (34)`);
  assert.match(await harmless({ [GAME]: { match: { gate: { waitSeconds: 1 } } } }), /match\.gate\.openSeconds \(1\.5\) must not be more than match\.gate\.waitSeconds \(1\)/);
  assert.match(await harmless({ [GAME]: { render: { camera: { maxViewHeight: 600 } } } }), /minViewHeight \(700\) must not be more than render\.camera\.maxViewHeight \(600\)/);
  assert.match(await harmless({ 'config/net.json': { minInputDelayMs: 500 } }), /minInputDelayMs \(500\) must not be more than maxInputDelayMs \(400\)/);
  assert.match(await harmless({ [GAME]: { centralBody: { solarFlares: { interval: [9, 2] } } } }), /solarFlares\.interval\[0\] \(9\) must not be more than/);
  assert.equal(await harmless({ [GAME]: { hazardMultipliers: { _why: 0 } } }), '');
  for (const field of ['interval', 'firstInterval']) assert.match(await harmless({ [GAME]: { powerUps: { [field]: [9, 2] } } }), new RegExp(`powerUps\\.${field}\\[0\\] \\(9\\) must not be more than`));
  assert.match(await harmless({ [GAME]: { powerUps: { orbitRadii: [4, 3] } } }), /powerUps\.orbitRadii\[0\] \(4\) must not be more than/);
  assert.equal(await harmless({ 'config/ships/nova_ascendant.json': { primary: { autoAim: false } } }), 'config/ships/nova_ascendant.json: primary.everyShot does nothing without autoAim\nconfig/ships/nova_ascendant.json: primary.everyAsteroid does nothing without autoAim');
  assert.equal(await harmless({ 'config/ships/veiled_crescent.json': { primary: { chargeTime: 0, firesOnRelease: false } } }), 'config/ships/veiled_crescent.json: primary.glowRadius does nothing without chargeTime');
  assert.equal(await harmless({ 'config/ships/veiled_crescent.json': { primary: { glowRadius: 0 } } }), 'config/ships/veiled_crescent.json: primary.glowCost does nothing without glowRadius');
  assert.equal(await harmless({ 'config/ships/concord_explorer.json': { primary: { damagePerSecond: 0 } } }), 'config/ships/concord_explorer.json: primary.trackArc does nothing without damagePerSecond, or with a trail');
  const nova = 'config/ships/nova_ascendant.json';
  assert.equal(await harmless({ [nova]: { secondary: { explode: { proximity: 300 } } } }), `${nova}: secondary.explode.proximity (300) must not be more than explode.radius (240); the rest does nothing`);
  assert.equal(await harmless({ [nova]: { secondary: { fuse: true } } }), `${nova}: secondary.explode.proximity does nothing with a fuse`);
  // Power-ups that would be gone as they arrive, and one that does nothing.
  assert.match(await harmless({ [GAME]: { powerUps: { orbitRadii: [1, 3] } } }), /powerUps\.orbitRadii\[0\] \(1\) is so near the central body that a power-up can touch it/);
  assert.match(await harmless({ [GAME]: { powerUps: { radius: 400 } } }), /powerUps\.orbitRadii\[0\] .* can touch it/);
  assert.equal(await harmless({ [GAME]: { powerUps: { enabled: false, radius: 400 } } }), '');
  assert.match(await harmless({ [GAME]: { centralBody: { radius: 0, mass: 0 } } }), /can touch it/, 'there is nowhere near a body of no size');
  const kinds = [{ name: 'Rage', weight: 1, color: '#ff0000', damageMultiplier: 3 }];
  assert.equal(await harmless({ [GAME]: { powerUps: { kinds } } }), `${GAME}: powerUps.kinds[0] ("Rage") has multipliers that do nothing: they need seconds, how long they last`);
  assert.equal(await harmless({ [GAME]: { powerUps: { kinds: [{ ...kinds[0], seconds: 5 }, { name: 'Ward', weight: 1, color: '#ff0000', shieldSeconds: 3, thrustMultiplier: 2 }] } } }), '');
  const storm = { seconds: 9, asteroids: 2, speed: 2, boulders: { share: 0.1, radius: [75, 50] } };
  assert.match(await harmless({ 'config/campaign.json': { flagship: { escorts: { setting: { storm } } } } }), /flagship\.escorts\.setting\.storm\.boulders\.radius\[0\] \(75\) must not be more than/);
  assert.equal(await harmless({ 'config/teams.json': { minBudget: 400 } }), 'config/teams.json: minBudget (400) must not be more than maxBudget (300)\nconfig/teams.json: minBudget (400) must not be more than defaultBudget (100)\nconfig/teams.json: minBudget (400) must not be more than meleeBudget (60)');
  assert.equal(await harmless({ 'config/teams.json': { meleeBudget: 400 } }), 'config/teams.json: meleeBudget (400) must not be more than maxBudget (300)');
  const { gauntlet } = await load({}), [a, b] = gauntlet.upgrades, fight = gauntlet.fights[0];
  assert.equal(await harmless({ 'config/gauntlet.json': { fights: [{ ...fight, score: [20, 10] }], upgrades: [a, b, { ...b, id: a.id }] } }),
    'config/gauntlet.json: fights[0].score[0] (20) must not be more than fights[0].score[1] (10)\nconfig/gauntlet.json: upgrades[2].id is the same as upgrades[0].id, so the two share one limit');
  const { multiply: _, ...bare } = a;
  assert.equal(await harmless({ 'config/gauntlet.json': { upgrades: [b, bare, { ...bare, id: 'c', fit: {} }] } }), [1, 2].map((i) => `config/gauntlet.json: upgrades[${i}] ("${a.name}") does nothing, so it is never offered: it needs multiply or fit`).join('\n'));
});

test('a key that does nothing, or two things, is pointed out', async () => {
  const CONTROLS = 'config/controls.json', { controls } = await load({});
  const withKeys = (keys: Json) => harmless({ [CONTROLS]: { players: [{ ...controls.players[0], ...keys }, controls.players[1]] } });
  assert.equal(await harmless({ [CONTROLS]: { pause: 'Esc' } }), `${CONTROLS}: pause is "Esc", which is not the name of a key (did you mean "Escape"?)`);
  for (const [typed, meant] of [['w', 'KeyW'], ['7', 'Digit7'], ['up', 'ArrowUp'], ['keyw', 'KeyW'], ['Shift', 'ShiftLeft'], ['Spcae', 'Space']]) {
    assert.match(await withKeys({ thrust: typed }), new RegExp(`thrust is "${typed}", .* mean "${meant}"`));
  }
  assert.match(await withKeys({ thrust: 'zzzzzz' }), /not the name of a key$/);
  assert.equal(await withKeys({ thrust: 'KeyI' }), `${CONTROLS}: players[1].thrust is "KeyI", the same key as players[0].thrust`);
  assert.equal(await withKeys({ secondary: 'KeyF' }), `${CONTROLS}: players[0].secondary is "KeyF", the same key as players[0].primary`);
  assert.equal(await harmless({ [CONTROLS]: { mute: 'KeyT' } }), `${CONTROLS}: mode is "KeyT", the same key as mute`);
  assert.equal(await harmless({ [CONTROLS]: { mode: 'KeyR' } }), `${CONTROLS}: replay is "KeyR", the same key as mode`);
  assert.equal(await harmless({ [CONTROLS]: { mute: 'F10' } }), `${CONTROLS}: settings is "F10", the same key as mute`);
  assert.equal(await withKeys({ thrust: 'NumpadAdd', down: 'F13', left: 'IntlBackslash', right: 'ControlRight', _was: 'Esc' }), '', 'real keys, and a note');
  assert.equal(await withKeys({ primary: 'MediaPause' }), '');
  for (const turbo of [5, true, ['KeyW'], {}, 'KeyF', 'Esc']) assert.equal(await withKeys({ turbo }), `${CONTROLS}: players[0].turbo is not a setting the game knows`, 'said once, and no working key is blamed');
  const [one, two] = controls.players;
  assert.equal(await harmless({ [CONTROLS]: { pause: 'KeyP', players: [{ ...one, primary: 'Escape' }, two] } }), `${CONTROLS}: players[0].primary is "Escape", which always pauses too`);
  assert.equal(await harmless({ [CONTROLS]: { pause: null, mode: null } }), '', 'keys left out');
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
  await assert.rejects(load({ [GAME]: { asteroids: { count: ['9', 3] } } }), /asteroids\.count\[0\] must be a whole number/);
  await assert.rejects(load({ [GAME]: { asteroids: { count: [{ toString: 1 }, 3] } } }), /asteroids\.count\[0\] must be a whole number, not an object/);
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

test('a campaign has only whole amounts of metal and crew, and no more guards than a page can take', async () => {
  const file = 'config/campaign.json', { campaign } = await load({}), [a] = campaign.places, [option] = a.options;
  await assert.rejects(load({ [file]: { ark: { eachTurn: { metal: 2.5 } } } }), /ark\.eachTurn\.metal must be a whole number/);
  await assert.rejects(load({ [file]: { start: { crew: 0.5 } } }), /start\.crew must be a whole number/);
  await assert.rejects(load({ [file]: { blueprints: { upgrades: ['engine', 'engine'] } } }), /blueprints\.upgrades\[1\] is in the list twice/);
  await assert.rejects(load({ [file]: { places: [{ ...a, options: [{ ...option, guards: { ...option.guards, ships: [1, 1e9] } }] }] } }), /guards\.ships\[1\]/);
});

test('campaign settings that can not go together are pointed out, but can be played with', async () => {
  const { campaign } = await load({}), [a, b] = campaign.places, raiders = campaign.places.find((p) => p.id === 'raiders')!, [option] = a.options, file = 'config/campaign.json';
  const odd = [{ ...a, where: [1, 0], options: [{ ...option, guards: { ...option.guards, score: [20, 10] } }] }, { ...b, id: a.id }, raiders];
  // (Without the quests that speak of places and terrain, unless the tweak has quests.)
  const list = campaign.quests.list.filter((q) => !q.chased);
  const said = async (tweak: object, ...lines: string[]) => assert.equal(await harmless({ [file]: { quests: { list }, ...tweak } }), lines.map((line) => `${file}: ${line}`).join('\n'));
  await said({ places: odd },
    'places[0].where[0] (1) must not be more than places[0].where[1] (0)',
    'places[0].options[0].guards.score[0] (20) must not be more than places[0].options[0].guards.score[1] (10)',
    'places[1].id is the same as places[0].id, which is then used for both');
  const twist = (id: string) => { const p = campaign.places.find((x) => x.id === id)!, [o] = p.options; return { ...p, options: [{ ...o, guards: { ...o.guards, ambush: true } }] }; };
  await said({ places: [twist('station'), twist('convoy'), raiders] },
    'places[0].options[0].guards.ambush does nothing with holdOut: a battle has one twist at a time',
    'places[1].options[0].guards.ambush does nothing with a convoy: a battle has one twist at a time');
  const convoy = campaign.places.find((x) => x.id === 'convoy')!, [stop] = convoy.options;
  await said({ places: [twist('tug'), { ...convoy, options: [{ ...stop, guards: { ...stop.guards, tug: { falls: false } } }] }, raiders] },
    'places[0].options[0].guards.ambush does nothing with tug: a battle has one twist at a time',
    'places[1].options[0].guards.tug does nothing with a convoy: a battle has one twist at a time');
  const { ambush: _, ...tugs } = twist('tug').options[0].guards, alone = (guards: object) => ({ places: [{ ...twist('tug'), options: [{ guards: { ...tugs, ...guards }, name: 'Go', gives: { metal: 1 } }] }, raiders] });
  await said(alone({ tug: { falls: true } }), 'places[0].options[0].guards.tug.falls does nothing at a place, only in a quest');
  const one = { duel: true, ships: [1, 1] };
  await said(alone({ ...one, joins: true }), 'places[0].options[0].guards.joins needs a place without `moves`, `duel` and one ship ([1, 1]), and no `chance`, `same`, `holdOut`, `tug` or `convoy`, or it does nothing');
  await said(alone({ ...one, lends: true }), 'places[0].options[0].guards.lends needs a place without `moves`, `duel` and one ship ([1, 1]), and no `holds`, `chance`, `same`, `joins`, `multiply`, `platforms`, `ambush`, `holdOut`, `tug` or `convoy`, or it does nothing');
  const job = list.findIndex((q) => q.id === 'tow-job'), late = { holdOut: { seconds: 9, first: 0, every: 0 }, ambush: true };
  await said({ quests: { list: list.map((q, i) => (i === job ? { ...q, steps: q.steps.map((s) => (s.fight ? { ...s, fight: { ...s.fight, guards: { ...s.fight.guards, ...late } } } : s)) } : q)) } },
    `quests.list[${job}].steps[1].fight.guards.tug does nothing with holdOut: a battle has one twist at a time`,
    `quests.list[${job}].steps[1].fight.guards.ambush does nothing with holdOut: a battle has one twist at a time`);
  const cold = list.findIndex((q) => q.id === 'cold-start'), { ward: _ward, ...rest } = list[cold].steps[1].fight!.guards, short = { ...rest, ward: true, holdOut: { ...rest.holdOut!, toTheEnd: false } };
  await said({ quests: { list: list.map((q, i) => (i === cold ? { ...q, steps: [q.steps[0], { ...q.steps[1], fight: { ...q.steps[1].fight, guards: short } }] } : q)) } }, `quests.list[${cold}].steps[1].fight.guards.ward needs holdOut with toTheEnd, or there is no ship to protect`);
  const { tug: _tug, ...bare } = tugs;
  await said({ places: [{ ...twist('tug'), options: [{ guards: { ...bare, ward: true }, name: 'Go', gives: { metal: 1 } }] }, raiders] }, 'places[0].options[0].guards.ward does nothing at a place, only in a quest');
  await said({ wards: { rocks: { speed: [9, 8] } } }, 'wards.rocks.speed[0] (9) must not be more than wards.rocks.speed[1] (8)');
  const reach = Math.max(campaign.tugs.line, campaign.tugs.radius + campaign.tugs.reach) + Math.max(...(await load({})).ships.map((s) => s.radius));
  await said({ tugs: { ...campaign.tugs, snaps: reach } }, `tugs.snaps (${reach}) must be more than ${reach}, for this line, reach and radius and the biggest ship, or the line snaps as soon as it pulls`);
  await said({ ambushes: { warning: 9 } }, `ambushes.warning (9) must not be more than ambushes.after (${campaign.ambushes.after})`);
  const { places } = (await loadConfig(fsRead)).campaign, world = places.findIndex((p) => p.lastBattle?.rebels);
  await said({ places: places.map((p, i) => (i === world ? { ...p, lastBattle: { rebels: { ...p.lastBattle!.rebels!, score: [20, 14] } } } : p)) }, `places[${world}].lastBattle.rebels.score[0] (20) must not be more than places[${world}].lastBattle.rebels.score[1] (14)`);
  const [, wing] = (await loadConfig(fsRead)).campaign.starts;
  await said({ starts: [wing, { ...wing, ships: [], ace: true, refits: ['nothing'] }] },
    `starts[1].id is "${wing.id}", which another start has, so this one is left out`, 'starts[1].refits[0] is "nothing", which is not the id of one of the refits', 'starts[1].ace needs a ship in ships');
  await said({ starts: [{ ...wing, id: 'first', ships: ['raft'] }] }, 'starts[0].id is "first", which another start has, so this one is left out', 'starts[0].ships[0] is "raft", which is not a ship in the ship list');
  await said({ starts: [{ ...wing, patron: 'nobody' }] }, 'starts[0].patron is "nobody", which is not the id of one of factions.list, so this start is left out');
  await said({ starts: [{ ...wing, patron: 'alliance' }], factions: { ...campaign.factions, list: [] } });
  await said({ starts: [{ ...wing, unlock: { by: 'trust', count: 3, text: 'Be trusted' } }] }, 'starts[0].unlock.by is "trust", which needs a patron to say whose');
  await said({ flagship: { escorts: { score: [9, 8] } } }, 'flagship.escorts.score[0] (9) must not be more than flagship.escorts.score[1] (8)');
  await said({ sizes: { great: { dominion: ['raft'] } } }, 'sizes.great.dominion[0] is "raft", which is not a ship in the ship list');
  await said({ dominion: ['nobody'], start: { ships: ['somebody'] }, flagship: { ship: 'ghost' } },
    'start.ships[0] is "somebody", which is not a ship in the ship list',
    'dominion[0] is "nobody", which is not a ship in the ship list',
    'flagship.ship is "ghost", which is not a ship in the ship list');
  await said({ places: [{ ...a, options: [{ ...option, guards: { ...option.guards, from: ['iron_swarm', 'raft'], same: true } }] }, b, raiders] },
    'places[0].options[0].guards.same does nothing, as there is no option with guards before it',
    'places[0].options[0].guards.from[1] is "raft", which is not a ship in the ship list');
  await said({ raids: { by: 'mine' } }, 'raids.by is "mine", which is not a place with moves and guards, so no raiders come');
  const [star, hole] = campaign.terrain, [, ...oneGate] = campaign.places;
  await said({ terrain: [{ ...star, where: [1, 0] }, { ...hole, id: star.id }] }, 'terrain[0].where[0] (1) must not be more than terrain[0].where[1] (0)', 'terrain[1].id is the same as terrain[0].id, which is then used for both');
  await said({ terrain: [{ ...hole, drifts: 1 }] }, 'terrain[0].drifts does nothing with blocks or leads: only what the ark can be in drifts');
  const wreck = campaign.places.find((p) => p.insteadOf)!, wrecks = campaign.places.find((p) => p.id === wreck.insteadOf)!;
  await said({ places: [a, b, raiders, { ...wreck, insteadOf: 'nowhere' }] }, 'places[3].insteadOf is "nowhere", which is not a place that every map has and that is no homeworld, so this one never comes');
  for (const change of [{ count: 0 }, { rare: true }, { homeworld: true }]) {
    await said({ places: [a, b, raiders, { ...wrecks, ...change }, wreck] }, 'places[4].insteadOf is "wrecks", which is not a place that every map has and that is no homeworld, so this one never comes');
  }
  await said({ places: [a, b, raiders, wrecks, { ...wreck, count: 2 }] }, 'places[4].count does nothing beside insteadOf, as there is one wreck at most');
  await said({ places: [a, b, raiders, wrecks, wreck, { ...wreck, id: 'another' }] }, 'places[5].insteadOf does nothing, as another place has it already');
  await said({ places: [{ ...a, options: [{ ...option, left: 'ace' }] }, b, raiders] }, 'places[0].options[0].left does nothing at a place without insteadOf, so the option is never there');
  await said({ places: oneGate }, 'places have 1 with `gate`, and a gate has two ends');
  const [part] = campaign.refits;
  await said({ starts: [], refits: [part, part] }, `refits[1].id is the same as refits[0].id, which is then the only one of them`);
  await said({ starts: [], refits: [{ ...part, after: ['garage'] }] }, 'refits[0].after[0] is "garage", which is not the id of one of the refits');
  await said({ enemyWing: { two: 0.9, three: 0.5 } }, 'enemyWing.two (0.9) must not be more than enemyWing.three (0.5)');
  const [own] = campaign.improvements;
  await said({ blueprints: { upgrades: ['engine', 'mass'] } });
  await said({ improvements: [{ ...own, id: 'engine' }, own, own] },
    'improvements[0].id is "engine", which another improvement has, and that one is then used for both',
    'improvements[2].id is "automation", which another improvement has, and that one is then used for both');
  const [duel, , boat] = campaign.quests.list, [go, , end] = duel.steps, quests = (...list: object[]) => ({ quests: { list } });
  await said(quests(duel, { ...boat, id: duel.id }), 'quests.list[1].id is the same as quests.list[0].id, which is then used for both');
  const [, wings] = campaign.quests.list, [fly] = wings.steps;
  await said(quests({ ...wings, score: [28, 18] }), 'quests.list[0].score[0] (28) must not be more than quests.list[0].score[1] (18)');
  await said(quests({ ...wings, steps: [{ ...go, go: { distance: [5, 2] } }] }), 'quests.list[0].steps[0].go.distance[0] (5) must not be more than quests.list[0].steps[0].go.distance[1] (2)');
  await said(quests({ ...boat, steps: [{ text: '', track: { distance: [5, 2] } }] }), 'quests.list[0].steps[0].track.distance[0] (5) must not be more than quests.list[0].steps[0].track.distance[1] (2)');
  await said(quests({ ...wings, steps: [{ ...fly, fight: { ...fly.fight!, guards: { ...fly.fight!.guards, score: [9, 8] } } }] }), 'quests.list[0].steps[0].fight.guards.score[0] (9) must not be more than quests.list[0].steps[0].fight.guards.score[1] (8)');
  const several = (fly: string | undefined, score: number[]) => quests({ ...wings, steps: [{ text: '', fight: { name: '', guards: wings.steps[0].fight!.guards, ...(fly ? { fly } : {}), rounds: [{ score, skill: 'easy' }] } }] });
  await said(several('first', [9, 8]), 'quests.list[0].steps[0].fight.rounds[0].score[0] (9) must not be more than quests.list[0].steps[0].fight.rounds[0].score[1] (8)');
  await said(several(undefined, [8, 9]), 'quests.list[0].steps[0].fight.rounds needs fly to be "first", so the quest never comes up');
  await said(quests({ ...duel, ship: 'raft' }), 'quests.list[0].ship is "raft", which is not a ship in the ship list, so the quest never comes up');
  await said(quests({ ...boat, gives: { ship: true } }), 'quests.list[0].ship is missing, but the quest speaks of one, so it never comes up');
  await said(quests({ ...duel, steps: [{ ...go, lend: 2 }, end, go] }),
    'quests.list[0].steps[0] needs one of go, track, give, fight, lend, hold and choose, so the quest never comes up',
    'quests.list[0].steps[1].choose ends the quest, so the steps after it are never played');
  const egg = campaign.quests.list.find((q) => q.id === 'egg')!, to = (terrain: string) => quests({ ...egg, steps: [{ ...egg.steps[0], go: { distance: [2, 8], terrain } }] });
  await said(quests({ ...egg, chased: { by: 'mine', every: 2 } }), 'quests.list[0].chased.by is "mine", which is not a place with moves and guards, so nobody comes');
  await said(quests({ ...egg, chased: { by: 'convoy', every: 2 } }), 'quests.list[0].chased.by is "convoy", which is peaceful, so it never attacks the ark');
  const from = (id: string) => ({ ...option, guards: { ...option.guards, from: ['hive_kraken', id] } });
  await said({ places: [{ ...a, options: [from('krakn')] }, ...campaign.places.slice(1)] }, 'places[0].options[0].guards.from[1] is "krakn", which is not a ship in the ship list');
  await said(quests({ ...duel, steps: [{ text: '', fight: { name: '', guards: from('krakn').guards } }] }), 'quests.list[0].steps[0].fight.guards.from[1] is "krakn", which is not a ship in the ship list');
  const cargo = campaign.quests.list.find((q) => q.id === 'improbable-cargo')!;
  await said({ quests: { list: [cargo], oddities: [] } }, 'quests.list[0].odd does nothing without quests.oddities');
  await said(to('swamp'), 'quests.list[0].steps[0].go.terrain is "swamp", which is not in terrain, so the quest never comes up');
  await said(to('star'), 'quests.list[0].steps[0].go.terrain is "star", which the ark can\'t enter');
  await said(to('storm'), 'quests.list[0].steps[0].go.terrain is "storm", which drifts away from where the map marks it');
  await said({ flagship: { escorts: { ...campaign.flagship.escorts, from: ['krakn'] } } }, 'flagship.escorts.from[0] is "krakn", which is not a ship in the ship list');
  await said({ ark: { ship: 'raft' } }, 'ark.ship is "raft", which is not a ship in the ship list');
});

test('a signature that does not go with its ship is left out and pointed out, and the game can be played', async () => {
  const file = 'config/campaign.json', one = { ship: 'talon_interceptor', name: 'Twins', description: 'Torpedoes in pairs', change: { secondary: { type: 'projectile', count: 2 } } };
  const left = async (tweaks: TweakFiles, message: RegExp) => { assert.match(await harmless(tweaks), message); return (await load(tweaks)).campaign.signatures.length; };
  assert.equal((await load({ [file]: { signatures: [one] } })).campaign.signatures.length, 1);
  // The player gave the Talon a cloak in place of its torpedoes.
  const cloak = { type: 'cloak', name: 'Cloak', energyCost: 6, color: '#88ffcc' }, talon = (await fsRead(TALON)).secondary;
  assert.equal(await left({ [file]: { signatures: [one] }, [TALON]: { secondary: { ...Object.fromEntries(Object.keys(talon).map((k) => [k, null])), ...cloak } } }, /signatures\[\d+\] is for an ability of the type "projectile", and the ship has a secondary of the type "cloak", so there is none for it/), 0);
  assert.equal(await left({ [file]: { signatures: [one, one] } }, /signatures\[1\]\.ship is the same as signatures\[0\]\.ship/), 1);
  const other = (ship: string) => ({ [file]: { signatures: [{ ...one, ship }] } });
  assert.equal(await left(other('talon_intercepter'), /signatures\[0\]\.ship is "talon_intercepter", which is not a ship.*did you mean "talon_interceptor"/), 0);
  await loadConfig(tweakedReadJson(fsRead, other('raft')), (problems) => assert.fail(describeProblems(problems)));
  assert.equal(await left({ [file]: { signatures: [{ ...one, change: { secondary: { type: 'projectile', count: -1 } } }] } }, /signatures\[0\] doesn't go with.*count/), 0);
  assert.equal(await left({ [file]: { signatures: [{ ...one, change: { secondary: { type: 'projectile', count: 500, salvo: { count: 20, interval: 0.1 } } } }] } }, /signatures\[0\] doesn't go with.*shots/), 0);
});

test('a broken file is an error, even one the game can do without', async () => {
  for (const file of ['config/sound.json', 'config/net.json', 'config/teams.json', 'config/gauntlet.json', 'config/campaign.json']) {
    const without = (message: string) => loadConfig(async (path) => { if (path === file) throw new Error(message); return fsRead(path); });
    await assert.rejects(without(`${file} is not valid JSON: oops`), /not valid JSON/);
    await without(`Could not load ${file} (404)`);
  }
  await assert.rejects(loadConfig(async (path) => (path === TALON ? null : fsRead(path))), /talon_interceptor\.json: must be an object|talon_interceptor\.json must be an object/);
});

test('two ships cannot share an id', async () => {
  const talon = await fsRead(TALON), index = await fsRead('config/ships/index.json');
  await assert.rejects(load({ 'config/ships/mine.json': talon, 'config/ships/index.json': { ships: [...index.ships, 'mine'] } }), /mine\.json: id must be this ship's own: config\/ships\/talon_interceptor\.json has "talon_interceptor" too/);
  await assert.rejects(load({ 'config/ships/index.json': { ships: ['talon_interceptor', 'talon_interceptor'] } }), /ships\[1\] is in the list twice/);
});

test('what a file leaves out is filled in, and more crew brings room for them', async () => {
  const ship = async (patch: object) => (await load({ [TALON]: patch })).ships.find((s) => s.id === 'talon_interceptor')!;
  const { primary } = await ship({ primary: { burst: { count: 3 } } });
  assert.deepEqual(primary?.type === 'projectile' && primary.burst, { count: 3, damage: 1, speed: 300, lifetime: 0.5 });
  assert.equal((await ship({ crew: 30 })).crewMax, 30);
  assert.equal((await ship({ crew: 3 })).crewMax, 12);
});

test('a sound the browser cannot play is refused', async () => {
  const blaster = (patch: object) => load({ 'config/sound.json': { sounds: { blaster: patch } } });
  await assert.rejects(blaster({ repeat: { count: 64, decay: 5 } }), /repeat\.decay must be at most 2/);
  await assert.rejects(blaster({ vary: { volume: 1e40 } }), /vary\.volume must be at most 1000/);
  await blaster({ repeat: { count: 600 }, vary: { volume: 1.5 } });
  // A note isn't checked, so it can't be played either.
  const { sound } = await load({ 'config/sound.json': { sounds: { _boom: { wave: 'custom' } }, events: { hit: '_boom' } } });
  assert.equal(sound.sounds?._boom, undefined);
  assert.ok(sound.sounds?.blaster);
  await assert.rejects(blaster({ wave: 'custom' }), /blaster\.wave must be "sine", .*, not "custom"/);
  await assert.rejects(blaster({ vary: { pitch: 1 } }), /vary\.pitch must be less than 1, not 1/);
  for (const field of ['attack', 'step', 'fade']) await assert.rejects(blaster({ [field]: -1 }), new RegExp(`${field} must be at least 0`));
  await assert.rejects(blaster({ repeat: { every: -1 } }), /repeat\.every must be at least 0/);
  await assert.rejects(blaster({ resonate: { freqs: [1], q: -1 } }), /resonate\.q must be at least 0/);
  await assert.rejects(load({ 'config/sound.json': { master: { reverb: { seconds: 1000 } } } }), /reverb\.seconds must be at most 10/);
});

test('problems the files have without the tweaks are not put down to the tweaks', async () => {
  const mod = modded(GAME, (game) => ({ ...game, modField: 1 }));
  let found: Problem[] = [];
  await loadConfig(tweakedReadJson(mod, { [GAME]: { zzz: 3 } }), (problems) => { found = problems; });
  assert.equal(found.length, 2);
  assert.equal(describeProblems(await fromTweaks(found, mod)), `${GAME}: zzz is not a setting the game knows`);
});

test('a big file is checked quickly, and what is wrong with it is not lost', async () => {
  const start = cpuTime();
  const many = <T>(n: number, make: (i: number) => T) => Array.from({ length: n }, (_, i) => make(i));
  await harmless({ [TALON]: { primary: Object.fromEntries(many(40_000, (i) => [`k${i}abcd`, 1])) } });
  await assert.rejects(load({ 'config/ships/index.json': { ships: many(75_000, (i) => `s${i}`) } }), /ships needs at most 300 in its list, not 75000/);
  await assert.rejects(load({ 'config/sound.json': { sounds: { blaster: { layers: many(170_000, () => 0) } } } }), /layers\[0\] must be an object, not 0/);
  const took = cpuTime() - start;
  assert.ok(took < 4000, `${took} ms`); // (6 seconds and more, if it looks for a likely name for every unknown setting)
  // A serious problem still counts after a hundred harmless ones; after a hundred serious ones, it stops looking.
  const { turnRate: _, ...talon } = await fsRead(TALON);
  const found = checkFile('ship', { ...talon, ...Object.fromEntries(many(200, (i) => [`k${i}`, 1])), turnRate: 'fast' }, TALON);
  assert.match(describeProblems(found.filter((p) => !p.harmless)), /turnRate must be a number/);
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
  await assert.rejects(load({ [TALON]: { mass: 1e308 } }), /talon_interceptor\.json: mass is too big a number for the game: 1e\+308/);
  await assert.rejects(load({ [GAME]: { hazardMultipliers: { high: 1e31 } } }), /hazardMultipliers\.high is too big/);
  // The biggest allowed can be fought with.
  for (const patch of [{ mass: 1e30 }, { thrust: 1e30 }, { radius: 1e30 }, { primary: { mass: 1e30 } }]) {
    const { game, ships } = await load({ [TALON]: patch });
    const ship = ships.find((s) => s.id === 'talon_interceptor')!;
    const world = new World(game, [ship, ship], { seed: 2 }), pilots = world.ships.map((s) => new AIPilot(world, s));
    for (let i = 0; i < 2000; i++) world.step(pilots.map((p) => p.update()));
    for (const o of [...world.ships, ...world.asteroids, ...world.projectiles]) assert.ok([o.x, o.y].every(Number.isFinite), `${JSON.stringify(patch)}: a ${o.kind} is nowhere`);
  }
});

test('a number field cannot become a string of HTML', async () => {
  await assert.rejects(load({ [TALON]: { score: XSS } }), /talon_interceptor\.json: score must be a number/);
  await assert.rejects(load({ [TALON]: { energy: { max: XSS } } }), /energy\.max must be a number/);
  await assert.rejects(load({ 'config/game.json': { arena: { width: XSS } } }), /arena\.width must be a number/);
  await assert.rejects(load({ 'config/teams.json': { maxBudget: XSS } }), /maxBudget must be a whole number/);
});

test('a new ship file is checked too', async () => {
  const index = await fsRead('config/ships/index.json');
  const ship = { ...(await fsRead(TALON)), id: 'evil', crew: XSS };
  await assert.rejects(load({ 'config/ships/index.json': { ships: [...index.ships, 'evil'] }, 'config/ships/evil.json': ship }), /evil\.json: crew must be a number/);
  await assert.rejects(load({ 'config/ships/evil.json': { ...ship, crew: 5, primary: { ...ship.primary, damage: XSS } }, 'config/ships/index.json': { ships: ['evil'] } }), /primary\.damage must be a number/);
});

test('a list of more ships than the picker has room for is refused before any is read', async () => {
  const ships = Array.from({ length: 5000 }, (_, i) => `ship_${i}`);
  await assert.rejects(load({ 'config/ships/index.json': { ships } }), /ships needs at most 300 in its list, not 5000/);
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
  await assert.rejects(load({ 'config/game.json': { render: { playerColors: ['red;background:url(x)', '#fff'] } } }), /playerColors\[0\] must be a color/);
  await assert.rejects(load({ [TALON]: { model: { color: '"><script>' } } }), /model\.color must be a color/);
});

test('ship ids and key codes are plain words', async () => {
  await assert.rejects(load({ 'config/ships/index.json': { ships: ['talon_interceptor', '../evil'] } }), /ships\[1\] must be a ship id.*evil/);
  await assert.rejects(load({ 'config/ships/index.json': { ships: ['x" onmouseover="alert(1)'] } }), /ships\[0\] must be a ship id made of letters, digits/);
  await assert.rejects(load({ 'config/controls.json': { pause: XSS } }), /controls\.json: pause must be a key code/);
});

test('a player without one of the flight keys is refused, but down is optional', async () => {
  const { controls } = await load({});
  const [one, two] = controls.players;
  const { secondary: _, ...noSecondary } = one, { down: __, ...noDown } = one;
  await assert.rejects(load({ 'config/controls.json': { players: [noSecondary, two] } }), /players\[0\]\.secondary is missing/);
  await load({ 'config/controls.json': { players: [noDown, two] } });
});

test('free text stays allowed (it is escaped when shown)', async () => {
  const config = await load({ [TALON]: { name: XSS } });
  assert.equal(config.ships.find((s) => s.id === 'talon_interceptor')?.name, XSS);
});

test('imported and online tweak files must be config files of objects', () => {
  assert.throws(() => checkTweakFiles({ 'config/../index.html': {} }), /Unexpected file/);
  assert.throws(() => checkTweakFiles({ 'src/main.ts': {} }), /Unexpected file/);
  assert.throws(() => checkTweakFiles({ 'config/game.json': 5 }), /must be an object/);
  assert.throws(() => checkTweakFiles([]), /must be an object/);
  assert.throws(() => checkTweakFiles({ 'config/game.json': { pad: 'x'.repeat(600 * 1024) } }), /too big/);
  assert.throws(() => parseTweaks(JSON.stringify(exportTweaks({ 'config/game.json': 'nope' }))), /must be an object/);
});

test('an error report leaves out text that was typed, which the player is still told', async () => {
  for (const [files, where] of [
    [{ [TALON]: { crew: 'some words' } }, /crew must be a number, not \(typed text\)/],
    [{ [TALON]: { primary: { type: 'some words' } } }, /primary\.type must be .*, not \(typed text\)/],
    [{ [TALON]: { id: 'some_words' }, [SINGULARITY]: { id: 'some_words' } }, /id must be this ship's own: .* has \(typed text\) too/],
  ] as const) {
    const err = await load(files as TweakFiles).then(() => assert.fail('should be refused'), (e: unknown) => e);
    assert.ok(err instanceof ConfigError);
    assert.match(err.message, /"some[ _]words"/);
    const reported = asReported(err) as Error;
    assert.match(reported.message, where);
    assert.doesNotMatch(`${reported.name} ${reported.message} ${reported.stack}`, /some[ _]words/);
  }
});

test('an error report leaves out names typed as keys, and only the typed part of a message', async () => {
  const report = async (files: TweakFiles) => {
    const err = await load(files).then(() => assert.fail('should be refused'), (e: unknown) => e);
    return (asReported(err) as Error).message;
  };
  for (const sounds of [{ sounds: { 'some words': 5 } }, { events: { 'some words': 5 } }, { sounds: { json: 5 } }]) {
    const message = await report({ 'config/sound.json': sounds });
    assert.match(message, /^config\/sound\.json: (sounds|events)\.\(name\) must be/);
    assert.doesNotMatch(message, /some words/);
  }
  // A note's name (a key starting with _) is made up too.
  assert.match(await report({ 'config/sound.json': { sounds: { '_some words': 'x'.repeat(2001) } } }), /^config\/sound\.json: sounds\.\(name\) is too long/);
  // Text that is also in the message's own words: the quote at its end is what was typed.
  const [first] = Object.keys((await fsRead('config/sound.json') as { sounds: Record<string, unknown> }).sounds);
  assert.match(await report({ 'config/sound.json': { sounds: { [first]: { wave: ' or ' } } } }), / or "[a-z]+", not \(typed text\)$|, not \(typed text\)$/m);
});

test('limits set on one field count, on top of those of its type', () => {
  const root: Schema = { definitions: { Count: { type: 'integer', minimum: 0 } }, type: 'object', properties: { shots: { $ref: '#/definitions/Count', minimum: 3, maximum: 9 }, any: { $ref: '#/definitions/Count' } } };
  const wrong = (value: unknown) => checkValue(value, root, 'f.json').length;
  assert.deepEqual([{ shots: 2 }, { shots: 10 }, { shots: 3.5 }, { any: -1 }].map(wrong), [1, 1, 1, 1]);
  assert.deepEqual([{ shots: 3 }, { shots: 9 }, { any: 0 }, { any: 10 }].map(wrong), [0, 0, 0, 0]);
});
