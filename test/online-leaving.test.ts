// Players who leave a room, whose connection closes or who go silent: who gets their seat, and what is left on the others' screens. Rooms as in test/online.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { room, browser, shipped, Room } from './room.ts';
import type { FakeGame } from './fakes/game.ts';
import { assertSays, assertStarts, destroy, duelUnderway, finish, inStep, readies, standsStill, states, waitsForGuest, width } from './online-room.ts';

/** A duel whose connection has closed. */
async function connectionClosed(): Promise<Room> {
  const r = await duelUnderway();
  r.hostLink.drop();
  return r;
}

test('the connection closing mid-match ends the host\'s game, says so, and keeps the room open for another player', async () => {
  const r = await connectionClosed();
  standsStill(r.host, 'Your opponent left the game.', { waiting: true });
});

test('the connection closing mid-match ends the guest\'s game, says so, and the guest may come back', async () => {
  const r = await connectionClosed();
  standsStill(r.guest, 'Lost the connection to your opponent.', { keepInvite: true });
});

test('a match that the connection closing ended stays standing still', async () => {
  const r = await connectionClosed(), at = r.host.world!.time;
  r.run(30);
  assert.equal(r.host.world!.time, at);
});

test('a host that goes on from there waits for another player', async () => {
  const r = await connectionClosed();
  r.host.waitForNext();
  waitsForGuest(r.host, 'Your opponent left the game.');
});

test('the other player gone silent mid-match ends the game once it has lasted past the limit, and says so', async () => {
  const r = await duelUnderway();
  const limit = r.host.config.net.connectTimeoutSeconds / 2;
  r.pass(3 * limit);
  assert.deepEqual(states(r), ['playing', 'playing'], 'pings are enough to stay');
  // The guest's browser has stopped: nothing comes from it, and nothing says it has gone.
  r.guestLink.loses = () => true;
  r.pass(limit);
  assert.equal(r.host.state, 'playing');
  r.pass(1);
  standsStill(r.host, 'Lost the connection to your opponent.', { waiting: true });
  r.pass(1);
  standsStill(r.guest, 'Lost the connection to your opponent.', { keepInvite: true }); // hung up on, but it may come back
  const waiting = r.host.online!;
  r.hostLink.seatFree = false; // someone is on their way to it, so whoever comes now watches
  r.watch(await browser());
  r.settle();
  const theirs = r.watch(await browser());
  r.settle();
  assert.equal(waiting.watcherCount, 2);
  theirs.loses = () => true;
  r.pass(3 * limit);
  assert.equal(r.host.online, waiting, 'nobody to have gone quiet while it waits');
  assert.equal(waiting.watcherCount, 1, 'but the spectator who has is dropped');
});

test('a spectator who loses the host, whether the connection closed or went silent, joins again by themself, and the match goes on without them', async () => {
  for (const silent of [false, true]) {
    const r = await room();
    const theirs = r.watch(await browser());
    r.settle();
    r.ready();
    r.run(30);
    const [watcher] = r.watchers;
    assert.equal(watcher.state, 'playing');
    if (silent) {
      theirs.loses = theirs.other.loses = () => true;
      r.pass(r.host.config.net.connectTimeoutSeconds / 2 + 1);
    } else theirs.drop();
    r.settle();
    assert.deepEqual([watcher.joining, watcher.left], ['TEST', { keepInvite: true }]);
    assert.deepEqual([r.host, r.guest].map((g) => [g.state, g.online!.watcherCount]), [['playing', 0], ['playing', 0]]);
  }
});

test('a spectator or a guest whose game breaks can use the invite link again', async (t) => {
  t.mock.method(console, 'error', () => {}); // what broke is logged there
  const r = await room();
  const watcher = await browser();
  r.watch(watcher);
  r.settle();
  for (const g of [watcher, r.guest]) g.online!.playable(() => { throw new Error('a broken world'); });
  const reason = 'Something went wrong in the online game, so it ended.';
  assert.deepEqual([watcher.left, r.guest.left], [{ reason, keepInvite: true }, { reason, keepInvite: true }]);
});

