// A guest who is lost in the middle of a match, and comes back. Rooms as in unit/src/online/online.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { room, browser, sleepThrough, wait, Room } from './room.ts';
import type { FakeGame } from './fakes/game.ts';
import { PROTOCOL_VERSION, type Received } from '../../../src/online/protocol.ts';
import type { Release } from '../../../src/browser/release.ts';
import { Replay, type Recording } from '../../../src/replay/replay.ts';
import type { Fight } from '../../../src/sim/fight.ts';
import type { TweakFiles } from '../../../src/config/types.ts';
import {
  TWO,
  allPaused,
  backAgain,
  crews,
  duelUnderway,
  endWithoutLastKeys,
  finish,
  goesOnAlone,
  guestPageCloses,
  hostSaves,
  inStep,
  pause,
  resume,
  standsStill,
  states,
  updatedBrowser,
  waitsForGuest,
  width,
  withToken,
  addWatcher,
} from './online-room.ts';
import { assertStarts } from '../../support/says.ts';
import { whereShipsAre } from './steps.set-up.ts';
import { matchMessage } from '../../../src/online/match-under-way.ts';

/** What everyone shows of the fight. */
const worlds = (r: Room) =>
  r.all((g) => [
    g.online!.fight.hostTicks!.tick,
    g.world!.time,
    crews(g),
    g.world!.ships.map((s) => [s.x, s.y, s.energy]),
  ]);

/** A match in which the guest's ship is down to 3 crew, and whose guest's page then closed. */
async function pageClosed(): Promise<Room> {
  const r = await withToken();
  r.all((g) => {
    g.world!.ships[1].crew = 3;
  });
  r.run(30);
  guestPageCloses(r);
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
  resume(back);
  back.held = { ...back.held, thrust: true };
  r.run(240);
  return match;
}

test("a host whose guest's page closes mid-match waits for them, and says for how long", async () => {
  const r = await pageClosed(),
    host = r.host.online!;
  assert.deepEqual(
    [r.host.state, host.lostGuest, host.inTouch.givesUpIn, host.mayStopWaiting],
    ['playing', 'lost', 30, true],
  );
});

test('the seat of a guest whose page closed mid-match is not free', async () => {
  const r = await pageClosed();
  assert.equal(r.hostLink.seatFree, false);
});

test("spectators hear that the guest's page closed", async () => {
  const r = await pageClosed();
  assert.equal(r.watchers[0].online!.guestLost, true);
});

test('the match stands still while the guest is away', async () => {
  const r = await pageClosed(),
    { time } = r.host.world!;
  goesOnAlone(r.host, 60, { each: () => r.settle() });
  assert.equal(r.host.world!.time, time);
});

test('the wait for a lost guest counts down, with nobody taken to have gone quiet meanwhile', async () => {
  const r = await pageClosed(),
    host = r.host.online!;
  r.pass(20);
  assert.equal(host.inTouch.givesUpIn, 10);
  assert.equal(r.host.online, host);
});

test('a guest back from a page of its own gets the match where it stood', async () => {
  const { r, back, time } = await reloaded(),
    host = r.host.online!;
  assert.deepEqual(
    [
      back.state,
      back.online!.matches,
      back.tracked,
      back.online!.match!.resumed,
      host.match!.resumed,
      r.watchers[0].online!.guestLost,
    ],
    ['playing', 1, 0, true, true, false],
  );
  assert.equal(back.world!.time, time);
});

test('a match that a guest came back to is paused on every screen', async () => {
  const { r, time } = await reloaded();
  r.run(30);
  assert.ok(allPaused(r));
  assert.equal(r.host.world!.time, time);
});

test('a guest who came back resumes the fight, which goes on in step', async () => {
  const { r, time } = await goingOn();
  assert.ok(r.host.world!.time > time + 3);
  assert.equal(r.host.online!.match!.resumed, false);
  inStep(r);
});

test("after a guest's return every screen shows the same fight", async () => {
  const { r, back } = await goingOn();
  pause(r.host);
  back.held = { ...back.held, thrust: false };
  r.runUntil(() => allPaused(r), 'all paused');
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
  assert.equal(r.host.online!.lostGuest, 'lost');
  const guest = await browser();
  r.rejoin(guest);
  guest.online!.setReady();
  guest.setArena({ hazards: 'low' });
  r.settleTo(() => r.host.online!.lostGuest === null, 'the guest has the match');
  r.settle();
  assert.deepEqual([guest.state, guest.config.game.arena.width, guest.arena.hazards], ['playing', 3000, 'normal']);
  resume(guest);
  r.run(120);
  inStep(r);
});

