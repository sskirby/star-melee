import { test } from 'node:test';
import assert from 'node:assert/strict';
import { byId } from './arena.ts';
import { readFile } from 'node:fs/promises';
import { fieldHelp, configReference } from '../src/config-docs.ts';
import { abilityField, cardRows, energyPrice, ABILITY_TYPES } from '../src/abilities/index.ts';
import { SHIP_FIELDS, SHIP_SUBFIELDS } from '../src/ship-fields.ts';
import { FILE_DOCS, patternSegments, type JsonPath } from '../src/config-fields/index.ts';
import { loadConfig } from '../src/config.ts';
import { ability, readJson } from './helpers.ts';
import type { Ability, Json } from '../src/types.ts';

const { ships } = await loadConfig(readJson);
const index = await readJson('config/ships/index.json');
const raw: Record<string, Json> = Object.fromEntries(await Promise.all(index.ships.map(async (id: string) => [id, await readJson(`config/ships/${id}.json`)])));

test('every field the ships use is described', () => {
  const missing: string[] = [];
  for (const [id, ship] of Object.entries(raw)) {
    for (const [k, v] of Object.entries(ship as Record<string, Json>)) {
      if (!Object.hasOwn(SHIP_FIELDS, k)) missing.push(`${id}: ${k}`);
      else if (k === 'primary' || k === 'secondary') {
        for (const f of Object.keys(v)) if (f !== 'type' && !abilityField(v.type, f)) missing.push(`${id}: ${k}.${f} (${v.type})`);
      } else if (v && typeof v === 'object') {
        for (const f of Object.keys(v)) if (!SHIP_SUBFIELDS[`${k}.${f}`]) missing.push(`${id}: ${k}.${f}`);
      }
    }
  }
  assert.deepEqual(missing, []);
});

test('the config editor explains ship and ability fields', () => {
  const marlin = raw.red_marlin;
  const ship = 'config/ships/red_marlin.json';
  assert.match(fieldHelp(ship, ['turnRate'], marlin)!.doc, /degrees per second/);
  assert.match(fieldHelp(ship, ['energy', 'regenPerSecond'], marlin)!.doc, /regained per second/);
  const type = marlin.primary.type;
  assert.deepEqual(fieldHelp(ship, ['primary', 'damage'], marlin), { field: 'primary.damage', doc: abilityField(type, 'damage')!.doc });
  assert.match(fieldHelp(ship, ['primary', 'type'], marlin)!.doc, new RegExp(`^${type}: .*One of ${ABILITY_TYPES.join(', ')}`));
  assert.match(fieldHelp(ship, ['primary', 'nonsense'], marlin)!.doc, /ignores it/);
  assert.match(fieldHelp(ship, ['nonsense'], marlin)!.doc, /ignores it/);
  assert.match(fieldHelp(ship, [], marlin)!.doc, /One ship/);
});

test('the config editor explains every field of the other files too', () => {
  const at = (file: string, path: JsonPath) => fieldHelp(file, path, null);
  assert.deepEqual(at('config/teams.json', ['defaultBudget']), { field: 'defaultBudget', doc: FILE_DOCS['config/teams.json'].fields.defaultBudget });
  assert.match(at('config/game.json', ['centralBody', 'slingshot', 'radiusMultiplier'])!.doc, /central-body radii/);
  assert.match(at('config/game.json', ['physics', 'gravitySoftening'])!.doc, /Softens gravity/);
  // Items of a list, and the keys of a free-form object.
  assert.deepEqual(at('config/controls.json', ['players', 1, 'thrust'])?.field, 'players[1].thrust');
  assert.equal(at('config/game.json', ['variety', 'centralBodyTypes', 3, 'glow'])?.field, 'variety.centralBodyTypes[3].glow');
  assert.equal(at('config/sound.json', ['events', 'ability.projectile.bolt'])?.doc, FILE_DOCS['config/sound.json'].fields['events.*']);
  assert.equal(at('config/game.json', ['render', 'quality', 'low', 'bloom'])?.doc, FILE_DOCS['config/game.json'].fields['render.quality.low.bloom']);
  // A value deeper than any description shows the nearest one above it.
  assert.equal(at('config/game.json', ['variety', 'centralBodyTypes', 0, 'palettes', 1, 2])?.field, 'variety.centralBodyTypes[0].palettes');
  assert.equal(at('config/sound.json', ['sounds', 'blaster', 'freq'])?.field, 'sounds');
  // A key that isn't a setting, among ones that are, says so.
  assert.match(at('config/game.json', ['physics', 'gravity'])!.doc, /ignores it/);
  assert.match(at('config/net.json', ['nonsense'])!.doc, /ignores it/);
  // The whole file.
  assert.deepEqual(at('config/net.json', []), { field: 'config/net.json', doc: FILE_DOCS['config/net.json'].about });
});