test('when the host leaves, the guest and the spectators are told, and the connection closing after that changes nothing', async () => {
  const r = await room();
  r.watch(await browser());
  r.settle();
  r.ready();
  r.host.leaveOnline();
  r.settle();
  assert.ok(r.links.every((l) => !l.closed), 'open until the goodbye has had time to arrive');
  assert.deepEqual(r.host.left, {}, 'nothing to tell who left');
  standsStill(r.guest, 'Your opponent left the game.');
  standsStill(r.watchers[0], 'The host left, so the game is over.');
  for (const g of [r.guest, r.watchers[0]]) g.leaveOnline();
  // Those who left play on their own when the connection, kept open for the goodbye, closes.
  r.all((g) => { g.left = null; g.state = 'playing'; });
  r.pass(1);
  assert.ok(r.links.every((l) => l.closed));
  assert.deepEqual(r.all((g) => [g.left, g.state]), r.all(() => [null, 'playing']));
});

/**
 * A match with a spectator that the guest then left. The first guest has other config than the host, the next has not:
 * nothing of one is taken for the other's.
 */
async function guestLeft() {
  const r = await room({ host: width(3000), guest: {} });
  r.watch(await browser());
  r.settleTo(() => r.host.online!.watcherCount === 1, 'the spectator watches');
  const first = r.guest;
  r.ready();
  r.run(30);
  assert.deepEqual(states(r), ['playing', 'playing', 'playing']);
  first.leaveOnline();
  r.settle();
  return { r, first, watcher: r.watchers[0] };
}
/** ...and the host has gone on to wait for another, long enough for the old connection to close. */
async function hostWaiting() {
  const left = await guestLeft(), { r } = left;
  r.host.waitForNext();
  r.pass(r.host.config.net.connectTimeoutSeconds); // the spectator's pings are answered meanwhile
  return left;
}
/** ...and someone else came to watch while the next guest was on their way to the seat. */
async function nextOnTheWay() {
  const waiting = await hostWaiting(), { r } = waiting;
  r.hostLink.seatFree = false;
  r.watch(await browser());
  r.settleTo(() => r.host.online!.watcherCount === 2, 'the second spectator watches');
  return waiting;
}
/** ...who has joined. */
async function nextJoined() {
  const waiting = await nextOnTheWay(), { r } = waiting;
  const next = await browser();
  r.join(next);
  r.settleTo(() => next.online?.settled === true && r.host.online!.guestConfig === r.host.online!.configHash, 'the next guest has the host\'s config');
  return { ...waiting, next };
}
/** ...and played. */
async function nextPlaying() {
  const joined = await nextJoined(), { r } = joined;
  r.host.pick({ ship: r.host.config.ships[4].id });
  r.settle();
  r.ready();
  r.run(60);
  return joined;
}

test('a guest who leaves mid-match is out of the game', async () => {
  const { first } = await guestLeft();
  assert.deepEqual([first.online, first.left], [null, {}]);
});

test('a host whose guest leaves mid-match keeps its room open', async () => {
  const { r } = await guestLeft();
  standsStill(r.host, 'Your opponent left the game.', { waiting: true });
});

test('spectators watch on from the picker when the guest leaves mid-match, and are told', async () => {
  const { r, watcher } = await guestLeft();
  assert.deepEqual([watcher.state, watcher.online!.waiting, watcher.online!.lock, r.host.online!.watcherCount], ['menu', true, null, 1]);
  assertSays(watcher.toastText, 'The other player left');
});

test('a host waiting for another player cannot start a match', async () => {
  const { r } = await guestLeft();
  r.host.waitForNext();
  waitsForGuest(r.host, 'Your opponent left the game.');
  r.host.online!.setReady(); // (it can't from the dialog)
  assert.equal(r.host.state, 'menu');
});

test('spectators stay with a host who waits, however long', async () => {
  const { r, watcher } = await hostWaiting();
  assert.deepEqual([r.host.online!.waiting, watcher.online!.waiting], [true, true]);
});

