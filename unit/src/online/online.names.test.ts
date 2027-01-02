// The players' names and the running score online. Rooms as in unit/src/online/online.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { room, browser, meet, Room } from './room.ts';
import type { FakeGame } from './fakes/game.ts';
import type { Received } from '../../../src/online/protocol.ts';
import {
  backAgain,
  duelUnderway,
  finish,
  guestPageCloses,
  resume,
  states,
  watchedDuel,
  watchedRoom,
  withToken,
  addWatcher,
} from './online-room.ts';

/** The wins of each player and the draws, as every screen has them. */
const score = (r: Room) => r.all((g) => [...g.tally.wins, g.tally.draws]);

/** A watched duel has been won, and the next match is on. */
async function oneMatchIn(): Promise<Room> {
  const r = await withToken();
  finish(r);
  r.ready();
  r.run(30);
  return r;
}
/** ...someone else has come to watch, and the guest's page has reloaded. */
async function cameAndReloaded() {
  const r = await oneMatchIn();
  r.watch(await browser());
  guestPageCloses(r);
  const back = await backAgain(r);
  return { r, back };
}
/** ...and that match, part of which the guest missed, is over too. */
async function twoMatchesOver(): Promise<Room> {
  const { r, back } = await cameAndReloaded();
  resume(back);
  r.run(30);
  finish(r);
  return r;
}

test('the running score is the same on every screen', async () => {
  const r = await oneMatchIn();
  assert.deepEqual(score(r), [
    [1, 0, 0],
    [1, 0, 0],
    [1, 0, 0],
  ]);
});

test('whoever comes late, or was lost and is back, has the running score', async () => {
  const { r } = await cameAndReloaded();
  assert.deepEqual(score(r), Array(4).fill([1, 0, 0]));
});

test('a match that the guest was lost from for a while counts once', async () => {
  const r = await twoMatchesOver();
  assert.deepEqual(score(r), Array(4).fill([2, 0, 0]));
});

test('whoever comes to watch on the result screen counts that match once too', async () => {
  const r = await twoMatchesOver();
  await addWatcher(r);
  assert.deepEqual(score(r), Array(5).fill([2, 0, 0]));
});

/** A watched duel is over, and the guest has left. */
async function opponentLeftAtResult(): Promise<Room> {
  const r = await watchedDuel();
  r.run(30);
  finish(r);
  r.guest.goingOnline.leave();
  r.settle();
  return r;
}

test('a result stays up with its running score when the opponent leaves', async () => {
  const r = await opponentLeftAtResult();
  assert.deepEqual(states(r), ['over', 'menu', 'over']);
  assert.deepEqual(
    r.all((g) => g.tally.wins),
    [[1, 0], [], [1, 0]],
  );
});

test('the running score starts again with another opponent', async () => {
  const r = await opponentLeftAtResult();
  r.join(await browser());
  r.settle();
  assert.equal(r.watchers[0].state, 'over', 'still reading the result');
  assert.deepEqual(
    r.all((g) => g.tally.wins),
    [[], [], []],
  );
});

test('whoever opens a new room while they still read a result of another can be watched', async () => {
  const last = await watchedDuel();
  last.run(30);
  finish(last);
  last.host.goingOnline.leave();
  last.settle();
  const r = await meet(last.guest, await browser());
  await addWatcher(r);
  assert.deepEqual(states(r), ['over', 'menu', 'menu']);
  assert.equal(r.host.online!.watcherCount, 1);
});

const names = (r: Room) => r.all((g) => g.online!.names);
const fightNames = (r: Room) => r.all((g) => g.flyers.names);

/** The player at this page takes a name, and all who can hear it have it. */
function takesName(r: Room, g: FakeGame, name: string): void {
  g.myName = name;
  g.online!.sayName();
  r.settle();
}
/** The host is Ann, and then someone comes to watch, and the guest is Bob. */
async function namedRoom(): Promise<Room> {
  const r = await room();
  takesName(r, r.host, 'Ann');
  await addWatcher(r);
  takesName(r, r.guest, 'Bob');
  return r;
}
/** ...and they are playing, with one more who came to watch in the middle of it. */
async function namedMatch(): Promise<Room> {
  const r = await namedRoom();
  r.ready();
  r.run(30);
  await addWatcher(r);
  return r;
}

test("a player's name reaches the other", async () => {
  const r = await room();
  assert.deepEqual(names(r), [
    ['', ''],
    ['', ''],
  ]);
  takesName(r, r.host, 'Ann');
  assert.deepEqual(names(r), [
    ['Ann', ''],
    ['Ann', ''],
  ]);
});

