// One ship out of a player's tweaks, to share (src/config/ship-tweaks.ts).
import '../../support/no-network.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { shipTweaks } from '../../../src/config/ship-tweaks.ts';
import { SHIP_LIST } from '../../../src/config/tweaks.ts';
import type { Json, TweakFiles } from '../../../src/config/types.ts';
import { readJson } from '../../support/helpers.ts';

const TALON = 'config/ships/talon_interceptor.json',
  MINE = 'config/ships/mine.json',
  SOUND = 'config/sound.json';
const talonOf = (files: TweakFiles) => shipTweaks(files, TALON, 'talon_interceptor', readJson);
const mineOf = (files: TweakFiles) => shipTweaks(files, MINE, 'mine', readJson);

test("a ship of the player's own comes with its place on the ship list, and nothing of the other tweaks", () => {
  const ship = { id: 'mine', crew: 9 };
  const files = {
    [MINE]: ship,
    [TALON]: { crew: 30 },
    [SHIP_LIST]: { ships: { entries: { mine: 'mine', other: 'other', iron_swarm: null } } },
  };
  assert.deepEqual(mineOf(files), { [MINE]: ship, [SHIP_LIST]: { ships: { entries: { mine: 'mine' } } } });
});

test("one of the game's ships comes with only what was changed in it", () => {
  const files = { [TALON]: { crew: 30 }, [MINE]: { id: 'mine' } };
  assert.deepEqual(talonOf(files), { [TALON]: { crew: 30 } });
});

test('a ship that was not changed has nothing to share', () => {
  assert.deepEqual(talonOf({ [MINE]: { id: 'mine' } }), {});
});

test("the sounds of the player's own that a ship plays come with it, however deep in an ability they are", () => {
  const zap = { layers: [] },
    boom = { layers: [] };
  const abilities: Json = { primary: { sound: 'zap' }, secondary: { parts: [{ sound: 'boom' }] } };
  const shared = talonOf({ [TALON]: abilities, [SOUND]: { sounds: { zap, boom, unused: { layers: [] } } } });
  assert.deepEqual(shared[SOUND], { sounds: { zap, boom } });
});

test("a sound of the player's own that starts a looped one comes with it", () => {
  const roar = { loop: true, start: 'ignite' },
    ignite = { layers: [] };
  const shared = talonOf({ [TALON]: { primary: { sound: 'roar' } }, [SOUND]: { sounds: { roar, ignite } } });
  assert.deepEqual(shared[SOUND], { sounds: { roar, ignite } });
});

test("a sound of the player's own that starts one of the game's sounds stays behind, as that change does", () => {
  const name = Object.keys(readJson(SOUND).sounds)[0],
    sounds = { [name]: { start: 'ignite' }, ignite: { layers: [] } };
  assert.deepEqual(Object.keys(talonOf({ [TALON]: { primary: { sound: name } }, [SOUND]: { sounds } })), [TALON]);
});

test('a sound that only has the name of something else in the ship stays behind', () => {
  const files = { [TALON]: { primary: { type: 'laser' } }, [SOUND]: { sounds: { laser: { layers: [] } } } };
  assert.deepEqual(Object.keys(talonOf(files)), [TALON]);
});

test("a change to one of the game's sounds stays behind, as other ships play it too", () => {
  const name = Object.keys(readJson(SOUND).sounds)[0];
  const shared = talonOf({ [TALON]: { primary: { sound: name } }, [SOUND]: { sounds: { [name]: { reverb: 1 } } } });
  assert.deepEqual(Object.keys(shared), [TALON]);
});
