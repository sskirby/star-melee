// Android's Back in a fight: a swipe in from the edge of the screen, which a thumb on the stick or a fire button makes by mistake.
import '../../unit/support/chance.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pressBack } from '../../unit/support/fakes/page.ts';
import { openGame, type BareGame } from '../support/bare-game.ts';

/** A duel under way, played by touch. */
async function touchDuel() {
  const p = await openGame({ touch: true });
  p.game.startMatch({ humans: [true, false] });
  p.tick(60);
  return p;
}

/** The same, paused by Back. */
async function pausedByBack() {
  const p = await touchDuel();
  back(p);
  return p;
}
/** Back is swiped, and the game stays. */
function back(p: BareGame): void {
  assert.ok(pressBack());
  p.tick();
}

test('Back in a fight pauses it', async () => {
  const p = await pausedByBack();
  assert.deepEqual([p.game.state, p.shows('pause')], ['paused', true]);
});

test('Back on the pause screen goes on with the fight', async () => {
  const p = await pausedByBack();
  back(p);
  assert.deepEqual([p.game.state, p.shows('pause')], ['playing', false]);
});

test('Back pauses again after the fight goes on', async () => {
  const p = await pausedByBack();
  back(p);
  p.tick(60);
  back(p);
  assert.equal(p.game.state, 'paused');
});

test('the game stays when Back comes twice before the next frame', async () => {
  await touchDuel();
  assert.deepEqual([pressBack(), pressBack()], [true, true]);
});

test('Back in the settings opened from a pause goes back to the pause', async () => {
  const p = await pausedByBack();
  p.game.openSidePage('settings');
  back(p);
  assert.deepEqual([p.game.sidePage, p.game.state], [null, 'paused']);
});

test('Back on the menu leaves the game', async () => {
  await openGame({ touch: true });
  assert.equal(pressBack(), false);
});

test('Esc on a keyboard is not taken for Back', async () => {
  const p = await touchDuel();
  p.down('Escape');
  assert.equal(pressBack(), false);
  p.tick();
  assert.equal(p.game.state, 'paused');
});

test('leaving full screen by Back pauses a fight', async () => {
  const p = await touchDuel();
  p.page.document.send('fullscreenchange');
  assert.equal(p.game.state, 'paused');
});

test('going full screen doesn\'t pause a fight', async () => {
  const p = await touchDuel();
  p.page.document.fullscreenElement = {};
  p.page.document.send('fullscreenchange');
  assert.equal(p.game.state, 'playing');
});

test('leaving full screen doesn\'t pause the fight of someone at a keyboard', async () => {
  const p = await touchDuel();
  p.press(p.game.config.controls.players[0].thrust); // (from now on it is played by keys)
  p.page.document.send('fullscreenchange');
  assert.equal(p.game.state, 'playing');
});
