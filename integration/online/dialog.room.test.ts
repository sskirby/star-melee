// The host's room in the Play online dialog (dialog.test.ts): who gets its seat, who only watches, waiting for the next
// guest, and closing it.
import { counted, errors } from '../../unit/src/telemetry/fakes/reports.ts'; // (first: see there)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame, type BareGame } from '../support/bare-game.ts';
import { connection, wait, type RoomLink } from '../../unit/src/online/room.ts';
import { FakeConn } from '../../unit/src/online/fakes/peerjs.ts';
import { GOODBYE_MS } from '../../src/online/net.ts';
import { type NetMessage } from '../../src/online/protocol.ts';
import {
  settle,
  later,
  peer,
  peerError,
  status,
  address,
  goTo,
  play,
  types,
  hosting,
  knock,
  knocks,
  knockFails,
  hello,
  connected,
  stepsOf,
} from './dialog.set-up.ts';
import { SPECTATOR } from '../../src/config/players.ts';

const onlineAs = ({ game }: BareGame) => game.online && (game.online.waiting ? 'waiting' : 'playing');

/** Someone in the room leaves it, and says goodbye. */
const leaves = (c: FakeConn) => c.emit('data', { type: 'bye' });

/** A host whose guest has just joined. `code` and `link`: what the room had. */
async function guestJoined() {
  const p = await hosting(),
    code = p.text('room-code'),
    link = p.html('id="invite-link"');
  const first = await knock();
  return { p, code, link, first };
}

/** The same with a spectator too, who plays by the host's config. */
async function alsoWatched() {
  const m = await guestJoined(),
    watcher = await knock();
  watcher.emit('data', hello(m.p.game));
  watcher.emit('data', { type: 'watch' });
  return { ...m, watcher };
}

/** The same once the guest, who had said ready, has left. */
async function guestLeft() {
  const m = await alsoWatched();
  m.p.game.picks[1].ready = true;
  leaves(m.first);
  return m;
}

/** The same after the next guest came, the matchmaking server was lost, and they left too. */
async function nextLeftWithoutServer() {
  const m = await guestLeft(),
    next = await knock();
  peer().drop();
  leaves(next);
  return m;
}

/** The same once the server came and went again, and the code was found taken. */
async function deadCode() {
  const m = await nextLeftWithoutServer();
  peer().emit('open');
  peer().drop();
  await peerError('unavailable-id');
  return m;
}

test('the invite link of a room has its code', async () => {
  const p = await hosting();
  assert.match(p.html('id="invite-link"'), new RegExp(`\\?join=${p.text('room-code')}"`));
});

test('the first to join a room plays, and the host is at the picker', async () => {
  const { p } = await guestJoined();
  assert.equal(onlineAs(p), 'playing');
  assert.equal(p.shows('menu'), true);
});

test('whoever joins a room that has its guest watches', async () => {
  assert.equal((await alsoWatched()).p.game.online!.watcherCount, 1);
});

test('when the guest leaves, the host waits in the dialog with the same code and link', async () => {
  const { p, code, link } = await guestLeft();
  assert.equal(onlineAs(p), 'waiting');
  assert.equal(
    status(p),
    'Your opponent left the game. Your room is still open: waiting for someone to join with the same code...',
  );
  assert.deepEqual([p.text('room-code'), p.html('id="invite-link"')], [code, link]);
  assert.equal(p.shows('net-info'), false);
});

test('a host who waits for the next guest is told who is still watching', async () => {
  const { p } = await guestLeft();
  assert.equal(p.text('room-watchers'), '1 person is still watching.');
  p.assertSays('announcer', '1 person is still watching.');
});

/** The picker as it was last sent to this spectator. */
const lastPickerSent = (watcher: FakeConn) => watcher.sent.at(-1) as Extract<NetMessage, { type: 'view' }>;

