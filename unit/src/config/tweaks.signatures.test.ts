// The migrations of saved tweaks to ships' signatures, which the campaign listed until migration 50.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tweakedReadJson } from '../../../src/config/tweaks.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { CONFIG_VERSION, SIGNATURES, migrateTweaks } from '../../../src/config/migrations.ts';
import { describeProblems } from '../../../src/config/schema.ts';
import type { Json, TweakFiles } from '../../../src/config/types.ts';
import { CAMPAIGN, fsRead, LISTED, migrateCampaign } from './tweaks.set-up.ts';
import { assertSays } from '../../support/says.ts';

/** The list of signatures that migration 35 makes of a tweaked one. */
const movedSignatures = (signatures: Json[]) =>
  (migrateCampaign({ signatures }, 34, LISTED).files[CAMPAIGN] as { signatures: Json[] }).signatures;

{
  const file = 'config/ships/ravager_hulk.json',
    signature = (change: Json) => ({
      ship: 'ravager_hulk',
      name: 'Jammed helm',
      description: 'A ship with boarders aboard turns and speeds up half as fast',
      change: { secondary: { type: 'summon', ...(change as object) } },
    });
  const other = {
    ship: 'iron_swarm',
    name: 'Mine',
    description: 'y',
    change: { secondary: { type: 'buff', kamikaze: 3 } },
  };
  const withHelm = () =>
    migrateTweaks(
      {
        [file]: { crew: 40, secondary: { helmMultiplier: 0.2 } },
        'config/campaign.json': { signatures: [signature({ helmMultiplier: 0.5 }), other] },
      },
      34,
      LISTED,
    );
  test("migration 35: the setting for a boarded ship's helm goes, with a warning", () => {
    const { files, warnings } = withHelm();
    assert.deepEqual([files[file], warnings.length], [{ crew: 40 }, 1]);
    assertSays(warnings[0], 'helmMultiplier');
  });

  test('migration 35: the setting for the helm goes from the primary too', () => {
    assert.deepEqual(migrateTweaks({ [file]: { crew: 40, primary: { helmMultiplier: 0.2 } } }, 34).files[file], {
      crew: 40,
    });
  });

  test('migration 35: a list of signatures with the old one gets the new one, and keeps the others', () => {
    const {
      signatures: [taken, kept],
    } = withHelm().files[CAMPAIGN] as { signatures: { name: string; description: string; change: object }[] };
    assert.deepEqual(
      [taken.name, taken.change, kept],
      ['Kidnappers', { secondary: { type: 'summon', captives: true } }, other],
    );
    assert.ok(taken.description.startsWith('Boarders carry off'), taken.description);
  });

  test('migration 35: a signature of the Hulk without the helm setting is left as it is', () => {
    assert.deepEqual(movedSignatures([signature({ crewPerSecond: 2 })]), [signature({ crewPerSecond: 2 })]);
  });

  test('migration 35: what a player made of the old signature stays', () => {
    const mine = { ...signature({ helmMultiplier: 0.2, crewPerSecond: 2 }), name: 'My own', description: 'x' };
    assert.deepEqual(movedSignatures([mine]), [
      { ...mine, change: { secondary: { type: 'summon', crewPerSecond: 2, captives: true } } },
    ]);
  });

  test("migration 35: another ship's signature loses the helm setting, and keeps the rest", () => {
    assert.deepEqual(
      movedSignatures([{ ...other, change: { primary: { type: 'summon', helmMultiplier: 0.2, count: 3 } } }]),
      [{ ...other, change: { primary: { type: 'summon', count: 3 } } }],
    );
  });
}

const kestrelShield = (sideShield: Json, description: string) => ({
  ship: 'variable_kestrel',
  name: 'Guardian shield',
  description,
  change: { secondary: { type: 'transform', sideShield } },
});

test('migration 35: a shield on one side of a signature becomes one on each', () => {
  const [shipped, own] = movedSignatures([
    kestrelShield(
      { soaks: 3, middle: 60, arc: 180 },
      'A shield on its front and left in Guardian mode soaks up 3 damage, and is whole again after each change',
    ),
    kestrelShield({ soaks: 5, middle: 0, arc: 100 }, 'My own words'),
  ]) as ReturnType<typeof kestrelShield>[];
  assert.deepEqual(
    [shipped.change.secondary.sideShield, own.change.secondary.sideShield, own.description],
    [{ soaks: 3, arc: 120 }, { soaks: 5, arc: 50 }, 'My own words'],
  );
  assert.ok(shipped.description.includes('left and right'), shipped.description);
});

test("migration 35: a shield on one side in the Kestrel's file becomes one on each", () => {
  const file = 'config/ships/variable_kestrel.json';
  assert.deepEqual(
    migrateTweaks({ [file]: { secondary: { sideShield: { soaks: 2, middle: 90, arc: 90 } } } }, 34).files[file],
    { secondary: { sideShield: { soaks: 2, arc: 45 } } },
  );
});