test('review fixes: optional fields are real, and typos inside lists or fixed sections are flagged', () => {
  const at = (file: string, path: JsonPath) => fieldHelp(file, path, null)!;
  assert.doesNotMatch(at('config/game.json', ['variety', 'centralBodyTypes', 0, 'glow']).doc, /ignores it/);
  assert.match(at('config/game.json', ['centralBody', 'clouds']).doc, /ignores it/, 'looks belong to the central body types');
  assert.deepEqual(at('config/controls.json', ['players', 0, 'thurst']), { field: 'players[0].thurst', doc: 'Not a setting the game knows: it ignores it.' });
  assert.match(at('config/game.json', ['variety', 'centralBodyTypes', 2, 'nonsense']).doc, /ignores it/);
  assert.match(at('config/game.json', ['render', 'quality', 'medium', 'bloom']).doc, /ignores it/);
  assert.equal(at('config/game.json', ['render', 'quality', 'medium', 'bloom']).field, 'render.quality.medium');
});

test('review fixes: descriptions say what the code does at the edges', () => {
  const game = FILE_DOCS['config/game.json'].fields, sound = FILE_DOCS['config/sound.json'].fields;
  assert.match(game['centralBody.slingshot.radiusMultiplier'], /1 or less = off/); // sim.ts slingshotMultiplier
  assert.match(game['physics.gravitySoftening'], /√/);
  assert.match(game['ai.lookAheadTime'], /central body/); // asteroids use ASTEROID_LOOK_AHEAD
  assert.match(game['variety.nebulaPalettes'], /up to 3.*0 = 3 neighbours/); // theme.ts: nPal 0 -> null, and SkyView then starts anywhere in the list
  assert.match(sound.events, /lightWall/);
  assert.match(sound.events, /beam event/);
  assert.match(FILE_DOCS['config/net.json'].fields.roomCodeAlphabet, /capital letters and digits/);
  assert.match(FILE_DOCS['config/controls.json'].fields.pause, /Between duels/);
});

/** Every path in a JSON value, written the way the descriptions name them ('players[].thrust'), up to `stop`. */
function fieldPaths(value: Json, stop: (path: string) => boolean, prefix = ''): string[] {
  const out: string[] = [];
  const walk = (v: Json, p: string) => {
    if (p) out.push(p);
    if (p && stop(p)) return;
    if (Array.isArray(v)) v.forEach((x) => walk(x, `${p}[]`));
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, p ? `${p}.${k}` : k);
  };
  walk(value, prefix);
  return [...new Set(out)];
}

test('every field of every config file is described, and every description names a real field', async () => {
  for (const [file, docs] of Object.entries(FILE_DOCS)) {
    const value = await readJson(file);
    const described = Object.keys(docs.fields);
    // A description ending in '*' covers any key there, and the sound recipes are described as a whole.
    const free = described.filter((p) => p.endsWith('.*')).map((p) => p.slice(0, -2));
    const stop = (p: string) => free.includes(p) || (file === 'config/sound.json' && p === 'sounds');
    const fields = fieldPaths(value, stop).filter((p) => !p.endsWith('[]'));
    /** Does description `d` cover field `p`? ('render.quality.*.bloom' covers 'render.quality.low.bloom'.) */
    const covers = (d: string, p: string) => {
      const a = patternSegments(d), b = patternSegments(p);
      return a.length === b.length && a.every((seg, i) => seg === b[i] || seg === '*');
    };
    assert.deepEqual(fields.filter((p) => !described.some((d) => covers(d, p))), [], `${file}: fields with no description`);
    const stale = described.filter((d) => !d.endsWith('.*') && !fields.some((p) => covers(d, p)));
    assert.deepEqual(stale, [], `${file}: descriptions of fields the file doesn't have`);
  }
});

