// Players online who look away from the game, and what the tab then says. Rooms as in unit/src/online/online.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { room, browser, wait, Room } from './room.ts';
import type { FakeGame } from './fakes/game.ts';
import {
  allPaused,
  duelUnderway,
  goesOnAlone,
  inStep,
  pause,
  resume,
  standsStill,
  states,
  watchedDuel,
  watchedRoom,
} from './online-room.ts';

test('the pause of a page that went out of sight gets through though its first keys were lost', async () => {
  const r = await duelUnderway();
  r.guestLink.loses = (m) => m.type === 'in';
  r.guest.hide();
  r.settle();
  // The word that they are away comes on the channel that loses nothing, and pauses the match by itself.
  r.host.tick(1 / 60);
  assert.deepEqual([r.host.online!.fight.hostTicks!.paused, r.host.online!.fight.hostTicks!.pausedBy], [true, 1]);
  r.guestLink.loses = () => false;
  r.pass(1);
  r.run(30);
  assert.equal(r.host.online!.fight.hostTicks!.paused, true);
  r.guest.hide(false);
  r.run(10);
  resume(r.host);
  r.run(30);
  assert.ok(
    !r.host.online!.fight.hostTicks!.paused && !r.guest.online!.fight.hostTicks!.paused,
    'and is no reason to pause again',
  );
  inStep(r);
});

const bothPaused = (r: Room) => [r.host, r.guest].map((g) => g.online!.fight.hostTicks!.paused);

/** A duel that the guest has played a second ahead of hearing from the host. */
async function guestAhead(): Promise<Room> {
  const r = await duelUnderway();
  goesOnAlone(r.guest, 60);
  return r;
}
/** The player looks away and straight back, this many times. */
function looksAwayAndBack(g: FakeGame, times: number): void {
  for (let i = 0; i < times; i++) for (const hidden of [true, false]) g.hide(hidden);
}
/** ...then looked away and back, over and over, and once for a moment. */
async function lookedAway(): Promise<Room> {
  const r = await guestAhead();
  looksAwayAndBack(r.guest, 5);
  r.guest.hide();
  r.run(5);
  r.guest.hide(false);
  r.run(60);
  return r;
}
/** ...then looked away at the moment the host went on. */
async function lookedAwayAsHostWentOn(): Promise<Room> {
  const r = await lookedAway();
  resume(r.host);
  r.host.tick(1 / 60);
  r.guest.hide();
  r.run(60);
  r.guest.hide(false);
  r.run(60);
  return r;
}
/** The guest's own pause comes while the match still stands: it has yet to play the host's going on as it comes back. */
async function hostWentOnUnseen(): Promise<Room> {
  const r = await lookedAwayAsHostWentOn();
  goesOnAlone(r.host, 8);
  resume(r.host);
  r.host.tick(1 / 60);
  r.guest.hide();
  r.run(20);
  return r;
}

test('looking away again and again takes a player no further ahead of the other', async () => {
  const r = await guestAhead();
  const hostTicks = r.guest.online!.fight.hostTicks!,
    sent = hostTicks.scheduledTo;
  looksAwayAndBack(r.guest, 5);
  assert.equal(hostTicks.scheduledTo, sent + 1);
});

test('a player who looked away for a moment finds the match paused', async () => {
  const r = await lookedAway();
  assert.deepEqual(bothPaused(r), [true, true]);
});

test('looking away as the other player goes on still ends in a pause', async () => {
  const r = await lookedAwayAsHostWentOn();
  assert.deepEqual(bothPaused(r), [true, true]);
});

test("a guest who looks away before it has played the host's going on still pauses the match", async () => {
  const r = await hostWentOnUnseen();
  assert.equal(r.guest.online!.fight.hostTicks!.paused, true);
  r.guest.hide(false);
  const at = r.guest.world!.time;
  r.run(120);
  assert.deepEqual(bothPaused(r), [true, true]);
  assert.ok(r.guest.world!.time - at < 0.5, `${r.guest.world!.time - at}`);
});

test('a host out of sight as its guest leaves is known to be away, and to be back', async () => {
  const r = await watchedDuel();
  const watcher = r.watchers[0].online!;
  r.guest.hide();
  r.host.hide();
  r.settle();
  assert.deepEqual(watcher.away, [true, true]);
  r.guest.goingOnline.leave();
  r.settle();
  assert.deepEqual(
    [watcher.away, r.host.online!.away],
    [
      [true, false],
      [true, false],
    ],
    'and the guest is nobody now',
  );
  r.host.hide(false);
  r.settle();
  assert.deepEqual(
    [watcher.away, r.host.online!.away],
    [
      [false, false],
      [false, false],
    ],
  );
});

