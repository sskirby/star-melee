// What everyone in a melee reads when the computer takes over a player's ship, and when that player is back (src/online/takeover-news.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { browser, room, wait, type Room } from './room.ts';
import { all, playToTheEnd, ready } from './melee.set-up.ts';
import { outOfShips } from '../sim/arena.ts';
import type { FakeGame } from './fakes/game.ts';

/** A melee of A (the host), B and C that D watches, a second in. */
async function watchedMelee() {
  const r = await room(),
    c = await browser(),
    d = await browser();
  const link = r.watch(c, { token: 'token-c' });
  r.settle();
  r.host.setMode('melee');
  r.settle();
  [r.host, r.guest, c].forEach((g, i) => {
    g.myName = 'ABC'[i];
    g.online!.sayName();
  });
  r.settle();
  ready(r);
  r.watch(d, { token: 'token-d' });
  r.settle();
  r.run(60);
  for (const g of all(r)) g.toastText = null;
  return { r, c, d, link, others: [r.host, r.guest, d] };
}
const read = (who: FakeGame[]) => who.map((g) => g.toastText);
/** The same line for the host, a guest and a spectator. */
const allThree = (line: string | null) => [line, line, line];

function hide(r: Room, g: FakeGame, hidden = true): void {
  g.hide(hidden);
  r.settle();
}

/** C has no ship left, on any screen. */
function shootDownC(r: Room): void {
  for (const g of all(r)) outOfShips(g.world!, g.world!.ships[2]);
}

test('everyone reads that the computer flies for a player who lost the connection', async () => {
  const { r, link, others } = await watchedMelee();
  link.drop();
  r.settle();
  assert.deepEqual(read(others), allThree('C lost the connection, so the computer flies their ship.'));
});

test('everyone reads that the computer flies for a player who left', async () => {
  const { r, c, others } = await watchedMelee();
  c.goingOnline.leave();
  r.settle();
  assert.deepEqual(read(others), allThree('C left, so the computer flies their ship.'));
});

test('everyone reads that the computer flies for a player who looks elsewhere', async () => {
  const { r, c, others } = await watchedMelee();
  hide(r, c);
  assert.deepEqual(read(others), allThree('C is away, so the computer flies their ship.'));
});

test("everyone reads that the computer flies for a player whose page doesn't keep up", async () => {
  const { r, c, others } = await watchedMelee();
  c.tick = () => {};
  r.run(600);
  assert.deepEqual(read(others), allThree("C isn't keeping up, so the computer flies their ship."));
});

test('everyone reads that a player who looked elsewhere is back', async () => {
  const { r, c, others } = await watchedMelee();
  hide(r, c);
  hide(r, c, false);
  assert.deepEqual(read(others), allThree('C is back.'));
});

test('everyone reads that a player who lost the connection is back, on another page', async () => {
  const { r, link, others } = await watchedMelee();
  link.drop();
  r.settle();
  r.watch(await browser(), { token: 'token-c' });
  r.settle();
  assert.deepEqual(read(others), allThree('C is back.'));
});

test('everyone reads once a match that a page which falls behind again and again does so', async () => {
  const { r, c, others } = await watchedMelee();
  const { tick } = c;
  const fallBehind = () => {
    c.tick = () => {};
    r.run(600);
  };
  const catchUp = () => {
    c.tick = tick;
    wait(3000);
    r.run(60);
  };
  fallBehind();
  catchUp();
  assert.deepEqual(read(others), allThree('C is back.'));
  for (const g of others) g.toastText = null;
  fallBehind();
  assert.ok(r.host.seating.crowd[2].covered);
  catchUp();
  assert.ok(!r.host.seating.crowd[2].covered);
  assert.deepEqual(read(others), allThree(null));
});

test('everyone reads it again in the next match', async () => {
  const { r, c, others } = await watchedMelee();
  const { tick } = c;
  c.tick = () => {};
  r.run(600);
  c.tick = tick;
  wait(3000);
  r.run(60);
  for (const g of all(r)) outOfShips(g.world!, ...g.world!.ships.slice(1));
  playToTheEnd(r);
  ready(r);
  assert.equal(r.host.state, 'playing');
  for (const g of others) g.toastText = null;
  c.tick = () => {};
  r.run(900);
  assert.deepEqual(read(others), allThree("C isn't keeping up, so the computer flies their ship."));
});

test('nobody reads that a player looks elsewhere whose page was behind already', async () => {
  const { r, c, others } = await watchedMelee();
  c.tick = () => {};
  r.run(600);
  hide(r, c);
  assert.deepEqual(read(others), allThree("C isn't keeping up, so the computer flies their ship."));
});

