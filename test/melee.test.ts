// Melees: online matches of two to four players at once. Who has which seat (src/melee.ts), what everyone sees of the picker,
// and matches, in which the computer flies for whoever is lost until they are back. Rooms as in test/online-session.test.ts;
// the keys on their way, and who is waited for, are in test/lockstep-company.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { room, browser, sleepThrough, wait, type Room, type RoomLink } from './room.ts';
import { SPECTATOR } from '../src/net.ts';
import { hashWorld } from '../src/netstate.ts';
import type { FakeGame } from './fakes/game.ts';
import type { TweakFiles } from '../src/types.ts';

/** A room with this many people, where the host has just picked a melee. */
async function melee(people: number, { names = true, host }: { names?: boolean; host?: TweakFiles } = {}): Promise<Room & { ends: RoomLink[] }> {
  const r = await room({ host, guest: host }), ends: RoomLink[] = [];
  const seated = [r.host, r.guest];
  for (let i = 2; i < people; i++) {
    const g = await browser(host);
    seated.push(g);
    if (names) g.myName = 'ABCDE'[i];
    ends.push(r.watch(g, { token: `token-${i}` }));
    ends.at(-1)!.token = `token-${i}`;
  }
  if (names) { r.host.myName = 'A'; r.guest.myName = 'B'; r.host.online!.sayName(); r.guest.online!.sayName(); }
  r.settle();
  r.host.setMode('melee');
  r.settle();
  return Object.assign(r, { ends });
}
const seats = (r: Room) => r.all((g) => g.online?.me);
const names = (g: FakeGame) => g.crowd.map((p) => p.name).join('');
const teams = (g: FakeGame) => g.crowd.map((p) => p.team.join());
const ready = (r: Room, who: FakeGame[] = r.all((g) => g)) => { for (const g of who) g.online!.setReady(); r.settle(); };
/** Everyone in the match has the same world at the same tick, give or take what is on its way. */
function together(r: Room, who: FakeGame[] = r.all((g) => g)) {
  r.settle();
  const at = Math.min(...who.map((g) => g.online!.lock!.tick));
  assert.ok(at > r.host.online!.lock!.tick - 40, `${at} of ${r.host.online!.lock!.tick}`);
  for (const g of who) { assert.equal(g.state, 'playing'); assert.equal(g.online!.lock!.resyncs, 0); }
  assert.equal(new Set(who.filter((g) => g.online!.lock!.tick === at).map((g) => hashWorld(g.world!))).size, 1);
}

test('in a melee the first four have a seat, the fifth watches, and all see the same players and teams', async () => {
  const r = await melee(5);
  assert.deepEqual(seats(r), [0, 1, 2, 3, SPECTATOR]);
  for (const g of r.all((g) => g)) {
    assert.equal(g.mode, 'melee');
    assert.equal(names(g), 'ABCD');
    assert.deepEqual(teams(g), teams(r.host));
    assert.deepEqual(g.crowd.map((p) => p.budget), [60, 60, 60, 60]);
  }
  assert.equal(r.host.online!.watcherCount, 1);
});

test('each player draws their own team, which the others see', async () => {
  const r = await melee(3);
  const third = r.watchers[0], before = teams(third);
  third.reroll(0); // (not theirs)
  assert.deepEqual(teams(third), before);
  for (let i = 0; i < 20 && teams(third)[2] === before[2]; i++) third.reroll(2);
  r.settle();
  assert.notEqual(teams(third)[2], before[2]);
  for (const g of r.all((g) => g)) assert.deepEqual(teams(g), teams(third));
});

test('only the host changes the hazards and the budgets of a melee, and a new budget draws a new team and takes back ready', async () => {
  const r = await melee(3), third = r.watchers[0];
  for (const g of [r.guest, third]) { g.setHazardLevel('high'); g.stepBudget(g.online!.me, 1); }
  r.settle();
  for (const g of r.all((g) => g)) assert.deepEqual([g.mode, g.hazardLevel, g.crowd[2].budget], ['melee', 'normal', 60]);
  ready(r, [third]);
  assert.ok(r.host.crowd[2].ready);
  r.host.stepBudget(2, 1);
  r.settle();
  for (const g of r.all((g) => g)) {
    assert.deepEqual(g.crowd.map((p) => p.budget), [60, 60, 65]);
    assert.ok(!g.crowd[2].ready);
    assert.deepEqual(teams(g), teams(third));
  }
  ready(r, [third]);
  r.host.setHazardLevel('high');
  r.settle();
  assert.deepEqual(r.all((g) => [g.hazardLevel, !!g.crowd[2].ready]), [['high', false], ['high', false], ['high', false]]);
});

