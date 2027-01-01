// A guest who is lost in the middle of a match, and comes back. Rooms as in unit/src/online/online.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { room, browser, sleepThrough, wait, Room } from './room.ts';
import { PROTOCOL_VERSION, type Received } from '../../../src/online/protocol.ts';
import type { Release } from '../../../src/browser/release.ts';
import { Replay } from '../../../src/replay/replay.ts';
import type { TweakFiles } from '../../../src/config/types.ts';
import {
  TWO,
  assertStarts,
  backAgain,
  crews,
  duelUnderway,
  endWithoutLastKeys,
  finish,
  hostSaves,
  inStep,
  standsStill,
  states,
  waitsForGuest,
  width,
  withToken,
} from './online-room.ts';

/** What everyone shows of the fight. */
const worlds = (r: Room) =>
  r.all((g) => [g.online!.hostTicks!.tick, g.world!.time, crews(g), g.world!.ships.map((s) => [s.x, s.y, s.energy])]);

/** A match in which the guest's ship is down to 3 crew, and whose guest's page then closed. */
async function pageClosed(): Promise<Room> {
  const r = await withToken();
  r.host.world!.ships[1].crew = r.guest.world!.ships[1].crew = r.watchers[0].world!.ships[1].crew = 3;
  r.run(30);
  r.guest.online!.close(true); // the page is closing
  r.settle();
  return r;
}
/** ...and is back, from a page of its own. `time`: how far the fight had got when it left. */
async function reloaded() {
  const r = await pageClosed(),
    { time } = r.host.world!;
  const back = await backAgain(r);
  return { r, back, time };
}
/** ...and has resumed it, thrusting, for four seconds. */
async function goingOn() {
  const match = await reloaded(),
    { r, back } = match;
  back.online!.hostTicks!.request = 'resume';
  back.held = { ...back.held, thrust: true };
  r.run(240);
  return match;
}

test("a host whose guest's page closes mid-match waits for them, and says for how long", async () => {
  const r = await pageClosed(),
    host = r.host.online!;
  assert.deepEqual([r.host.state, host.absence, host.givesUpIn, host.mayStopWaiting], ['playing', 'gone', 30, true]);
});

test('the seat of a guest whose page closed mid-match is not free', async () => {
  const r = await pageClosed();
  assert.equal(r.hostLink.seatFree, false);
});

test("spectators hear that the guest's page closed", async () => {
  const r = await pageClosed();
  assert.equal(r.watchers[0].online!.absent, true);
});

test('the match stands still while the guest is away', async () => {
  const r = await pageClosed(),
    { time } = r.host.world!;
  for (let i = 0; i < 60; i++) {
    r.host.tick(1 / 60);
    r.settle();
  }
  assert.equal(r.host.world!.time, time);
});

test('the wait for a lost guest counts down, with nobody taken to have gone quiet meanwhile', async () => {
  const r = await pageClosed(),
    host = r.host.online!;
  r.pass(20);
  assert.equal(host.givesUpIn, 10);
  assert.equal(r.host.online, host);
});

test('a guest back from a page of its own gets the match where it stood', async () => {
  const { r, back, time } = await reloaded(),
    host = r.host.online!;
  assert.deepEqual(
    [back.state, back.online!.matches, back.tracked, back.online!.resumed, host.resumed, r.watchers[0].online!.absent],
    ['playing', 1, 0, true, true, false],
  );
  assert.equal(back.world!.time, time);
});

test('a match that a guest came back to is paused on every screen', async () => {
  const { r, time } = await reloaded();
  r.run(30);
  assert.ok(r.all((g) => g.online!.hostTicks!.paused).every(Boolean));
  assert.equal(r.host.world!.time, time);
});

test('a guest who came back resumes the fight, which goes on in step', async () => {
  const { r, time } = await goingOn();
  assert.ok(r.host.world!.time > time + 3);
  assert.equal(r.host.online!.resumed, false);
  inStep(r);
});

