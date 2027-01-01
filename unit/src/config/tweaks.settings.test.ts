// The migrations of saved tweaks for what is now a player's own setting or key, or switched off by a setting.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TweakStore, TWEAKS_KEY, exportTweaks, parseTweaks } from '../../../src/config/tweaks.ts';
import { MIGRATIONS, CONFIG_VERSION, migrateTweaks } from '../../../src/config/migrations.ts';
import type { Json } from '../../../src/config/types.ts';
import { memoryStorage } from '../../support/helpers.ts';
import { assertWarns } from './tweaks.set-up.ts';

test('migration 10: a setting removed to turn something off stays off', () => {
  const r = migrateTweaks(
    {
      'config/game.json': {
        combat: { friendlyFire: null },
        match: { startOrbiting: null, endDelay: null },
        render: {
          showGravityRings: null,
          quality: { high: { multisample: null }, low: { bloom: null } },
          showPlayerRings: null,
        },
        asteroids: { layouts: { shower: { spread: null } } },
      },
      'config/sound.json': { vary: null, master: { reverb: null, lowpass: null, bassBoost: null }, events: null },
    },
    9,
  );
  assert.deepEqual(r.files, {
    'config/game.json': {
      combat: { ownShotsHurt: false },
      match: { startOrbiting: false, endDelay: null },
      render: { quality: { high: { multisample: false }, low: { bloom: false } }, showPlayerRings: null },
      asteroids: { layouts: { shower: { spread: 0 } } },
    },
    'config/sound.json': {
      vary: false,
      master: { reverb: false, lowpass: 0, bassBoost: 0 },
      events: null,
      enabled: false,
    },
  });
  assert.deepEqual(r.settings, { gravityRings: false }); // (migration 13 then takes it out of the config)
  assert.ok(r.warnings.join().includes('all sound is switched off'), r.warnings.join());
});

test('migration 10: sound with its master settings removed goes without reverb, and nothing is warned of', () => {
  const sound = migrateTweaks({ 'config/sound.json': { master: null } }, 9);
  assert.deepEqual([sound.files, sound.warnings], [{ 'config/sound.json': { master: { reverb: false } } }, []]);
});

test("migration 10: a ship's tweaks are left as they are", () => {
  assert.deepEqual(migrateTweaks({ ['config/ships/talon_interceptor.json']: { crew: 5 } }, 9).files, {
    ['config/ships/talon_interceptor.json']: { crew: 5 },
  });
});

test('migration 13: what each player now sets for themselves leaves the tweaks for their settings', () => {
  const r = migrateTweaks(
    {
      'config/game.json': {
        render: { showShipGauges: false, showGravityRings: false, showWayOut: false, cameraFov: 40 },
        roasts: { enabled: false },
      },
    },
    12,
  );
  assert.deepEqual(r.files, { 'config/game.json': { render: { cameraFov: 40 } } });
  assert.deepEqual(r.settings, { shipGauges: false, gravityRings: false, wayOut: false, jokes: false });
  assert.deepEqual(r.warnings, [], 'nothing is lost');
});

test('migration 13: a setting that was removed was as shipped, and sets nothing', () => {
  const gone = migrateTweaks({ 'config/game.json': { render: { showWayOut: null } } }, 12);
  assert.deepEqual([gone.files, gone.settings], [{}, {}]);
});

test('migration 13: a removed section stays removed, and the jokes stay tweaks', () => {
  assert.deepEqual(migrateTweaks({ 'config/game.json': { render: null, roasts: { asteroid: ['x'] } } }, 12).files, {
    'config/game.json': { render: null, jokes: { asteroid: ['x'] } },
  });
});

/** Tweaks saved before migration 13, with a setting that is now the player's own. */
const OLD_JOKES_OFF = JSON.stringify(exportTweaks({ 'config/game.json': { roasts: { enabled: false } } }, 12));

