// What the game's own unit tests rest on (bare-game.ts): that a break in the game's listeners shows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame } from './bare-game.ts';

test('an error in one of the game\'s listeners is not swallowed', async () => {
  const p = await openGame();
  p.game.lookedAway = () => { throw new Error('broken'); };
  assert.throws(() => p.blur(), /broken/);
});

test('an element with nothing in it is found too', async () => {
  const p = await openGame();
  assert.equal(p.all('aria-label="Find a ship for player 1"').length, 1); // an <input>
});

test('the screen is what the game last drew, not what it should have drawn', async () => {
  const p = await openGame();
  p.game.mode = 'team';
  assert.doesNotMatch(p.text('players'), /pts spent/);
  p.game.render();
  assert.match(p.text('players'), /pts spent/);
});

test('a ship that is to be destroyed is, whatever protects it', async () => {
  for (const guard of ['arriving', 'shield', 'invuln'] as const) {
    const p = await openGame();
    p.press('Enter');
    p.game.world!.ships[1][guard] = 9;
    p.destroy(1);
    assert.equal(p.game.state, 'over', guard);
  }
});