test("after a guest's return every screen shows the same fight", async () => {
  const { r, back } = await goingOn();
  r.host.online!.hostTicks!.request = 'pause';
  back.held = { ...back.held, thrust: false };
  r.runUntil(() => r.all((g) => g.online!.hostTicks!.paused).every(Boolean), 'all paused');
  r.run(30);
  const [a, b, c] = worlds(r).map((w) => JSON.stringify(w.slice(1)));
  assert.deepEqual([b, c], [a, a]);
});

// (Both count the same matches.)
test('a match that a guest came back to ends, and a rematch begins', async () => {
  const { r } = await goingOn();
  finish(r);
  r.ready();
  assert.deepEqual(states(r), ['playing', 'playing', 'playing']);
  r.run(60);
  inStep(r);
});

test("a guest whose own config differs gets back into the match under the host's, though it says ready in the picker meanwhile", async () => {
  const r = await withToken(async () => {
    const r = await room({ host: width(3000) });
    r.ready();
    r.run(30);
    return r;
  });
  r.hostLink.drop();
  assert.equal(r.host.online!.absence, 'gone');
  const guest = await browser();
  r.rejoin(guest);
  guest.online!.setReady();
  guest.setArena({ hazards: 'low' });
  r.settleTo(() => r.host.online!.absence === null, 'the guest has the match');
  r.settle();
  assert.deepEqual([guest.state, guest.config.game.arena.width, guest.arena.hazards], ['playing', 3000, 'normal']);
  guest.online!.hostTicks!.request = 'resume';
  r.run(120);
  inStep(r);
});

/** The guest is back with a newer release, and the match has been played to its end. `files`: tweaks of its own. */
async function playedOutWithNewer(files: TweakFiles) {
  const r = await withToken();
  r.guest.online!.close(true);
  r.settle();
  const guest = await browser(files); // (with tweaks of its own, it says hello twice)
  guest.release = TWO;
  r.rejoin(guest);
  if (Object.keys(files).length) guest.online!.setReady(); // too early: it has yet to get the host's config, and the match
  r.settleTo(() => r.host.online!.absence === null, 'the guest has the match');
  r.settle();
  guest.online!.hostTicks!.request = 'resume';
  r.run(60);
  inStep(r);
  finish(r);
  return { r, guest };
}

for (const [how, files] of [
  ['', {}],
  [' and tweaks of its own', width(3100)],
] as const) {
  test(`a guest who comes back with a newer release${how} plays the match to its end, and the result stays up`, async () => {
    const { r, guest } = await playedOutWithNewer(files);
    assert.deepEqual([r.host.state, guest.state], ['over', 'over']);
    assert.deepEqual([r.host.left, guest.left], [null, null]);
  });

  for (const first of ['host', 'guest'] as const) {
    /** ...and then this player says ready for the next. */
    const readyForNext = async () => {
      const match = await playedOutWithNewer(files);
      match.r[first].online!.setReady();
      match.r.settle();
      return match;
    };
    const then = `after a match with a newer guest${how}, a ready from the ${first}`;

    test(`${then} leaves whoever still looks at the result to it`, async () => {
      const { r, guest } = await readyForNext();
      assert.deepEqual([r.host.state, guest.state, r.host.left, guest.left], ['over', 'over', null, null]);
    });

    test(`${then} offers the host a reload that opens its room again`, async () => {
      const { r } = await readyForNext();
      assertStarts(
        r.host.parted!.reason,
        "Your copy of the game is older than your opponent's. Reload the page ",
        ' which opens your room again',
      );
      assert.deepEqual([r.host.parted!.reload, r.host.parted!.reopen], [true, { code: 'TEST', token: 'secret' }]);
    });

    test(`${then} tells the guest to ask the host to reload, and to wait for it`, async () => {
      const { guest } = await readyForNext();
      assert.equal(
        guest.parted!.reason,
        "The host's copy of the game is older than yours. Ask them to reload the page.",
      );
      assert.deepEqual([guest.parted!.reload, guest.parted!.rejoin], [undefined, 'TEST']);
    });
  }
}

