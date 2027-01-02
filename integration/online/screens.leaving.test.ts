// Leaving an online game, as the screens of those who are left show it (screens.test.ts): a closed or reloaded tab, a
// guest who goes from the host's room, and a host who goes from a guest's result.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame, words, type BareGame } from '../support/bare-game.ts';
import { browser, meet, Room } from '../../unit/src/online/room.ts';
import type { FakeGame } from '../../unit/src/online/fakes/game.ts';
import type { Game } from '../../src/app/main.ts';
import { hosting, joined, type Duel, dueling, destroy, hostWins, alone, lostAsGuest } from './screens.set-up.ts';
import { theseReady } from '../../unit/src/online/melee.set-up.ts';
import { outOfShips } from '../../unit/src/sim/arena.ts';
import { playerNumber } from '../../src/config/players.ts';
import { addWatcher } from '../../unit/src/online/online-room.ts';

/** Press a key, and give what it did time to reach the other side and take effect. */
function pressAndDeliver(p: BareGame, r: Duel, key: string): void {
  p.press(key);
  r.run(30);
}

/** A guest in a duel has closed the tab. Their browser keeps the page, to show again on Back: it has left the game too. */
async function guestClosedTab() {
  const m = await dueling(joined);
  m.p.leave(true);
  return m;
}

test('a guest whose tab closes is out of the online game at once, though the browser keeps the page for Back', async () => {
  const { p } = await guestClosedTab();
  assert.equal(p.game.online, null); // (a page kept for Back is frozen, and hears no answer)
  assert.equal(p.shows('menu'), true);
});

test('the host hears at once that the guest has closed the tab', async () => {
  const { r, them } = await guestClosedTab();
  r.settle();
  const { reason } = them.goingOnline.stranded!;
  assert.ok(reason.includes('Your opponent left the game.'), reason);
});

test('the guest and the spectators hear at once that the host has closed the tab, and wait for it in case that was a reload', async () => {
  const { p, r } = await dueling(hosting),
    watcher = await addWatcher(r);
  p.leave();
  r.settle();
  assert.deepEqual(
    [r.guest, watcher].map((g) => [g.online, g.joining]),
    [
      [null, 'TEST'],
      [null, 'TEST'],
    ],
  );
});

test("a spectator is told that it is the host's page that closed", async () => {
  const p = await openGame(),
    r: Room<FakeGame, FakeGame, Game> = await meet(await browser(), await browser());
  r.watch(p.game);
  r.settle();
  r.host.online!.close(true);
  r.settle();
  p.assertSays('online-status', "The host's page closed. If that was a reload, you will rejoin automatically.");
});

/** A guest who still reads a result, while the host's page reloaded and the guest joined again by themselves. */
async function backWhileReading(mode: 'duel' | 'melee') {
  const m = await joined(),
    { p, r } = m;
  r.host.myName = 'Ann';
  r.hostLink.token = r.guestLink.token = 'secret';
  r.host.setMode(mode);
  r.settle();
  r.ready();
  r.run(10);
  destroy(r.host, 1);
  r.runUntil(() => p.game.state === 'over', 'the result is up');
  const host = await browser();
  host.myName = 'Ann';
  r.reload(host);
  assert.equal(p.game.lobby.back?.closed, true);
  p.game.lobby.cancel(false);
  r.join(p.game);
  r.settle();
  return m;
}

test('a guest who is back while they read a result is told that it is the same host', async () => {
  const { p } = await backWhileReading('duel');
  p.assertSays('over', 'Ann is back, and is in the picker.');
});

test('a guest who reads the result of a duel is still told that they lost when the host is back', async () => {
  const { p } = await backWhileReading('duel');
  p.assertStarts('over', 'You lose');
});

test('a guest who reads the result of a melee is still You in it when the host is back', async () => {
  const { p } = await backWhileReading('melee');
  p.assertSays('over', 'You');
  p.assertNeverSays('over', 'Player 2');
});

test('a guest who reads the result of a melee goes on doing so when the host is back', async () => {
  const { p } = await backWhileReading('melee');
  assert.equal(p.game.mode, 'melee');
  p.assertSays('over', 'Ann wins!');
});

test('once a melee is over that somebody left, each ship still says who flew it', async () => {
  const { p, r, them } = await hosting(),
    { game } = p,
    cy = await browser();
  cy.myName = 'Cy';
  r.watch(cy);
  r.settle();
  game.setMode('melee');
  game.online!.melee!.addComputer();
  game.setSkill(playerNumber(3), 'hard');
  r.settle();
  theseReady(r, [game, them, cy]);
  r.run(10);
  them.goingOnline.leave();
  r.settle();
  outOfShips(game.world!, ...game.world!.ships.slice(1));
  r.runUntil(() => game.state === 'over', 'the result is up');
  assert.ok(words(p.hudBox(1)).includes('(CPU)'), p.hudBox(1));
  assert.ok(!words(p.hudBox(2)).includes('(Hard)'), p.hudBox(2));
  assert.ok(words(p.hudBox(3)).includes('(Hard)'), p.hudBox(3));
});

/** A melee that Cy won, in the third seat, and its result on the screen of somebody who only watched it. */
async function watchedCyWin() {
  const p = await openGame(),
    r = await meet<FakeGame, FakeGame, Game | FakeGame>(await browser(), await browser()),
    cy = await browser();
  cy.myName = 'Cy';
  r.watch(cy);
  r.settle();
  r.host.setMode('melee');
  r.settle();
  theseReady(r, [r.host, r.guest, cy]);
  r.watch(p.game);
  r.settle();
  r.run(10);
  const { ships } = r.host.world!;
  outOfShips(r.host.world!, ships[0], ships[1]);
  r.runUntil(() => p.game.state === 'over', 'the result is up');
  return { p, r };
}

