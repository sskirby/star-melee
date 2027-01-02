// What the browsers of an online match tell the usage service (src/match/match-usage.ts), each of its own part. Rooms as in unit/src/online/online.test.ts;
// the rest of what is told: integration/match/match-usage.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Input } from '../../../src/config/types.ts';
import { loadWorld, saveWorld } from '../../../src/sim/netstate.ts';
import { destroy } from '../sim/arena.ts';
import type { FakeGame } from './fakes/game.ts';
import { goesOnAlone, watchedRoom } from './online-room.ts';
import { browser, room, wait, type Room } from './room.ts';

/** A duel between two browsers that has begun. */
async function online({ watched = false } = {}) {
  const r = watched ? await watchedRoom() : await room();
  r.hostLink.token = r.guestLink.token = 'secret';
  r.ready();
  r.run(60);
  return r;
}
/** The guest's ship is destroyed, on every screen alike. */
function guestShipDestroyed(r: Room): void {
  r.host.world!.ships[1].invuln = 0;
  r.all((g) => {
    const w = g.world!;
    w.damage(w.ships[1], 10_000);
  });
}
/** ...and that the guest has lost. */
async function wonOnline(how?: { watched: boolean }) {
  const r = await online(how);
  guestShipDestroyed(r);
  r.run(400);
  return r.all((g) => g.usages[0]);
}

test('both players of an online match send it, by a name that they share', async () => {
  const [host, guest] = await wonOnline();
  assert.ok(host.shared_online_match_id);
  assert.equal(host.shared_online_match_id, guest.shared_online_match_id);
});

test('each says what it was in the match, whoever watches too', async () => {
  const [host, guest, watcher] = await wonOnline({ watched: true });
  assert.deepEqual(
    [host, guest, watcher].map((m) => m.browser_role),
    ['host', 'guest', 'spectator'],
  );
});

test('only the host of an online match sends its fights', async () => {
  const [host, guest] = await wonOnline();
  assert.deepEqual([host.fights.length, guest.fights.length], [1, 0]);
});

test('both ships of an online duel are flown by people', async () => {
  const [host] = await wonOnline();
  assert.deepEqual([host.human_count, host.fights[0].ships.map((s) => s.pilot_kind)], [2, ['human', 'human']]);
});

/** This player holds fire from now on, or lets it go. */
function holdsPrimary(g: FakeGame, on: boolean): void {
  g.online!.fight.localInput = () => ({ primary: on }) as Input;
}

test('an ability that is held on is counted online too', async () => {
  const r = await online(),
    [mine] = r.host.world!.ships;
  mine.cfg = { ...mine.cfg, primary: r.host.ship('concord_explorer').primary }; // (a Lance Beam)
  for (const on of [true, false]) {
    holdsPrimary(r.host, on);
    r.run(30);
  }
  r.host.showMenu();
  assert.equal(r.host.usages[0].fights[0].ships[0].primary_ability_uses, 1);
});

test('after the host reloads, its page tells nothing more of the fight that was on', async () => {
  const r = await online(),
    again = await browser();
  r.run(240);
  assert.ok(r.reload(again));
  again.showMenu();
  assert.deepEqual([again.usages[0].fights, again.usages[0].seconds_played], [[], 0]);
});

/** A melee of three that has begun. */
async function melee() {
  const r = await room(),
    third = await browser();
  const theirs = r.watch(third, { token: 'third' });
  theirs.token = 'third';
  r.host.setMode('melee');
  r.settle();
  r.all((g) => g.online!.setReady());
  r.settle();
  r.run(120);
  return { r, theirs };
}

test("the ship that the computer flies for a lost player is not counted as a person's from then on", async () => {
  const { r, theirs: link } = await melee();
  link.drop();
  r.settle();
  r.run(60);
  const { world } = r.host;
  destroy(world!, world!.ships[2]);
  r.run(300);
  r.host.showMenu();
  const theirs = r.host.usages[0].fights[0].ships.filter((s) => s.seat_number === 2);
  assert.deepEqual(
    theirs.map((s) => s.pilot_kind),
    ['human', 'computer-normal'],
  );
});

