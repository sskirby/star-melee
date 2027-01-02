import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fieldHelp, configReference } from '../../../src/config/config-docs.ts';
import { abilityField, cardRows, energyPrice, ABILITY_TYPES } from '../../../src/config/abilities/index.ts';
import { SHIP_FIELDS, SHIP_SUBFIELDS } from '../../../src/config/ship-fields.ts';
import { FILE_DOCS, patternSegments, type JsonPath } from '../../../src/config/config-fields/index.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { ability, readJson, shipById } from '../../support/helpers.ts';
import type { Ability, Json } from '../../../src/config/types.ts';
import { assertSays } from '../../support/says.ts';

const { ships } = loadConfig(readJson),
  byId = (id: string) => shipById(ships, id);
const index = readJson('config/ships/index.json');
const raw: Record<string, Json> = Object.fromEntries(
  index.ships.map((id: string) => [id, readJson(`config/ships/${id}.json`)]),
);

test('every field the ships use is described', () => {
  const missing: string[] = [];
  for (const [id, ship] of Object.entries(raw)) {
    for (const [k, v] of Object.entries(ship as Record<string, Json>)) {
      if (!Object.hasOwn(SHIP_FIELDS, k)) missing.push(`${id}: ${k}`);
      else if (k === 'primary' || k === 'secondary') {
        for (const f of Object.keys(v))
          if (f !== 'type' && !abilityField(v.type, f)) missing.push(`${id}: ${k}.${f} (${v.type})`);
      } else if (v && typeof v === 'object') {
        for (const f of Object.keys(v)) if (!SHIP_SUBFIELDS[`${k}.${f}`]) missing.push(`${id}: ${k}.${f}`);
      }
    }
  }
  assert.deepEqual(missing, []);
});

const marlin = raw.red_marlin;
/** What the editor says of a setting in the Red Marlin's file. */
const ofMarlin = (...path: JsonPath) => fieldHelp('config/ships/red_marlin.json', path, marlin)!;

test("the config editor explains a ship's fields, also those inside its sections", () => {
  assert.ok(ofMarlin('turnRate').doc.includes('degrees per second'), ofMarlin('turnRate').doc);
  assert.ok(
    ofMarlin('energy', 'regenPerSecond').doc.includes('regained per second'),
    ofMarlin('energy', 'regenPerSecond').doc,
  );
});

test("the config editor explains an ability's field as the ability describes it", () => {
  assert.deepEqual(ofMarlin('primary', 'damage'), {
    field: 'primary.damage',
    doc: abilityField(marlin.primary.type, 'damage')!.doc,
  });
});

test("the config editor says what an ability's type does, and which types there are", () => {
  const { doc } = ofMarlin('primary', 'type');
  assert.ok(doc.startsWith(`${marlin.primary.type}: `) && doc.includes(`One of ${ABILITY_TYPES.join(', ')}`), doc);
});

test('a key of a ship or of its ability that is no setting is said to be ignored', () => {
  for (const { doc } of [ofMarlin('primary', 'nonsense'), ofMarlin('nonsense')])
    assert.ok(doc.includes('ignores it'), doc);
});

test('the config editor explains a ship file as a whole', () => {
  assert.ok(ofMarlin().doc.includes('One ship'), ofMarlin().doc);
});

/** What the editor says of a setting in one of the other files. */
const at = (file: string, path: JsonPath) => fieldHelp(file, path, null)!;

test('the config editor explains the fields of the other files too', () => {
  assert.deepEqual(at('config/teams.json', ['defaultBudget']), {
    field: 'defaultBudget',
    doc: FILE_DOCS['config/teams.json'].fields.defaultBudget,
  });
  assert.ok(
    at('config/game.json', ['centralBody', 'slingshot', 'radiusMultiplier']).doc.includes('central-body radii'),
  );
  assert.ok(at('config/game.json', ['physics', 'gravitySoftening']).doc.includes('Softens gravity'));
});

test("a setting in an item of a list is named by the item's place", () => {
  assert.deepEqual(at('config/controls.json', ['players', 1, 'thrust']).field, 'players[1].thrust');
  assert.equal(
    at('config/game.json', ['variety', 'centralBodyTypes', 3, 'glow']).field,
    'variety.centralBodyTypes[3].glow',
  );
});