test('any player can pick a melee, or another mode in one, but whoever watches can not', async () => {
  const r = await room(), modes = () => r.all((g) => g.mode);
  r.guest.setMode('melee');
  assert.equal(r.guest.mode, 'duel', 'only once the host has changed it');
  r.settle();
  assert.deepEqual([modes(), seats(r)], [['melee', 'melee'], [0, 1]]);
  for (let i = 0; i < 3; i++) r.watch(await browser());
  r.settle();
  const [third, , fifth] = r.watchers;
  assert.deepEqual(seats(r), [0, 1, 2, 3, SPECTATOR]);
  fifth.setMode('duel');
  r.settle();
  assert.deepEqual(modes(), Array(5).fill('melee'));
  assert.deepEqual([fifth.mayPickMode, third.mayPickMode, third.maySetHazards], [false, true, false]);
  third.setMode('team');
  r.settle();
  assert.deepEqual([modes(), seats(r)], [Array(5).fill('team'), [0, 1, SPECTATOR, SPECTATOR, SPECTATOR]]);
  third.setMode('melee'); // (they only watch now)
  r.settle();
  assert.deepEqual(modes(), Array(5).fill('team'));
});

test('a mode asked for as the host changes it, or as a melee starts, changes nothing more', async () => {
  const r = await melee(3), third = r.watchers[0];
  third.setMode('duel');
  r.host.setMode('team');
  r.settle();
  assert.deepEqual(r.all((g) => g.mode), ['team', 'team', 'team']);
  r.guest.setMode('melee');
  r.host.setMode('melee');
  r.settle();
  assert.deepEqual([r.all((g) => g.mode), seats(r)], [['melee', 'melee', 'melee'], [0, 1, 2]]);
  ready(r, [r.guest, third]);
  r.guest.setMode('duel');
  r.host.online!.setReady(); // starts it before that comes
  r.run(30);
  together(r);
  assert.equal(r.host.mode, 'melee');
});

test('a player can ask for another mode once whoever joined first has left: they join again to play', async () => {
  const r = await melee(3), third = r.watchers[0];
  r.guest.leaveOnline();
  r.settle();
  third.setMode('duel');
  r.settle();
  assert.equal(third.joining, 'TEST');
  assert.equal(r.host.awaiting!.reason, 'C joins again to play against you.');
});

test('a player asks for a duel while the host still reads the result of a melee', async () => {
  const r = await melee(3), third = r.watchers[0];
  ready(r);
  r.run(30);
  finish(r);
  third.showMenu();
  third.setMode('duel');
  r.settle();
  assert.equal(r.host.state, 'over');
  assert.deepEqual([r.all((g) => g.mode), seats(r)], [['duel', 'duel', 'duel'], [0, 1, SPECTATOR]]);
  r.ready();
  r.run(60);
  assert.deepEqual(r.all((g) => g.state), ['playing', 'playing', 'playing']);
  assert.equal(r.host.world!.ships.length, 2);
});

test('a guest who asks for a melee as a duel starts plays the duel', async () => {
  const r = await room();
  r.guest.online!.setReady();
  r.settle();
  r.guest.setMode('melee');
  r.host.online!.setReady(); // starts it before that comes
  r.run(30);
  assert.deepEqual(r.all((g) => [g.state, g.mode]), [['playing', 'duel'], ['playing', 'duel']]);
});

test('who reads the result of a melee as another player goes back to duels is told why they watch now', async () => {
  const r = await melee(3), third = r.watchers[0];
  ready(r);
  r.run(30);
  finish(r);
  r.guest.showMenu();
  r.guest.setMode('duel');
  r.settle();
  assert.deepEqual([third.state, third.online!.me], ['menu', SPECTATOR]);
  assert.match(third.toastText ?? '', /so you watch/);
});

test('a duel setting that crosses the host\'s switch to a melee gives way to it', async () => {
  const r = await room();
  r.host.setMode('melee');
  r.guest.setMode('team');
  r.settle();
  assert.deepEqual(r.all((g) => g.mode), ['melee', 'melee']);
  assert.deepEqual(seats(r), [0, 1]);
  r.host.setMode('duel');
  r.settle();
  r.guest.setMode('team'); // theirs to change again
  r.settle();
  assert.deepEqual(r.all((g) => g.mode), ['team', 'team']);
});

test('a melee starts once everyone is ready, and all four fly in the same fight', async () => {
  const r = await melee(5), players = [r.host, r.guest, ...r.watchers.slice(0, 2)];
  ready(r, players.slice(0, 3));
  assert.deepEqual(r.all((g) => g.state), ['menu', 'menu', 'menu', 'menu', 'menu']);
  ready(r, players.slice(3));
  const start = teams(r.host);
  for (const [i, g] of players.entries()) g.held = { thrust: i % 2 === 0, left: i === 3, right: i === 1, primary: i > 1, secondary: false };
  r.run(120);
  together(r);
  for (const g of r.all((g) => g)) {
    assert.deepEqual(g.world!.fleets.map((f) => f.map((s) => s.id).join()), start);
    assert.deepEqual(g.fightNames, ['A', 'B', 'C', 'D']);
    assert.ok(g.world!.ships.every((s, i) => s.thrusting === (i % 2 === 0) || !s.alive));
  }
  assert.deepEqual(players.map((g) => g.playersHere()), [[0], [1], [2], [3]]);
});

