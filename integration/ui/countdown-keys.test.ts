// Each player's keys by their ship while a fight counts down (src/ui/start-countdown.tsx). Where they go, in the browser: e2e/match/match-flow.spec.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame, words, type BareGame } from '../support/bare-game.ts';

/** A duel that has just begun to count down, drawn. Player 1 flies the first of these ships, and a person or the computer the other. */
async function countingDown(
  ships = ['talon_interceptor', 'bastion_carrier'],
  humans = [true, false],
): Promise<BareGame> {
  const p = await openGame({ countdown: true });
  p.game.startMatch({ ships, humans, seed: 5 });
  p.game.setRendering(true);
  p.tick(3);
  return p;
}
const keysBy = (p: BareGame, player: number) => p.all(`data-ship-keys="${player}"`).map(words).join();
const litKeys = (p: BareGame) => p.all('data-pressed="true"').map(words);

test("a player's keys are by their ship, with what they do and how to start", async () => {
  const p = await countingDown();
  assert.equal(keysBy(p, 0), 'WADflyFGfireOne of each to start now');
});

test("the computer's ship has no keys by it", async () => {
  const p = await countingDown();
  assert.equal(keysBy(p, 1), '');
});

test('two at one keyboard each see their own keys', async () => {
  const p = await countingDown(undefined, [true, true]);
  assert.equal(keysBy(p, 1), "IJLfly;'fireOne of each to start now");
});

test('a key lights up as soon as it is pressed, and stays lit', async () => {
  const p = await countingDown();
  p.holdFor('KeyA', 2);
  assert.deepEqual(litKeys(p), ['A']);
});

test('the keys of a player who is ready are gone', async () => {
  const p = await countingDown(undefined, [true, true]);
  p.holdFor('KeyA', 2);
  p.holdFor('KeyF', 2);
  assert.deepEqual([keysBy(p, 0), keysBy(p, 1) !== ''], ['', true]);
});

test('the keys are gone once the fight begins', async () => {
  const p = await countingDown();
  p.tick(180);
  assert.deepEqual([p.text('countdown'), keysBy(p, 0)], ['Go!', '']);
});

test('no keys are shown to who plays by touch', async () => {
  const p = await countingDown();
  p.game.touchUi = true;
  p.game.render();
  assert.equal(keysBy(p, 0), '');
});

test('a ship without a second ability shows one key to fire', async () => {
  const p = await countingDown();
  const ship = p.game.world!.ships[0];
  ship.cfg = { ...ship.cfg, secondary: undefined } as unknown as typeof ship.cfg;
  p.game.render();
  assert.equal(keysBy(p, 0), 'WADflyFfireOne of each to start now');
});

test('the page is not drawn anew for every frame of the Go!, while the ships already move', async () => {
  const p = await countingDown();
  p.tick(178);
  const { game } = p,
    render = game.render.bind(game);
  let drawn = 0;
  game.render = () => {
    drawn++;
    render();
  };
  p.tick(30);
  assert.ok(game.countdown === 'Go!' && drawn < 4, `${game.countdown}, ${drawn} times`);
});