test('every ship\'s stat card has words for every setting (no [object Object])', () => {
  for (const s of ships) for (const ab of [s.primary, s.secondary]) {
    if (!ab) continue;
    for (const [label, v] of cardRows(ab)) assert.ok(v === null || typeof v !== 'object', `${s.id} ${ab.type} "${label}" shows an object`);
  }
  const ab = ships.map((s) => s.primary).find((a) => a?.type === 'projectile' && a.returns) as Extract<Ability, { type: 'projectile' }>;
  const glows = ships.filter((s) => [s.primary, s.secondary].some((one) => one && cardRows(one).some(([label]) => label.startsWith('Glow')))).map((s) => s.id);
  assert.deepEqual(glows, ['veiled_crescent'], 'no card claims a glow that does nothing');
  const lance = ships.find((s) => s.id === 'veiled_crescent')!.primary;
  const glowRows = (glowRadius: number) => cardRows({ ...lance, glowRadius } as Ability).filter(([label]) => label.startsWith('Glow')).length;
  assert.deepEqual([glowRows(26), glowRows(0)], [2, 0]);
  const value = (one: Ability, name: string) => cardRows(one).find(([label]) => label === name)?.[1];
  assert.deepEqual([[90, -90], [90, -90, 0]].map((sides) => value({ ...ab, sides } as Ability, 'Fires')), ['broadsides', 'left, right, ahead']);
  const letGo = (patch: object) => cardRows({ ...ab, ...patch }).some(([label]) => label === 'Flies until');
  const zone = { radius: 1, damagePerSecond: 1, duration: 1 }, holdCharge = { maxTime: 1, maxMultiplier: 2 };
  assert.deepEqual([{ burstOnRelease: true, zone }, { burstOnRelease: false, zone }, { burstOnRelease: true }, { burstOnRelease: true, zone, holdCharge }].map(letGo), [true, false, false, false], 'only a shot that letting go ends');
  assert.ok(cardRows({ ...ab, returns: { after: 1 } }).some(([, v]) => v === 'refunds 0'), 'a disc without a refund');
});

test('the stat card says how wide a cloud, a blast, a storm and a gravity well are from side to side, not from the middle', () => {
  const widths = (id: string, slot: 'primary' | 'secondary', field: 'flak' | 'explode' | 'zone' | 'well') => {
    const ab = ability(byId(id), slot, 'projectile');
    const said = cardRows(ab).map(([, v]) => /(\d+) wide/.exec(String(v))?.[1]).find(Boolean);
    return [Number(said), 2 * ab[field]!.radius];
  };
  for (const [said, across] of [widths('bastion_carrier', 'primary', 'flak'), widths('nova_ascendant', 'secondary', 'explode'), widths('psion_arbiter', 'secondary', 'zone'), widths('singularity_frigate', 'secondary', 'well')]) assert.equal(said, across);
});

test('docs/config-reference.md is up to date (mise run docs)', async () => {
  assert.equal(await readFile(new URL('../docs/config-reference.md', import.meta.url), 'utf8'), configReference());
});

test('every ship says what it is like on its stat card', () => {
  assert.deepEqual(ships.filter((s) => !s.description?.trim()).map((s) => s.id), []);
});