/** Play until the melee is over everywhere, with nobody flying but the computers. */
function finish(r: Room) {
  for (const s of r.host.world!.ships.slice(1)) { s.crew = 1; }
  r.host.world!.ships.slice(1).forEach((s) => { (r.host.world!.fleets as unknown as unknown[][])[s.player].length = s.nth + 1; s.crew = 0; s.alive = false; });
  r.runUntil(() => r.all((g) => g).every((g) => !g.online || g.state === 'over'), 'the melee is over');
}

test('everyone sees the host\'s result, and a rematch starts once all are ready again', async () => {
  const r = await melee(4);
  ready(r);
  r.run(30);
  finish(r);
  assert.deepEqual(r.all((g) => g.world!.winner), [0, 0, 0, 0]);
  assert.deepEqual(seats(r), [0, 1, 2, 3]);
  ready(r, [r.host, r.guest]);
  assert.deepEqual(r.all((g) => g.state), ['over', 'over', 'over', 'over']);
  ready(r, r.watchers);
  assert.deepEqual(r.all((g) => g.state), ['playing', 'playing', 'playing', 'playing']);
  r.run(60);
  together(r);
});

test('whoever leaves the picker is gone, those after them move up with their own team, and another can come', async () => {
  const r = await melee(5), [third, fourth, fifth] = r.watchers, mine = fourth.crowd[3].team;
  third.leaveOnline();
  r.settle();
  assert.equal(names(r.host), 'ABDE');
  assert.deepEqual([fourth.online!.me, fifth.online!.me], [2, 3]);
  assert.equal(fourth.crowd[2].team, mine);
  assert.deepEqual(teams(fourth), teams(r.host));
  // The first to have joined leaves too: the room goes on without anyone in the way.
  r.guest.leaveOnline();
  r.settle();
  assert.equal(names(r.host), 'ADE');
  assert.equal(r.host.awaiting, null);
  const sixth = await browser();
  sixth.myName = 'F';
  r.watch(sixth);
  r.settle();
  assert.equal(names(r.host), 'ADEF');
  assert.equal(sixth.online!.me, 3);
  const here = [r.host, fourth, fifth, sixth];
  ready(r, here);
  r.run(60);
  together(r, here);
});

test('the host fills seats with computers, which are always ready, and one makes room for a person who comes', async () => {
  const r = await melee(2);
  r.guest.online!.melee?.addComputer(); // (a guest has none to add)
  r.host.online!.melee!.addComputer();
  r.host.online!.melee!.addComputer();
  r.host.online!.melee!.addComputer(); // no more seats
  r.host.setSkill(3, 'hard');
  r.guest.setSkill(2, 'easy'); // (not theirs)
  r.settle();
  for (const g of r.all((g) => g)) assert.deepEqual(g.crowd.map((p) => [p.human, p.skill]), [[true, 'normal'], [true, 'normal'], [false, 'normal'], [false, 'hard']]);
  const third = await browser();
  r.watch(third);
  r.settle();
  assert.deepEqual(r.host.crowd.map((p) => p.human), [true, true, false, true]);
  r.host.online!.melee!.removeComputer(1); // (a person)
  ready(r);
  r.run(200);
  together(r);
  const moved = r.host.world!.ships[2];
  assert.ok(r.host.recording!.steps > 0 && Array.from({ length: 100 }, (_, i) => r.host.recording!.at(i, 2)).some((k) => k.thrust || k.left || k.right || k.primary), `the computer flies ${moved.cfg.id}`);
});

test('taking away the last computer that kept others waiting starts nothing by itself with nobody left to fight', async () => {
  const r = await melee(2);
  r.guest.leaveOnline();
  r.settle();
  r.host.online!.setReady();
  assert.equal(r.host.state, 'menu');
  r.host.online!.melee!.addComputer();
  r.host.online!.setReady();
  assert.equal(r.host.state, 'playing'); // alone with a computer, in an open room
  r.host.tick(0.5);
  assert.ok(r.host.online!.lock!.tick > 10);
});

test('the computer flies for a player who lost the connection, until they are back in the same seat', async () => {
  const r = await melee(4), [third, fourth] = r.watchers;
  ready(r);
  r.run(60);
  r.ends[0].drop();
  r.settle();
  assert.equal(third.joining, 'TEST', 'their page joins again by itself');
  const others = [r.host, r.guest, fourth];
  r.run(120);
  together(r, others);
  assert.ok(r.host.crowd[2].lost);
  assert.match(r.host.toastText!, /^C lost the connection, so the computer flies/);
  const back = await browser();
  back.myName = 'C';
  r.watchers.splice(0, 1, back);
  r.watch(back, { token: 'token-2' });
  r.watchers.pop();
  r.settle();
  assert.deepEqual([back.online!.me, back.state, back.online!.flies], [2, 'playing', 2]);
  assert.ok(!r.host.crowd[2].lost);
  back.held = { thrust: true, left: false, right: false, primary: false, secondary: false };
  r.run(60);
  together(r, [...others, back]);
  assert.ok(r.host.recording!.at(r.host.recording!.steps - 1, 2).thrust, 'they fly again');
});