test('a spectator of a room that waits for its next guest sees nobody ready', async () => {
  const { watcher } = await guestLeft();
  const { type, waiting, picks } = lastPickerSent(watcher);
  assert.deepEqual([type, waiting, picks.map((pick) => pick.ready)], ['view', true, [false, false]]);
});

test("whoever joins next gets the guest's seat, and plays", async () => {
  const { p } = await guestLeft(),
    next = await knock();
  assert.equal(onlineAs(p), 'playing');
  assert.equal(p.shows('menu'), true);
  assert.deepEqual(types(next).slice(0, 2), ['welcome', 'hello']);
});

test('a guest who leaves while the matchmaking server is gone leaves a host whom nobody can join until it is back', async () => {
  const { p } = await nextLeftWithoutServer();
  assert.ok(
    status(p).startsWith(
      'Your opponent left the game. Lost touch with the matchmaking server, so nobody can join right now',
    ),
    status(p),
  );
  peer().emit('open');
  assert.equal(status(p), 'Waiting for your opponent to join...');
});

test('a code that died while the host waited for the next guest is noticed, and the host is free to host again', async () => {
  const { p } = await deadCode();
  assert.ok(status(p).includes('your room code stopped working'), status(p));
  assert.equal(p.shows('btn-host'), true);
  assert.equal(onlineAs(p), null);
});

test('the spectator of a room whose code died is told goodbye', async () => {
  assert.equal(types((await deadCode()).watcher).at(-1), 'bye');
});

const copyButton = (p: BareGame) => p.html('id="btn-copy-link"');

/** A host who pressed Esc in the match as the guest left, in the same frame before, and again just after. */
async function escAsGuestLeft() {
  const p = await hosting(),
    guest = await knock();
  p.down('Escape');
  p.up('Escape');
  leaves(guest);
  play(p, 0.1);
  p.press('Escape');
  return p;
}

test('for a host who opened the room just now, Enter copies its link', async () => {
  assert.match(copyButton(await hosting()), /autofocus/i);
});

test('an Esc meant for the match as the guest leaves does nothing to the room, then or later', async () => {
  const p = await escAsGuestLeft();
  assert.equal(p.shows('room-code'), true);
  play(p, 1);
  assert.equal(p.shows('room-code'), true);
});

test('a room that comes up unasked, as the guest leaves, takes no Enter', async () => {
  assert.doesNotMatch(copyButton(await escAsGuestLeft()), /autofocus/i);
});

test('an Esc a moment after the guest has left closes the room', async () => {
  const p = await escAsGuestLeft();
  play(p, 1);
  p.press('Escape');
  assert.deepEqual([p.shows('menu'), p.game.online], [true, null]);
});

test('a spectator told that the seat is free joins again, with the same code', async () => {
  const p = await openGame(),
    { game } = p,
    [link, host] = connection();
  goTo('/?join=QWRXYZ&notelemetry=1');
  host.send({ type: 'seat', free: true });
  host.deliver(); // already there as its session begins
  game.goingOnline.connect(link, SPECTATOR, 'QWRXYZ');
  await settle();
  assert.equal(status(p), 'Connecting to the host...');
  assert.deepEqual([game.lobby.joinCode, address()], ['QWRXYZ', '/?join=QWRXYZ&notelemetry=1']);
});

/** A spectator. `view`: the host's picker arrives, saying whether it waits for a player. */
async function spectating() {
  const p = await openGame(),
    { game } = p,
    { link, says } = connected(p, SPECTATOR, 'QWRXYZ');
  const view = (waiting: boolean) => {
    says({
      type: 'view',
      mode: 'duel',
      arena: { hazards: 'normal', rule: null },
      menu: true,
      waiting,
      picks: game.picks.map(({ ship, budget, team }) => ({ ship, ready: false, budget, team })),
    });
    wait(100); // (it draws the host's picker only so often)
  };
  return { p, game, link, says, view };
}

const seatButton = (p: BareGame) => p.shows('btn-take-seat');