test('a pause by a player who looked away before the match, or in the last one, is not put down to that', async () => {
  const r = await room();
  r.guest.hide();
  r.settle();
  r.guest.hide(false);
  r.ready();
  r.run(30);
  pause(r.guest);
  r.run(30);
  assert.deepEqual([r.host.online!.fight.hostTicks!.pausedBy, r.host.online!.match!.wentAway], [1, [false, false]]);
});

/** The host looks elsewhere, and the guest is ready in the picker. */
async function readyUnseen(): Promise<Room> {
  const q = await room();
  q.host.hide();
  q.guest.online!.setReady();
  q.settle();
  return q;
}
/** The host has looked elsewhere since a guest left, and another came. */
async function cameUnseen() {
  const q = await room();
  q.host.hide();
  q.guest.goingOnline.leave();
  q.settle();
  const next = await browser();
  q.join(next);
  q.settleTo(() => q.host.online!.sameGame.otherHasOurRules, 'the next guest is in');
  return { q, next };
}
/** The guest is ready, which the host's tab says, and then changes this. */
function readyAndThen(q: Room, next: FakeGame, change: () => void) {
  next.online!.setReady();
  q.settle();
  assert.equal(q.host.notices.at(-1), 'Opponent is ready');
  change();
  q.settle();
}

test('a match that begins while the host looks elsewhere is paused for that', async () => {
  const q = await readyUnseen();
  q.host.online!.setReady();
  q.settle();
  q.run(5);
  assert.deepEqual(
    q.all((g) => g.online!.match!.wentAway),
    [
      [true, false],
      [true, false],
    ],
  );
});

test('the tab of a player who looks elsewhere says that the other is ready in the picker', async () => {
  const q = await readyUnseen();
  assert.deepEqual(q.host.notices, ['Opponent is ready']);
});

test('the tab takes it back when the other changes ship', async () => {
  const q = await readyUnseen();
  q.guest.pick({ ship: q.guest.config.ships[7].id });
  q.settle();
  assert.deepEqual(q.host.notices, []);
});

test('the tab takes it back when the other, ready, leaves', async () => {
  const q = await readyUnseen();
  q.guest.goingOnline.leave();
  q.settle();
  assert.deepEqual(q.host.notices, []);
});

// One who came meanwhile is still news, until the host has looked.
for (const [what, change, says] of [
  ['changes ship', (g: FakeGame) => g.pick({ ship: g.config.ships[7].id }), 'Opponent joined!'],
  ['changes the mode', (g: FakeGame) => g.setMode('gauntlet'), 'Your partner has joined!'],
  ['changes the hazards', (g: FakeGame) => g.setArena({ hazards: 'high' }), 'Opponent joined!'],
] as const) {
  test(`a tab not looked at since a guest came says again that they came when they are ready no more, as one ${what}`, async () => {
    const { q, next } = await cameUnseen();
    readyAndThen(q, next, () => change(next));
    assert.equal(q.host.notices.at(-1), says);
  });
}

test('a tab looked at since a guest came says nothing once they are ready no more', async () => {
  const { q, next } = await cameUnseen();
  next.setArena({ hazards: 'high' });
  q.settle();
  q.host.hide(false);
  q.host.hide();
  readyAndThen(q, next, () => next.setArena({ hazards: 'normal' }));
  assert.deepEqual(q.host.notices, []);
});

/** The page wakes after `seconds` asleep: its clock has jumped, and its timer runs before it reads what came meanwhile. */
function wakesAfter(g: FakeGame, seconds: number): void {
  const online = g.online!;
  for (const from of [online.other, ...online.spectators.list]) from.heard -= seconds * 1000;
  online.inTouch.lastBeat -= seconds * 1000;
  wait(1000);
}

/** A watched duel whose guest has looked away, so the host waits. */
async function waitingForGuest(): Promise<Room> {
  const r = await watchedDuel();
  r.guest.hide();
  r.settle();
  return r;
}

test('a host whose page slept while it waited for a player who is away drops no spectator', async () => {
  const r = await waitingForGuest();
  wakesAfter(r.host, r.host.config.net.awaySeconds * 2); // longer than any silence is put up with
  assert.deepEqual([r.host.online!.spectators.list.length, r.host.state], [1, 'playing']);
});

test('a host waiting for a player who is away gives a silent spectator no longer than usual', async () => {
  const r = await waitingForGuest();
  const host = r.host.online!;
  clearInterval(r.watchers[0].online!.inTouch.pingTimer); // says nothing more, and doesn't hang up either
  r.pass(r.host.config.net.connectTimeoutSeconds);
  assert.deepEqual([host.spectators.list.length, r.host.state], [0, 'playing']);
});

/** ...and that guest and the host are ready, so the match begins. */
async function begunUnseen() {
  const { q, next } = await cameUnseen();
  q.ready();
  return { q, next };
}

test('a guest is told as it joins that the host looks elsewhere', async () => {
  const { next } = await cameUnseen();
  assert.equal(next.online!.theirAway, true);
});