test('so it does for the first who joined, whose connection is another kind', async () => {
  const r = await melee(3);
  r.hostLink.token = r.guestLink.token = 'token-1';
  r.host.online!.melee!.seats[1].token = 'token-1';
  ready(r);
  r.run(60);
  r.guestLink.drop();
  r.settle();
  r.run(60);
  const back = await browser();
  r.watch(back, { token: 'token-1' });
  r.settle();
  assert.deepEqual([back.online!.me, back.state], [1, 'playing']);
  r.run(60);
  together(r, [r.host, ...r.watchers]);
});

test('whoever comes in the middle of a melee watches it, and has a seat after it', async () => {
  const r = await melee(3);
  ready(r);
  r.run(60);
  const late = await browser();
  r.watch(late, { token: 'nobody has had this one' });
  r.settle();
  assert.deepEqual([late.online!.me, late.state], [SPECTATOR, 'playing']);
  r.run(30);
  together(r);
  finish(r);
  assert.equal(late.online!.me, 3);
  ready(r);
  assert.deepEqual(r.all((g) => g.state), ['playing', 'playing', 'playing', 'playing']);
});

test('a player who is still gone when the melee ends has lost their seat, and those after them still see its end', async () => {
  const r = await melee(4);
  ready(r);
  r.run(30);
  r.ends[0].drop();
  r.settle();
  r.watchers.splice(0, 1);
  finish(r);
  assert.equal(names(r.host), 'ABD');
  assert.equal(r.watchers[0].online!.me, 2);
  assert.equal(r.watchers[0].online!.flies, 3);
  assert.deepEqual(r.all((g) => g.world!.winner), [0, 0, 0]);
});

test('a guest who looks elsewhere is flown for, without a pause, and goes on when they look again', async () => {
  const r = await melee(3), third = r.watchers[0];
  ready(r);
  r.run(60);
  third.hide();
  r.settle();
  r.run(300);
  assert.ok(!r.host.onlinePaused);
  assert.ok(r.host.crowd[2].lost);
  third.hide(false);
  r.settle();
  assert.ok(!r.host.crowd[2].lost);
  r.run(30);
  together(r);
});

test('the host looking elsewhere pauses the melee for everyone, as its page plays it', async () => {
  const r = await melee(3);
  ready(r);
  r.run(60);
  r.host.hide();
  r.settle();
  r.run(10);
  assert.deepEqual([r.guest.onlinePaused, r.watchers[0].onlinePaused], [true, true]);
  r.host.hide(false);
  r.settle();
  r.watchers[0].togglePause();
  r.run(30);
  assert.ok(!r.host.onlinePaused, 'anyone can go on');
});

test('a melee does not wait for ever for a player who never says a word', async () => {
  const r = await melee(3), third = r.watchers[0];
  third.online!.setReady();
  ready(r, [r.host, r.guest]);
  const tick = third.tick;
  third.tick = () => {};
  r.run(300);
  assert.equal(r.host.online!.lock!.tick, 0);
  r.run(400);
  assert.ok(r.host.online!.lock!.tick > 0);
  // ...and has them back once they do.
  third.tick = tick;
  wait(3000);
  r.run(60);
  together(r);
  assert.ok(!r.host.crowd[2].lost);
});

test('back to duels: the first who joined plays, the others watch', async () => {
  const r = await melee(4);
  r.host.setMode('duel');
  r.settle();
  assert.deepEqual(seats(r), [0, 1, SPECTATOR, SPECTATOR]);
  assert.deepEqual(r.all((g) => g.mode), ['duel', 'duel', 'duel', 'duel']);
  assert.deepEqual(r.watchers[0].online!.names, ['A', 'B']);
  r.ready();
  r.run(60);
  assert.deepEqual(r.all((g) => g.state), ['playing', 'playing', 'playing', 'playing']);
  assert.equal(r.watchers[1].world!.ships.length, 2);
});

test('back to duels with the first who joined gone: the next joins again to play', async () => {
  const r = await melee(4);
  r.guest.leaveOnline();
  r.settle();
  r.host.setMode('duel');
  r.settle();
  assert.equal(r.watchers[0].joining, 'TEST');
  assert.equal(r.host.awaiting!.reason, 'C joins again to play against you.');
  assert.equal(r.watchers[1].online!.me, SPECTATOR);
  r.watchers.shift();
  r.join(await browser());
  r.settle();
  assert.equal(r.host.online!.waiting, false);
});

