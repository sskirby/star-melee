// The players' names and the running score online. Rooms as in test/online.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { room, browser, Room } from './room.ts';
import type { FakeGame } from './fakes/game.ts';
import type { Received } from '../src/protocol.ts';
import { backAgain, duelUnderway, finish, states, withToken } from './online-room.ts';

test('each player knows on the result screen that the other went back to the picker, and whether a rematch would still be the same match', async () => {
  for (const change of [(g: FakeGame) => g.setMode('gauntlet'), (g: FakeGame) => g.pick({ ship: g.config.ships[7].id }), (g: FakeGame) => g.setArena({ hazards: 'high' })]) {
    const r = await duelUnderway();
    finish(r);
    const seen = () => [r.guest.online!.themInPicker, r.guest.online!.sameAgain];
    assert.deepEqual(seen(), [false, true]);
    r.host.online!.setReady();
    r.settle();
    assert.deepEqual(seen(), [false, true], 'ready, on the result screen');
    r.host.showMenu();
    r.settle();
    assert.deepEqual(seen(), [true, true]);
    change(r.host);
    r.settle();
    assert.deepEqual(seen(), [true, false]);
    assert.equal(r.guest.state, 'over');
  }
});

test('the running score is the same on every screen: also for whoever came late, or was lost and is back', async () => {
  const r = await withToken();
  const score = () => r.all((g) => [...g.tally.wins, g.tally.draws]);
  finish(r);
  r.ready();
  r.run(30);
  assert.deepEqual(score(), [[1, 0, 0], [1, 0, 0], [1, 0, 0]]);
  // Someone comes to watch, and the guest's page reloads.
  r.watch(await browser());
  r.guest.online!.close(true);
  r.settle();
  const back = await backAgain(r);
  assert.deepEqual(score(), Array(4).fill([1, 0, 0]));
  back.online!.lock!.request = 'resume';
  r.run(30);
  finish(r);
  assert.deepEqual(score(), Array(4).fill([2, 0, 0]));
  // On the result screen, the match they missed counts once too.
  r.watch(await browser());
  r.settle();
  assert.deepEqual(score(), Array(5).fill([2, 0, 0]));
});

test('the running score starts again with another opponent, though the result stays up with it until then', async () => {
  const r = await duelUnderway();
  r.watch(await browser());
  r.settle();
  r.run(30);
  finish(r);
  r.guest.leaveOnline();
  r.settle();
  assert.deepEqual(states(r), ['over', 'menu', 'over']);
  assert.deepEqual(r.all((g) => g.tally.wins), [[1, 0], [], [1, 0]]);
  r.join(await browser());
  r.settle();
  assert.equal(r.watchers[0].state, 'over', 'still reading the result');
  assert.deepEqual(r.all((g) => g.tally.wins), [[], [], []]);
});

const names = (r: Room) => r.all((g) => g.online!.names);

test('the players\' names reach each other and the spectators, whenever they come and whenever they change', async () => {
  const r = await room();
  assert.deepEqual(names(r), [['', ''], ['', '']]);
  r.host.myName = 'Ann';
  r.host.online!.sayName();
  r.settle();
  assert.deepEqual(names(r), [['Ann', ''], ['Ann', '']]);
  r.watch(await browser());
  r.settle();
  r.guest.myName = 'Bob';
  r.guest.online!.sayName();
  r.settle();
  assert.deepEqual(names(r), Array(3).fill(['Ann', 'Bob']));
  r.ready();
  r.run(30);
  r.watch(await browser()); // in the middle of the match
  r.settle();
  assert.deepEqual(r.all((g) => g.fightNames), Array(4).fill(['Ann', 'Bob']));
  // A player who was still typing as the match began.
  r.guest.myName = 'Bobby';
  r.guest.online!.sayName();
  r.settle();
  assert.deepEqual(r.all((g) => g.fightNames), Array(4).fill(['Ann', 'Bobby']));
});

/** A host, a guest and a spectator, none of whom has given a name. */
async function watchedRoom(): Promise<Room> {
  const r = await room();
  r.watch(await browser());
  r.settle();
  return r;
}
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

test('the next guest doesn\'t get the name of the last, whose result keeps it', async () => {
  const r = await duelUnderway();
  const first = r.guest;
  first.myName = 'Bob';
  first.online!.sayName();
  r.watch(await browser());
  r.settle();
  const [watcher] = r.watchers;
  finish(r);
  first.leaveOnline();
  r.settle();
  assert.equal(r.host.parted!.reason, 'Bob left the game.');
  assert.deepEqual([r.host, watcher].map((g) => g.online!.names[1]), ['', '']);
  const next = await browser();
  next.myName = 'Cleo';
  r.join(next);
  r.settleTo(() => r.host.online!.guestConfig === r.host.online!.configHash, 'the next guest is in');
  assert.deepEqual([r.host, watcher].map((g) => [g.online!.names[1], g.fightNames[1]]), [['Cleo', 'Bob'], ['Cleo', 'Bob']]);
});

test('a guest who comes back to a match knows the host\'s name again, and brings its own', async () => {
  const r = await withToken(duelUnderway);
  r.host.myName = 'Ann';
  r.host.online!.sayName();
  r.settle();
  r.hostLink.drop();
  const back = await backAgain(r, {}, 'Bob');
  assert.deepEqual([r.host.fightNames, back.fightNames], [['Ann', 'Bob'], ['Ann', 'Bob']]);
});

test('spectators know the host by the name it has now, whatever it does while its room waits for the next guest', async () => {
  for (const [now, change] of [
    ['', (g: FakeGame) => { g.myName = ''; g.online!.sayName(); }],
    ['Annie', (g: FakeGame) => { g.myName = 'Annie'; }], // still in the box as the next guest joins
    ['Ann', () => {}],
  ] as const) {
    const r = await room();
    r.host.myName = 'Ann';
    r.host.online!.sayName();
    r.watch(await browser());
    r.settle();
    r.guest.leaveOnline();
    r.watch(await browser()); // it has yet to say that it watches
    r.settle();
    change(r.host);
    r.join(await browser());
    r.settleTo(() => r.host.online!.guestConfig === r.host.online!.configHash, 'the next guest is in');
    assert.deepEqual(r.watchers.filter((w) => w.online).map((w) => w.online!.names[0]), r.watchers.filter((w) => w.online).map(() => now));
    assert.equal(r.guest.online!.names[0], now);
  }
});