test('everyone reads that a player who looked elsewhere has lost the connection since', async () => {
  const { r, c, link, others } = await watchedMelee();
  hide(r, c);
  link.drop();
  r.settle();
  assert.deepEqual(read(others), allThree('C lost the connection, so the computer flies their ship.'));
});

/** C's new page is let in to watch, as nobody has noticed yet that the old one is gone. */
async function newPageOfC(r: Room): Promise<FakeGame> {
  const back = await browser();
  r.watch(back, { token: 'token-c' });
  r.settle();
  return back;
}

test('nobody reads that a player is back of whom nobody had read that they were gone', async () => {
  const { r, link, others } = await watchedMelee();
  const back = await newPageOfC(r);
  link.drop();
  r.settle();
  assert.equal(back.online!.me, 2);
  assert.deepEqual(read([...others, back]), [null, null, null, null]);
});

test('a player who is back on a new page does not read that they are', async () => {
  const { r, c, link, others } = await watchedMelee();
  hide(r, c);
  const back = await newPageOfC(r);
  link.drop();
  r.settle();
  assert.deepEqual(read(others), allThree('C is back.'));
  assert.equal(back.toastText, null);
});

test('a player who looked elsewhere reads nothing of it themselves', async () => {
  const { r, c } = await watchedMelee();
  hide(r, c);
  hide(r, c, false);
  assert.equal(c.toastText, null);
});

test('everyone reads at the start of a melee that the computer flies for a player who looks elsewhere', async () => {
  const r = await room(),
    c = await browser();
  r.watch(c, { token: 'token-c' });
  r.settle();
  r.host.setMode('melee');
  r.settle();
  c.online!.setReady();
  hide(r, c);
  ready(r, [r.host, r.guest]);
  assert.equal(r.host.state, 'playing');
  const line = 'Player 3 is away, so the computer flies their ship.';
  assert.deepEqual(read([r.host, r.guest]), [line, line]);
});

test('everyone reads that the computer flies for a player who says nothing as a melee begins', async () => {
  const r = await room(),
    c = await browser();
  r.watch(c, { token: 'token-c' });
  r.settle();
  r.host.setMode('melee');
  r.settle();
  c.tick = () => {};
  ready(r);
  r.run(700);
  const line = "Player 3 isn't keeping up, so the computer flies their ship.";
  assert.deepEqual(read([r.host, r.guest]), [line, line]);
});

test('nobody reads that the computer flies the ship of a computer', async () => {
  const r = await room();
  r.host.setMode('melee');
  r.settle();
  r.host.online!.melee!.addComputer();
  r.settle();
  ready(r);
  assert.equal(r.guest.state, 'playing');
  assert.deepEqual(read([r.host, r.guest]), [null, null]);
});

test('whoever comes to watch later reads nothing of a player who was away already', async () => {
  const { r, c } = await watchedMelee();
  hide(r, c);
  const late = await browser();
  r.watch(late, { token: 'token-e' });
  r.settle();
  assert.equal(late.state, 'playing');
  assert.ok(late.seating.crowd[2].covered);
  assert.equal(late.toastText, null);
});

test('nobody reads that a player with no ship left looks elsewhere', async () => {
  const { r, c, others } = await watchedMelee();
  shootDownC(r);
  hide(r, c);
  assert.ok(r.guest.seating.crowd[2].covered);
  assert.deepEqual(read(others), allThree(null));
});

test('nobody reads that a player with no ship left is back', async () => {
  const { r, c, others } = await watchedMelee();
  hide(r, c);
  shootDownC(r);
  for (const g of others) g.toastText = null;
  hide(r, c, false);
  assert.ok(!r.guest.seating.crowd[2].covered);
  assert.deepEqual(read(others), allThree(null));
});

test('everyone reads that a player with no ship left lost the connection, and nothing of the computer', async () => {
  const { r, link, others } = await watchedMelee();
  shootDownC(r);
  link.drop();
  r.settle();
  assert.deepEqual(read(others), allThree('C lost the connection.'));
});

test('everyone reads that a player with no ship left has left, and nothing of the computer', async () => {
  const { r, c, others } = await watchedMelee();
  shootDownC(r);
  c.goingOnline.leave();
  r.settle();
  assert.deepEqual(read(others), allThree('C left.'));
});

test('news that makes no sense is not shown', async () => {
  const { r } = await watchedMelee();
  r.guest.online!.receive({ type: 'covered', who: 2, covered: true, news: 'toString' });
  assert.ok(r.guest.seating.crowd[2].covered);
  assert.equal(r.guest.toastText, null);
});