test("with two releases in the room after a match, the host can still save tweaks, and a guest who is back with the host's release can play on", async () => {
  const r = await withToken();
  const comeBack = async (release: Release) => {
    r.guest.online!.close(true);
    r.settle();
    const guest = await browser();
    guest.release = release;
    r.rejoin(guest);
    r.settleTo(() => r.host.online!.absence === null, 'the guest has the match');
    r.settle();
    guest.online!.hostTicks!.request = 'resume';
    r.run(60);
  };
  await comeBack(TWO);
  await comeBack(r.host.release); // from another tab, say
  finish(r);
  r.ready();
  assert.deepEqual(states(r), ['playing', 'playing', 'playing']);
  r.run(30);

  await comeBack(TWO);
  finish(r);
  r.all((g) => g.showMenu());
  r.settle();
  await hostSaves(r, width(3000));
  r.settleTo(() => r.host.online!.guestConfig === r.host.online!.configHash, 'the guest has the tweaks');
  assert.deepEqual([r.host.left, r.guest.left], [null, null]);
});

test('a guest who comes back with a release whose config files changed is told whose copy is older', async () => {
  const r = await withToken();
  r.guest.online!.close(true);
  r.settle();
  // Its own files give another config than the host's, with the host's tweaks too.
  const guest = await browser(width(3100));
  guest.release = TWO;
  const { readJson } = guest;
  guest.readJson = (path) => ({
    ...readJson(path),
    ...(path === 'config/game.json' && { arena: { width: 3100, height: 2700 } }),
  });
  r.rejoin(guest);
  r.settleTo(() => guest.left !== null, 'the guest gave up');
  assertStarts(guest.left!.reason, "The host's copy of the game is older than yours");
  r.settle();
  assert.equal(r.host.state, 'stopped');
  assertStarts(r.host.parted!.reason, "Your copy of the game is older than your opponent's");
  assert.equal(r.host.parted!.reload, true);
});

test("between matches, even the guest's own browser can't watch with another release", async () => {
  const r = await withToken();
  finish(r);
  const tab = await browser();
  tab.release = TWO;
  r.watch(tab, { token: 'secret' });
  r.settle();
  assertStarts(tab.left!.reason, "The host's copy of the game is older");
});

test("a guest who comes back with an older release that can't read the host's tweaks is offered a reload", async () => {
  const r = await withToken();
  r.guest.online!.close(true);
  r.settle();
  const guest = await browser(width(3100));
  guest.release = { id: 'zero', at: 0 };
  r.rejoin(guest);
  guest.online!.receive({ type: 'hello', v: PROTOCOL_VERSION, release: r.host.release, config: 'x' });
  guest.online!.receive({ type: 'tweaks', files: {}, configVersion: 999, config: 'x', n: 1 });
  r.settleTo(() => guest.left !== null, 'the guest gave up');
  assertStarts(guest.left!.reason, "Your copy of the game is older than your opponent's");
  assert.equal(guest.left!.reload, true);
});

/** The guest is back in the seat as the host has a second left to wait, and has yet to ask for the match. */
async function backJustInTime() {
  const r = await withToken(async () => {
    const r = await room();
    r.ready();
    return r;
  });
  r.hostLink.drop();
  r.pass(r.host.config.net.rejoinSeconds - 1);
  r.rejoin(await browser());
  return r;
}

test('a guest who is back in the seat in time is not given up on, though the match has yet to reach them', async () => {
  const r = await backJustInTime();
  r.pass(2);
  assert.deepEqual([r.host.state, r.host.parted], ['playing', null]);
});

test('the wait for a guest no longer counts down once they are back in the seat', async () => {
  const r = await backJustInTime();
  assert.equal(r.host.online!.givesUpIn, null);
});

test('the host of a duel, who only waits for a while, is not told that nobody can join any more', async () => {
  const r = await withToken(async () => {
    const r = await room();
    r.ready();
    return r;
  });
  r.hostLink.drop();
  r.host.online!.codeDied();
  assert.equal(r.host.online!.noWayBack, '');
});