test('a spectator who comes while the next guest is on their way hears that the room waits', async () => {
  const { r } = await nextOnTheWay();
  assert.ok(r.watchers[1].online!.waiting);
});

test('the next to join gets the seat, under the host\'s tweaks', async () => {
  const { r, next } = await nextJoined();
  assert.equal(next.config.game.arena.width, 3000);
  assert.deepEqual(r.all((g) => g.online!.waiting), [false, false, false, false]);
});

test('everyone is in the picker, with both spectators counted, once the next guest joins', async () => {
  const { r } = await nextJoined();
  assert.deepEqual(r.all((g) => g.online!.watcherCount), [2, 2, 2, 2]);
  assert.deepEqual(r.all((g) => g.state), ['menu', 'menu', 'menu', 'menu']);
});

test('a match with the next guest stays in step, and the first is not in it', async () => {
  const { r, first } = await nextPlaying();
  inStep(r);
  assert.equal(first.online, null);
});

// And again: the room outlasts any number of guests.
test('a second guest leaving mid-match leaves the room open too', async () => {
  const { r, next } = await nextPlaying();
  next.leaveOnline();
  r.settle();
  standsStill(r.host, 'Your opponent left the game.', { waiting: true });
});

test('spectators are told when the host leaves the room it kept open', async () => {
  const { r, next } = await nextPlaying();
  next.leaveOnline();
  r.settle();
  r.host.leaveOnline();
  r.settle();
  assert.deepEqual(r.watchers.map((w) => w.left), Array(2).fill({ reason: 'The host left, so the game is over.' }));
});

/** A guest's browser crashed, and they are back before the host has noticed, after a first try that crashed too. */
async function crashedAndBack() {
  const r = await duelUnderway();
  const fan = await browser(), dead = await browser(), back = await browser();
  r.watch(fan);
  r.settle();
  r.pass(2);
  r.guestLink.loses = () => true; // nothing comes from the crashed browser, and nothing says it has gone
  r.pass(2);
  r.watch(dead);
  r.pass(1);
  r.watch(back); // the old connection still holds the seat
  r.pass(3);
  return { r, fan, dead, back };
}
/** ...and then the host noticed. */
async function crashNoticed() {
  const crash = await crashedAndBack();
  crash.r.pass(crash.r.host.config.net.connectTimeoutSeconds / 2);
  return crash;
}

test('a guest back before the host has noticed the crash watches meanwhile', async () => {
  const { back } = await crashedAndBack();
  assert.equal(back.online!.watching, true);
});

test('once the host has noticed the crash, the returned guest joins the free seat by itself', async () => {
  const { r, back } = await crashNoticed();
  assert.ok(r.host.online!.waiting);
  assert.deepEqual([back.online, back.joining, back.left], [null, 'TEST', { keepInvite: true }]);
  assertSays(back.toastText, 'you are joining to play');
});

test('once the host has noticed a crash, whoever came to watch stays', async () => {
  const { fan } = await crashNoticed();
  assert.deepEqual([fan.online!.waiting, fan.joining], [true, null]);
});

// (Two at once would throw each other out.)
test('only the latest try from a crashed browser is sent to the seat', async () => {
  const { dead } = await crashNoticed();
  assert.equal(dead.joining, null);
});

test('someone who knocked before the guest left, and gets in after, is sent to the free seat', async () => {
  const r = await room();
  const late = await browser(), watcher = await browser();
  r.guest.leaveOnline();
  r.settle();
  r.watch(late); // (as NetLink does with a caller who knocked while the seat was taken)
  r.settle();
  assert.deepEqual([late.online, late.joining], [null, 'TEST']);
  // However many are watching: this one is only passing through.
  r.host.config = { ...r.host.config, net: { ...r.host.config.net, maxSpectators: 0 } };
  const another = await browser();
  r.pass(6); // (the seat is no longer kept for the first)
  r.watch(another);
  r.settle();
  assert.equal(another.joining, 'TEST');
  r.host.config = shipped;
  // While the next guest is still connecting, whoever comes watches.
  r.hostLink.seatFree = false;
  r.watch(watcher);
  r.settle();
  assert.deepEqual([watcher.online!.waiting, watcher.joining], [true, null]);
});