test("the players' names reach spectators, whether given before or after they came", async () => {
  const r = await namedRoom();
  assert.deepEqual(names(r), Array(3).fill(['Ann', 'Bob']));
});

test("whoever comes to watch in the middle of a match has the players' names", async () => {
  const r = await namedMatch();
  assert.deepEqual(fightNames(r), Array(4).fill(['Ann', 'Bob']));
});

test('a player who was still typing as the match began is named in it by what they typed in the end', async () => {
  const r = await namedMatch();
  takesName(r, r.guest, 'Bobby');
  assert.deepEqual(fightNames(r), Array(4).fill(['Ann', 'Bobby']));
});

/** What the host and the spectator call the guest. */
const guestNamed = (r: Room) => [r.host, r.watchers[0]].map((g) => g.online!.names[1]);
/** The host hears this as the guest's name. */
function hostHears(r: Room, name: unknown) {
  r.host.online!.receive({ type: 'name', who: 1, name } as Received);
  r.settle();
}

test('only a player gives their name, or the host both to a spectator', async () => {
  const r = await watchedRoom();
  r.host.online!.receive({ type: 'name', who: 0, name: 'Mallory' });
  r.guest.online!.receive({ type: 'name', who: 1, name: 'Mallory' });
  r.watchers[0].online!.receive({ type: 'name', who: 2, name: 'Mallory' });
  for (const g of r.all((g) => g)) assert.deepEqual([g.online!.names, [...g.online!.odd]], [['', ''], ['name']]);
});

test('a name is cleaned as it comes in', async () => {
  const r = await watchedRoom();
  hostHears(r, ' \u202eBob\n');
  assert.deepEqual(guestNamed(r), ['Bob', 'Bob']);
});

test('what is no name counts as no name', async () => {
  const r = await watchedRoom();
  hostHears(r, 'Bob');
  hostHears(r, { length: 3 });
  assert.deepEqual(guestNamed(r), ['', '']);
});

/** A watched duel with a guest called Bob is over, and they have left. */
async function bobLeft(): Promise<Room> {
  const r = await duelUnderway();
  takesName(r, r.guest, 'Bob');
  await addWatcher(r);
  finish(r);
  r.guest.goingOnline.leave();
  r.settle();
  return r;
}

test("a guest who leaves is named in what the host is told, and their name doesn't stay with the seat", async () => {
  const r = await bobLeft();
  assert.equal(r.host.goingOnline.stranded!.reason, 'Bob left the game.');
  assert.deepEqual(guestNamed(r), ['', '']);
});

test("the next guest doesn't get the name of the last, whose result keeps it", async () => {
  const r = await bobLeft(),
    [watcher] = r.watchers;
  const next = await browser();
  next.myName = 'Cleo';
  r.join(next);
  r.settleTo(() => r.host.online!.sameGame.otherHasOurRules, 'the next guest is in');
  assert.deepEqual(
    [r.host, watcher].map((g) => [g.online!.names[1], g.flyers.names[1]]),
    [
      ['Cleo', 'Bob'],
      ['Cleo', 'Bob'],
    ],
  );
});

test("a guest who comes back to a match knows the host's name again, and brings its own", async () => {
  const r = await withToken(duelUnderway);
  takesName(r, r.host, 'Ann');
  r.hostLink.drop();
  const back = await backAgain(r, {}, 'Bob');
  assert.deepEqual(
    [r.host.flyers.names, back.flyers.names],
    [
      ['Ann', 'Bob'],
      ['Ann', 'Bob'],
    ],
  );
});

for (const [does, now, change] of [
  [
    'takes its name back',
    '',
    (g: FakeGame) => {
      g.myName = '';
      g.online!.sayName();
    },
  ],
  [
    'has a new name still in the box',
    'Annie',
    (g: FakeGame) => {
      g.myName = 'Annie';
    },
  ],
  ['keeps its name', 'Ann', () => {}],
] as const) {
  test(`spectators know a host who ${does} while its room waits for the next guest by the name it has now`, async () => {
    const r = await room();
    takesName(r, r.host, 'Ann');
    await addWatcher(r);
    r.guest.goingOnline.leave();
    r.watch(await browser()); // it has yet to say that it watches
    r.settle();
    change(r.host);
    r.join(await browser());
    r.settleTo(() => r.host.online!.sameGame.otherHasOurRules, 'the next guest is in');
    assert.deepEqual(
      r.watchers.filter((w) => w.online).map((w) => w.online!.names[0]),
      r.watchers.filter((w) => w.online).map(() => now),
    );
    assert.equal(r.guest.online!.names[0], now);
  });
}