test('a guest lost several times, or at the very start of a match, or while it is paused, still gets it back', async () => {
  const r = await withToken(async () => {
    const r = await room();
    r.ready();
    return r;
  });
  assert.equal(r.host.online!.hostTicks!.tick, 0);
  r.hostLink.drop();
  await backAgain(r);
  r.run(20);
  assert.equal(r.host.online!.hostTicks!.paused, true);
  r.hostLink.drop();
  const half = await browser();
  r.rejoin(half); // and lost again before it has the match
  assert.equal(r.host.online!.absence, 'back');
  r.hostLink.drop();
  assert.equal(r.host.online!.absence, 'gone');
  const back = await backAgain(r);
  r.run(20);
  assert.ok(r.all((g) => g.online!.hostTicks!.paused).every(Boolean));
  back.online!.hostTicks!.request = 'resume';
  r.run(120);
  inStep(r);
});

test("a page out of sight as its player comes back, or as the other's is lost, keeps the match paused until both are there", async () => {
  const r = await withToken();
  r.host.hide();
  r.settle();
  r.hostLink.drop();
  const guest = await browser();
  guest.hidden = true;
  r.rejoin(guest);
  r.settleTo(() => r.host.online!.absence === null, 'the guest has the match');
  assert.deepEqual(
    [r.host.online!.away, guest.online!.away],
    [
      [true, true],
      [true, true],
    ],
  );
  assert.deepEqual(r.host.notices.at(-1), 'Your opponent is back');
  r.host.hide(false);
  guest.hide(false);
  r.run(60);
  assert.deepEqual(
    [r.host.online!.away, guest.online!.away],
    [
      [false, false],
      [false, false],
    ],
  );
  assert.ok(r.all((g) => g.online!.hostTicks!.paused).every(Boolean));
  r.host.online!.hostTicks!.request = 'resume';
  r.run(60);
  inStep(r);
});

const GIVEN_UP = 'Your opponent lost the connection and did not come back.';

/** A guest lost mid-match, and waited for until the host gave up. */
async function givenUp(): Promise<Room> {
  const r = await withToken();
  r.hostLink.drop();
  r.pass(30);
  return r;
}

test('a guest who does not come back within half a minute is given up on, and the room is open again', async () => {
  const r = await withToken();
  r.hostLink.drop();
  r.pass(29);
  assert.equal(r.host.online!.absence, 'gone');
  r.pass(1);
  standsStill(r.host, GIVEN_UP, { waiting: true });
});

test('spectators go back to the picker when the guest is given up on', async () => {
  const [watcher] = (await givenUp()).watchers;
  assert.deepEqual([watcher.state, watcher.online!.waiting, watcher.online!.absent], ['menu', true, false]);
});

test('a guest who leaves mid-match is not waited for', async () => {
  const r = await withToken();
  r.guest.leaveOnline();
  r.settle();
  standsStill(r.host, 'Your opponent left the game.', { waiting: true });
});

test('a host that stops waiting for a lost guest has its room open again', async () => {
  const r = await withToken();
  r.hostLink.drop();
  r.host.online!.stopWaiting();
  waitsForGuest(r.host, 'You stopped waiting for your opponent.');
});

test('a guest lost in the picker is not waited for, as there is nothing to come back to', async () => {
  const r = await room();
  r.hostLink.token = r.guestLink.token = 'secret';
  r.hostLink.drop();
  waitsForGuest(r.host, 'Your opponent left the game.');
  assert.equal(r.guest.joining, null);
});

test('a player who had switched away when the connection was lost is waited for as long as one who is still there', async () => {
  const r = await withToken();
  r.guest.hide();
  r.settle();
  r.hostLink.drop();
  assert.equal(r.host.online!.givesUpIn, r.host.config.net.awaySeconds);
});