const TAKEN = 'already taking that place';

/** A room with two spectators, the first of whom asked for a seat that the guest had, and then the guest left. */
async function seatFreed() {
  const r = await room();
  const [first, second, late] = [await browser(), await browser(), await browser()];
  r.watch(first);
  r.watch(second);
  r.settle();
  first.online!.askForSeat();
  r.settle();
  r.guest.leaveOnline();
  r.settle();
  return { r, first, second, late };
}
/** ...and both asked for the free seat, the second twice. */
async function bothAsked() {
  const freed = await seatFreed(), { r, first, second } = freed;
  first.online!.askForSeat();
  second.online!.askForSeat();
  second.online!.askForSeat(); // (a double press)
  r.settle();
  return freed;
}

test('a spectator who asks for a seat that a player has goes on watching, and is told', async () => {
  const r = await room();
  const fan = await browser();
  r.watch(fan);
  r.settle();
  fan.online!.askForSeat();
  r.settle();
  assert.deepEqual([fan.online!.watching, fan.joining], [true, null]);
  assertSays(fan.toastText, TAKEN);
});

test('a spectator who asks for the free seat gets it', async () => {
  const { first } = await bothAsked();
  assert.deepEqual([first.online, first.joining, first.left], [null, 'TEST', { keepInvite: true }]);
});

// (They asked, so they know.)
test('a spectator who gets the seat they asked for is not told that they are joining', async () => {
  const { first } = await bothAsked();
  assert.ok(!first.toastText?.includes('you are joining'), first.toastText!);
});

test('one who asks for the seat a moment after another goes on watching, however often they press', async () => {
  const { second } = await bothAsked();
  assert.deepEqual([second.online!.waiting, second.joining, [...second.online!.odd]], [true, null, []]);
  assertSays(second.toastText, TAKEN);
});

test('a newcomer who knocked before the guest left is not sent to a seat that a spectator asked for', async () => {
  const { r, late } = await bothAsked();
  r.watch(late);
  r.settle();
  assert.deepEqual([late.online!.waiting, late.joining], [true, null]);
});

/** ...but the first never gets there (their network failed, say), and the second asks again. */
async function askedAgain() {
  const asked = await bothAsked(), { r, second, late } = asked;
  r.watch(late);
  r.settle();
  r.pass(6);
  second.online!.askForSeat();
  r.settle();
  return asked;
}

test('a seat asked for and never taken is free again', async () => {
  const { second } = await askedAgain();
  assert.equal(second.joining, 'TEST');
});

test('a spectator who took the seat plays, and the others watch', async () => {
  const { r, second, late } = await askedAgain();
  r.join(second);
  r.settle();
  r.ready();
  assert.deepEqual([r.host.state, second.state, late.state], ['playing', 'playing', 'playing']);
});

/** A duel whose guest has just gone silent. */
async function guestSilent() {
  const r = await duelUnderway();
  const s = r.host.online!;
  r.pass(3);
  s.pace.stalled = 0;
  r.guestLink.loses = () => true;
  return { r, s };
}
/** ...for long enough that the match has stood still, and the guest is back, on another page, let in to watch. */
async function stoodStill() {
  const silent = await guestSilent(), { r } = silent;
  r.pass(4);
  const back = await browser();
  r.watch(back);
  r.settle();
  for (let i = 0; i < 8; i++) r.host.tick(0.5); // (it plays on for a second, and then waits)
  return { ...silent, back };
}

test('a host counts down nothing for a guest that it still hears from', async () => {
  const r = await duelUnderway();
  r.pass(3);
  assert.equal(r.host.online!.givesUpIn, null);
});

test('a host cannot stop waiting while the match still runs', async () => {
  const { r, s } = await guestSilent();
  s.stopWaiting();
  assert.equal(r.host.online, s);
});

