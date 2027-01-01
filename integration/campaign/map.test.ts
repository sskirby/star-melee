// The pictures of ships on the campaign's map.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { campaign, play } from '../support/campaign-game.ts';

test('other ships get other pictures', async (t) => {
  const { p } = await campaign();
  const { mock } = t.mock.method(p.game.portraits, 'clear', () => {});
  play(p, { ...p.game.config, ships: [...p.game.config.ships] });
  assert.equal(mock.callCount(), 1);
});
