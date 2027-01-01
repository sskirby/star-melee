// The pictures of ships on the campaign's map.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { campaign, play } from '../support/campaign-game.ts';

test('other ships get other pictures', async () => {
  const { p } = await campaign();
  let cleared = 0;
  p.game.portraits.clear = () => {
    cleared++;
  };
  play(p, { ...p.game.config, ships: [...p.game.config.ships] });
  assert.equal(cleared, 1);
});