test('an ability\'s energy cost is written short for the HUD', () => {
  const all = ships.flatMap((s) => [s.primary, s.secondary]).filter((ab) => ab !== undefined);
  const price = (name: string, patch = {}) => energyPrice({ ...all.find((ab) => ab.name === name)!, ...patch } as Ability);
  assert.equal(price('Launch Strike Fighters', { energyCost: 14 }), '14');
  assert.equal(price('Launch Strike Fighters', { energyCost: 0 }), '', 'free');
  assert.equal(price('Tractor Beam', { drainPerSecond: 6 }), '6/s', 'held');
  assert.equal(price('Tractor Beam', { drainPerSecond: 0 }), '', 'held for free');
  assert.equal(price('Plasma Cannon', { energyCost: 2 }), '2+', 'holding the key charges it');
  for (const holdCharge of [{ maxTime: 1, maxMultiplier: 3 }, { maxTime: 0, drainPerSecond: 6, maxMultiplier: 3 }]) {
    assert.equal(price('Plasma Cannon', { energyCost: 2, holdCharge }), '2', 'charging takes nothing more');
  }
  assert.equal(price('Plasma Cannon', { energyCost: 0.1 + 0.2 }), '0.3+');
  assert.equal(price('Tractor Beam', { drainPerSecond: 0.1 + 0.2 }), '0.3/s');
  const lance = all.find((ab) => ab.type === 'beam' && ab.scalesWithEnergy)!;
  assert.equal(energyPrice(lance), `${lance.energyCost}+`, 'takes the whole battery');
});

test("a ship's card shows a crew cost only for drones that take crew off the ship", () => {
  const drones = (id: string) => cardRows(ability(byId(id), 'secondary', 'summon'));
  const cost = (id: string) => drones(id).find(([label]) => label === 'Crew cost each')?.[1];
  assert.equal(cost('bastion_carrier'), 2);
  assert.equal(cost('ravager_hulk'), 3);
  assert.equal(cost('hive_kraken'), undefined);
  // What it takes to destroy one is not to be mistaken for that.
  assert.deepEqual(drones('hive_kraken').filter(([label]) => /crew/i.test(label)), []);
  assert.equal(drones('hive_kraken').find(([label]) => label === 'Drone health')?.[1], 1);
});

test('a card shows the damage of a drone only if it does any', () => {
  const damages = (id: string) => [byId(id).primary, byId(id).secondary].some((ab) => ab?.type === 'summon' && cardRows(ab).some(([label]) => label === 'Damage'));
  assert.deepEqual(['bastion_carrier', 'mire_leech', 'ravager_hulk', 'shard_lattice', 'red_marlin'].map(damages), [true, false, false, false, false]);
});

test('a card shows the damage of a shot that explodes as its blast, not the damage it never does', () => {
  const shell = ships.find((s) => s.id === 'chrome_raider')!.primary!, bolt = ships.find((s) => s.id === 'talon_interceptor')!.primary!;
  const labels = (ab: Ability) => cardRows(ab).map(([label]) => label);
  assert.ok(!labels({ ...shell, damage: 10 } as Ability).includes('Damage'));
  assert.ok(labels({ ...shell, damage: 10, triggerRadius: 40 } as Ability).includes('Damage'), 'a mine does it');
  assert.ok(labels(shell).includes('Blast'));
  assert.ok(labels(bolt).includes('Damage'));
});

test('a card says how near an enemy sets off a bomb, as it does in a fight', () => {
  const nova = ability(ships.find((s) => s.id === 'nova_ascendant')!, 'secondary', 'projectile'), explode = nova.explode!;
  const trigger = (patch: object) => cardRows({ ...nova, ...patch }).find(([label]) => label === 'Goes off within')?.[1];
  assert.equal(trigger({}), `${explode.proximity} of an enemy`);
  assert.equal(trigger({ explode: { ...explode, radius: 100 } }), '100 of an enemy', 'no further than its blast');
  assert.equal(trigger({ fuse: true }), undefined, 'not with a timer');
});

test('the stat card says which way guns at both ends fire, and that they swivel', () => {
  const rows = (id: string) => cardRows(ships.find((s) => s.id === id)!.primary!);
  const said = (id: string, label: string) => rows(id).find(([l]) => l === label)?.[1];
  assert.equal(said('torch_corvette', 'Fires'), 'ahead, backwards');
  assert.equal(said('torch_corvette', 'Swivels'), '20° a round');
  assert.equal(said('variable_kestrel', 'Swivels'), undefined, 'a burst straight ahead');
});
