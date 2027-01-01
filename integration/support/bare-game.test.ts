// What the game's own unit tests rest on (bare-game.ts): that a break in the game's listeners shows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BareGame, openGame } from './bare-game.ts';

/** A screen with just this on it. */
const showing = (html: string) => new BareGame(null as never, null as never, { html, game: null, render() {} });
const BUTTONS =
  '<div id="row"><button id="off" disabled="" aria-disabled="true" aria-pressed="true">a</button>' +
  '<button id="on" aria-disabled="false" aria-pressed="false">b</button></div>';

test("an error in one of the game's listeners is not swallowed", async () => {
  const p = await openGame();
  p.game.lookedAway = () => {
    throw new Error('broken');
  };
  assert.throws(() => p.blur(), /broken/);
});

test('an element with nothing in it is found too', async () => {
  const p = await openGame();
  assert.equal(p.all('aria-label="Find a ship for player 1"').length, 1); // an <input>
});

test('the screen is what the game last drew, not what it should have drawn', async () => {
  const p = await openGame();
  p.game.mode = 'gauntlet';
  assert.equal(p.shows('btn-board'), false);
  p.game.render();
  assert.equal(p.shows('btn-board'), true);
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

test('a button is greyed out if it says so itself, not if something in it does', () => {
  const p = showing(BUTTONS);
  assert.deepEqual(
    ['id="off"', 'id="on"', 'id="row"'].map((a) => p.disabled(a)),
    [true, false, false],
  );
});

test('aria-disabled is read as the element itself has it, or as not said', () => {
  const p = showing(BUTTONS);
  assert.deepEqual(
    ['id="off"', 'id="on"', 'id="row"'].map((a) => p.ariaDisabled(a)),
    ['true', 'false', undefined],
  );
});

test('a button is pressed in only if it says so itself', () => {
  const p = showing(BUTTONS);
  assert.deepEqual(
    ['id="off"', 'id="on"', 'id="row"'].map((a) => p.pressed(a)),
    [true, false, false],
  );
});