test('the settings in old saved tweaks are found once', () => {
  const storage = memoryStorage(new Map());
  storage.setItem(TWEAKS_KEY, OLD_JOKES_OFF);
  const store = new TweakStore(storage);
  assert.deepEqual([store.load(), store.settings], [{}, { jokes: false }]);
  assert.deepEqual([store.load(), store.settings], [{}, {}]);
});

test('the settings in old tweaks of a file to import are only pointed out', () => {
  const imported = parseTweaks(OLD_JOKES_OFF);
  assert.deepEqual(imported.files, {});
  assert.ok(imported.warnings.join().includes('Settings page'), imported.warnings.join());
});

{
  const one = { thrust: 'KeyW', down: 'KeyS', left: 'KeyA', right: 'KeyD', primary: 'KeyF', secondary: 'KeyG' };
  const two = {
    thrust: 'ArrowUp',
    down: 'ArrowDown',
    left: 'ArrowLeft',
    right: 'ArrowRight',
    primary: 'Period',
    secondary: 'Slash',
  };
  const before = 1 + MIGRATIONS.findIndex(({ note }) => note.startsWith('the keys are picked')); // (the version)
  const move = (controls: Json, files = {}) => migrateTweaks({ ...files, 'config/controls.json': controls }, before);
  /** The keys that become the player's own, with no tweak left and nothing to tell them. */
  const own = (controls: Json) => {
    const m = move(controls);
    assert.deepEqual([m.files, m.warnings, m.settings.keyLayout], [{}, [], 'custom']);
    return m.settings.customKeys;
  };
  /** A word in place of one of player 2's keys, and one in place of the pause key. */
  const slips = () =>
    move(
      {
        players: [
          { ...one, thrust: 'KeyE' },
          { ...two, thrust: 'ArrowUpp' },
        ],
        pause: 'Esc',
      },
      { 'config/teams.json': { budgetStep: 10 } },
    );

  test("keys saved as a tweak become the player's own, as they were", () => {
    assert.deepEqual(own({ players: [{ ...one, thrust: 'KeyE', _old: 'KeyW' }, two], mute: 'KeyN' }), {
      players: [{ ...one, thrust: 'KeyE' }, two],
      mute: 'KeyN',
    });
  });

  test('players whose keys were not tweaked keep the ones they had then', () => {
    // Player 2 had the arrows then, so a key like this one did nothing else.
    assert.deepEqual(own({ pause: 'KeyI' }), { players: [one, two], pause: 'KeyI' });
  });

  test('a use that was saved with no key at all stays without one', () => {
    assert.deepEqual(own({ mute: null }), { players: [one, two], mute: null });
  });

  test('a saved word that is no key costs only the player who has it theirs', () => {
    const m = slips();
    assert.deepEqual(
      [m.files, m.settings.customKeys],
      [{ 'config/teams.json': { budgetStep: 10 } }, { players: [{ ...one, thrust: 'KeyE' }, two] }],
    );
  });

  test('a player is told of saved keys that do not exist', () => {
    assertWarns(slips().warnings, "Some of the keys in your tweaks don't exist");
  });

  test("when no saved key exists, none become the player's own, and they are told", () => {
    const none = move({ pause: 'Esc' });
    assert.deepEqual([none.settings, none.warnings.length], [{}, 1]);
  });

  test('tweaks without keys set none', () => {
    assert.deepEqual(migrateTweaks({}, before).settings, {});
  });

  for (const [what, version, mute] of [
    ['from before the Settings page had keys', before, 'KeyN'],
    ['of today', CONFIG_VERSION, 'KeyN'],
    ['of the first version, with a word that is no key', 1, 'Nope'],
  ] as const) {
    test(`keys in someone else's file ${what} do not become the player's own`, () => {
      const theirs = parseTweaks(JSON.stringify(exportTweaks({ 'config/controls.json': { mute } }, version)));
      assert.deepEqual(
        [theirs.files, theirs.warnings],
        [{}, ['The keys are picked on the Settings page now, which these leave as it is.']],
      );
    });
  }
}
