// Which ship a guest has in the real game as they join a friend, when they never picked one for a guest, and when they have.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame } from '../support/bare-game.ts';
import { joined } from './screens.set-up.ts';
import { PLAYER_1, PLAYER_2 } from '../../src/config/players.ts';

const CONCORD = 'concord_explorer';

test('a new player who joins a friend flies the Concord Explorer', async () => {
  const { p } = await joined();
  assert.equal(p.game.picks[1].ship, CONCORD);
});

test("the host sees a new player's Concord Explorer", async () => {
  const { them } = await joined();
  assert.equal(them.picks[1].ship, CONCORD);
});

test('a new player who has only picked their own ship before joins a friend in the Concord Explorer', async () => {
  const p = await openGame();
  p.game.choose(PLAYER_1, 'talon_interceptor');
  p.goOnline(PLAYER_2);
  assert.equal(p.game.picks[1].ship, CONCORD);
});

test('a guest whose page connects again keeps the ship they picked in the room', async () => {
  const { p, r } = await joined();
  p.game.choose(PLAYER_2, 'chrome_raider');
  r.connect();
  r.settle();
  assert.equal(p.game.picks[1].ship, 'chrome_raider');
});

test('a guest who has picked ships for both players before joins with the one of player 2', async () => {
  const players = [{ ship: 'talon_interceptor' }, { ship: 'red_marlin' }],
    saved = { 'starMelee.picks': JSON.stringify({ mode: 'duel', players }) },
    p = await openGame({ saved });
  p.goOnline(PLAYER_2);
  assert.equal(p.game.picks[1].ship, 'red_marlin');
});

test("back from a friend's room, a new player's opponent has its own ship again", async () => {
  const p = await openGame(),
    { ship } = p.game.picks[1];
  p.goOnline(PLAYER_2);
  p.game.goingOnline.leave();
  assert.equal(p.game.picks[1].ship, ship);
});