test('a host whose guest has gone silent mid-match sees how long is left', async () => {
  const { r, s } = await guestSilent();
  r.pass(3);
  const left = s.givesUpIn!;
  assert.ok(left > 0 && left < s.patience / 1000, `${left}`);
  r.pass(1);
  assert.equal(s.givesUpIn, left - 1);
});

test('only the host may stop waiting, as only it has a room to go back to', async () => {
  const { r, s } = await stoodStill();
  assert.ok(s.mayStopWaiting);
  r.guest.online!.pace.stalled = s.pace.stalled;
  assert.equal(r.guest.online!.mayStopWaiting, false);
});

test('a host that stops waiting for a silent guest has its room open again', async () => {
  const { r, s } = await stoodStill();
  s.stopWaiting();
  assert.deepEqual([r.host.online!.waiting, r.host.awaiting], [true, { reason: 'You stopped waiting for your opponent.', broker: 'back' }]);
});

test('a guest already back gets the seat as soon as the host stops waiting', async () => {
  const { r, s, back } = await stoodStill();
  s.stopWaiting();
  r.settle();
  assert.equal(back.joining, 'TEST');
});

test('an opponent whose page runs only once a second is one long wait, which ends once play has run on for a while', async () => {
  const r = await duelUnderway();
  const s = r.host.online!;
  const shown: boolean[] = [];
  const second = (slow: boolean) => {
    for (let i = 0; i < 60; i++) {
      r.host.tick(1 / 60);
      if (!slow || i === 0) r.guest.tick(slow ? 1 : 1 / 60);
      r.settle();
      shown.push(s.pace.waitShown > 0);
    }
  };
  second(false);
  assert.ok(!shown.includes(true), 'none while both run');
  second(true);
  second(true);
  shown.length = 0;
  for (let i = 0; i < 5; i++) second(true);
  assert.ok(!shown.includes(false), 'without a break');
  shown.length = 0;
  second(false);
  assert.deepEqual([shown[10], shown.at(-1)], [true, false]);
});

test('a guest who was still there after all hears that the host stopped waiting, and that the code still works', async () => {
  const r = await duelUnderway();
  r.guestLink.loses = (m) => m.type === 'in' || m.type === 'ping';
  for (let i = 0; i < 300 && !r.host.online!.mayStopWaiting; i++) r.host.tick(1 / 60);
  r.host.online!.stopWaiting();
  r.settle();
  assertStarts(r.guest.parted!.reason, 'The host stopped waiting for you. Join again with the same code');
  assert.equal(r.guest.parted!.keepInvite, true);
});

/** A duel with a spectator is over, and the guest has left. */
async function leftAtResult() {
  const r = await duelUnderway();
  r.watch(await browser());
  r.settle();
  finish(r);
  const first = r.guest;
  first.leaveOnline();
  r.settle();
  return { r, watcher: r.watchers[0] };
}
/** ...and someone else joined while the host still reads the result. */
async function joinedAtResult() {
  const left = await leftAtResult(), { r } = left;
  const next = await browser();
  r.join(next);
  r.settleTo(() => r.host.online!.guestConfig === r.host.online!.configHash, 'the next guest is in');
  return { ...left, next };
}
/** ...and they played a duel, whose result was up when the host left. `host`: its session. */
async function hostLeftAtResult() {
  const joined = await joinedAtResult(), { r } = joined;
  r.host.showMenu();
  r.settle();
  r.ready();
  finish(r);
  const host = r.host.online!;
  r.host.leaveOnline();
  r.settle();
  return { ...joined, host };
}
const LEFT_GAME = 'Your opponent left the game.';

test('a result stays on screen when the other player leaves, and the host\'s room is open again', async () => {
  const { r } = await leftAtResult();
  assert.deepEqual([r.host.state, r.host.parted, r.host.online!.waiting], ['over', { reason: LEFT_GAME, keepInvite: undefined }, true]);
});

