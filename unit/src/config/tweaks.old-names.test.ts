// Tweaks from while the game was called Kirby Melee (src/config/tweaks.ts).
import '../../support/chance.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { exportTweaks, parseTweaks } from '../../../src/config/tweaks.ts';

test('a tweaks file exported under the old name can still be imported', () => {
  const files = { 'config/game.json': { arena: { width: 3000 } } };
  assert.deepEqual(parseTweaks(JSON.stringify({ ...exportTweaks(files), format: 'kirby-melee-tweaks' })).files, files);
});
