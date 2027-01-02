// Broken or hostile worlds and messages, and matches too big or slow to play, in the real game (screens.test.ts): the
// player leaves, and the page goes on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame, type BareGame } from '../support/bare-game.ts';
import { browser, meet, wait, muteChannel, type RoomLink } from '../../unit/src/online/room.ts';
import { saveWorld } from '../../src/sim/netstate.ts';
import type { FakeGame } from '../../unit/src/online/fakes/game.ts';
import type { Game } from '../../src/app/main.ts';
import { hosting, joined, dueling } from './screens.set-up.ts';
import { PLAYER_1 } from '../../src/config/players.ts';

/** The page is back in the menu, says so, and still runs. */
function leftUsable(p: BareGame): void {
  p.tick(3);
  assert.equal(p.game.state, 'menu');
  assert.match(p.text('toast'), /Something went wrong in the online game/);
  assert.equal(p.game.online, null);
}

/** A world with nothing in it but ships that are empty: enough for the checks on what arrives. */
const hollow = (p: BareGame, projectiles: unknown[] = []) => ({
  ships: p.game.world!.ships.map((x) => ({ id: x.id, player: x.player, side: x.side })),
  projectiles,
  drones: [],
  asteroids: [],
  wells: [],
  zones: [],
  walls: [],
  hazards: [],
  powerUps: [],
  asteroidRespawnTimers: [],
  orphans: [],
  winner: null,
});

/** The guest's page has asked the host for its world, and this arrives. */
function receiveSnapshot(p: BareGame, world: object): void {
  const o = p.game.online!;
  o.fight.hostTicks!.awaitingSnapshot = true;
  o.receive({ type: 'snap', n: o.fight.hostTicks!.tick, s: world, p: false });
}

for (const [what, world] of [
  ['a broken world', () => ({})],
  ['a world that turns out to be broken halfway through loading', (p: BareGame) => hollow(p, [null])],
] as const) {
  test(`a guest sent ${what} leaves the match and can go on using the page`, async (t) => {
    t.mock.method(console, 'error', () => {});
    const { p } = await dueling(joined);
    receiveSnapshot(p, world(p));
    leftUsable(p);
  });
}

test('an ending that cannot be shown leaves the page usable', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { p } = await dueling(joined),
    { game } = p,
    o = game.online!;
  t.mock.method(game, 'showResult', () => {
    throw new Error('no such ship');
  });
  o.match!.final = { n: o.fight.hostTicks!.tick, s: saveWorld(game.world!) };
  game.tick(0.001); // reached from a step, not from a message
  leftUsable(p);
});

test('a match whose every step takes a second ends after a few', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { p } = await dueling(joined),
    hostTicks = p.game.online!.fight.hostTicks!;
  const { mock: steps } = t.mock.method(hostTicks, 'advance', () => {
    wait(1000); // (as long as the step took)
    return true;
  });
  p.game.tick(0.25);
  assert.ok(steps.callCount() < 5, `${steps.callCount()} steps`);
  leftUsable(p);
});

test('a match with far too much in its world ends with a message, not a frozen page', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { p, r } = await dueling(hosting);
  p.game.world!.theme.asteroidCount = 1e9; // as many rocks as a host's tweaks could ask for
  r.run(5);
  leftUsable(p);
  assert.match(r.guest.goingOnline.stranded!.reason, /Your opponent left the game/);
});

test('a player whose own config asks for too much for an online game leaves it with a message, and still has it', async (t) => {
  t.mock.method(console, 'error', () => {});
  const p = await openGame(),
    { game } = p;
  game.config.game.asteroids.count = [1100, 1100]; // more than the config checks let in
  game.showMenu();
  game.goingOnline.connect(muteChannel(), PLAYER_1, 'TEST');
  p.tick();
  leftUsable(p);
  assert.ok(game.world!.thingCount() > 1000);
});

/** Far more messages than any game has a use for go out over this end of a connection. */
function sendWithoutEnd(link: RoomLink): void {
  for (let i = 0; i < 200; i++) link.send({ type: 'resync' });
}

/** A host's duel where a spectator has sent messages without end. `theirs`: their end of the connection. */
async function floodedBySpectator() {
  const m = await dueling(hosting),
    watcher = await browser(),
    link = m.r.watch(watcher),
    theirs = link.other as RoomLink;
  m.r.run(5);
  sendWithoutEnd(link);
  m.r.settle();
  return { ...m, watcher, theirs };
}

test('a spectator who sends messages without end is hung up on, and the players play on', async () => {
  const { p, watcher } = await floodedBySpectator();
  assert.equal(p.game.online!.spectators.list.length, 0);
  assert.ok(watcher.goingOnline.stranded!.reason.includes('The host left'), watcher.goingOnline.stranded!.reason);
  assert.equal(p.game.state, 'playing');
});

test('the line to who was hung up on closes once the goodbye has had time to arrive', async () => {
  const { theirs } = await floodedBySpectator();
  assert.equal(theirs.closed, false);
  wait(1000);
  assert.equal(theirs.closed, true);
});

test('a player who sends messages without end ends the match', async () => {
  const { p, r } = await dueling(hosting);
  sendWithoutEnd(r.guestLink);
  r.settle();
  p.assertSays('toast', "Your opponent's game sent far too many messages");
  assert.equal(p.game.state, 'menu');
});

/** The host's picker arrives, of a gauntlet where both have this ship. */
function receivePicker(game: Game, ship: string): void {
  const pick = { ship, ready: false };
  game.online!.receive({
    type: 'view',
    mode: 'gauntlet',
    arena: { hazards: 'normal', rule: null },
    menu: true,
    picks: [pick, pick],
  });
}

test('a spectator sent the picker many times at once draws it twice: the first, and the newest', async (t) => {
  const p = await openGame(),
    { game } = p,
    r = await meet<FakeGame, FakeGame, Game>(await browser(), await browser());
  r.watch(game);
  r.settle();
  wait(200);
  const show = t.mock.method(game.online!.hostsPicker, 'show'),
    ships = game.config.ships.slice(0, 7).map((s) => s.id);
  for (let i = 0; i < 100; i++) receivePicker(game, ships[i % 7]);
  wait(200);
  assert.deepEqual([show.mock.callCount(), game.picks[0].ship], [2, ships[99 % 7]]);
});