test('a player whose tab was away for a while tells the seconds of the match once', async () => {
  const { r } = await melee(),
    { host, guest } = r;
  guest.hide();
  r.settle();
  r.run(300);
  guest.hide(false);
  r.settle();
  r.run(120);
  for (const g of [host, guest]) g.showMenu();
  const [played, theirs] = [host, guest].map((g) => g.usages[0].seconds_played);
  assert.ok(theirs > 0 && theirs <= played, `${theirs} of ${played}`);
});

/** The host's world came, and the first ship that this player saw was never in it: an asteroid has its id. */
function firstShipWasNever(g: FakeGame): void {
  const sent = JSON.parse(JSON.stringify(saveWorld(g.world!))),
    [ship] = sent.ships;
  sent.asteroids = [{ kind: 'asteroid', id: ship.id }];
  ship.id = 100_000;
  loadWorld(g.world!, sent);
}

test("a guest can leave a match in which the host's world has no ship that was here", async () => {
  const { guest } = await online();
  firstShipWasNever(guest);
  guest.showMenu();
  assert.deepEqual([guest.state, guest.usages.length], ['menu', 1]);
});

test('whoever comes to watch late tells only what they saw', async () => {
  const r = await online(),
    late = await browser();
  r.run(600);
  r.watch(late);
  r.settle();
  r.run(120);
  late.showMenu();
  assert.ok(late.usages[0].seconds_played <= 3, `${late.usages[0].seconds_played}`);
});

test("a melee ship that the computer flew for most of its time is the computer's", async () => {
  const { r, theirs } = await melee();
  theirs.drop();
  r.run(3000);
  r.host.showMenu();
  assert.equal(r.host.usages[0].fights[0].ships.find((s) => s.seat_number === 2)!.pilot_kind, 'computer-normal');
});

test('a host who reloads while it still counts down does not tell of the fight again', async () => {
  const r = await online(),
    again = await browser();
  r.host.world!.time = 0; // (as in a countdown, whose ticks count)
  assert.ok(r.reload(again));
  again.showMenu();
  assert.deepEqual(again.usages[0].fights, []);
});

/** A gauntlet for two, some seconds into its first fight. */
async function gauntlet() {
  const r = await room();
  r.hostLink.token = r.guestLink.token = 'secret';
  r.host.setMode('gauntlet');
  r.settle();
  r.ready();
  r.run(600);
  return r;
}

test('a guest who flies on alone tells the seconds before that once', async () => {
  const r = await gauntlet(),
    { guest } = r;
  r.guestLink.drop();
  r.settle();
  guest.online!.gauntlet.carryOn();
  goesOnAlone(guest, 120);
  guest.showMenu();
  const [before, alone] = guest.usages.map((m) => m.seconds_played);
  assert.ok(before >= 5 && alone <= 3, `${before} and ${alone}`);
});

/** Frames go by, and time with them, on the guest's page alone, until it may fly on without the host. */
function waitsOutTheHost(guest: FakeGame): void {
  for (let i = 0; i < 3000 && !guest.online!.gauntlet.mayCarryOn; i++) {
    wait(1000 / 60);
    guest.advance(1 / 60);
  }
}

test('a guest who flies on past a host who went quiet tells the whole fight', async () => {
  const r = await gauntlet(),
    { guest } = r;
  r.guestLink.silence();
  r.hostLink.silence();
  waitsOutTheHost(guest);
  guest.online!.gauntlet.carryOn();
  guest.showMenu();
  assert.ok(guest.usages[0].seconds_played >= 5, `${guest.usages[0].seconds_played}`);
});

/** Plays on until the host's fight is over, or for 50 s of it if it lasts longer. */
function playsOut(r: Room): void {
  for (let i = 0; i < 3000 && r.host.state === 'playing'; i++) r.run(1);
}

test("the ship of a computer wingman is not a person's in the fights that it flies", async () => {
  const r = await gauntlet(),
    { host } = r;
  r.hostLink.drop();
  r.settle();
  host.online!.gauntlet.carryOn();
  playsOut(r);
  host.showMenu();
  assert.notEqual(host.usages[0].fights[0].ships[1].pilot_kind, 'human');
});