test("a guest who loses touch in the middle of a match joins again by itself, unless the host's ending is here already", async () => {
  const r = await withToken();
  r.guestLink.loses = r.hostLink.loses = () => true; // (either way, and nobody is told)
  r.pass(11);
  assert.deepEqual([r.guest.joining, r.guest.left, r.host.online!.absence], ['TEST', { keepInvite: true }, 'gone']);

  const q = await withToken(endWithoutLastKeys);
  q.guestLink.drop();
  assert.deepEqual([q.guest.joining, q.guest.state, q.guest.parted!.keepInvite], [null, 'over', true]);
});

/** A match whose guest has just gone silent, too recently for the host to have noticed. */
async function justSilent(): Promise<Room> {
  const r = await withToken();
  r.guestLink.loses = () => true;
  wait(500);
  return r;
}

test("the guest's seat is not given to another tab of its browser while the guest is still there", async () => {
  const r = await withToken();
  assert.equal(r.hostLink.onReturn(), false);
});

test('a guest gone silent gets its seat back before the host has noticed', async () => {
  const r = await withToken();
  r.guestLink.loses = () => true;
  r.pass(3);
  assert.equal(r.host.online!.absence, null);
  const back = await backAgain(r);
  assert.equal(back.state, 'playing');
});

test('a guest let in to watch a moment too soon is sent to its seat once the host has noticed', async () => {
  const r = await justSilent();
  const early = await browser();
  r.watch(early, { token: 'secret' });
  r.pass(11);
  assert.deepEqual([r.host.online!.absence, early.joining, r.watchers[0].joining], ['gone', 'TEST', null]);
});

/** ...and it is back to watch with a newer release by then, as is someone else. */
async function backNewer() {
  const r = await justSilent();
  const [updated, other] = [await browser(), await browser()];
  updated.release = other.release = TWO;
  r.watch(updated, { token: 'secret' });
  r.watch(other, { token: 'another' });
  r.pass(11);
  return { r, updated, other };
}

test('a guest back a moment too soon with a newer release is sent to its seat too', async () => {
  const { r, updated } = await backNewer();
  assert.deepEqual([r.host.online!.absence, updated.joining, updated.left?.reason], ['gone', 'TEST', undefined]);
});

test("someone else with a newer release is told that the host's is older, and not sent to the seat", async () => {
  const { other } = await backNewer();
  assert.equal(other.joining, null);
  assertStarts(other.left!.reason, "The host's copy of the game is older");
});

test('a match sent to a guest who has begun one, or without saying how many had begun, is not taken', async () => {
  const r = await withToken();
  const { hostTicks } = r.guest.online!;
  r.guest.online!.receive(JSON.parse(JSON.stringify(r.host.online!.matchMessage(true))) as Received);
  assert.equal(r.guest.online!.hostTicks, hostTicks);
  const s = await room();
  const match = (change: object = {}) =>
    s.guest.online!.receive({
      ...(JSON.parse(JSON.stringify(r.host.online!.matchMessage(true))) as Received),
      ...change,
    } as Received);
  match();
  assert.equal(s.guest.state, 'menu', 'it was lost from none');
  s.guestLink.back = true;
  for (const odd of [{ round: 'x' }, { round: 0 }, { n: 2 ** 53 }, { tally: undefined }, { tally: [1, 0, -1] }])
    match(odd);
  assert.equal(s.guest.state, 'menu');
  match();
  assert.equal(s.guest.state, 'playing');
});

test('a guest who reloads again, or loses touch again, before it has the match is still waited for', async () => {
  const r = await withToken();
  r.hostLink.drop();
  const half = await browser();
  r.rejoin(half);
  assert.equal(half.online!.inMatch, true); // so its page says goodbye as one that may be back (integration/online/dialog.test.ts)
  r.guestLink.drop();
  assert.deepEqual([half.joining, half.left, r.host.online!.absence], ['TEST', { keepInvite: true }, 'gone']);
  assert.equal((await backAgain(r)).state, 'playing');

  // One who has only just joined has nothing to come back to.
  const s = await room();
  assert.equal(s.guest.online!.inMatch, false);
});