/** The guest is back with a newer release, and the match has been played to its end. `files`: tweaks of its own. */
async function playedOutWithNewer(files: TweakFiles) {
  const r = await withToken();
  guestPageCloses(r);
  const guest = await updatedBrowser(files); // (with tweaks of its own, it says hello twice)
  r.rejoin(guest);
  if (Object.keys(files).length) guest.online!.setReady(); // too early: it has yet to get the host's config, and the match
  r.settleTo(() => r.host.online!.lostGuest === null, 'the guest has the match');
  r.settle();
  resume(guest);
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
        r.host.goingOnline.stranded!.reason,
        "Your copy of the game is older than your opponent's. Reload the page ",
        ' which opens your room again',
      );
      assert.deepEqual(
        [r.host.goingOnline.stranded!.reload, r.host.goingOnline.stranded!.reopen],
        [true, { code: 'TEST', token: 'secret' }],
      );
    });

    test(`${then} tells the guest to ask the host to reload, and to wait for it`, async () => {
      const { guest } = await readyForNext();
      assert.equal(
        guest.goingOnline.stranded!.reason,
        "The host's copy of the game is older than yours. Ask them to reload the page.",
      );
      assert.deepEqual([guest.goingOnline.stranded!.reload, guest.goingOnline.stranded!.rejoin], [undefined, 'TEST']);
    });
  }
}

/** The guest's page closes, and they are back in the match from one of this release, which they resume for a second. */
async function comesBackOn(r: Room, release: Release): Promise<void> {
  guestPageCloses(r);
  const guest = await browser();
  guest.release = release;
  r.rejoin(guest);
  r.settleTo(() => r.host.online!.lostGuest === null, 'the guest has the match');
  r.settle();
  resume(guest);
  r.run(60);
}
/** A guest came back with a newer release, then from a page of the host's, and they have begun the next match. */
async function playingAfterTwoReleases(): Promise<Room> {
  const r = await withToken();
  await comesBackOn(r, TWO);
  await comesBackOn(r, r.host.release); // from another tab, say
  finish(r);
  r.ready();
  return r;
}

test("with two releases in the room after a match, a guest who is back with the host's release can play on", async () => {
  const r = await playingAfterTwoReleases();
  assert.deepEqual(states(r), ['playing', 'playing', 'playing']);
});

test('with two releases in the room after a match, the host can still save tweaks', async () => {
  const r = await playingAfterTwoReleases();
  r.run(30);
  await comesBackOn(r, TWO);
  finish(r);
  r.all((g) => g.showMenu());
  r.settle();
  await hostSaves(r, width(3000));
  r.settleTo(() => r.host.online!.sameGame.otherHasOurRules, 'the guest has the tweaks');
  assert.deepEqual([r.host.left, r.guest.left], [null, null]);
});

/** A page of a newer release whose own files give another config than the host's, also with the host's tweaks. */
async function updatedWithOtherFiles(): Promise<FakeGame> {
  const g = await updatedBrowser(width(3100));
  const { readJson } = g;
  g.readJson = (path) => ({
    ...readJson(path),
    ...(path === 'config/game.json' && { arena: { width: 3100, height: 2700 } }),
  });
  return g;
}

test('a guest who comes back with a release whose config files changed is told whose copy is older', async () => {
  const r = await withToken();
  guestPageCloses(r);
  const guest = await updatedWithOtherFiles();
  r.rejoin(guest);
  r.settleTo(() => guest.left !== null, 'the guest gave up');
  assertStarts(guest.left!.reason, "The host's copy of the game is older than yours");
  r.settle();
  assert.equal(r.host.state, 'stopped');
  assertStarts(r.host.goingOnline.stranded!.reason, "Your copy of the game is older than your opponent's");
  assert.equal(r.host.goingOnline.stranded!.reload, true);
});

test("between matches, even the guest's own browser can't watch with another release", async () => {
  const r = await withToken();
  finish(r);
  const tab = await updatedBrowser();
  r.watch(tab, { token: 'secret' });
  r.settle();
  assertStarts(tab.left!.reason, "The host's copy of the game is older");
});