test('somebody who gets the seat of a winner, while they still read the result, is not said to have won', async () => {
  const { p, r } = await watchedCyWin();
  r.reload(await browser());
  p.game.lobby.cancel(false);
  r.join(await browser());
  r.settle();
  r.watch(p.game);
  r.settle();
  assert.equal(p.game.online!.me, 2);
  p.assertStarts('over', 'Cy wins!');
});

test('a page kept for Back during an offline match goes on with it', async () => {
  const p = await openGame(),
    [a, b] = p.game.config.ships;
  p.game.startMatch({ ships: [a.id, b.id], humans: [true, false], seed: 1 });
  p.leave(true);
  assert.equal(p.game.state, 'playing');
});

const STILL_OPEN = 'Your opponent left the game. Your room is still open.';

/** A host's duel that the guest has left. */
async function guestGone() {
  const m = await dueling(hosting);
  m.r.guest.goingOnline.leave();
  m.r.settle();
  return m;
}

test('a host who won is still told so once the guest has left the result', async () => {
  const { p, r } = await dueling(hosting);
  hostWins(r);
  r.guest.goingOnline.leave();
  r.settle();
  p.assertStarts('over', 'You win!');
});

test('a host whose guest left in the middle of a fight still has the keys on their own panel', async () => {
  const { p } = await guestGone();
  assert.deepEqual(p.game.playersHere(), [0]);
});

/** What the host hears of the server that matches players up. */
const broker = (p: BareGame, state: 'lost' | 'back' | 'gone') => {
  p.game.lobby.brokerChanged(p.game.lobby.pending!, state);
};

/** The same once the host has moved on to wait for the next guest, who then came, played, and left during a pause. */
async function nextGuestLeftInPause() {
  const m = await guestGone(),
    { p, r } = m;
  alone(p, 1.1);
  p.press('Enter');
  r.join(await browser());
  r.settleTo(() => r.host.online!.sameGame.otherHasOurRules, 'the next guest is there');
  r.ready();
  r.run(5);
  pressAndDeliver(p, r, 'Escape');
  const held = () => p.game.sound['paused'],
    inPause = held();
  r.guest.goingOnline.leave();
  r.settle();
  return { ...m, inPause, afterwards: held() };
}

test('when the guest leaves, the host reads that the room is still open', async () => {
  (await guestGone()).p.assertSays('stopped', STILL_OPEN);
});

test('that screen says when nobody can join just now, and when they can again', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { p } = await guestGone();
  broker(p, 'lost');
  p.assertSays(
    'stopped',
    'Your opponent left the game. Lost touch with the matchmaking server, so nobody can join right now.',
  );
  broker(p, 'back');
  p.assertSays('stopped', STILL_OPEN);
});

test('after the matchmaking server was lost and found again, Enter moves the host on to wait for the next guest', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { p } = await guestGone();
  broker(p, 'lost');
  broker(p, 'back');
  alone(p, 1.1);
  p.press('Enter');
  assert.equal(p.text('online-status'), 'Waiting for your opponent to join...');
  assert.equal(p.text('room-code'), 'TEST');
});

test("the fight stays on the host's screen, standing still, whatever keys were meant for something else", async () => {
  const { p } = await guestGone(),
    then = p.game.world!.time;
  p.down('Enter'); // as the box came up
  p.up('Enter');
  p.press('Escape');
  alone(p, 1.1);
  assert.equal(p.shows('stopped'), true);
  assert.equal(p.game.world!.time, then);
});

test('Enter then moves the host on to wait for the next guest, with the same code', async () => {
  const { p } = await guestGone();
  alone(p, 1.1);
  p.press('Enter');
  p.assertSays('online-status', 'waiting for someone to join with the same code');
  assert.equal(p.text('room-code'), 'TEST');
});

// A pause holds the sound. This has to end it without a frame played, or a hidden host would not hear the next one join.
test('a guest who leaves during a pause frees the sound at once', async () => {
  const { p, inPause, afterwards } = await nextGuestLeftInPause();
  p.assertSays('stopped', 'Your room is still open.');
  assert.deepEqual([inPause, afterwards], [true, false]);
});

test('once the room code dies, the host reads that it has stopped working, and can only go to the menu', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { p } = await nextGuestLeftInPause();
  broker(p, 'gone');
  p.assertSays('stopped', 'Your opponent left the game. Your room code has stopped working.');
  assert.deepEqual(p.buttons('stopped'), ['Back to menu (Enter)']);
});

/** The same once the host has left. */
async function hostLeftResult() {
  const m = await lostAsGuest();
  m.r.host.goingOnline.leave();
  m.r.settle();
  return m;
}

test('a host who leaves starts the score over for whoever plays there next', async () => {
  const { r } = await lostAsGuest();
  r.host.goingOnline.leave();
  assert.deepEqual(r.host.tally.wins, []);
});

test("when the host leaves, the result stays on the guest's screen, and says that they left", async () => {
  const { p } = await hostLeftResult();
  p.assertSays('over', 'Your opponent left the game.');
  p.assertSays('over', 'You lose');
});

test('that result offers only the menu, with nothing left of the connection', async () => {
  const { p } = await hostLeftResult();
  assert.deepEqual(p.buttons('over'), ['Back to menu (Enter)']);
  assert.equal(p.shows('net-info'), false);
});

test('a guest moves on from that result to the menu', async () => {
  const { p } = await hostLeftResult();
  p.game.goingOnline.leaveStranded();
  assert.equal(p.shows('menu'), true);
  assert.equal(p.game.online, null);
});