test('the host\'s new tweaks reach every player of a melee, who are asked again whether they are ready', async () => {
  const r = await melee(3);
  ready(r, [r.guest, r.watchers[0]]);
  const { ships } = r.host.config;
  r.host.useGameConfig({ ...r.host.config, game: { ...r.host.config.game, arena: { ...r.host.config.game.arena, width: 5000 } }, ships, tweaks: 1 });
  r.host.tweaks = { files: { 'config/game.json': { arena: { width: 5000 } } } };
  r.host.online!.configChanged();
  assert.ok(r.host.crowd.every((p) => !p.ready));
  await r.until(() => r.watchers[0].config.game.arena.width === 5000 && r.guest.config.game.arena.width === 5000, 'they have the tweaks');
  assert.deepEqual(seats(r), [0, 1, 2]);
  ready(r);
  r.run(30);
  together(r);
});

test('who looked elsewhere before they had a seat is not taken for away once they look back', async () => {
  const r = await room(), third = await browser();
  r.watch(third);
  third.hide();
  r.settle();
  r.host.setMode('melee');
  r.settle();
  assert.equal(r.host.crowd[2].away, true);
  third.hide(false);
  r.settle();
  assert.equal(r.host.crowd[2].away, false);
});

test('adding a computer takes back the host\'s ready, which nobody was there to answer', async () => {
  const r = await melee(2);
  ready(r, [r.host]);
  r.guest.leaveOnline();
  r.settle();
  r.host.online!.melee!.addComputer();
  assert.deepEqual([r.host.state, r.host.crowd[0].ready], ['menu', false]);
  ready(r, [r.host]);
  assert.equal(r.host.state, 'playing');
});

test('a host\'s picker in a mode that does not exist changes nothing', async () => {
  const r = await melee(2);
  r.hostLink.send({ ...r.host.online!.view(), mode: 'chess' } as unknown as Parameters<typeof r.hostLink.send>[0]);
  r.hostLink.send({ type: 'view', mode: 'chess', hazards: 'low', menu: true, waiting: false, picks: [{}, {}] } as unknown as Parameters<typeof r.hostLink.send>[0]);
  r.settle();
  assert.deepEqual([r.guest.mode, r.guest.online!.me, r.guest.hazardLevel], ['melee', 1, 'normal']);
});

/** The third player's page joins again from a new one, with the token they had their seat with. */
async function again(r: Room, token = 'token-2', release?: FakeGame['release']): Promise<FakeGame> {
  const back = await browser();
  back.myName = 'C';
  if (release) back.release = release;
  r.watch(back, { token });
  return back;
}

test('whoever joined first and joins again before anyone noticed that they were gone stops nobody, and has their seat back', async () => {
  const r = await melee(3);
  r.hostLink.token = r.guestLink.token = 'token-1';
  r.host.online!.melee!.seats[1].token = 'token-1';
  ready(r);
  r.run(60);
  r.guestLink.loses = () => true;
  sleepThrough(3000);
  assert.equal(r.hostLink.onReturn(), false, 'they come in as all others do');
  assert.equal(r.host.online!.absence, null);
  const back = await browser();
  r.watch(back, { token: 'token-1' });
  r.settle();
  assert.deepEqual([back.online!.me, back.state, !!r.host.crowd[1].lost], [1, 'playing', false]);
  const here = [r.host, r.watchers[0], back];
  for (let i = 0; i < 60; i++) { for (const g of here) g.tick(1 / 60); r.settle(); }
  together(r, here);
});

test('so has any other player whose old connection has gone quiet, and who is back before it is given up on', async () => {
  const r = await melee(3), lost = r.watchers.pop()!;
  ready(r, [r.host, r.guest, lost]);
  r.run(60);
  r.ends[0].loses = () => true;
  sleepThrough(3000);
  const back = await again(r);
  r.settle();
  assert.deepEqual([back.online!.me, back.state], [2, 'playing']);
  assert.ok(r.ends[0].closed, 'and the old one is hung up on');
  r.run(60);
  together(r);
});

test('who is back while their old connection still seems alive watches, and flies again as soon as that one drops', async () => {
  const r = await melee(3), lost = r.watchers.pop()!;
  ready(r, [r.host, r.guest, lost]);
  r.run(60);
  const back = await again(r);
  r.settle();
  assert.equal(back.online!.me, SPECTATOR);
  r.ends[0].drop();
  r.settle();
  assert.deepEqual([back.online!.me, !!r.host.crowd[2].lost], [2, false]);
  r.run(60);
  together(r);
});

test('a player who is back has a place though the room is full of spectators, and is not counted as another match', async () => {
  const r = await melee(4);
  ready(r);
  r.run(60);
  r.ends[0].drop();
  r.watchers.shift();
  r.host.config = { ...r.host.config, net: { ...r.host.config.net, maxSpectators: 0 } };
  await assert.rejects(again(r, 'a stranger'), /the host takes them/);
  r.watchers.pop();
  const back = await again(r);
  r.settle();
  assert.deepEqual([back.online!.me, back.state], [2, 'playing']);
  assert.deepEqual([r.guest.tracked, back.tracked], [1, 0]);
  await again(r); // (another page of theirs, while this one still seems alive)
  await assert.rejects(again(r), /the host takes them/, 'only one at a time');
  r.watchers.pop();
});