test("a guest who comes back with an older release that can't read the host's tweaks is offered a reload", async () => {
  const r = await withToken();
  guestPageCloses(r);
  const guest = await browser(width(3100));
  guest.release = { id: 'zero', at: 0 };
  r.rejoin(guest);
  guest.online!.receive({ type: 'hello', v: PROTOCOL_VERSION, release: r.host.release, config: 'x' });
  guest.online!.receive({ type: 'tweaks', files: {}, configVersion: 999, config: 'x', n: 1 });
  r.settleTo(() => guest.left !== null, 'the guest gave up');
  assertStarts(guest.left!.reason, "Your copy of the game is older than your opponent's");
  assert.equal(guest.left!.reload, true);
});

/** A match that has only just begun, with a guest who can come back to it, and a spectator. */
const justBegun = () =>
  withToken(async () => {
    const r = await room();
    r.ready();
    return r;
  });
/** The guest is back in the seat as the host has a second left to wait, and has yet to ask for the match. */
async function backJustInTime() {
  const r = await justBegun();
  r.hostLink.drop();
  r.pass(r.host.config.net.rejoinSeconds - 1);
  r.rejoin(await browser());
  return r;
}

test('a guest who is back in the seat in time is not given up on, though the match has yet to reach them', async () => {
  const r = await backJustInTime();
  r.pass(2);
  assert.deepEqual([r.host.state, r.host.goingOnline.stranded], ['playing', null]);
});

test('the wait for a guest no longer counts down once they are back in the seat', async () => {
  const r = await backJustInTime();
  assert.equal(r.host.online!.inTouch.givesUpIn, null);
});

test('the host of a duel, who only waits for a while, is not told that nobody can join any more', async () => {
  const r = await justBegun();
  r.hostLink.drop();
  r.host.online!.guestSeat.codeDied();
  assert.equal(r.host.online!.guestSeat.noWayBack, '');
});

/** A guest lost before the first tick of a match, and back. */
async function backFromTheStart(): Promise<Room> {
  const r = await justBegun();
  assert.equal(r.host.online!.fight.hostTicks!.tick, 0);
  r.hostLink.drop();
  await backAgain(r);
  r.run(20);
  return r;
}

test('a guest lost at the very start of a match gets it back, paused', async () => {
  const r = await backFromTheStart();
  assert.equal(r.host.online!.fight.hostTicks!.paused, true);
});

test('a guest lost again while the match is paused, and again before it has it, still gets it back', async () => {
  const r = await backFromTheStart();
  r.hostLink.drop();
  const half = await browser();
  r.rejoin(half); // and lost again before it has the match
  assert.equal(r.host.online!.lostGuest, 'back');
  r.hostLink.drop();
  assert.equal(r.host.online!.lostGuest, 'lost');
  const back = await backAgain(r);
  r.run(20);
  assert.ok(allPaused(r));
  resume(back);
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
  r.settleTo(() => r.host.online!.lostGuest === null, 'the guest has the match');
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
  assert.ok(allPaused(r));
  resume(r.host);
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
  assert.equal(r.host.online!.lostGuest, 'lost');
  r.pass(1);
  standsStill(r.host, GIVEN_UP, { waiting: true });
});

test('spectators go back to the picker when the guest is given up on', async () => {
  const [watcher] = (await givenUp()).watchers;
  assert.deepEqual([watcher.state, watcher.online!.waiting, watcher.online!.guestLost], ['menu', true, false]);
});

test('a guest who leaves mid-match is not waited for', async () => {
  const r = await withToken();
  r.guest.goingOnline.leave();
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
  assert.equal(r.host.online!.inTouch.givesUpIn, r.host.config.net.awaySeconds);
});

test('a guest who loses touch in the middle of a match joins again by itself', async () => {
  const r = await withToken();
  r.guestLink.silence(); // either way, and nobody is told
  r.hostLink.silence();
  r.pass(11);
  assert.deepEqual([r.guest.joining, r.guest.left, r.host.online!.lostGuest], ['TEST', { keepInvite: true }, 'lost']);
});

test("a guest who loses touch with the host's ending here already reads the result, and does not join again", async () => {
  const q = await withToken(endWithoutLastKeys);
  q.guestLink.drop();
  assert.deepEqual([q.guest.joining, q.guest.state, q.guest.goingOnline.stranded!.keepInvite], [null, 'over', true]);
});

/** A match whose guest has just gone silent, too recently for the host to have noticed. */
async function justSilent(): Promise<Room> {
  const r = await withToken();
  r.guestLink.silence();
  wait(500);
  return r;
}

