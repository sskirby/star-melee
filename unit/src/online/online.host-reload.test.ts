// The host's page reloads in an online room: the next one opens the room again, with the match that was on in it, and the others
// join it again (RoomReload.savedGame and restore, and OnlineSession.hostLost). Rooms as in unit/src/online/online.test.ts. What the
// pages keep, and how they try to get back in, is in integration/online/dialog.reload.test.ts.
import { beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { browser, room, type Room } from './room.ts';
import { hashWorld, saveWorld } from '../../../src/sim/netstate.ts';
import { PROTOCOL_VERSION } from '../../../src/online/protocol.ts';
import { newPage } from '../../support/fakes/page.ts';
import type { FakeGame } from './fakes/game.ts';
import {
  allPaused,
  destroy,
  goesOnAlone,
  pause,
  resume,
  tickUntil,
  watchedRoom,
  addWatcher,
  playOnly,
  bothTakeFirst,
} from './online-room.ts';
import type { TweakFiles } from '../../../src/config/types.ts';
import { budgets } from '../melee/seats.set-up.ts';
import { sideNumber } from '../../../src/sim/world/sides.ts';
import { PLAYER_1, playerNumber, SPECTATOR } from '../../../src/config/players.ts';
import { rulesetOf } from '../../../src/match/ruleset.ts';

beforeEach(() => {
  newPage();
}); // or the best runs of the test before would be there

const worldOf = (g: FakeGame) => JSON.stringify(saveWorld(g.world!));

/** Both in a match in this mode, with someone watching. The guest's page has a token for its seat. */
async function playing(mode: 'duel' | 'gauntlet' = 'duel'): Promise<Room> {
  const r = await room();
  r.hostLink.token = r.guestLink.token = 'secret';
  r.guest.myName = 'Sam';
  r.guest.online!.sayName();
  r.host.setMode(mode);
  await addWatcher(r);
  r.ready();
  r.run(90);
  assert.deepEqual(
    r.all((g) => g.state),
    ['playing', 'playing', 'playing'],
  );
  return r;
}
/** The host's page has reloaded, and nobody else is back yet. `before`: the world as it left it. */
async function reloaded(r: Room, tweaks: TweakFiles = {}) {
  const before = r.host.world && worldOf(r.host),
    others = [r.guest, ...r.watchers],
    back = r.reload(await browser(tweaks));
  return { r, before, back, guest: others[0], watcher: others[1] };
}
/** ...and then the guest and a spectator are. */
async function everyoneBack(r: Room) {
  const m = await reloaded(r);
  assert.equal(m.back, true);
  r.rejoin(await browser());
  r.watch(await browser());
  r.settleTo(() => r.host.online!.lostGuest === null && r.watchers[0].state === r.host.state, 'both have the match');
  return m;
}
/** Everyone's match goes on, the same on every screen. */
function goesOn(r: Room): void {
  const { time } = r.host.world!;
  resume(r.host);
  r.run(120);
  assert.ok(r.host.world!.time > time + 1, 'it goes on');
  pause(r.host);
  r.runUntil(() => allPaused(r), 'all are paused');
  r.run(10);
  assert.equal(new Set(r.all((g) => hashWorld(g.world!))).size, 1);
  assert.deepEqual(
    r.all((g) => g.online!.fight.hostTicks!.resyncs),
    r.all(() => 0),
  );
}
/** The host's ship wins the fight, on every screen. */
function hostWins(r: Room, enemies: number[], then: string): void {
  for (const i of enemies) destroy(r.host, i);
  r.runUntil(() => r.all((g) => g.state).every((s) => s === then), `all are ${then}`);
}

// ---------------------------------------------------------------- a duel

test('a host whose page reloads mid-fight has the fight as it stood', async () => {
  const { r, back, before } = await reloaded(await playing());
  assert.equal(back, true);
  assert.equal(r.host.state, 'playing');
  assert.equal(worldOf(r.host), before);
});

test("a host back from a reload keeps the guest's seat, and waits for them by name", async () => {
  const { r } = await reloaded(await playing()),
    o = r.host.online!;
  assert.deepEqual(
    [o.lostGuest, r.hostLink.token, r.hostLink.kept, o.opponent, o.inTouch.givesUpIn],
    ['lost', 'secret', true, 'Sam', 30],
  );
});

test('a host back from a reload is called by their name still', async () => {
  const r = await playing(),
    host = await browser();
  host.myName = 'Ann';
  r.reload(host);
  assert.deepEqual(host.online!.names, ['Ann', 'Sam']);
});

test("whoever watches a room that is open again hears the host's name", async () => {
  const r = await room(),
    host = await browser();
  host.myName = 'Ann';
  r.reload(host);
  r.hostLink.seatFree = false; // (it is the guest's for a while: NetLink)
  await addWatcher(r);
  assert.equal(r.watchers[0].online!.names[0], 'Ann');
});

test("the guest and a spectator join again by themselves once the host's page has closed", async () => {
  const { guest, watcher } = await reloaded(await playing());
  assert.deepEqual([guest.joining, watcher.joining], ['TEST', 'TEST']);
  assert.deepEqual([guest.left!.keepInvite, watcher.left!.keepInvite], [true, true]);
});

test('everyone is back in the fight where it stood, paused', async () => {
  const { r } = await everyoneBack(await playing()),
    { time } = r.host.world!;
  r.run(30);
  assert.equal(r.host.world!.time, time);
  assert.ok(allPaused(r));
  assert.equal(new Set(r.all((g) => hashWorld(g.world!))).size, 1);
});

test('the fight then goes on, the same on every screen', async () => {
  const { r } = await everyoneBack(await playing());
  goesOn(r);
});

test("the running score outlasts the host's reload", async () => {
  const r = await playing();
  hostWins(r, [1], 'over');
  r.ready();
  r.run(30);
  await everyoneBack(r);
  resume(r.host);
  hostWins(r, [1], 'over');
  assert.deepEqual(
    r.all((g) => g.tally.wins),
    r.all(() => [2, 0]),
  );
});

test('a host whose page reloads twice still has the fight', async () => {
  const { r, before } = await reloaded(await playing());
  assert.equal(r.reload(await browser()), true);
  assert.equal(worldOf(r.host), before);
});

test('a guest who does not come back to a reloaded host leaves the room open', async () => {
  const { r } = await reloaded(await playing());
  r.pass(31);
  assert.equal(r.host.online!.waiting, true);
  assert.equal(r.host.awaiting!.reason, 'Sam lost the connection and did not come back.');
});

// ---------------------------------------------------------------- when the fight can't go on

test('under other rules than the fight began with, a reloaded host only has the room', async () => {
  const { r, back } = await reloaded(await playing(), { 'config/game.json': { arena: { width: 3000 } } });
  assert.deepEqual([back, r.host.state, r.host.online!.waiting], [false, 'menu', true]);
});

/** A fight, what the host's page has kept of it, and a new page that has yet to open the room again. */
async function keptFight() {
  const r = await playing(),
    kept = r.host.online!.reload.roomToReopen!,
    host = await browser();
  return { r, kept, game: kept.game as { match: object }, host };
}

test('a fight kept by a page with another protocol is not gone on with', async () => {
  const { r, kept, game, host } = await keptFight();
  assert.equal(host.goingOnline.reopen(r.hostLink, { ...kept, game: { ...game, v: PROTOCOL_VERSION - 1 } }), false);
  host.goingOnline.leave();
});

test('a room that keeps no seat for anyone is open to all after a reload', async () => {
  const { r, back } = await reloaded(await playing(), { 'config/net.json': { rejoinSeconds: 0 } });
  assert.deepEqual([back, r.host.online!.waiting, r.hostLink.kept, r.hostLink.seatFree], [false, true, false, true]);
});

test('a fight that was kept broken leaves the host with the room', async () => {
  mock.method(console, 'error', () => {}, { times: 1 }); // (what is wrong with it)
  const { r, kept, game, host } = await keptFight();
  const broken = { ...game, match: { ...game.match, s: {} } };
  assert.equal(host.goingOnline.reopen(r.hostLink, { ...kept, game: broken }), false);
  assert.deepEqual([host.state, host.online!.waiting], ['menu', true]);
  host.goingOnline.leave();
});

/** What may be kept in place of a fight, made from what was kept of a real one. */
const NONSENSE: [string, (game: object) => unknown][] = [
  ['nothing', () => undefined],
  ['null', () => null],
  ['a number', () => 7],
  ['an empty object', () => ({})],
  ['a match with nothing in it', (game) => ({ ...game, match: {} })],
  ['a seat with nothing in it', (game) => ({ ...game, seats: [{}] })],
];
for (const [what, nonsense] of NONSENSE) {
  test(`${what}, where the fight was kept, leaves the host with the room`, async () => {
    const { r, kept, game, host } = await keptFight();
    assert.equal(host.goingOnline.reopen(r.hostLink, { ...kept, game: nonsense(game) }), false);
    assert.equal(host.online!.waiting, true);
    host.goingOnline.leave();
  });
}

test('a host who reloads on the result screen has the room, not the old fight', async () => {
  const r = await playing();
  hostWins(r, [1], 'over');
  const { back } = await reloaded(r);
  assert.deepEqual([back, r.host.state, r.host.online!.waiting], [false, 'menu', true]);
});

test("whoever reads a result as the host's page closes goes on reading, and joins again meanwhile", async () => {
  const r = await playing();
  hostWins(r, [1], 'over');
  const { guest, watcher } = await reloaded(r);
  for (const g of [guest, watcher])
    assert.deepEqual([g.state, g.joining, g.goingOnline.stranded!.returns], ['over', 'TEST', true]);
});

test("a guest who has the host's ending, but has not played up to it, reads the result as the host's page closes", async () => {
  const r = await playing();
  destroy(r.host, 1);
  tickUntil(r.host, () => r.host.state !== 'playing', "the host's match is over");
  r.settle();
  assert.deepEqual([r.host.state, r.guest.state], ['over', 'playing']);
  const { guest } = await reloaded(r);
  assert.equal(guest.state, 'over');
});

test('a guest who is back while they read the result goes on reading, and can play again from there', async () => {
  const r = await playing();
  hostWins(r, [1], 'over');
  const { guest } = await reloaded(r);
  r.join(guest);
  r.settle();
  assert.deepEqual([guest.state, guest.goingOnline.stranded], ['over', null]);
  r.ready();
  assert.deepEqual([r.host.state, guest.state], ['playing', 'playing']);
});

/** A spectator is back in the picker after the host's reload, and the guest is not there yet. */
async function spectatorBackFirst(): Promise<Room> {
  const r = await watchedRoom();
  await reloaded(r);
  r.hostLink.seatFree = false; // (it is the guest's for a while: NetLink)
  await addWatcher(r);
  return r;
}

test('a room opened again takes a spectator before the guest is there, without giving them the seat', async () => {
  const r = await spectatorBackFirst();
  assert.deepEqual([r.watchers[0].online!.me, r.watchers[0].online!.waiting], [SPECTATOR, true]);
  r.join(await browser());
  r.settle();
  assert.deepEqual([r.host.online!.waiting, r.watchers[0].online!.waiting], [false, false]);
});

test('a spectator who is back before the guest is not told that the guest left', async () => {
  const r = await spectatorBackFirst();
  assert.equal(r.watchers[0].toastText, null);
});

// ---------------------------------------------------------------- a gauntlet

test("a gauntlet for two goes on in the middle of a fight after the host's reload", async () => {
  const r = await playing('gauntlet'),
    { before } = await everyoneBack(r);
  assert.equal(JSON.parse(before!).ships.length, 4);
  goesOn(r);
});

/** Between two fights of a gauntlet for two. */
async function betweenFights(): Promise<Room> {
  const r = await playing('gauntlet');
  hostWins(r, [2, 3], 'between');
  return r;
}

test("between two fights of a gauntlet, everyone has the same offers after the host's reload", async () => {
  const r = await betweenFights(),
    offers = (g: FakeGame) => g.coop.run!.runs.map((one) => one.offers),
    before = offers(r.host);
  await everyoneBack(r);
  assert.deepEqual(
    r.all((g) => g.state),
    r.all(() => 'between'),
  );
  assert.deepEqual(
    r.all(offers),
    r.all(() => before),
  );
});

test('a gauntlet reloaded between two fights goes on with the next, once both have picked', async () => {
  const r = await betweenFights();
  await everyoneBack(r);
  bothTakeFirst(r); // an upgrade
  bothTakeFirst(r); // a way
  r.run(30);
  assert.deepEqual(
    r.all((g) => [g.state, g.coop.run!.won]),
    r.all(() => ['playing', 1]),
  );
  goesOn(r);
});

test('what the host has settled on between two fights outlasts the reload', async () => {
  const r = await betweenFights();
  r.host.coop.choose(PLAYER_1, 1);
  await everyoneBack(r);
  assert.deepEqual(
    r.all((g) => g.coop.run!.picked),
    r.all(() => [1, null]),
  );
});

test('a host still reads that their partner left, not that the connection was lost', async () => {
  const r = await playing('gauntlet');
  r.guest.goingOnline.leave();
  r.settle();
  const said = r.host.online!.guestSeat.noWayBack;
  await reloaded(r);
  assert.equal(said, 'Sam left the game.');
  assert.equal(r.host.online!.guestSeat.noWayBack, said);
});

test('a gauntlet whose host reloads in the picker is a gauntlet again', async () => {
  const r = await room();
  r.host.setMode('gauntlet');
  r.settle();
  await reloaded(r);
  assert.equal(r.host.mode, 'gauntlet');
});

test('a host whose partner does not come back after the reload can carry on with a wingman', async () => {
  const { r } = await reloaded(await playing('gauntlet'));
  r.pass(60);
  assert.equal(r.host.online!.gauntlet.mayCarryOn, true);
  r.host.online!.gauntlet.carryOn();
  const { time } = r.host.world!;
  goesOnAlone(r.host, 120);
  assert.ok(r.host.world!.time > time + 1);
});

test("a partner whose host's page has closed goes on looking at the fight, and may fly on alone", async () => {
  const { guest } = await reloaded(await playing('gauntlet'));
  assert.deepEqual([guest.state, guest.joining, guest.online!.gauntlet.mayCarryOn], ['stopped', 'TEST', true]);
});

// ---------------------------------------------------------------- a melee

/** Three in the picker of a melee, each with a token. */
async function meleePicker(): Promise<Room> {
  const r = await room();
  r.hostLink.token = r.guestLink.token = 'token-1';
  r.watch(await browser(), { token: 'token-2' });
  r.settle();
  r.host.setMode('melee');
  r.settle();
  return r;
}
/** All who are in the room press ready, spectators' seats too. */
function everyoneReadies(r: Room): void {
  r.all((g) => g.online!.setReady());
  r.settle();
}
/** ...and in the fight. */
async function melee(): Promise<Room> {
  const r = await meleePicker();
  everyoneReadies(r);
  r.run(90);
  assert.deepEqual(
    r.all((g) => [g.state, g.online!.me]),
    [
      ['playing', 0],
      ['playing', 1],
      ['playing', 2],
    ],
  );
  return r;
}
/** The two others are back after the host's reload, in the other order. */
async function meleeBack(r: Room): Promise<FakeGame[]> {
  const here = [r.host];
  for (const token of ['token-2', 'token-1']) {
    const g = await browser();
    r.watch(g, { token });
    here.push(g);
  }
  r.settle();
  return here;
}
/** Which seats of the melee the computer flies, as their players are lost. */
const covered = (g: FakeGame) => g.seating.crowd.map((p) => !!p.covered);

test('a host whose page reloads in a melee has it as it stood, paused, with the computer flying for the others', async () => {
  const { r, back, before } = await reloaded(await melee());
  assert.equal(back, true);
  assert.equal(worldOf(r.host), before);
  assert.deepEqual([r.host.online!.fight.paused, r.host.online!.fight.pausedBy], [true, 0]);
  assert.deepEqual(covered(r.host), [false, true, true]);
});

test('a host whose page reloads in a melee does not read that the others lost the connection', async () => {
  const { r } = await reloaded(await melee());
  assert.equal(r.host.toastText, null);
});

test("the players of a melee have their own ships again after the host's reload", async () => {
  const { r } = await reloaded(await melee()),
    here = await meleeBack(r);
  assert.deepEqual(
    here.map((g) => [g.state, g.online!.me]),
    [
      ['playing', 0],
      ['playing', 2],
      ['playing', 1],
    ],
  );
  assert.deepEqual(covered(r.host), [false, false, false]);
});

test("a melee goes on after the host's reload, the same on every screen", async () => {
  const { r } = await reloaded(await melee()),
    here = await meleeBack(r),
    { time } = r.host.world!;
  resume(r.host);
  playOnly(r, here, 120);
  assert.ok(r.host.world!.time > time + 1);
  pause(r.host);
  playOnly(r, here, 30);
  assert.equal(new Set(here.map((g) => hashWorld(g.world!))).size, 1);
});

test("the running score of a melee outlasts the host's reload", async () => {
  const r = await melee();
  r.host.online!.match!.tallyBefore = { ...r.host.online!.match!.tallyBefore, wins: [1, 2, 0] };
  await reloaded(r);
  const here = await meleeBack(r);
  assert.deepEqual(
    here.map((g) => g.tally.wins),
    here.map(() => [1, 2, 0]),
  );
});

/** The host of a melee, back from a reload in it. The third player's team may cost more than the others'. */
async function dearerThird(): Promise<Room> {
  const r = await meleePicker();
  r.host.seating.stepBudget(playerNumber(2), 1);
  r.settle();
  r.ready();
  r.watchers[0].online!.setReady();
  r.settle();
  await reloaded(r);
  return r;
}

test("what each player's team may cost outlasts the host's reload", async () => {
  const r = await dearerThird();
  assert.deepEqual(budgets(r.host), [60, 60, 65]);
});

test("what each player's team may cost also outlasts other rules that the host brings in after a reload", async () => {
  const r = await dearerThird();
  r.host.useRuleset(rulesetOf(r.host.config));
  assert.deepEqual(budgets(r.host), [60, 60, 65]);
});

/** A melee between two teams (or a mission), with more to spend for the first team and a ship of it kept. */
async function teamMelee(sides: 'teams' | 'pve'): Promise<Room> {
  const r = await meleePicker();
  r.host.seating.setSides(sides);
  const firstSide = sideNumber(0);
  r.host.seating.stepSideBudget(firstSide, 1);
  r.host.seating.toggleKeepIn(firstSide, 1);
  r.settle();
  everyoneReadies(r);
  r.run(30);
  assert.equal(r.host.state, 'playing');
  return r;
}
for (const sides of ['teams', 'pve'] as const) {
  test(`the budgets and kept ships of ${sides === 'pve' ? 'a team with a mission' : 'two teams'} outlast the host's reload`, async () => {
    const r = await teamMelee(sides),
      before = structuredClone(r.host.seating.fleets);
    assert.ok(r.host.seating.fleets[0].extra > 0 && r.host.seating.fleets[0].keep);
    await reloaded(r);
    assert.deepEqual(r.host.seating.fleets, before);
  });
}

test("the running score that a mission leaves alone outlasts the host's reload in it", async () => {
  const r = await teamMelee('pve'),
    score = { wins: [3, 1], draws: 0, who: ['blue', 'orange'] };
  r.host.tally = score;
  await reloaded(r);
  assert.deepEqual(r.host.tally, score);
});

test('a melee that a second reload finds before anybody is back is still one', async () => {
  const { r } = await reloaded(await meleePicker());
  await reloaded(r);
  r.join(await browser());
  r.settle();
  assert.deepEqual([r.host.mode, r.guest.mode], ['melee', 'melee']);
});

test("the players of a melee ask for the seat of the reopened room, and whoever only watched doesn't", async () => {
  const { r } = await reloaded(await melee()),
    here = await meleeBack(r),
    watcher = await browser();
  r.watch(watcher);
  r.settle();
  assert.equal(watcher.online!.me, SPECTATOR);
  await reloaded(r);
  assert.deepEqual(
    [...here.slice(1), watcher].map((g) => g.lobby.watched),
    ['', '', 'TEST'],
  );
});

test("nobody gets the guest's seat in a melee that is on: they all come through the spectators' door", async () => {
  const { r } = await reloaded(await melee());
  assert.deepEqual([r.hostLink.seatFree, r.hostLink.kept, r.host.online!.linkLost], [false, false, true]);
});

test('a host who reloads in the picker of a melee is back in one once the first guest is', async () => {
  const { r } = await reloaded(await meleePicker());
  assert.equal(r.host.online!.waiting, true);
  r.join(await browser());
  r.settle();
  assert.deepEqual([r.host.mode, r.guest.mode], ['melee', 'melee']);
});

test('a melee that the host has gone back from to a duel is not one after a reload', async () => {
  const { r } = await reloaded(await meleePicker());
  r.join(await browser());
  r.settle();
  r.host.setMode('duel');
  r.settle();
  await reloaded(r);
  r.join(await browser());
  r.settle();
  assert.equal(r.host.mode, 'duel');
});

for (const [what, spoil] of [
  ['without its seats', () => undefined],
  ["with somebody else in the host's seat", (seats: object[]) => seats.toReversed()],
] as const) {
  test(`a melee kept ${what} leaves the host with the room`, async () => {
    const kept = (await melee()).host.online!.reload.roomToReopen!,
      game = kept.game as { seats: object[] };
    const { hostLink } = await room(),
      host = await browser();
    assert.equal(host.goingOnline.reopen(hostLink, { ...kept, game: { ...game, seats: spoil(game.seats) } }), false);
    host.goingOnline.leave();
  });
}
