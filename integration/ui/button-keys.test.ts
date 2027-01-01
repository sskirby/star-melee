// The keys in the labels of buttons. (That no key goes without one: assertKeysShown in integration/support/bare-game.ts, after every `tick` of every test.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame } from '../support/bare-game.ts';
import { campaign } from '../support/campaign-game.ts';

/** The leaderboard lies over the gauntlet's menu. */
async function leaderboardOverMenu() {
  const p = await openGame();
  p.game.setMode('gauntlet');
  p.game.gauntlet.openBoard();
  p.tick();
  return p;
}

test('the button of a box over the menu says which key closes it', async () => {
  assert.equal((await leaderboardOverMenu()).text('btn-panel-done'), 'Done (Esc)');
});

test('the buttons of the menu under a box keep their keys, and so their size', async () => {
  const p = await leaderboardOverMenu();
  assert.equal(p.text('btn-fight'), 'Fight! (Enter)');
  assert.equal(p.text('btn-add-player'), "Add player 2 (')");
});

test('a button says the key that a player has picked for it', async () => {
  const p = await openGame({ tweaks: { 'config/controls.json': { replay: 'KeyV' } } });
  p.startDuelOfTwo();
  p.destroy(0);
  p.assertSays('btn-replay', '(V)');
});

test('a button that touch players press says no key', async () => {
  const p = await openGame();
  p.game.touchUi = true;
  p.game.render();
  assert.equal(p.text('btn-fight'), 'Fight!');
});

/** Ships can be built on the campaign's map: the list of them is open. */
async function shipsToBuild() {
  const { p } = await campaign();
  p.game.campaign.showList('ships');
  p.tick();
  return p;
}

test('while a list is open on the map, Esc is for its Done and not for the menu', async () => {
  const p = await shipsToBuild();
  assert.equal(p.text('map-build-done'), 'Done (Esc)');
  assert.ok(p.html('id="btn-map-menu"').includes('<small class="invisible"> (Esc)</small>'), 'but leaves room for it');
});

test('once that list is closed, Esc is for the menu again', async () => {
  const p = await shipsToBuild();
  p.press('Escape');
  assert.equal(p.text('btn-map-menu'), 'Menu (Esc)');
});