test("the guest's seat is not given to another tab of its browser while the guest is still there", async () => {
  const r = await withToken();
  assert.equal(r.hostLink.onReturn(), false);
});

test('a guest gone silent gets its seat back before the host has noticed', async () => {
  const r = await withToken();
  r.guestLink.silence();
  r.pass(3);
  assert.equal(r.host.online!.lostGuest, null);
  const back = await backAgain(r);
  assert.equal(back.state, 'playing');
});

test('a guest let in to watch a moment too soon is sent to its seat once the host has noticed', async () => {
  const r = await justSilent();
  const early = await browser();
  r.watch(early, { token: 'secret' });
  r.pass(11);
  assert.deepEqual([r.host.online!.lostGuest, early.joining, r.watchers[0].joining], ['lost', 'TEST', null]);
});

/** ...and it is back to watch with a newer release by then, as is someone else. */
async function backNewer() {
  const r = await justSilent();
  const [updated, other] = [await updatedBrowser(), await updatedBrowser()];
  r.watch(updated, { token: 'secret' });
  r.watch(other, { token: 'another' });
  r.pass(11);
  return { r, updated, other };
}

test('a guest back a moment too soon with a newer release is sent to its seat too', async () => {
  const { r, updated } = await backNewer();
  assert.deepEqual([r.host.online!.lostGuest, updated.joining, updated.left?.reason], ['lost', 'TEST', undefined]);
});

test("someone else with a newer release is told that the host's is older, and not sent to the seat", async () => {
  const { other } = await backNewer();
  assert.equal(other.joining, null);
  assertStarts(other.left!.reason, "The host's copy of the game is older");
});

/** The match as the host would send it now to a guest who is back. */
const matchSent = (r: Room) =>
  JSON.parse(JSON.stringify(matchMessage(r.host.online!, { withWorld: true }))) as Received;

test('a match sent to a guest who has begun one is not taken', async () => {
  const r = await withToken();
  const { hostTicks } = r.guest.online!.fight;
  r.guest.online!.receive(matchSent(r));
  assert.equal(r.guest.online!.fight.hostTicks, hostTicks);
});

/** A guest in the picker of a room of its own, to whom the match of another room can be sent, with `change`. */
async function offeredAMatch() {
  const playing = await withToken();
  const r = await room();
  const offer = (change: object = {}) => r.guest.online!.receive({ ...matchSent(playing), ...change } as Received);
  return { r, offer };
}

test('a match sent to a guest who was lost from none is not taken', async () => {
  const { r, offer } = await offeredAMatch();
  offer();
  assert.equal(r.guest.state, 'menu');
});

/** Changes that leave a match that is sent making no sense. */
const NONSENSE = [
  ['a number of matches that is no number', { round: 'x' }],
  ['no match begun', { round: 0 }],
  ['a tick too large to count to', { n: 2 ** 53 }],
  ['no score', { tally: undefined }],
  ['a score below nothing', { tally: [1, 0, -1] }],
] as const;

test('a guest who is back takes a match that makes sense, also after ones that did not', async () => {
  const { r, offer } = await offeredAMatch();
  r.guestLink.back = true;
  for (const [, odd] of NONSENSE) offer(odd);
  offer();
  assert.equal(r.guest.state, 'playing');
});

for (const [what, odd] of NONSENSE) {
  test(`a match sent with ${what} is not taken`, async () => {
    const { r, offer } = await offeredAMatch();
    r.guestLink.back = true;
    offer(odd);
    assert.equal(r.guest.state, 'menu');
  });
}

test('a guest who reloads again, or loses touch again, before it has the match is still waited for', async () => {
  const r = await withToken();
  r.hostLink.drop();
  const half = await browser();
  r.rejoin(half);
  assert.equal(half.online!.inMatch, true); // so its page says goodbye as one that may be back (integration/online/dialog.comeback.test.ts)
  r.guestLink.drop();
  assert.deepEqual([half.joining, half.left, r.host.online!.lostGuest], ['TEST', { keepInvite: true }, 'lost']);
  assert.equal((await backAgain(r)).state, 'playing');
});

