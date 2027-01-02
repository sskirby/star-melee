// A guest lost in a gauntlet for two online (src/online/online-gauntlet.ts), who comes back or doesn't, also once the room code no longer works.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../telemetry/fakes/reports.ts'; // (first: see there)
import { browser, room, wait, Room, type RoomLink } from './room.ts';
import { allPaused, backAgain, pause, resume, tickUntil, bothTakeFirst } from './online-room.ts';
import type { NetLink } from '../../../src/online/net.ts';
import { OnlineLobby } from '../../../src/online/online-lobby.ts';
import { run, win, inStep, finishAlone, odd, tell, watchedRun } from './online-gauntlet.set-up.ts';
import { assertSays } from '../../support/says.ts';
import { PLAYER_1, PLAYER_2 } from '../../../src/config/players.ts';
import { matchMessage } from '../../../src/online/match-under-way.ts';

/** A run in its second fight, as its host would tell it to a guest that it takes back in, and such a `guest`, who hears it with this change. */
async function takenBack() {
  const r = await run();
  win(r, 9, 9);
  bothTakeFirst(r);
  r.run(10);
  const s = await room();
  s.guestLink.back = true;
  const send = (change: object = {}) => {
    const m = JSON.parse(JSON.stringify(matchMessage(r.host.online!, { withWorld: true })));
    tell(s.guest, { ...m, ...change });
  };
  return { guest: s.guest, start: r.host.online!.match!.start, send };
}

test('a run that a guest is sent back into is checked', async () => {
  const { guest, start, send } = await takenBack();
  for (const bad of [
    { taken: undefined },
    { taken: [] },
    { taken: [[0, 9]] },
    { taken: [[0]] },
    { start: { ...start, at: 'now' } },
    { start: { ...start, at: undefined } },
  ])
    send(bad);
  assert.equal(guest.state, 'menu');
  send();
  assert.deepEqual([guest.state, guest.coop.run!.won], ['playing', 1]);
});

/** Both ships came through the first fight, the guest picked, and was then lost. */
async function lostBetween(): Promise<Room> {
  const r = await watchedRun();
  win(r, 9, 5);
  r.guest.coop.choose(PLAYER_2, 0);
  r.settle();
  r.hostLink.drop();
  r.settle();
  return r;
}
/** ...and came back after the host had picked and waited ten minutes. */
async function backBetween() {
  const r = await lostBetween();
  r.host.coop.choose(PLAYER_1, 1);
  r.pass(600);
  const back = await backAgain(r);
  return { r, back };
}
/** ...and picked, so the second fight is under way. */
async function secondFight(): Promise<Room> {
  const { r, back } = await backBetween();
  back.coop.choose(PLAYER_2, 0);
  r.settle();
  r.run(40);
  return r;
}

test('a guest lost between two fights has its pick open again', async () => {
  const r = await lostBetween();
  assert.deepEqual(
    [r.host, ...r.watchers].map((g) => g.coop.run!.picked),
    [
      [null, null],
      [null, null],
    ],
  );
});

test('a host waits for a guest lost in a run for as long as it takes', async () => {
  const r = await lostBetween();
  r.host.coop.choose(PLAYER_1, 1);
  r.pass(600);
  assert.deepEqual(
    [r.host.state, r.host.online!.lostGuest, r.host.online!.inTouch.givesUpIn],
    ['between', 'lost', null],
  );
});

test("a guest lost between two fights comes back to the run as it stands, with the host's pick", async () => {
  const { back } = await backBetween();
  assert.deepEqual([back.state, back.coop.run!.picked], ['between', [1, null]]);
});

test('a guest back between two fights picks, and the next fight is in step', async () => {
  const r = await secondFight();
  inStep(r);
});

test("the fight after a return counts as any other: a pause in it is nobody's return", async () => {
  const { r, back } = await backBetween();
  assert.deepEqual(
    r.all((g) => g.online!.match!.resumed),
    [false, false, false],
    'there is nothing to resume between fights',
  );
  back.coop.choose(PLAYER_2, 0);
  r.settle();
  pause(r.host);
  r.runUntil(() => allPaused(r), 'all paused');
  assert.deepEqual(
    r.all((g) => g.online!.match!.resumed),
    [false, false, false],
  );
});

test('a fight of a run stands still while its lost guest is away', async () => {
  const r = await secondFight();
  r.hostLink.drop();
  const { tick } = r.host.online!.fight.hostTicks!;
  r.run(60);
  assert.equal(r.host.online!.fight.hostTicks!.tick, tick);
});