test('the tab of a host who looks elsewhere says that an opponent came, and then that they are ready', async () => {
  const { q } = await begunUnseen();
  assert.deepEqual(q.host.notices, ['Opponent joined!', 'Opponent is ready']);
});

test('a match that begins while a player looks elsewhere is paused from the start', async () => {
  const { q, next } = await begunUnseen();
  q.run(60);
  assert.deepEqual([next.state, next.online!.fight.hostTicks!.paused], ['playing', true]);
  assert.ok(next.world!.time < 0.5);
});

/** A duel whose guest's phone has gone to sleep: out of sight, and nothing more from it gets through. */
async function phoneAsleep(): Promise<Room> {
  const r = await duelUnderway();
  r.guest.hide();
  r.settle();
  r.guestLink.silence();
  return r;
}

test('a sleeping phone is waited for longer than a silent player', async () => {
  const r = await phoneAsleep();
  const { awaySeconds, connectTimeoutSeconds } = r.host.config.net;
  r.pass(connectTimeoutSeconds);
  assert.ok(!r.host.goingOnline.stranded);
  assert.ok(
    r.host.online!.inTouch.givesUpIn! > awaySeconds - connectTimeoutSeconds - 2,
    `${r.host.online!.inTouch.givesUpIn}`,
  );
});

test('a phone that wakes does not take the others for gone, and is then given the usual time again', async () => {
  const r = await phoneAsleep();
  const { connectTimeoutSeconds } = r.host.config.net;
  r.pass(connectTimeoutSeconds);
  wakesAfter(r.guest, connectTimeoutSeconds);
  assert.ok(!r.guest.goingOnline.stranded);
  r.guestLink.loses = () => false;
  r.guest.hide(false);
  r.pass(2);
  assert.deepEqual(states(r), ['playing', 'playing']);
  assert.equal(r.host.online!.inTouch.patience, connectTimeoutSeconds * 500, 'back to the usual');
});

test('a sleeping phone is not waited for for ever', async () => {
  const r = await phoneAsleep();
  r.pass(r.host.config.net.awaySeconds + 1);
  standsStill(r.host, 'Lost the connection to your opponent.', { waiting: true });
});

test('only a player says that they looked away, or the host for both to a spectator', async () => {
  const r = await watchedRoom();
  r.host.online!.receive({ type: 'away', who: 0, away: true });
  r.guest.online!.receive({ type: 'away', who: 1, away: true });
  r.guest.online!.receive({ type: 'away', who: 0, away: 'yes' });
  r.watchers[0].online!.receive({ type: 'away', who: 2, away: true });
  for (const g of r.all((g) => g)) assert.deepEqual([g.online!.away, [...g.online!.odd]], [[false, false], ['away']]);
});

for (const who of ['host', 'guest'] as const) {
  /** A duel with a spectator, a second after the page of the player named `gone` went out of sight. `at`: where the fight stopped. */
  const outOfSight = async () => {
    const r = await watchedDuel();
    const gone = r[who],
      stays = who === 'host' ? r.guest : r.host,
      me = gone.online!.me as 0 | 1;
    gone.hide();
    r.run(60);
    return { r, gone, stays, me, at: stays.world!.time };
  };
  /** ...and then back. */
  const backInSight = async () => {
    const away = await outOfSight();
    away.gone.hide(false);
    away.r.run(60);
    return away;
  };

  test(`a ${who} whose page goes out of sight pauses the match, and everyone knows who`, async () => {
    const { r, stays, me } = await outOfSight();
    assert.deepEqual(
      [stays.online!.fight.hostTicks!.paused, stays.online!.fight.hostTicks!.pausedBy, stays.online!.theirAway],
      [true, me, true],
    );
    assert.equal(r.watchers[0].online!.away[me], true);
  });

  test(`a ${who} out of sight is waited for long past the time a silent player gets, as its page still answers`, async () => {
    const { r, stays, at } = await outOfSight();
    r.pass(r.host.config.net.awaySeconds * 2);
    r.run(30);
    assert.equal(stays.world!.time, at);
  });

  test(`the match is still paused once the ${who} is back, and both know that they were away`, async () => {
    const { r, gone, stays, me, at } = await backInSight();
    assert.ok(allPaused(r));
    assert.deepEqual(
      [stays.online!.theirAway, stays.online!.match!.wentAway[me], gone.online!.match!.wentAway[me]],
      [false, true, true],
    );
    assert.equal(gone.world!.time, at);
  });

  test(`the match goes on in step once someone resumes it after the ${who} came back`, async () => {
    const { r, stays, me, at } = await backInSight();
    resume(stays);
    r.run(60);
    assert.ok(r.all((g) => g).every((g) => !g.online!.fight.hostTicks!.paused && !g.online!.match!.wentAway[me]));
    assert.ok(stays.world!.time > at);
    inStep(r);
  });
}