test('a guest who has only just joined has nothing to come back to', async () => {
  const r = await room();
  assert.equal(r.guest.online!.inMatch, false);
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

/** The world that a replay of this recording ends in. */
function playedAgain(recording: Recording): Fight {
  const replay = new Replay(recording);
  while (!replay.over) replay.advance();
  return replay.world;
}

test("the host's recording runs through a guest's return, so its replay shows the whole fight", async () => {
  const r = await withToken();
  r.run(30);
  r.hostLink.drop();
  const back = await backAgain(r);
  r.run(20);
  resume(back);
  back.held = { ...back.held, thrust: true };
  r.run(120);
  const replay = playedAgain(r.host.recording!),
    world = r.host.world!;
  assert.equal(replay.time, world.time);
  assert.deepEqual(whereShipsAre(replay), whereShipsAre(world));
});

/** The pages sleep for a minute, and then get to look for a second. */
function sleepsAMinute(r: Room): void {
  sleepThrough(60_000); // (asleep, their timers don't run: the next is this much late)
  r.pass(1);
}

test('a host page that was asleep waits for a lost guest for as long as was left when it fell asleep', async () => {
  const r = await withToken();
  r.hostLink.drop();
  r.pass(10);
  sleepsAMinute(r);
  assert.equal(r.host.online!.lostGuest, 'lost');
  assert.ok(r.host.online!.inTouch.givesUpIn! >= 19, `${r.host.online!.inTouch.givesUpIn} s left`);
  r.pass(21);
  assert.equal(r.host.online!.waiting, true);
});

/** A guest lost while the host's page slept, which it hears of only as it wakes. */
async function lostWhileAsleep(): Promise<Room> {
  const r = await withToken();
  sleepThrough(60_000);
  r.hostLink.drop();
  r.pass(1);
  return r;
}

test("the wait for a guest lost while the host's page slept begins as it wakes", async () => {
  const r = await lostWhileAsleep();
  assert.equal(r.host.online!.inTouch.givesUpIn, 30);
});

test('a tab that gets to look only once a minute still gives up on a lost guest', async () => {
  const r = await lostWhileAsleep();
  for (let i = 0; i < 3; i++) sleepsAMinute(r);
  assert.equal(r.host.online!.waiting, true);
});

/** A guest is lost, and another spectator comes during the wait. */
async function watchedWhileAway(): Promise<Room> {
  const r = await withToken();
  r.hostLink.drop();
  await addWatcher(r);
  return r;
}
/** ...the guest is back, and a third spectator comes only now. */
async function watchedOnceBack(): Promise<Room> {
  const r = await watchedWhileAway();
  await backAgain(r);
  r.run(20);
  await addWatcher(r);
  return r;
}

test('spectators hear that the guest is lost, also those who come during the wait', async () => {
  const r = await watchedWhileAway();
  assert.deepEqual(
    r.watchers.map((w) => w.online!.guestLost),
    [true, true],
  );
});

test('spectators hear that the guest is back to a paused match, also those who come only then', async () => {
  const r = await watchedOnceBack();
  assert.deepEqual(
    r.watchers.map((w) => [w.online!.guestLost, w.online!.match!.resumed, w.online!.fight.hostTicks!.paused]),
    Array(3).fill([false, true, true]),
  );
});

test('spectators hear that the match a guest came back to has been resumed', async () => {
  const r = await watchedOnceBack();
  resume(r.host);
  r.run(30);
  assert.deepEqual(
    r.watchers.map((w) => w.online!.match!.resumed),
    [false, false, false],
  );
});

test('a guest who comes back once the connection has slowed down starts with an input delay for that', async () => {
  const r = await withToken();
  const host = r.host.online!,
    first = host.match!.start.delayTicks;
  r.hostLink.drop();
  const back = await browser();
  r.rejoin(back);
  for (let i = 0; i < 2; i++) host.inTouch.measured(165); // (as the pings that came before the guest had our config)
  r.settleTo(() => !!back.online!.fight.hostTicks, 'the guest is back in the match');
  assert.equal(first, 12);
  assert.equal(back.online!.match!.start.delayTicks, 24, '165 + 30 ms');
  resume(back);
  r.run(120);
  assert.ok(host.fight.hostTicks!.tick > 48);
  inStep(r);
});

test('the host drops the ping of a guest whose seat is held for them', async () => {
  const r = await duelUnderway();
  r.guestLink.token = r.hostLink.token = 'token';
  r.host.online!.inTouch.measured(300);
  r.guestLink.drop();
  r.settle();
  assert.deepEqual([r.host.online!.lostGuest, r.host.online!.inTouch.rtt], ['lost', null]);
});
