// What a player who has no ship left in a melee is told, and how they get to the result. (Who has none left:
// unit/src/sim/gates.test.ts.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame, type BareGame } from '../support/bare-game.ts';
import { hashWorld } from '../../src/sim/netstate.ts';
import type { World } from '../../src/sim/sim.ts';

/** This player loses the ship they fly, which is the last of their team. */
function lose(w: World, i: number): void {
  const s = w.ships[i];
  (w.fleets as unknown as unknown[][])[i].length = s.nth + 1;
  Object.assign(s, { arriving: 0, shield: 0, invuln: 0 });
  w.damageShip(s, 1000);
}

/** A free for all on, with this many people among the four. */
async function fighting(people = 1): Promise<BareGame> {
  const p = await openGame(),
    { game } = p;
  game.setMode('melee');
  while (game.seating.crowd.length < 4) game.seating.addSeat('computer');
  game.seating.crowd.forEach((pick, i) => {
    pick.human = i < people;
    pick.team = [game.config.ships[i].id, game.config.ships[i + 4].id]; // (or each game draws its own)
  });
  game.startMatch({ seed: 3 });
  return p;
}
/** The same, once player 1 has lost their last ship. */
async function out(people = 1): Promise<BareGame> {
  const p = await fighting(people);
  lose(p.game.world!, 0);
  p.tick();
  return p;
}
const over = (p: BareGame) => p.tickUntil(() => p.game.state === 'over', 100_000);

test('nothing is said while the player still has a ship', async () => {
  const p = await fighting();
  p.tick();
  assert.equal(p.shows('out-note'), false);
});

test('a player with no ship left is told that they are out, and may see the result', async () => {
  const p = await out();
  p.assertSays('out-note', "You're out", 'See the result');
  p.assertSays('announcer', "You're out");
});

test('of two at one keyboard only the one who is out is named, and the other plays on', async () => {
  const p = await out(2);
  p.assertSays('out-note', 'Player 1 is out');
  p.assertNeverSays('out-note', 'See the result');
});

test('once both at one keyboard are out, they may see the result', async () => {
  const p = await out(2);
  lose(p.game.world!, 1);
  p.tick();
  p.assertSays('out-note', 'Player 1 is out', 'Player 2 is out', 'See the result');
});

test('Enter goes to the result', async () => {
  const p = await out();
  p.press('Enter');
  over(p);
  assert.ok(p.shows('over'));
});

test('skipping to the result comes to the same fight as watching it', async () => {
  const watched = await out();
  over(watched);
  const world = watched.game.world!,
    seen = { winner: world.winner, time: world.time, hash: hashWorld(world) };
  const skipped = await out();
  skipped.game.melee.skip();
  over(skipped);
  const { winner, time } = skipped.game.world!;
  assert.deepEqual({ winner, time, hash: hashWorld(skipped.game.world!) }, seen);
});

test('Enter pressed once too often starts no rematch', async () => {
  const p = await out();
  p.press('Enter');
  over(p);
  p.press('Enter');
  assert.equal(p.game.state, 'over');
});

test('Enter starts a rematch a moment after the result is up', async () => {
  const p = await out();
  p.press('Enter');
  over(p);
  p.tick(70);
  p.press('Enter');
  assert.equal(p.game.state, 'playing');
});

test('the last loss of a fight goes without a word, as the result says it', async () => {
  const p = await fighting();
  for (const i of [0, 1, 2]) lose(p.game.world!, i);
  p.tick();
  assert.equal(p.shows('out-note'), false);
});