// (They can take the seat from there.)
test('a spectator reads the result on too when a player leaves, without a word over it', async () => {
  const { watcher } = await leftAtResult();
  assert.deepEqual([watcher.state, watcher.online!.waiting, watcher.toastText], ['over', true, null]);
});

test('a host still reading a result when someone joins goes on reading', async () => {
  const { r, next, watcher } = await joinedAtResult();
  assert.deepEqual([r.host.state, r.host.parted, next.state], ['over', null, 'menu']);
  assert.equal(watcher.online!.waiting, false);
});

test('there is no rematch with someone who joined after the match', async () => {
  const { r } = await joinedAtResult();
  assert.deepEqual([r.host.online!.themInPicker, r.host.online!.sameAgain], [true, false]);
});

test('a host and the next guest play once the host is back in the picker', async () => {
  const { r } = await joinedAtResult();
  r.host.showMenu();
  r.settle();
  r.ready();
  assert.deepEqual(states(r), ['playing', 'playing', 'playing']);
});

test('the guest and spectators read the result on when the host leaves', async () => {
  const { next, watcher, host } = await hostLeftAtResult();
  assert.deepEqual([next.state, next.parted], ['over', { reason: LEFT_GAME, keepInvite: undefined }]);
  assert.equal(watcher.state, 'over');
  assert.ok(host.closed);
});

test('nothing that still arrives changes a result that the host left', async () => {
  const { r, next, watcher } = await hostLeftAtResult();
  next.online!.receive({ type: 'mode', mode: 'gauntlet' });
  watcher.online!.receive({ type: 'view', mode: 'gauntlet', arena: { hazards: 'low', rule: null }, menu: true, waiting: false, picks: [{}, {}] });
  r.pass(2);
  assert.deepEqual([next.state, next.mode, watcher.state, watcher.mode], ['over', 'duel', 'over', 'duel']);
});

for (const who of ['host', 'guest'] as const) {
  /** A duel with a spectator, a second after the page of the player named `gone` went out of sight. `at`: where the fight stopped. */
  const outOfSight = async () => {
    const r = await duelUnderway();
    r.watch(await browser());
    r.settle();
    const gone = r[who], stays = who === 'host' ? r.guest : r.host, me = gone.online!.me as 0 | 1;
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
    assert.deepEqual([stays.online!.lock!.paused, stays.online!.lock!.pausedBy, stays.online!.theirAway], [true, me, true]);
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
    assert.ok(r.all((g) => g).every((g) => g.online!.lock!.paused));
    assert.deepEqual([stays.online!.theirAway, stays.online!.wentAway[me], gone.online!.wentAway[me]], [false, true, true]);
    assert.equal(gone.world!.time, at);
  });

  test(`the match goes on in step once someone resumes it after the ${who} came back`, async () => {
    const { r, stays, me, at } = await backInSight();
    stays.online!.lock!.request = 'resume';
    r.run(60);
    assert.ok(r.all((g) => g).every((g) => !g.online!.lock!.paused && !g.online!.wentAway[me]));
    assert.ok(stays.world!.time > at);
    inStep(r);
  });
}

test('a duel decided before the host left shows its result, though this screen has not played up to it', async () => {
  for (const hangUp of [(r: Room) => r.host.leaveOnline(), (r: Room) => r.hostLink.drop()]) {
    const r = await duelUnderway();
    destroy(r.host, 1);
    for (let i = 0; i < 60 && r.host.state === 'playing'; i++) r.host.tick(1 / 60);
    assert.equal(r.host.state, 'over');
    r.guest.hide(); // plays no more
    r.settle();
    assert.equal(r.guest.state, 'playing');
    hangUp(r);
    r.settle();
    assert.deepEqual([r.guest.state, r.guest.endings.map((e) => e.winner)], ['over', [0]]);
    assert.ok(r.guest.parted);
  }
});