test('the seat of a guest who is given up on is offered to nobody who came to watch meanwhile', async () => {
  const r = await withToken();
  r.hostLink.drop();
  r.pass(1);
  const stranger = await browser();
  r.watch(stranger, { token: 'other' });
  r.settle();
  r.host.online!.stopWaiting();
  r.settle();
  waitsForGuest(r.host, 'You stopped waiting for your opponent.');
  assert.deepEqual([stranger.joining, stranger.online!.watching], [null, true]);
});

test("the host's recording runs through a guest's return, so its replay shows the whole fight", async () => {
  const r = await withToken();
  r.run(30);
  r.hostLink.drop();
  const back = await backAgain(r);
  r.run(20);
  back.online!.hostTicks!.request = 'resume';
  back.held = { ...back.held, thrust: true };
  r.run(120);
  const replay = new Replay(r.host.recording!),
    { world } = r.host;
  while (!replay.over) replay.advance();
  assert.equal(replay.world.time, world!.time);
  assert.deepEqual(
    replay.world.ships.map((s) => [s.x, s.y, s.angle, s.energy]),
    world!.ships.map((s) => [s.x, s.y, s.angle, s.energy]),
  );
});

test('a host page that was asleep waits for a lost guest for as long as was left when it fell asleep', async () => {
  const r = await withToken();
  r.hostLink.drop();
  r.pass(10);
  // (Asleep, its timers don't run: the next is this much late.)
  sleepThrough(60_000);
  r.pass(1);
  assert.equal(r.host.online!.absence, 'gone');
  assert.ok(r.host.online!.givesUpIn! >= 19, `${r.host.online!.givesUpIn} s left`);
  r.pass(21);
  assert.equal(r.host.online!.waiting, true);

  // Lost while it slept, but heard of only as it woke: the wait begins then.
  const s = await withToken();
  sleepThrough(60_000);
  s.hostLink.drop();
  s.pass(1);
  assert.equal(s.host.online!.givesUpIn, 30);
  // A tab that gets to look only once a minute still gives up.
  for (let i = 0; i < 3; i++) {
    sleepThrough(60_000);
    s.pass(1);
  }
  assert.equal(s.host.online!.waiting, true);
});

test('spectators hear that the guest is lost, also those who come during the wait, and that it is back', async () => {
  const r = await withToken();
  r.hostLink.drop();
  const late = await browser();
  r.watch(late);
  r.settle();
  assert.deepEqual(
    r.watchers.map((w) => w.online!.absent),
    [true, true],
  );
  await backAgain(r);
  r.run(20);
  r.watch(await browser()); // and one who comes only now
  r.settle();
  assert.deepEqual(
    r.watchers.map((w) => [w.online!.absent, w.online!.resumed, w.online!.hostTicks!.paused]),
    Array(3).fill([false, true, true]),
  );
  r.host.online!.hostTicks!.request = 'resume';
  r.run(30);
  assert.deepEqual(
    r.watchers.map((w) => w.online!.resumed),
    [false, false, false],
  );
});

test('a guest who comes back once the connection has slowed down starts with an input delay for that', async () => {
  const r = await withToken();
  const host = r.host.online!,
    first = host.start!.delayTicks;
  r.hostLink.drop();
  const back = await browser();
  r.rejoin(back);
  for (let i = 0; i < 2; i++) host.measured(165); // (as the pings that came before the guest had our config)
  r.settleTo(() => !!back.online!.hostTicks, 'the guest is back in the match');
  assert.equal(first, 12);
  assert.equal(back.online!.start!.delayTicks, 24, '165 + 30 ms');
  back.online!.hostTicks!.request = 'resume';
  r.run(120);
  assert.ok(host.hostTicks!.tick > 48);
  inStep(r);
});

test('the host drops the ping of a guest whose seat is held for them', async () => {
  const r = await duelUnderway();
  r.guestLink.token = r.hostLink.token = 'token';
  r.host.online!.measured(300);
  r.guestLink.drop();
  r.settle();
  assert.deepEqual([r.host.online!.absence, r.host.online!.rtt], ['gone', null]);
});
