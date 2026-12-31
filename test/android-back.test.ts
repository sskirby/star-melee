// Android's Back in a fight: a swipe in from the edge of the screen, which a thumb on the stick or a fire button makes by mistake.
import './chance.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pressBack } from './fakes/page.ts';
import { openGame } from './bare-game.ts';

/** A duel under way, played by touch. */
async function touchDuel() {
  const p = await openGame({ touch: true });
  p.game.startMatch({ humans: [true, false] });
  p.tick(60);
  return p;
}

test('Back in a fight pauses it, and the game stays', async () => {
  const p = await touchDuel();
  assert.ok(pressBack());
  assert.deepEqual([p.game.state, p.shows('pause')], ['paused', true]);
});

test('Back on the pause screen leaves the game', async () => {
  const p = await touchDuel();
  p.game.togglePause();
  assert.equal(pressBack(), false);
});

test('Back pauses again after the fight goes on', async () => {
  const p = await touchDuel();
  pressBack();
  p.game.resume();
  p.tick(60);
  assert.ok(pressBack());
  assert.equal(p.game.state, 'paused');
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
