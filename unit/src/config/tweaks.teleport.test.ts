// Tweaks from before a ship's jump or blink was called a teleport (src/config/migrations.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { migrateTweaks } from '../../../src/config/migrations.ts';
import type { TweakFiles } from '../../../src/config/types.ts';
import { loadTweaked } from './tweaks.set-up.ts';

/** The last format that said jump and blink. */
const BEFORE = 57;
const SHIP = 'config/ships/golden_improbability.json',
  SOUND = 'config/sound.json';

/** What these tweaks have become by now. */
const now = (files: TweakFiles) => migrateTweaks(files, BEFORE).files;

test('how far an improbable jump goes is now teleportDistance', () => {
  assert.deepEqual(now({ [SHIP]: { secondary: { jumpDistance: 300 } } }), {
    [SHIP]: { secondary: { teleportDistance: 300 } },
  });
});

test("so it is in a ship's signature", () => {
  const change = (field: string) => ({ [SHIP]: { signature: { change: { secondary: { [field]: 300 } } } } });
  assert.deepEqual(now(change('jumpDistance')), change('teleportDistance'));
});

test('the improbable effect "jump" is now "teleport", and the others stay', () => {
  const effects = (kind: string) => ({ [SHIP]: { secondary: { effects: [{ kind: 'tea' }, { kind, weight: 3 }] } } });
  assert.deepEqual(now(effects('jump')), effects('teleport'));
});

test('what is heard at the event "blink" is now heard at "teleport"', () => {
  assert.deepEqual(now({ [SOUND]: { events: { blink: 'laser' } } }), { [SOUND]: { events: { teleport: 'laser' } } });
});

test('a changed sound "blink" is now the sound "teleport"', () => {
  assert.deepEqual(now({ [SOUND]: { sounds: { blink: { reverb: 1 } } } }), {
    [SOUND]: { sounds: { teleport: { reverb: 1 } } },
  });
});

test('another event that plays the sound "blink" now plays "teleport"', () => {
  assert.deepEqual(now({ [SOUND]: { events: { cloak: 'blink' } } }), { [SOUND]: { events: { cloak: 'teleport' } } });
});

for (const ability of ['primary', 'secondary'])
  test(`a ${ability} ability that plays the sound "blink" now plays "teleport"`, () => {
    const playing = (sound: string) => ({
      [SHIP]: { [ability]: { sound }, signature: { change: { [ability]: { sound } } } },
    });
    assert.deepEqual(now(playing('blink')), playing('teleport'));
  });

test('a loop that starts with the sound "blink" now starts with "teleport"', () => {
  const startingWith = (start: string) => ({ [SOUND]: { sounds: { hum: { loop: true, start } } } });
  assert.deepEqual(now(startingWith('blink')), startingWith('teleport'));
});

test('a sound of their own called "teleport" gets another name, wherever it is played', () => {
  const own = (name: string) => ({
    [SOUND]: { sounds: { [name]: { freq: 300 } }, events: { cloak: name } },
    [SHIP]: { secondary: { sound: name } },
  });
  assert.deepEqual(now(own('teleport')), own('my_teleport'));
});

test('their own sound "teleport" and a changed "blink" are both kept', () => {
  assert.deepEqual(now({ [SOUND]: { sounds: { teleport: { freq: 300 }, blink: { reverb: 1 } } } }), {
    [SOUND]: { sounds: { my_teleport: { freq: 300 }, teleport: { reverb: 1 } } },
  });
});

test('a new name for their own sound "teleport" is not one of another sound of theirs', () => {
  assert.deepEqual(now({ [SOUND]: { sounds: { teleport: { freq: 1 }, my_teleport: { freq: 2 } } } }), {
    [SOUND]: { sounds: { my_teleport: { freq: 2 }, my_teleport_: { freq: 1 } } },
  });
});

test('the game still plays with such tweaks once they are brought up to date', () => {
  const tweaks = {
    [SHIP]: { secondary: { jumpDistance: 300, effects: [{ kind: 'jump' }] } },
    [SOUND]: { events: { cloak: 'blink' } },
  };
  const { problems } = loadTweaked(now(tweaks));
  assert.deepEqual(problems, []);
});