/** The same after they asked for the free seat and somebody else was quicker. */
async function tooSlow() {
  const m = await spectating();
  m.view(true);
  m.game.online!.askForSeat();
  m.says({ type: 'seat', free: false });
  return m;
}

test('a spectator has no button for a seat while there is none free', async () => {
  const { p, view } = await spectating();
  view(false);
  p.assertSays('announcer', 'when both players are ready');
  assert.equal(seatButton(p), false);
});

test('a spectator has a button for the seat once it is free', async () => {
  const { p, view } = await spectating();
  view(true);
  assert.equal(seatButton(p), true);
});

test('a spectator who was too slow for the free seat is told, and the button goes with the seat', async () => {
  const { p, view } = await tooSlow();
  assert.equal(p.text('toast'), 'Someone else is already taking that place.');
  view(false);
  assert.equal(seatButton(p), false);
});

/** How often the host has been asked for the seat, in what is still on its way. */
const seatRequests = (link: RoomLink) => link.sending.filter((m) => m.includes('"sit"')).length;

test('a spectator can ask for a seat again, and joins as the player with the same code', async () => {
  const { p, game, link, says, view } = await tooSlow();
  view(false);
  view(true);
  game.online!.askForSeat();
  assert.equal(seatRequests(link), 2, 'both presses ask the host');
  says({ type: 'seat', free: true });
  await settle();
  assert.equal(status(p), 'Connecting to the host...');
  assert.equal(game.lobby.joinCode, 'QWRXYZ');
});

/** A host with a spectator, whose guest has left and who then pressed Cancel. `late`: someone who joined just then. */
async function cancelled() {
  const p = await hosting(),
    room = peer(),
    guest = await knock(),
    watcher = await knock();
  leaves(guest);
  assert.equal(p.shows('room-code'), true);
  p.game.goingOnline.leave();
  const stillOpen = !room.destroyed,
    late = await knock();
  return { p, room, watcher, late, stillOpen };
}

test('Cancel in a room that waits for its next guest says goodbye to the spectators, and goes to the menu', async () => {
  const { p, watcher } = await cancelled();
  assert.equal(types(watcher).at(-1), 'bye');
  assert.deepEqual([p.shows('menu'), p.game.online], [true, null]);
});

test('a cancelled room stays open until the goodbye has had time to arrive, and then closes', async () => {
  const { room, stillOpen } = await cancelled();
  assert.equal(stillOpen, true);
  await later(GOODBYE_MS);
  assert.equal(room.destroyed, true);
});

test('someone who joins just as the host cancels is not let in', async () => {
  const { p, late } = await cancelled();
  await later(GOODBYE_MS);
  assert.deepEqual([p.shows('menu'), p.game.online, late.open], [true, null, false]);
});

test('a host hears when someone could not get through, and keeps waiting (counted, not reported as an error)', async () => {
  const p = await hosting();
  await knockFails();
  assert.ok(
    status(p).includes('Someone tried to join, but their connection never opened') &&
      status(p).includes('Still waiting'),
    status(p),
  );
  assert.equal(p.shows('room-code'), true);
  // From the host's side a joiner who gave up looks the same as a blocked network: only counted.
  assert.deepEqual([counted, errors], [['online/hosting', 'online/knock-failed/negotiation-failed'], []]);
});

test('a second knock while the first has not opened takes the seat: the joiner who tried again is let in, not told "full"', async () => {
  const p = await hosting(),
    first = knocks(), // never opens: they gave up
    second = await knock();
  assert.ok(p.game.online);
  assert.deepEqual([first.sent, second.sent[0]], [[], { type: 'welcome', role: 'play' }]);
});

test('a host who leaves the room after a guest has gone is told once', async () => {
  const { p } = await guestLeft(),
    steps = stepsOf(p);
  p.game.goingOnline.leave();
  assert.deepEqual(steps, [['left', 'not-applicable']]);
});