test('a key of a free-form object is explained by the description of any key there', () => {
  assert.equal(
    at('config/sound.json', ['events', 'ability.projectile.bolt']).doc,
    FILE_DOCS['config/sound.json'].fields['events.*'],
  );
  assert.equal(
    at('config/game.json', ['render', 'quality', 'low', 'bloom']).doc,
    FILE_DOCS['config/game.json'].fields['render.quality.low.bloom'],
  );
});

test('a value deeper than any description shows the nearest one above it', () => {
  assert.equal(
    at('config/game.json', ['variety', 'centralBodyTypes', 0, 'palettes', 1, 2]).field,
    'variety.centralBodyTypes[0].palettes',
  );
  assert.equal(at('config/sound.json', ['sounds', 'blaster', 'freq']).field, 'sounds');
});

test("a key that isn't a setting, among ones that are, says so", () => {
  assert.ok(at('config/game.json', ['physics', 'gravity']).doc.includes('ignores it'));
  assert.ok(at('config/net.json', ['nonsense']).doc.includes('ignores it'));
});

test('the config editor explains another file as a whole', () => {
  assert.deepEqual(at('config/net.json', []), { field: 'config/net.json', doc: FILE_DOCS['config/net.json'].about });
});

test('an optional field that the file leaves out is still a setting', () => {
  assert.ok(!at('config/game.json', ['variety', 'centralBodyTypes', 0, 'glow']).doc.includes('ignores it'));
});

test('looks on centralBody are ignored, as they belong to the central body types', () => {
  assert.ok(at('config/game.json', ['centralBody', 'clouds']).doc.includes('ignores it'));
});

test('a misspelt key in an item of a list is flagged', () => {
  assert.deepEqual(at('config/controls.json', ['players', 0, 'thurst']), {
    field: 'players[0].thurst',
    doc: 'Not a setting the game knows: it ignores it.',
  });
  assert.ok(at('config/game.json', ['variety', 'centralBodyTypes', 2, 'nonsense']).doc.includes('ignores it'));
});

test('a key in a fixed section that has no such setting is flagged', () => {
  const { field, doc } = at('config/game.json', ['render', 'quality', 'medium', 'bloom']);
  assert.ok(doc.includes('ignores it'), doc);
  assert.equal(field, 'render.quality.medium');
});

for (const [file, path, says] of [
  ['config/gauntlet.json', ['missions', 0, 'tasks', 'convoy', 'hp', 'one'], 'attackers'],
  ['config/gauntlet.json', ['missions', 2, 'tasks', 'ward', 'hp'], 'A ship to protect'],
  ['config/gauntlet.json', ['missions', 0, 'tasks', 'towJob', 'wrecks'], 'wrecks fall'],
  ['config/missions.json', ['list', 2, 'tasks', 'holdOut', 'exit'], 'gate opens'],
  ['config/gauntlet.json', ['missions', 0, 'tasks', 'convoy', 'nonsense'], 'ignores it'],
  [
    'config/campaign.json',
    ['places', 0, 'options', 0, 'guards', 'mission', 'tasks', 'convoy', 'transports'],
    'How many',
  ],
] as const)
  test(`the editor explains ${path.join('.')} of ${file}: ${says}`, () => assertSays(at(file, [...path]).doc, says));

test('a number of a task in the gauntlet is explained under its own path', () => {
  assert.equal(
    at('config/gauntlet.json', ['missions', 1, 'tasks', 'tugOfWar', 'wrecks']).field,
    'missions[1].tasks.tugOfWar.wrecks',
  );
});

// What the code does at the edges, and the descriptions have to say.
for (const [file, field, ...words] of [
  ['config/game.json', 'centralBody.slingshot.radiusMultiplier', '1 or less = off'], // world.ts slingshotMultiplier
  ['config/game.json', 'physics.gravitySoftening', '√'],
  ['config/game.json', 'ai.lookAheadTime', 'central body'], // asteroids use ASTEROID_LOOK_AHEAD
  ['config/game.json', 'variety.nebulaPalettes', 'up to 3', '0 = 3 neighbours'], // theme.ts: nPal 0 -> null, and SkyView then starts anywhere in the list
  ['config/sound.json', 'events', 'lightWall'],
  ['config/sound.json', 'events', 'beam event'],
  ['config/net.json', 'roomCodeAlphabet', 'capital letters and digits'],
  ['config/controls.json', 'pause', 'Between two fights'],
] as const) {
  test(`the description of ${field} in ${file} says "${words.join('", then "')}"`, () => {
    assertSays(FILE_DOCS[file].fields[field], ...words);
  });
}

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