test('a guest back in the middle of a fight of a run finds it paused, and it goes on in step', async () => {
  const r = await secondFight();
  r.hostLink.drop();
  r.run(60);
  const back = await backAgain(r);
  assert.equal(r.host.online!.fight.hostTicks!.paused, true);
  resume(back);
  r.run(60);
  inStep(r);
  assert.deepEqual(odd(r), [[], [], []]);
});

test('a guest who is back to watch before the host noticed that they were lost gets the seat as the host carries on', async () => {
  const r = await run(),
    { host } = r;
  r.guestLink.loses = () => true; // their browser crashed
  wait(500);
  const back = await browser();
  r.watch(back, { token: 'secret' });
  tickUntil(host, () => host.online!.gauntlet.mayCarryOn, 'the host may carry on');
  host.online!.gauntlet.carryOn();
  r.settle();
  assert.deepEqual([host.online!.gauntlet.covered, back.joining], [true, 'TEST']);
});

/** A run, and the host's dialog, which hears from the matchmaking server. */
async function withLobby() {
  const r = await run(),
    { host } = r,
    lobby = new OnlineLobby(host);
  const server = (state: 'lost' | 'gone' | 'back') => lobby.brokerChanged(r.hostLink as unknown as NetLink, state);
  return { r, host, server };
}
/** ...whose room code stopped working before the guest was lost. */
async function deadCodeThenLost() {
  const run = await withLobby();
  run.r.hostLink.broker = 'gone';
  run.r.hostLink.drop();
  return run;
}

test('a host is not told that its room code stopped working while both play', async () => {
  const { r, host, server } = await withLobby();
  r.hostLink.broker = 'lost';
  server('gone');
  assert.equal(host.online!.guestSeat.noWayBack, '');
});

test('a host who waits for a guest is told once nobody can join with the room code any more, and not before', async () => {
  const { r, host, server } = await withLobby();
  r.hostLink.broker = 'lost';
  server('gone');
  r.hostLink.drop();
  server('lost');
  assert.equal(host.online!.guestSeat.noWayBack, '');
  server('gone');
  assert.equal(
    host.online!.guestSeat.noWayBack,
    'Your partner lost the connection, and nobody can join with your room code any more.',
  );
});

test('the notice of a dead room code goes once the matchmaking server can be reached again after all', async () => {
  const { r, host, server } = await withLobby();
  r.hostLink.drop();
  server('gone');
  assert.notEqual(host.online!.guestSeat.noWayBack, '');
  server('back');
  assert.equal(host.online!.guestSeat.noWayBack, '');
});

test('a room code that stopped working before the guest was lost is told of as they go', async () => {
  const { host } = await deadCodeThenLost();
  assertSays(host.online!.guestSeat.noWayBack, 'nobody can join');
});

// Their seat is kept, for when the server does come back.
test('a guest lost while the room code did not work gets back in once it does', async () => {
  const { r, host, server } = await deadCodeThenLost();
  server('back');
  assert.equal(host.online!.guestSeat.noWayBack, '');
  await backAgain(r);
  assert.equal(r.guest.state, 'playing');
});

test('a seat that could not be kept for the guest stays closed once the matchmaking server is back', async () => {
  const { r, host, server } = await withLobby();
  r.hostLink.token = '';
  r.hostLink.drop();
  server('back');
  assertSays(host.online!.guestSeat.noWayBack, 'nobody can join');
});

/** ...whose guest said goodbye, and then the room code stopped working. */
async function deadCodeAfterGoodbye() {
  const run = await withLobby(),
    { r } = run;
  r.guest.goingOnline.leave();
  r.settle();
  r.hostLink.broker = 'gone';
  run.server('gone');
  return run;
}

test('a host whose guest left is told too once nobody can join with the room code', async () => {
  const { host } = await deadCodeAfterGoodbye();
  assert.equal(
    host.online!.guestSeat.noWayBack,
    'Your partner left the game. Nobody can join with your room code any more.',
  );
});

test('at the end of a run flown on with a dead room code, the host is told to host again', async () => {
  const { host } = await deadCodeAfterGoodbye();
  host.online!.gauntlet.carryOn();
  finishAlone(host, 0, 0);
  assert.equal(
    host.goingOnline.stranded!.reason,
    'Your partner left the game. Your room code has stopped working too, so host again and send the new one.',
  );
});

/** Counts how often the host closes the seat on this link from now on. */
function seatClosings(link: RoomLink) {
  const made = { count: 0 };
  const { closeSeat } = link;
  link.closeSeat = function () {
    made.count++;
    return closeSeat.call(this);
  };
  return made;
}

test('nobody new gets the seat of a run whose guest left', async () => {
  const r = await run();
  const closed = seatClosings(r.hostLink);
  r.hostLink.token = '';
  r.hostLink.drop();
  assert.deepEqual([closed.count, r.host.online!.lostGuest], [1, 'lost']);
});