test('a player who comes back to a melee with another release plays it to the end, and is then told to reload', async () => {
  const r = await melee(3), lost = r.watchers.pop()!;
  ready(r, [r.host, r.guest, lost]);
  r.run(60);
  r.ends[0].drop();
  const back = await again(r, 'token-2', { id: 'two', at: 2 });
  r.run(60);
  together(r);
  r.host.world!.ships.slice(1).forEach((s) => { (r.host.world!.fleets as unknown as unknown[][])[s.player].length = s.nth + 1; s.crew = 0; s.alive = false; });
  r.runUntil(() => r.host.state === 'over' && r.host.crowd.length === 2, 'they have left');
  r.settle();
  assert.match(back.parted!.reason, /The host's copy of the game is older than yours/);
  assert.match(r.host.toastText!, /^Your copy of the game is older than C's.*Reload the page/, 'and so is the host, whose copy it is');
  assert.equal(names(r.host), 'AB');
});

test('guests know that the host looks elsewhere: they wait for it longer, and can\'t go on without it', async () => {
  const r = await melee(3), third = r.watchers[0];
  ready(r);
  r.run(60);
  const usual = third.online!.patience;
  r.host.hide();
  r.settle();
  r.run(10);
  for (const g of [r.guest, third]) {
    assert.deepEqual([g.online!.theirAway, g.online!.wentAway[0], g.online!.patience], [true, true, 60_000]);
    g.togglePause();
  }
  r.settle();
  assert.ok(usual < 60_000);
  r.host.hide(false);
  r.settle();
  r.run(10);
  assert.ok(r.host.onlinePaused, 'until someone resumes it');
  assert.equal(third.online!.theirAway, false);
  const late = await browser();
  r.host.hide();
  r.watch(late);
  r.settle();
  assert.equal(late.online!.theirAway, true);
});

test('the host resumes a pause though whoever joined first looks elsewhere, whose page it still waits for longer', async () => {
  const r = await melee(3);
  ready(r);
  r.run(60);
  r.guest.hide();
  r.settle();
  assert.equal(r.host.online!.patience, 60_000);
  r.watchers[0].togglePause();
  r.run(20);
  assert.ok(r.host.onlinePaused);
  r.host.togglePause();
  r.run(20);
  assert.ok(!r.host.onlinePaused);
});

/** A melee whose first joiner was still loading the host's tweaks when the others got their seats. */
async function lateFirst(people: number): Promise<Awaited<ReturnType<typeof melee>>> {
  const r = await melee(people), o = r.host.online!;
  r.host.setMode('duel');
  r.settle();
  o.guestConfig = '';
  r.host.setMode('melee');
  r.settle();
  o.guestConfig = o.configHash;
  o.melee!.arrived(r.hostLink);
  r.settle();
  return r;
}

for (const [people, seat] of [[4, 3], [5, SPECTATOR]] as const) test(`back to duels, whoever joined first plays the host, though they had seat ${seat} in the melee`, async () => {
  const r = await lateFirst(people), others = r.watchers;
  assert.equal(r.guest.online!.me, seat);
  others[0].myName = 'a longer name';
  r.guest.hide();
  r.settle();
  r.host.setMode('duel');
  r.settle();
  assert.deepEqual(seats(r), [0, 1, ...others.map(() => SPECTATOR)]);
  for (const [i, g] of r.all((g) => g).entries()) {
    assert.deepEqual([g.mode, g.online!.names, g.online!.away], ['duel', ['A', 'B'], [false, true]], `browser ${i}`);
    assert.deepEqual([...g.online!.odd], [], 'nobody hears what they make nothing of');
  }
  assert.ok(r.host.online!.theirAway);
  r.guest.hide(false);
  r.ready();
  r.run(60);
  assert.deepEqual(r.all((g) => g.state), r.all(() => 'playing'));
  assert.deepEqual(r.guest.playersHere(), [1]);
});

test('whoever joined first watches a melee with no seat left like anyone else, and is counted', async () => {
  const r = await lateFirst(5);
  assert.deepEqual(r.all((g) => g.online!.watcherCount), [1, 1, 1, 1, 1]);
  ready(r, [r.host, ...r.watchers]);
  r.run(120);
  together(r);
  // Their copy drifts: they get the world as it is.
  const { world } = r.guest;
  world!.ships[0].x += 5;
  r.guest.online!.lock!.askForSnapshot();
  const was = new Map<number, number>();
  for (let i = 0; i < 60; i++) { r.run(1); was.set(r.host.online!.lock!.tick, hashWorld(r.host.world!)); }
  assert.equal(r.guest.online!.lock!.resyncs, 1);
  assert.equal(hashWorld(world!), was.get(r.guest.online!.lock!.tick));
});

test('everyone is told how many watch when a melee is picked, when it ends, and back in a duel', async () => {
  const r = await melee(5), told = () => r.all((g) => g.online!.watcherCount);
  assert.deepEqual(told(), [1, 1, 1, 1, 1]);
  ready(r, [r.host, r.guest, ...r.watchers.slice(0, 2)]);
  r.run(30);
  r.ends[0].drop();
  r.settle();
  r.watchers.shift();
  finish(r);
  assert.deepEqual(told(), [0, 0, 0, 0], 'the one who watched has the seat');
  r.host.showMenu();
  r.host.setMode('duel');
  r.settle();
  assert.deepEqual(told(), [2, 2, 2, 2]);
});

test('a melee goes on without the only guest whose page still answers but plays no more, until it does', async () => {
  const r = await melee(2), { tick } = r.guest;
  ready(r);
  r.run(60);
  r.guest.tick = () => {};
  r.run(600);
  const stood = r.host.online!.lock!.tick;
  r.run(600);
  assert.ok(r.host.crowd[1].lost);
  assert.ok(r.host.online!.lock!.tick > stood + 100, 'the computer flies for them');
  r.guest.tick = tick;
  wait(3000);
  r.run(60);
  assert.ok(!r.host.crowd[1].lost);
  together(r);
});

test('a guest whose melee stands still for want of the host is told so, and can leave', async () => {
  const r = await melee(3), { tick } = r.host;
  ready(r);
  r.run(60);
  r.host.tick = () => {};
  r.run(300);
  assert.ok(r.guest.online!.longStalled);
  assert.ok(!r.host.online!.mayStopWaiting);
  r.host.tick = tick;
  // The host itself has nobody to give up on: its melee goes on.
  r.guestLink.drop();
  wait(3000);
  assert.equal(r.host.online!.givesUpIn, null);
});

test('what the host changes and changes back at once still takes back who was ready, and shows them the team they have', async () => {
  const r = await melee(3), third = r.watchers[0];
  const same = () => { r.settle(); for (const g of r.all((g) => g)) assert.deepEqual(g.crowd.map((p) => [!!p.ready, p.budget, p.team.join()]), r.host.crowd.map((p) => [!!p.ready, p.budget, p.team.join()])); };
  ready(r, [r.guest, third]);
  r.host.setHazardLevel('high');
  r.host.setHazardLevel('normal');
  same();
  assert.ok(!third.crowd[2].ready);
  ready(r, [r.guest, third]);
  r.host.stepBudget(2, 1);
  r.host.stepBudget(2, -1);
  same();
  // ...also if their own word crosses it.
  r.host.stepBudget(2, 1);
  r.host.stepBudget(2, -1);
  third.reroll(2);
  third.online!.setReady();
  same();
  ready(r);
  assert.equal(third.state, 'playing');
});

test('a word on the mode by a player who never had a say does not count as one of the first joiner\'s', async () => {
  const r = await melee(3), before = { ...r.host.online!.guestChanges };
  r.watchers[0].online!.link.send({ type: 'mode', mode: 'duel', n: 7 });
  r.settle();
  assert.deepEqual(r.host.online!.guestChanges, before);
  r.host.setMode('duel');
  r.settle();
  r.guest.setMode('team');
  r.settle();
  assert.deepEqual(r.all((g) => g.mode), ['team', 'team', 'team']);
});

test('the mode key goes round all the modes for a guest as for the host', async () => {
  const r = await room(), pressed = (g: FakeGame) => { const seen = []; for (let i = 0; i < 4; i++) { g.setMode(g.nextMode); r.settle(); seen.push(g.mode); } return seen; };
  assert.deepEqual(pressed(r.guest), ['team', 'melee', 'gauntlet', 'duel']);
  assert.deepEqual(pressed(r.host), ['team', 'melee', 'gauntlet', 'duel']);
});

test('a computer\'s ships can\'t be kept: there would be nothing to show for it', async () => {
  const r = await melee(2);
  r.host.online!.melee!.addComputer();
  r.host.toggleKeep(2, 0);
  assert.deepEqual(r.host.keptOf(r.host.crowd[2]), []);
  r.host.toggleKeep(0, 0);
  assert.deepEqual(r.host.keptOf(r.host.crowd[0]), [0]);
});

test('whoever joined first floods the host with messages: only they are out', async () => {
  const r = await melee(3);
  for (let i = 0; i < 20_000; i++) r.guestLink.send({ type: 'name', who: 1, name: 'x' });
  r.settle();
  assert.equal(names(r.host), 'AC');
  assert.equal(r.watchers[0].online!.me, 1);
});

test('a melee has no running score, and leaving one leads back to the menu of duels', async () => {
  const r = await melee(2);
  ready(r);
  r.run(30);
  finish(r);
  assert.deepEqual(r.host.tally, r.guest.tally);
  assert.equal(JSON.stringify(r.host.tally).match(/[1-9]/), null);
  r.guest.leaveOnline();
  assert.deepEqual([r.guest.mode, r.guest.crowd.length], ['duel', 0]);
});

test('whoever is back in the middle of a melee says who they are now, and is flown for only while they look elsewhere', async () => {
  const r = await melee(3), lost = r.watchers.pop()!;
  ready(r, [r.host, r.guest, lost]);
  r.run(60);
  const back = await again(r);
  back.myName = 'Z';
  back.hide();
  r.settle();
  r.ends[0].drop();
  r.settle();
  assert.ok(r.host.crowd[2].lost, 'they look elsewhere as they get their seat');
  back.hide(false);
  r.settle();
  assert.deepEqual([names(r.host), r.host.crowd[2].lost], ['ABZ', false]);
  r.run(60);
  together(r);
});

test('a player whose pick crosses a melee that ends and another that begins sees what the host has of them', async () => {
  const r = await melee(2);
  r.guest.online!.setReady();
  r.host.setMode('duel');
  r.host.setMode('melee');
  r.settle();
  assert.deepEqual(teams(r.guest), teams(r.host));
  assert.equal(!!r.guest.crowd[1].ready, !!r.host.crowd[1].ready);
});

test('back to duels, whoever joined first plays the host, though they have come back on another connection', async () => {
  const r = await melee(3);
  r.hostLink.token = r.guestLink.token = 'token-1';
  r.host.online!.melee!.seats[1].token = 'token-1';
  ready(r);
  r.run(30);
  r.guestLink.drop();
  const back = await again(r, 'token-1');
  back.myName = 'B';
  r.settle();
  assert.equal(back.online!.me, 1);
  finish(r);
  r.host.showMenu();
  r.host.setMode('duel');
  r.settle();
  assert.equal(r.host.awaiting!.reason, 'B joins again to play against you.');
  assert.deepEqual([back.joining, r.watchers[0].joining], ['TEST', null]);
});

test('a page that reloads in the picker, and is back before the host missed it, has its seat and team, and no computer goes', async () => {
  const r = await melee(3);
  r.host.online!.melee!.addComputer();
  r.settle();
  const [team] = [r.host.crowd[2].team];
  r.watchers.pop();
  const back = await again(r);
  r.settle();
  assert.deepEqual([back.online!.me, r.host.crowd.map((p) => p.human)], [SPECTATOR, [true, true, true, false]]);
  r.ends[0].drop();
  r.settle();
  assert.deepEqual([back.online!.me, back.crowd[2].team, r.host.crowd.map((p) => p.human)], [2, team, [true, true, true, false]]);
});

test('two players in one browser, whose pages bring the same token, each have a seat', async () => {
  const r = await melee(3);
  const twin = await again(r);
  r.settle();
  assert.equal(twin.online!.me, SPECTATOR, 'the page of the first may have died');
  r.pass(3);
  assert.deepEqual([r.watchers[0].online!.me, twin.online!.me], [2, 3]);
});

test('of two players in one browser, one whose page died and is back before the host missed it has one seat', async () => {
  const r = await melee(2), first = await again(r);
  r.settle();
  const second = await browser(), end = r.watch(second, { token: 'token-2' });
  r.settle();
  r.pass(3);
  assert.deepEqual([first.online!.me, second.online!.me], [2, 3]);
  end.loses = () => true; // the second page has died
  r.guest.leaveOnline(); // and there is room for one more
  r.settle();
  const back = await again(r);
  r.pass(3);
  assert.deepEqual([r.host.crowd.length, back.online!.me], [3, SPECTATOR]);
  end.drop();
  r.settle();
  assert.deepEqual([r.host.crowd.length, back.online!.me], [3, 2]);
});

test('back to duels with a player whose page is back already on another connection: that one is offered the seat', async () => {
  const r = await melee(4);
  r.guest.leaveOnline();
  r.settle();
  r.ends[0].loses = () => true;
  const back = await again(r);
  r.settle();
  r.host.setMode('duel');
  r.settle();
  assert.equal(back.joining, 'TEST');
});

test('back to duels with the first who joined gone, and the room code dead: the host is told of nobody who comes', async () => {
  const r = await melee(3);
  r.guest.leaveOnline();
  r.settle();
  r.hostLink.broker = 'gone';
  r.host.setMode('duel');
  r.settle();
  assert.match(r.host.left!.reason!, /^Whoever joined first has left\. Your room code has stopped working too/);
});

test('back to duels with a second tab of a player\'s browser watching: the player is offered the seat, not that one', async () => {
  const r = await melee(5), [player] = r.watchers;
  r.guest.leaveOnline();
  r.settle();
  const tab = await again(r);
  r.pass(3);
  assert.deepEqual([player.online!.me, tab.online!.me], [1, SPECTATOR]);
  r.host.setMode('duel');
  r.settle();
  assert.deepEqual([player.joining, tab.joining], ['TEST', null]);
});