/** Does description `d` cover field `p`? ('render.quality.*.bloom' covers 'render.quality.low.bloom'.) */
function covers(d: string, p: string): boolean {
  const a = patternSegments(d),
    b = patternSegments(p);
  return a.length === b.length && a.every((seg, i) => seg === b[i] || seg === '*');
}

/** Settings that a fight of the campaign may have, though none as shipped does. */
const LEFT_OUT = [
  'quests.list[].steps[].fight.guards.setting.shower',
  'quests.list[].steps[].fight.guards.setting.storm',
  'places[].options[].guards.setting.storm',
];

test('every field of every config file is described, and every description names a real field', () => {
  for (const [file, docs] of Object.entries(FILE_DOCS)) {
    const value = readJson(file);
    const described = Object.keys(docs.fields);
    // A description ending in '*' covers any key there, and the sound recipes are described as a whole.
    const free = described.filter((p) => p.endsWith('.*')).map((p) => p.slice(0, -2));
    const stop = (p: string) => free.includes(p) || (file === 'config/sound.json' && p === 'sounds');
    const fields = fieldPaths(value, stop).filter((p) => !p.endsWith('[]'));
    assert.deepEqual(
      fields.filter((p) => !described.some((d) => covers(d, p))),
      [],
      `${file}: fields with no description`,
    );
    const stale = described.filter((d) => !d.endsWith('.*') && !fields.some((p) => covers(d, p)));
    assert.deepEqual(
      stale.filter((d) => !LEFT_OUT.includes(d)),
      [],
      `${file}: descriptions of fields the file doesn't have`,
    );
  }
});

/** A shot that comes back, from whichever ship has one. */
const disc = ships.map((s) => s.primary).find((a) => a?.type === 'projectile' && a.returns) as Extract<
  Ability,
  { type: 'projectile' }
>;
const rowOf = (one: Ability, name: string) => cardRows(one).find(([label]) => label === name)?.[1];
const glowRows = (one: Ability) => cardRows(one).filter(([label]) => label.startsWith('Glow')).length;

test("every ship's stat card has words for every setting (no [object Object])", () => {
  for (const s of ships)
    for (const ab of [s.primary, s.secondary]) {
      if (!ab) continue;
      for (const [label, v] of cardRows(ab))
        assert.ok(v === null || typeof v !== 'object', `${s.id} ${ab.type} "${label}" shows an object`);
    }
});

test('no card claims a glow that does nothing', () => {
  const glows = ships.filter((s) => [s.primary, s.secondary].some((one) => one && glowRows(one))).map((s) => s.id);
  assert.deepEqual(glows, ['veiled_crescent']);
  const lance = byId('veiled_crescent').primary;
  assert.deepEqual(
    [26, 0].map((glowRadius) => glowRows({ ...lance, glowRadius } as Ability)),
    [2, 0],
  );
});

test('a card says which ways a gun fires to its sides', () => {
  assert.deepEqual(
    [
      [90, -90],
      [90, -90, 0],
    ].map((sides) => rowOf({ ...disc, sides } as Ability, 'Fires')),
    ['broadsides', 'left, right, ahead'],
  );
});

test('a card says how long a shot flies only if letting go is what ends it', () => {
  const letGo = (patch: object) => cardRows({ ...disc, ...patch }).some(([label]) => label === 'Flies until');
  const zone = { radius: 1, damagePerSecond: 1, duration: 1 },
    holdCharge = { maxTime: 1, maxMultiplier: 2 };
  assert.deepEqual(
    [
      { burstOnRelease: true, zone },
      { burstOnRelease: false, zone },
      { burstOnRelease: true },
      { burstOnRelease: true, zone, holdCharge },
    ].map(letGo),
    [true, false, false, false],
  );
});

test('a card says that a disc without a refund refunds 0', () => {
  assert.ok(cardRows({ ...disc, returns: { after: 1 } }).some(([, v]) => v === 'refunds 0'));
});

