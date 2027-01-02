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

test('the game still plays with such tweaks once they are brought up to date', () => {
  const tweaks = {
    [SHIP]: { secondary: { jumpDistance: 300, effects: [{ kind: 'jump' }] } },
    [SOUND]: { events: { cloak: 'blink' } },
  };
  const { problems } = loadTweaked(now(tweaks));
  assert.deepEqual(problems, []);
});