{
  const file = 'config/campaign.json',
    TALON = 'config/ships/talon_interceptor.json';
  /** The signatures as the campaign listed them before migration 50. */
  const listed = () => Object.entries(structuredClone(SIGNATURES)).map(([ship, signature]) => ({ ship, ...signature }));
  const own = { name: 'Own', description: 'Own', change: { primary: { type: 'projectile', damage: 3 } } };
  const moved = (signatures: Json, files: TweakFiles = {}) => migrateTweaks({ ...files, [file]: { signatures } }, 49);
  /** The ship files with this in the Talon's in place of its own signature: as the game had them, or as a mod without any has them. */
  const served =
    (signature?: Json) =>
    (path: string): Json => {
      const file = fsRead(path);
      return path === TALON ? { ...file, signature } : file;
    };
  /** The Talon's signature on such a server, once a tweaked list with this one in it has been moved. */
  function talons(signature: Json, server?: Json) {
    const { files } = moved(listed().map((s) => (s.ship === 'talon_interceptor' ? { ship: s.ship, ...signature } : s)));
    return loadConfig(tweakedReadJson(served(server), files), (problems) =>
      assert.fail(describeProblems(problems)),
    ).ships.find((s) => s.id === 'talon_interceptor')!.signature;
  }

  test("migration 50: a list of signatures like the game's leaves no tweak", () => {
    assert.deepEqual(moved(listed()), {
      files: {},
      version: CONFIG_VERSION,
      warnings: [],
      changed: true,
      settings: {},
    });
  });

  test("migration 50: a changed signature moves to its ship's file, beside the other tweaks there", () => {
    const list = listed();
    list.find((s) => s.ship === 'talon_interceptor')!.name = 'Mine';
    assert.deepEqual(moved(list, { [TALON]: { crew: 9 } }).files, {
      [TALON]: { crew: 9, signature: { ...SIGNATURES.talon_interceptor, name: 'Mine' } },
    });
  });

  test('migration 50: a signature for the other ability keeps nothing of the one that the game had', () => {
    assert.deepEqual(talons(own, SIGNATURES.talon_interceptor), own);
  });

  test('migration 50: a changed signature is whole on a server whose ship has none', () => {
    const mine = { ...SIGNATURES.talon_interceptor, name: 'Mine' };
    assert.deepEqual(talons(mine), mine);
  });

  test('migration 50: a ship whose signature was taken out of the list stays without one', () => {
    assert.deepEqual(moved(listed().filter((s) => s.ship !== 'talon_interceptor')).files, {
      [TALON]: { signature: null },
    });
  });

  test('migration 50: of two signatures for one ship the first counts, as it did', () => {
    assert.deepEqual(moved([...listed(), { ...listed()[0], name: 'Second' }]).files, {});
  });

  test("migration 50: a list that was removed leaves the game's signatures", () => {
    assert.deepEqual(migrateTweaks({ [file]: { signatures: null } }, 49).files, {});
  });

  test('migration 50: the other tweaks of the campaign stay', () => {
    assert.deepEqual(migrateTweaks({ [file]: { signatures: listed(), retreat: 3 } }, 49).files, {
      [file]: { retreat: 3 },
    });
  });

  for (const [what, path, ship] of [
    ['has the name of its id', 'config/ships/raft.json', { id: 'raft', crew: 5 }],
    ['has another name', 'config/ships/my_raft.json', { id: 'raft', crew: 5 }],
  ] as const) {
    test(`migration 50: the signature of a ship that the player added goes to its file, which ${what}`, () => {
      assert.deepEqual(moved([...listed(), { ship: 'raft', ...own }], { [path]: ship }).files, {
        [path]: { ...ship, signature: own },
      });
    });
  }

  test('migration 50: a ship of the game that the player gave another id has the signature listed for that', () => {
    const list = listed().map((s) => (s.ship === 'talon_interceptor' ? { ...s, ship: 'talon2' } : s));
    assert.deepEqual(moved(list, { [TALON]: { id: 'talon2' } }).files, { [TALON]: { id: 'talon2' } });
  });

  test("migration 50: the signature of a ship that isn't in the tweaks, as a mod may have it, is kept for that", () => {
    assert.deepEqual(moved([...listed(), { ship: 'raft', ...own }]).files, {
      'config/ships/raft.json': { signature: own },
    });
  });

  test('migration 50: a signature for no ship leaves a file of that name, whose ship has another id, alone', () => {
    const files = {
      'config/ships/raft.json': { id: 'boat' },
      'config/ships/index.json': { ships: { added: ['raft'] } },
    };
    assert.deepEqual(moved([...listed(), { ship: 'raft', ...own }, { ship: 'index', ...own }], files).files, files);
  });

  for (const id of ['index', '../raft']) {
    test(`migration 50: a signature for "${id}", which can be no ship, goes`, () =>
      assert.deepEqual(moved([...listed(), { ship: id, ...own }]).files, {}));
  }

  test('migration 50: the ship list is no ship', () => {
    const list = { 'config/ships/index.json': { ships: { removed: ['hive_kraken'] } } };
    assert.deepEqual(moved(listed(), list).files, list);
  });
}