/** The width that the stat card of a ship gives for this part of a shot, and twice its radius. */
function widths(id: string, slot: 'primary' | 'secondary', field: 'flak' | 'explode' | 'zone' | 'well') {
  const ab = ability(byId(id), slot, 'projectile');
  const said = cardRows(ab)
    .map(([, v]) => /(\d+) wide/.exec(String(v))?.[1])
    .find(Boolean);
  return [Number(said), 2 * ab[field]!.radius];
}

test('the stat card says how wide a cloud, a blast, a storm and a gravity well are from side to side, not from the middle', () => {
  for (const [said, across] of [
    widths('bastion_carrier', 'primary', 'flak'),
    widths('nova_ascendant', 'secondary', 'explode'),
    widths('storm_herald', 'secondary', 'zone'),
    widths('singularity_frigate', 'secondary', 'well'),
  ])
    assert.equal(said, across);
});

test('docs/config-reference.md is up to date (mise run docs)', async () => {
  assert.equal(
    await readFile(new URL('../../../docs/config-reference.md', import.meta.url), 'utf8'),
    configReference(),
  );
});

test('every ship says what it is like on its stat card', () => {
  assert.deepEqual(
    ships.filter((s) => !s.description?.trim()).map((s) => s.id),
    [],
  );
});

const abilities = ships.flatMap((s) => [s.primary, s.secondary]).filter((ab) => ab !== undefined);
/** What the HUD says of the shipped ability of this name, with these settings changed. */
const price = (name: string, patch = {}) =>
  energyPrice({ ...abilities.find((ab) => ab.name === name)!, ...patch } as Ability);
for (const [what, name, patch, written] of [
  ['as it is', 'Launch Strike Fighters', { energyCost: 14 }, '14'],
  ['as nothing when it is free', 'Launch Strike Fighters', { energyCost: 0 }, ''],
  ['by the second when held', 'Tractor Beam', { drainPerSecond: 6 }, '6/s'],
  ['as nothing when held for free', 'Tractor Beam', { drainPerSecond: 0 }, ''],
  ['with a plus when holding the key charges it', 'Plasma Cannon', { energyCost: 2 }, '2+'],
  [
    'without a plus when a charge takes no more for the time held',
    'Plasma Cannon',
    { energyCost: 2, holdCharge: { maxTime: 1, maxMultiplier: 3 } },
    '2',
  ],
  [
    'without a plus when there is no time to charge',
    'Plasma Cannon',
    { energyCost: 2, holdCharge: { maxTime: 0, drainPerSecond: 6, maxMultiplier: 3 } },
    '2',
  ],
  ['without the tail of a sum that floating point leaves', 'Plasma Cannon', { energyCost: 0.1 + 0.2 }, '0.3+'],
  ['without that tail by the second too', 'Tractor Beam', { drainPerSecond: 0.1 + 0.2 }, '0.3/s'],
] as const) {
  test(`an ability's energy cost is written for the HUD ${what}`, () => assert.equal(price(name, patch), written));
}

test('the HUD gives a beam that takes the whole battery its cost with a plus', () => {
  const lance = abilities.find((ab) => ab.type === 'beam' && ab.scalesWithEnergy)!;
  assert.equal(energyPrice(lance), `${lance.energyCost}+`);
});

test("a ship's card shows a crew cost only for drones that take crew off the ship", () => {
  const drones = (id: string) => cardRows(ability(byId(id), 'secondary', 'summon'));
  const cost = (id: string) => drones(id).find(([label]) => label === 'Crew cost each')?.[1];
  assert.equal(cost('bastion_carrier'), 2);
  assert.equal(cost('ravager_hulk'), 3);
  assert.equal(cost('hive_kraken'), undefined);
  // What it takes to destroy one is not to be mistaken for that.
  assert.deepEqual(
    drones('hive_kraken').filter(([label]) => /crew/i.test(label)),
    [],
  );
  assert.equal(drones('hive_kraken').find(([label]) => label === 'Drone health')?.[1], 1);
});

test('a card shows the damage of a drone only if it does any', () => {
  const damages = (id: string) =>
    [byId(id).primary, byId(id).secondary].some(
      (ab) => ab?.type === 'summon' && cardRows(ab).some(([label]) => label === 'Damage'),
    );
  assert.deepEqual(['bastion_carrier', 'mire_leech', 'ravager_hulk', 'shard_lattice', 'red_marlin'].map(damages), [
    true,
    false,
    false,
    false,
    false,
  ]);
});