test('only an answer to a question says that the seat is taken: any other is out of turn', async () => {
  const r = await room();
  const watcher = await browser();
  r.watch(watcher);
  r.settle();
  watcher.online!.take({ type: 'seat', free: false });
  assert.deepEqual([watcher.toastText, [...watcher.online!.odd]], [null, ['seat']]);
  r.guest.online!.take({ type: 'seat', free: true });
  assert.deepEqual([r.guest.joining, [...r.guest.online!.odd]], [null, ['seat']]);
});

test('a guest who was ready in the picker as it left is not shown as ready while the host waits', async () => {
  const r = await room();
  r.watch(await browser());
  r.guest.online!.setReady();
  r.settle();
  assert.deepEqual(readies(r.watchers[0]), [false, true]);
  r.guest.leaveOnline();
  r.settle();
  assert.deepEqual(readies(r.watchers[0]), [false, false]);
});

test('a guest whose goodbye came before the host\'s session with it began leaves the room waiting for the next', async () => {
  const r = await room();
  r.guest.leaveOnline();
  r.settle();
  const next = new Room(await browser(), await browser()); // (only for its guest's end of a connection)
  next.guest.leaveOnline();
  const link = r.hostLink;
  link.other = next.guestLink;
  next.guestLink.other = link;
  link.closed = link.seatFree = false;
  next.settle();
  r.host.connectOnline(link, 0, 'TEST');
  waitsForGuest(r.host, 'Your opponent left the game.');
  assert.equal(link.onSpectator!({ send() {}, close() {}, onMessage() {}, onClose() {} }), true, 'the room still takes spectators');
});

test('a host whose room code has stopped working by the time the guest leaves is told to host again, and everyone leaves', async () => {
  const r = await room();
  r.watch(await browser());
  r.settle();
  r.hostLink.broker = 'gone';
  r.guest.leaveOnline();
  r.settle();
  assert.equal(r.host.online, null);
  assertStarts(r.host.left!.reason, 'Your opponent left the game. Your room code has stopped working too, so host again');
  assertSays(r.watchers[0].left!.reason, 'The host left');
});

/** From now on this browser has to leave as the picker comes up, as when its demo fight cannot be played. */
function leavesAtPicker(g: FakeGame) {
  const showMenu = g.showMenu;
  g.showMenu = () => { g.showMenu = showMenu; g.leaveOnline({ reason: 'too much' }); };
}
/** A spectator with a result up, who will have to leave at the picker. */
async function watchingToLeave() {
  const r = await room();
  r.watch(await browser());
  r.settle();
  const [watcher] = r.watchers;
  watcher.state = 'over';
  leavesAtPicker(watcher);
  return { watcher, session: watcher.online! };
}

test('a guest that has to leave as the picker comes up with new tweaks takes them no further', async () => {
  const r = await room();
  leavesAtPicker(r.guest);
  r.guest.online!.playWith({ ...shipped }, 'x', width(3000), true);
  assert.equal(r.guest.online, null);
  assert.notEqual(r.guest.toastText, 'The host changed the config tweaks.');
});

test('a view of the picker without both picks does nothing', async () => {
  const { watcher } = await watchingToLeave();
  watcher.online!.showView({ type: 'view', mode: 'gauntlet', arena: { hazards: 'high', rule: null }, menu: true, picks: [] } as never);
  assert.ok(watcher.online);
});

test('a spectator that has to leave as a view brings up the picker takes nothing more of the view', async () => {
  const { watcher } = await watchingToLeave();
  watcher.online!.showView({ type: 'view', mode: 'gauntlet', arena: { hazards: 'high', rule: null }, menu: true, picks: [{}, {}] } as never);
  assert.deepEqual([watcher.online, watcher.mode, watcher.arena.hazards], [null, 'duel', 'normal']);
});

test('a spectator that has to leave as a waiting picker is drawn is told why, not that the players left', async () => {
  const { watcher, session } = await watchingToLeave();
  session.newestView = { type: 'view', mode: 'duel', arena: { hazards: 'normal', rule: null }, menu: true, picks: [{}, {}] } as never;
  session.take({ type: 'bye' });
  assert.equal(watcher.online, null);
  assert.equal(watcher.left!.reason, 'too much');
});
