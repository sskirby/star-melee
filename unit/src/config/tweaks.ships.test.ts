// The migrations of saved tweaks to the ship list and the ship files.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MIGRATIONS, CONFIG_VERSION, migrateTweaks } from '../../../src/config/migrations.ts';
import type { Json, Slot } from '../../../src/config/types.ts';
import { ability, shipById } from '../../support/helpers.ts';
import { CAMPAIGN, SHIP_LIST, LISTED, loadTweaked, migrateCampaign, removed } from './tweaks.set-up.ts';
import { assertSays } from '../../support/says.ts';

// The game's ships at version 9, whatever it has had since.
const shipsThen = [
  'iron_swarm',
  'chrome_raider',
  'grid_lightjet',
  'mire_leech',
  'veiled_crescent',
  'kharr_raptor',
  'variable_kestrel',
  'concord_explorer',
  'starwing_brawler',
  'psion_arbiter',
  'formic_breaker',
  'talon_interceptor',
  'teardrop_probe',
  'shard_lattice',
  'paradox_box',
  'golden_improbability',
  'red_marlin',
  'torch_corvette',
  'fold_navigator',
  'singularity_frigate',
  'ravager_hulk',
  'scrap_krusha',
  'dawnstar_battleship',
  'dominion_wedge',
  'umbral_weaver',
  'wraithsong_corsair',
  'bastion_carrier',
  'tomb_scythe',
  'hex_bloom',
  'polite_disagreement',
  'stasis_warden',
  'ragnarok_ark',
  'nova_ascendant',
  'basilica_dreadnought',
  'hive_kraken',
  'zealot_lantern',
];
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
    [...shipsThen, 'mine'],
    { [SHIP_LIST]: { ships: { added: ['mine'] } } },
  ],
  [
    'without the first ship becomes that ship removed',
    shipsThen.slice(1),
    { [SHIP_LIST]: { ships: { removed: [shipsThen[0]] } } },
  ],
  ['that is as shipped is dropped', shipsThen, {}],
  [
    'that was turned round becomes its order',
    shipsThen.toReversed(),
    { [SHIP_LIST]: { ships: { order: shipsThen.toReversed() } } },
  ],
  [
    'of one ship becomes all the others removed',
    ['talon_interceptor'],
    { [SHIP_LIST]: { ships: { removed: shipsThen.filter((id) => id !== 'talon_interceptor') } } },
  ],
  [
    'from before a wave of new ships does not take them out',
    [...shipsThen.filter((id) => !wave.includes(id)), 'mine'],
    { [SHIP_LIST]: { ships: { added: ['mine'] } } },
  ],
  ['that was removed stays removed', null, { [SHIP_LIST]: { ships: null } }],
] as const) {
  test(`migration 9: a saved ship list ${what}`, () => {
    assert.deepEqual(migrateTweaks({ [SHIP_LIST]: { ships: list as Json } }, 8).files, files);
  });
}

test('migration 3: ability cooldowns are dropped with a warning, the rest of the ability is kept', () => {
  const r = migrateTweaks(
    { 'config/ships/red_marlin.json': { primary: { cooldown: 0.5, damage: 3 }, secondary: { cooldown: 1 } } },
    2,
  );
  assert.equal(r.version, CONFIG_VERSION);
  assert.deepEqual(r.files, { 'config/ships/red_marlin.json': { primary: { damage: 3 } } });
  assert.equal(r.warnings.length, 2);
  assertSays(r.warnings[0], 'primary.cooldown in config/ships/red_marlin.json: ', 'energy');
});

/**
 * The settings of a ship's ability once a tweak of it saved at version `from` has been brought up to date, with
 * nothing warned of or wrong.
 */
function movedAbility(id: string, slot: Slot, tweak: Record<string, Json>, from: number) {
  const { files, warnings } = migrateTweaks({ [`config/ships/${id}.json`]: { [slot]: tweak } }, from);
  const { config, problems } = loadTweaked(files);
  assert.deepEqual([warnings, problems], [[], []]);
  return shipById(config.ships, id)[slot] as unknown as Record<string, Json>;
}

test('migration 12: a gun of another type that a player gave the Concord Explorer stays as it was', () => {
  const gunWith = (primary: Record<string, Json>) => movedAbility('concord_explorer', 'primary', primary, 11);
  const gun = gunWith({
    type: 'projectile',
    speed: 500,
    lifetime: 1,
    radius: 3,
    width: null,
    duration: null,
    look: null,
  });
  assert.deepEqual(
    [gun.energyCost, gun.damage, gun.speed, 'trackArc' in gun, 'drainPerSecond' in gun],
    [4, 2, 500, false, false],
  );
  const tractor = gunWith({ type: 'channel', pullForce: 9000, damage: null, duration: null, look: 'tractor' });
  assert.deepEqual([tractor.pullForce, tractor.damagePerSecond, tractor.trackArc], [9000, 0, 0]);
  const blink = gunWith({ type: 'blink', damage: null, duration: null, range: null, width: null, look: null });
  assert.equal(blink.energyCost, 4);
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
  const tweaked = shipById(loadTweaked(files).config.ships, 'concord_explorer');
  assert.deepEqual([tweaked.primary!.type, (tweaked.primary as { range: number }).range], ['channel', 600]);
  assert.deepEqual(migrateTweaks({ [file]: { primary: { damage: 5 } } }, 11).files, {});
});