for (const [what, id, slot, label, value] of [
  ['the drones it sends in the plural', 'ravager_hulk', 'secondary', 'Sends', 'boarders'],
  ['what corrosion adds, and over how long', 'hex_bloom', 'primary', 'Then corrodes', '2 dmg over 2s'],
  [
    'what a gamble may come out as',
    'golden_longshot',
    'secondary',
    'Might',
    'swap places, make their shots vanish, send an asteroid, refill energy, spin them round, jump away',
  ],
  ['the shards a shot bursts into', 'shard_lattice', 'primary', 'Bursts into', '8 shards, 1 dmg each'],
] as const) {
  test(`a card says ${what}`, () => assert.equal(cardRows(byId(id)[slot]!).find(([l]) => l === label)?.[1], value));
}

test("a tweaked ship's card writes corrosion without a tail of decimals, and one shard as one", () => {
  const bolt = byId('hex_bloom').primary!,
    said = (patch: object) => cardRows({ ...bolt, ...patch } as Ability).map(([, v]) => v);
  assert.ok(said({ corrode: { damage: 0.1, ticks: 3, interval: 0.5 } }).includes('0.3 dmg over 1.5s'));
  assert.ok(said({ burst: { count: 1, damage: 2, speed: 100, lifetime: 1 } }).includes('1 shard, 2 dmg each'));
});

test('a card shows the damage of a shot that explodes as its blast, not the damage it never does', () => {
  const shell = byId('chrome_raider').primary!,
    bolt = byId('talon_interceptor').primary!;
  const labels = (ab: Ability) => cardRows(ab).map(([label]) => label);
  assert.ok(!labels({ ...shell, damage: 10 } as Ability).includes('Damage'));
  assert.ok(labels({ ...shell, damage: 10, triggerRadius: 40 } as Ability).includes('Damage'), 'a mine does it');
  assert.ok(labels(shell).includes('Blast'));
  assert.ok(labels(bolt).includes('Damage'));
});

test('a card says how near an enemy sets off a bomb, as it does in a fight', () => {
  const nova = ability(byId('nova_ascendant'), 'secondary', 'projectile'),
    explode = nova.explode!;
  const trigger = (patch: object) =>
    cardRows({ ...nova, ...patch }).find(([label]) => label === 'Goes off within')?.[1];
  assert.equal(trigger({}), `${explode.proximity} of an enemy`);
  assert.equal(trigger({ explode: { ...explode, radius: 100 } }), '100 of an enemy', 'no further than its blast');
  assert.equal(trigger({ fuse: true }), undefined, 'not with a timer');
});

test('the stat card says which way guns at both ends fire, and that they swivel', () => {
  const rows = (id: string) => cardRows(byId(id).primary!);
  const said = (id: string, label: string) => rows(id).find(([l]) => l === label)?.[1];
  assert.equal(said('torch_corvette', 'Fires'), 'ahead, backwards');
  assert.equal(said('torch_corvette', 'Swivels'), '20° a round');
  assert.equal(said('variable_kestrel', 'Swivels'), undefined, 'a burst straight ahead');
});

for (const [destination, words] of [
  ['behindEnemy', 'behind the enemy'],
  ['random', 'somewhere far off'],
] as const) {
  test(`a card says in words that a teleport lands ${words}`, () => {
    const teleport = ability(byId('fold_navigator'), 'secondary', 'teleport');
    assert.equal(rowOf({ ...teleport, destination }, 'Lands'), words);
  });
}

for (const [velocity, words] of [
  ['keep', 'drifts on'],
  ['rotate', 'turns with the ship'],
  ['reverse', 'reversed'],
  ['stop', 'stops dead'],
] as const) {
  test(`a card says in words that a maneuver's course ${words === 'reversed' ? 'is reversed' : words}`, () => {
    const turn = ability(byId('starwing_brawler'), 'secondary', 'maneuver');
    assert.equal(rowOf({ ...turn, velocity }, 'Course'), words);
  });
}

for (const fight of [
  ['places', 0, 'options', 0],
  ['quests', 'list', 0, 'steps', 0, 'fight'],
])
  for (const field of ['shower', 'storm'])
    test(`a ${field} of the campaign is a setting of its guards in ${fight[0]}`, () => {
      const { doc } = at('config/campaign.json', [...fight, 'guards', 'setting', field]);
      assert.ok(!doc.includes('ignores it'), doc);
    });
