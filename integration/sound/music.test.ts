// Whose music plays at each point of the real game (integration/support/bare-game.ts). How a piece is played: unit/src/sound/music.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { MusicPlace } from '../../src/sound/music.ts';
import { openGame, type BareGame } from '../support/bare-game.ts';
import { dealtGame } from '../support/campaign-game.ts';

/** Whose music the next frame asks for. */
function musicOf(p: BareGame): MusicPlace | null | undefined {
  let place: MusicPlace | null | undefined;
  p.game.sound.setMusic = (asked) => {
    place = asked;
  };
  p.tick();
  return place;
}
/** A duel that player 2 has just lost: its last seconds play. */
async function decided() {
  const p = await openGame();
  p.startDuelOfTwo();
  p.game.startsIn = 0;
  p.game.world!.ships[1].crew = 0;
  p.game.world!.ships[1].alive = false;
  p.tickUntil(() => p.game.world!.endTimer !== null, 10);
  return p;
}

test('the menu has music of its own', async () => {
  assert.equal(musicOf(await openGame()), 'menu');
});

test('a fight has music of its own', async () => {
  const p = await openGame();
  p.startDuelOfTwo();
  assert.equal(musicOf(p), 'fight');
});

test('a pause keeps the music of its fight', async () => {
  const p = await openGame();
  p.startDuelOfTwo();
  p.game.togglePause();
  assert.equal(musicOf(p), 'fight');
});

test('the music ends as soon as a fight is decided', async () => {
  const p = await decided();
  assert.equal(p.game.state, 'playing');
  assert.equal(musicOf(p), null);
});

test('a result has no music', async () => {
  const p = await openGame();
  p.startDuelOfTwo();
  p.destroy(1);
  assert.equal(p.game.state, 'over');
  assert.equal(musicOf(p), null);
});

test("a campaign's map has music of its own", async () => {
  assert.equal(musicOf(await dealtGame()), 'map');
});