{
  const file = 'config/ships/mire_leech.json';
  const withMines = () =>
    migrateTweaks({ [file]: { crew: 30, secondary: { energyCost: 3, damage: 9, drift: { maxSpeed: 300 } } } }, 30);
  const special = (secondary: Record<string, Json>) => movedAbility('mire_leech', 'secondary', secondary, 30);

  test("migration 30: tweaks to the Mire Leech's mines are dropped, and what they share with its limpets is kept", () => {
    assert.deepEqual(withMines().files, { [file]: { crew: 30, secondary: { energyCost: 3 } } });
  });

  test('migration 30: the player is warned of each tweak of the mines that is dropped', () => {
    const { warnings } = withMines();
    assert.equal(warnings.length, 2);
    assertSays(warnings[0], 'secondary.limpet');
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
    const gone = removed([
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
    ]);
    assert.equal(special({ ...gone, type: 'shield' }).energyCost, 8);
  });
}

{
  const file = 'config/ships/variable_kestrel.json';
  /** The gunpod's lifetime, the second mode's multiplier of it and its cost, after these old tweaks, and what is wrong with them. */
  function kestrel(patch: Record<string, Json>) {
    const { files, warnings } = migrateTweaks({ [file]: patch }, 33);
    const { config, problems } = loadTweaked(files);
    assert.deepEqual(warnings, []);
    const ship = shipById(config.ships, 'variable_kestrel') as unknown as Record<string, Record<string, Json>>;
    const { primary, secondary } = ship;
    return {
      numbers: [primary.lifetime, secondary.lifetimeMultiplier, secondary.energyCost],
      problems: problems.map((p) => `${p.where} ${p.message}`),
    };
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

  /** The Kestrel with a lifetime for its gunpod, and a shield in place of its change of mode. */
  const shielded = () => {
    const gone = removed(['modes', 'thrustMultiplier', 'maxSpeedMultiplier', 'turnMultiplier', 'damageMultiplier']);
    return kestrel({ primary: { lifetime: 0.8 }, secondary: { ...gone, type: 'shield', duration: 1 } });
  };

  test('migration 34: a special of another type stays as it was', () => {
    assert.deepEqual(shielded().numbers, [0.8, undefined, 3]);
  });

  test('migration 34: with a special of another type, the campaign goes without the signature for the one it had', () => {
    const { problems } = shielded();
    assert.equal(problems.length, 1, problems.join());
    assert.match(problems[0], /variable_kestrel\.json: signature .*transform/);
  });

  test('migration 34: a special that was removed stays gone', () => {
    const none = { [file]: { primary: { lifetime: 0.8 }, secondary: null } };
    assert.deepEqual(migrateTweaks(none, 33).files, none);
  });
}

/** The sides that the Hulk's special fires to, once a tweak of it saved before migration 36 has been moved. */
function hulkSides(secondary: Record<string, Json>) {
  const { files, warnings } = migrateTweaks({ 'config/ships/ravager_hulk.json': { secondary } }, 35);
  assert.deepEqual(warnings, []);
  const hulk = shipById(loadTweaked(files).config.ships, 'ravager_hulk');
  return (hulk.secondary as unknown as Record<string, Json>).sides;
}

test('migration 36: a gun that a player gave the Hulk in place of its drones still fires ahead', () => {
  assert.equal(hulkSides({ type: 'projectile' }), undefined);
});

test('migration 36: a gun that a player gave the Hulk keeps the sides that they gave it', () => {
  assert.deepEqual(hulkSides({ type: 'projectile', sides: [180] }), [180]);
});

test("migration 36: the Hulk's drones still go out to both its sides", () => {
  assert.deepEqual(hulkSides({ count: 1 }), [90, -90]);
});

{
  const CARRIER = 'config/ships/bastion_carrier.json',
    OWN = 'config/ships/mine.json';
  /** Drones with fractions of a crew, on a ship of the game and one of the player's own, brought up to date. */
  const wholeCrews = () =>
    migrateTweaks(
      { [CARRIER]: { secondary: { droneCrew: 1.5, count: 3 } }, [OWN]: { primary: { droneCrew: 0.2 }, crew: 9 } },
      40,
    ).files;

  test('migration 41: drones with a fraction of a crew get a whole one, at least 1', () => {
    assert.deepEqual(wholeCrews(), {
      [CARRIER]: { secondary: { droneCrew: 2, count: 3 } },
      [OWN]: { primary: { droneCrew: 1 }, crew: 9 },
    });
  });

  test('migration 41: the game takes the whole crew of a drone, and no fraction', () => {
    const { config } = loadTweaked({ [CARRIER]: wholeCrews()[CARRIER] });
    assert.equal(ability(shipById(config.ships, 'bastion_carrier'), 'secondary', 'summon').droneCrew, 2);
    assert.throws(() => loadTweaked({ [CARRIER]: { secondary: { droneCrew: 1.5 } } }), /droneCrew/);
  });

  test('migration 41: a drone in a signature of the campaign gets a whole crew too', () => {
    const signatures = (droneCrew: number): Json => [
      {
        ship: 'bastion_carrier',
        name: 'More',
        description: 'More',
        change: { crew: 9.5, secondary: { type: 'summon', droneCrew } },
      },
      { ship: 'mire_leech' },
    ];
    assert.deepEqual(migrateCampaign({ signatures: signatures(2.5) }, 40, LISTED).files, {
      [CAMPAIGN]: { signatures: signatures(3) },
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
