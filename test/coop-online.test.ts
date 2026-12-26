// The gauntlet for two played together online (src/online.ts): whole runs on every side at once, what becomes of one when
// either player is lost or leaves, and the screens and keys of each. (Its rules: test/coop.test.ts. At one keyboard: test/coop-run.test.ts.)
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { clearReports, counted } from './fakes/reports.ts'; // (first: see there)
import { openGame, words, type BareGame } from './bare-game.ts';
import { browser, meet, room, wait, Room } from './room.ts';
import { withCoopRun, type CoopRecord } from '../src/coop.ts';
import { packInput, type NetLink } from '../src/net.ts';
import { OnlineLobby } from '../src/online.ts';
import { newPage } from './fakes/page.ts';
import type { FakeGame } from './fakes/game.ts';
import { PROTOCOL_VERSION, type NetMessage, type Received } from '../src/protocol.ts';
import type { MatchFlow } from '../src/match-flow.ts';
import type { TweakFiles } from '../src/types.ts';

const CONCORD = 'concord_explorer', TALON = 'talon_interceptor';
beforeEach(() => { newPage(); }); // or the best runs of the test before would be there
type AnyRoom = Room<MatchFlow & { tick(dt: number): void }, MatchFlow & { tick(dt: number): void }>;

/** Both in the picker of the gauntlet, with their ships. */
function inPicker<R extends AnyRoom>(r: R): R {
  r.hostLink.token = r.guestLink.token = 'secret';
  r.host.setMode('gauntlet');
  r.settle();
  [CONCORD, TALON].forEach((ship, i) => { const g = i ? r.guest : r.host; g.picks[i].ship = ship; g.online!.sendPick(); });
  r.settle();
  return r;
}
/** ...and in the first fight. */
function fighting<R extends AnyRoom>(r: R): R {
  inPicker(r);
  r.ready();
  r.run(30);
  assert.deepEqual(r.all((g) => [g.state, g.world!.ships.length]), r.all(() => ['playing', 4]));
  return r;
}
const run = async (tweaks?: TweakFiles) => fighting(await room({ host: tweaks }));

/** Whoever says how the fight on this screen ends has it end with this much crew left on each player's ship. */
function finish(g: MatchFlow, ...crew: number[]): void {
  const { ships } = g.world!;
  for (const [i, s] of ships.entries()) if (crew[i]) Object.assign(s, { crew: crew[i], invuln: 99 }); else s.alive = false;
  g.world!.endTimer = 0.5 * g.world!.dt;
}
function win(r: AnyRoom, ...crew: number[]): void {
  finish(r.host, ...crew);
  r.runUntil(() => r.all((g) => g.state).every((s) => s !== 'playing'), 'the fight is over everywhere');
}
/** What everyone has of the run. */
const runs = (r: AnyRoom) => r.all(({ coop: { run: c } }) => c && [c.won, c.points, c.runs.map((o) => [o.base.id, o.crew, o.upgrades.map((u) => u.id), o.repairs]), c.picked]);
const same = (all: unknown[], what: string) => { for (const one of all) assert.deepEqual(one, all[0], what); };
/** Everyone has the same run, and the same fight: a pause stops it on the same tick for all. */
function inStep(r: AnyRoom): void {
  const { lock } = r.host.online!;
  lock!.request = 'pause';
  r.runUntil(() => r.all((g) => g.online!.lock!.paused).every(Boolean), 'all are paused');
  same(runs(r), 'run');
  same(r.all((g) => g.world!.ships.map((s) => [s.cfg.id, s.x, s.y, s.angle, s.crew, s.energy])), 'ships');
  assert.deepEqual(r.all((g) => g.online!.lock!.resyncs), r.all(() => 0));
  lock!.request = 'resume';
  r.runUntil(() => !r.all((g) => g.online!.lock!.paused).some(Boolean), 'all go on');
}
/** Both settle on their first offer. */
function chooseBoth(r: AnyRoom): void {
  r.host.coop.choose(0, 0);
  r.guest.coop.choose(1, 0);
  r.settle();
}
/** The guest is back, from a page of its own, and has what the host sent it. */
async function backAgain(r: Room): Promise<FakeGame> {
  const guest = await browser();
  r.rejoin(guest);
  await r.until(() => r.host.online!.absence === null, 'the guest has the match');
  r.settle();
  return guest;
}
const odd = (r: AnyRoom) => r.all((g) => [...g.online!.odd]);

test('a run for two online: the same fights, computers and offers on every screen, to its end', async () => {
  const r = await run();
  r.watch(await browser());
  r.settle();
  const before = r.host.world!.ships.slice(2).map((s) => [s.x, s.y, s.angle]);
  r.guest.held = { ...r.guest.held, thrust: true };
  r.run(240);
  inStep(r);
  assert.notDeepEqual(r.guest.world!.ships.slice(2).map((s) => [s.x, s.y, s.angle]), before, 'the computers fly');
  assert.ok(r.host.online!.lock!.inputs.slice(2).some((keys) => [...keys.values()].some(Boolean)), 'by the host\'s keys');
  win(r, 9, 0);
  assert.deepEqual(r.all((g) => [g.state, g.overlay, g.coop.run!.won]), r.all(() => ['between', 'gauntlet', 1]));
  same(r.all((g) => [0, 1].map((i) => g.coop.run!.offers(i))), 'offers');
  assert.deepEqual(r.all((g) => g.coop.run!.towed), r.all(() => [false, true]));
  const { taken } = r.host.online!;
  r.host.coop.choose(0, 1);
  r.host.coop.choose(1, 1); // not the host's to pick
  r.settle();
  assert.deepEqual(r.all((g) => g.coop.run!.picked), r.all(() => [1, null]));
  r.guest.coop.choose(1, 2);
  r.settle();
  assert.deepEqual([taken, r.guest.online!.taken], [[[1, 2]], [[1, 2]]]);
  r.run(60);
  inStep(r);
  assert.deepEqual(r.all((g) => g.coop.run!.runs.map((o) => o.upgrades.length)), r.all(() => [1, 1]));
  win(r, 0, 0);
  assert.deepEqual(r.all((g) => [g.state, g.coop.run!.over, g.coop.run!.won]), r.all(() => ['over', true, 1]));
  // Both keep it, once, as the same run.
  assert.deepEqual([r.host, r.guest, r.watchers[0]].map((g) => g.coop.bestRuns.length), [1, 1, 0]);
  assert.deepEqual(r.host.coop.bestRuns, r.guest.coop.bestRuns);
  assert.deepEqual(odd(r), [[], [], []]);
  // And again: a new one.
  const { seed } = r.host.online!.start!;
  r.ready();
  r.run(30);
  inStep(r);
  assert.deepEqual([r.host.coop.run!.won, r.guest.online!.taken, r.host.online!.start!.seed], [0, [], seed], '(the tests draw one seed)');
});

test('a guest who takes their pick back just as the host starts the next fight is too late, on both screens', async () => {
  const r = await run();
  win(r, 9, 9);
  r.guest.coop.choose(1, 0);
  r.settle();
  r.guest.coop.choose(1, 0); // taken back, on its way
  r.host.coop.choose(0, 0);
  r.settle();
  assert.deepEqual([r.host.state, r.guest.state], ['playing', 'playing']);
  r.run(60);
  inStep(r);
  assert.deepEqual(odd(r), [[], []]);
  win(r, 9, 9);
  // In time, it counts.
  r.guest.coop.choose(1, 0);
  r.guest.coop.choose(1, 0);
  r.guest.coop.choose(1, 2);
  r.settle();
  assert.deepEqual(r.all((g) => g.coop.run!.picked), [[null, 2], [null, 2]]);
});

test('a run by the host\'s own rules is played by them on both screens, and kept by neither', async () => {
  const r = await run({ 'config/gauntlet.json': { choices: 2, towedCrew: 1 } });
  win(r, 9, 0);
  assert.deepEqual(r.all((g) => g.coop.run!.offers(0).length), [2, 2]);
  assert.deepEqual(r.all((g) => g.coop.run!.runs[1].crew), [12, 12]);
  assert.deepEqual(r.all((g) => g.coop.bestRuns), [[], []]);
});

test('someone who comes to watch in the middle of a run has it as it stands, in a fight or between two', async () => {
  const r = await run();
  win(r, 9, 5);
  chooseBoth(r);
  r.run(40);
  r.watch(await browser());
  r.settle();
  r.run(20);
  inStep(r);
  win(r, 9, 5);
  r.guest.coop.choose(1, 1);
  r.settle();
  r.watch(await browser());
  r.settle();
  assert.deepEqual(r.watchers.map((g) => [g.state, g.coop.run!.won, g.coop.run!.picked]), [['between', 2, [null, 1]], ['between', 2, [null, 1]]]);
  same(runs(r), 'run');
  r.watchers[1].coop.choose(0, 0);
  assert.equal(r.watchers[1].coop.run!.picked[0], null, 'they pick nothing');
  r.host.coop.choose(0, 0);
  r.settle();
  r.run(30);
  inStep(r);
});

test('messages about a run that make no sense are ignored, and noted', async () => {
  const r = await run(), session = r.guest.online!;
  const say = (m: object) => session.receive(m as Received);
  say({ type: 'fight', k: 0, picks: [0, 0] });
  say({ type: 'choose', who: 0, k: 0, pick: 0 });
  assert.deepEqual([r.guest.state, [...session.odd]], ['playing', ['fight', 'choose']]);
  win(r, 9, 9);
  for (const picks of [undefined, [0], [0, 9], [0, '1'], [-1, 0]]) say({ type: 'fight', k: 1, picks });
  say({ type: 'fight', k: 2, picks: [0, 0] });
  for (const m of [{ who: 1, k: 1, pick: 0 }, { who: 0, k: 2, pick: 0 }, { who: 0, k: 1, pick: 7 }, { who: 0, k: 1 }]) say({ type: 'choose', ...m });
  assert.deepEqual([r.guest.state, r.guest.coop.run!.picked[0]], ['between', null]);
  chooseBoth(r);
  r.run(30);
  inStep(r);
});

test('a run that a guest is sent back into is checked', async () => {
  const r = await run();
  win(r, 9, 9);
  chooseBoth(r);
  r.run(10);
  const s = await room();
  s.guestLink.back = true;
  const send = (change: object = {}) => {
    const m = JSON.parse(JSON.stringify(r.host.online!.matchMessage(true)));
    s.guest.online!.receive({ ...m, ...change } as Received);
  };
  const { start } = r.host.online!;
  for (const bad of [{ taken: undefined }, { taken: [] }, { taken: [[0, 9]] }, { taken: [[0]] }, { duels: [{ crew: [0, 0, 1, 1], energy: [null, null, null, null] }] }, { start: { ...start, at: 'now' } }, { start: { ...start, at: undefined } }]) send(bad);
  assert.equal(s.guest.state, 'menu');
  send();
  assert.deepEqual([s.guest.state, s.guest.coop.run!.won], ['playing', 1]);
});

test('a guest lost in the middle of a fight, or between two, comes back to the run as it stands; the host waits for as long as it takes', async () => {
  const r = await run();
  r.watch(await browser());
  r.settle();
  win(r, 9, 5);
  r.guest.coop.choose(1, 0);
  r.settle();
  r.hostLink.drop();
  r.settle();
  assert.deepEqual([r.host, ...r.watchers].map((g) => g.coop.run!.picked), [[null, null], [null, null]], 'their pick is open again');
  r.host.coop.choose(0, 1);
  r.pass(600);
  assert.deepEqual([r.host.state, r.host.online!.absence, r.host.online!.givesUpIn], ['between', 'gone', null]);
  let back = await backAgain(r);
  assert.deepEqual([back.state, back.coop.run!.picked], ['between', [1, null]]);
  back.coop.choose(1, 0);
  r.settle();
  r.run(40);
  inStep(r);
  r.hostLink.drop();
  const { tick } = r.host.online!.lock!;
  r.run(60);
  assert.equal(r.host.online!.lock!.tick, tick, 'it stands still');
  back = await backAgain(r);
  assert.equal(r.host.online!.lock!.paused, true);
  back.online!.lock!.request = 'resume';
  r.run(60);
  inStep(r);
  assert.deepEqual(odd(r), [[], [], []]);
});

test('the host can have the computer fly on for a lost guest, who gets their ship back when they return', async () => {
  const r = await run();
  r.watch(await browser());
  r.settle();
  const { host } = r, session = host.online!;
  assert.equal(session.mayCarryOn, false);
  r.hostLink.drop();
  r.settle();
  assert.deepEqual([session.mayCarryOn, session.mayStopWaiting, r.watchers[0].online!.absent], [true, true, true]);
  session.carryOn();
  const { tick } = session.lock!;
  r.run(120);
  assert.ok(session.lock!.tick > tick + 200, 'on it goes');
  assert.ok([...session.lock!.inputs[1].values()].some(Boolean), 'the computer flies their ship');
  assert.deepEqual([session.mayCarryOn, session.mayStopWaiting, host.netWaiting()], [false, false, false]);
  assert.deepEqual([host.fightNames[1], r.watchers[0].fightNames[1], r.watchers[0].online!.absent], ['Computer wingman', 'Computer wingman', false]);
  // It picks for itself too, and goes on into the next fight.
  win(r, 9, 1);
  assert.equal(typeof host.coop.run!.picked[1], 'number');
  assert.deepEqual(r.watchers[0].coop.run!.picked, host.coop.run!.picked);
  host.coop.choose(0, 0);
  r.settle();
  r.run(60);
  assert.deepEqual([host.state, r.watchers[0].fightNames[1]], ['playing', 'Computer wingman']);
  same([host, r.watchers[0]].map((g) => g.coop.run!.runs.map((o) => o.repairs)), 'run');
  assert.equal(host.coop.run!.runs[1].repairs, 1, 'with next to no crew left it had repairs');

  const back = await backAgain(r);
  assert.deepEqual([session.covered, session.lock!.paused, host.fightNames[1], r.watchers[0].fightNames[1]], [false, true, '', '']);
  back.online!.lock!.request = 'resume';
  back.held = { ...back.held, left: true };
  r.run(60);
  inStep(r);
  assert.equal(session.lock!.inputs[1].get(session.lock!.tick - 1), 2, 'with their keys');
  // Lost once more: the choice is there again.
  r.hostLink.drop();
  assert.equal(session.mayCarryOn, true);
  session.carryOn();
  win(r, 9, 9);
  const again = await backAgain(r);
  assert.deepEqual([again.state, host.coop.run!.picked, again.coop.run!.picked], ['between', [null, null], [null, null]], 'and between two fights they pick for themselves');
  chooseBoth(r);
  r.run(30);
  inStep(r);
  assert.deepEqual(odd(r), [[], [], []]);
});

test('a guest who is lost again on their way back leaves the computer flying', async () => {
  const r = await run(), session = r.host.online!;
  r.hostLink.drop();
  session.carryOn();
  r.rejoin(await browser());
  assert.equal(session.absence, 'back');
  r.hostLink.drop();
  const { tick } = session.lock!;
  r.host.tick(1 / 60);
  assert.deepEqual([session.absence, session.covered, session.lock!.tick > tick], ['gone', true, true]);
  await backAgain(r);
  assert.equal(session.covered, false);
});

test('a run flown on with the computer ends as any other, and then the room is open again', async () => {
  const r = await run(), { host } = r;
  win(r, 9, 9);
  r.hostLink.drop();
  host.online!.carryOn();
  host.coop.choose(0, 0);
  assert.equal(host.state, 'playing');
  finish(host, 0, 0);
  for (let i = 0; host.state === 'playing' && i < 60; i++) host.tick(1 / 60);
  assert.deepEqual([host.state, host.parted?.reason, host.online!.waiting, host.online!.mayCarryOn], ['over', 'Your partner lost the connection and did not come back.', true, false]);
  assert.deepEqual(host.coop.bestRuns.map((x) => x.won), [1]);
  const next = await browser();
  r.join(next);
  r.settle();
  assert.equal(next.state, 'menu');
});

test('a guest who is just on their way back as the computer loses the run for them joins again, as a newcomer', async () => {
  const r = await run(), { host } = r;
  r.hostLink.drop();
  host.online!.carryOn();
  const half = await browser();
  r.rejoin(half);
  finish(host, 0, 0);
  for (let i = 0; host.state === 'playing' && i < 60; i++) host.tick(1 / 60);
  assert.deepEqual([host.state, host.online!.waiting, host.online!.absence], ['over', true, null]);
  wait(1000);
  assert.equal(half.joining, 'TEST');
  r.join(half);
  await r.until(() => host.online!.guestConfig === host.online!.configHash, 'the guest has the host\'s config');
  r.ready();
  r.run(20);
  inStep(r);
});

test('a guest who leaves in the middle of a run leaves the choice too; the host can end it, and the room is open again', async () => {
  for (const how of ['fight', 'between'] as const) {
    const r = await run(), { host } = r;
    if (how === 'between') win(r, 9, 9);
    r.guest.leaveOnline();
    r.settle();
    assert.deepEqual([host.online!.goneFor, host.online!.mayCarryOn, host.parted], ['Your partner left the game.', true, null]);
    host.online!.stopWaiting();
    assert.deepEqual([host.online!.waiting, host.state], [true, 'menu']);
  }
});

test('the host can carry on when nobody can join with the room code any more, or the guest had only gone quiet', async () => {
  const r = await run();
  r.hostLink.broker = 'gone';
  r.hostLink.drop();
  assert.match(r.host.online!.noWayBack, /nobody can join/);
  r.host.online!.carryOn();
  r.host.tick(1 / 60);
  assert.deepEqual([r.host.state, r.host.online!.covered], ['playing', true]);

  const q = await run();
  q.guestLink.loses = () => true;
  for (let i = 0; !q.host.online!.mayCarryOn; i++) { assert.ok(i < 600); q.host.tick(1 / 60); q.settle(); }
  q.host.online!.carryOn();
  const { tick } = q.host.online!.lock!;
  q.host.tick(0.1);
  assert.deepEqual([q.host.online!.absence, q.host.online!.lock!.tick > tick], ['gone', true]);
});

test('a guest whose host is gone can play the run on alone, with the computer in the host\'s ship', async () => {
  for (const how of ['lost', 'left', 'stopped'] as const) {
    newPage();
    const r = await run(), { guest } = r;
    win(r, 9, 9);
    chooseBoth(r);
    r.run(30);
    const time = guest.world!.time;
    if (how === 'lost') r.guestLink.drop();
    else if (how === 'left') { r.host.leaveOnline(); r.settle(); }
    else { r.guestLink.loses = () => true; for (let i = 0; !r.host.online!.mayStopWaiting; i++) { assert.ok(i < 600); r.host.tick(1 / 60); } r.host.online!.stopWaiting(); r.settle(); }
    const session = guest.online!;
    assert.deepEqual([guest.state, session.mayCarryOn, guest.joining, guest.parted!.returns], ['stopped', true, how === 'lost' ? 'TEST' : null, how === 'lost' ? true : undefined], how);
    session.carryOn();
    assert.deepEqual([guest.state, guest.parted, guest.world!.time >= time], ['playing', null, true]);
    const { x } = guest.world!.ships[1];
    guest.held = { ...guest.held, thrust: true };
    const { recording } = guest, { steps } = recording!;
    for (let i = 0; i < 60; i++) guest.tick(1 / 60);
    assert.notEqual(guest.world!.ships[1].x, x);
    const flown = Array.from({ length: recording!.steps - steps }, (_, i) => [0, 1].map((ship) => packInput(recording!.at(steps + i, ship))));
    assert.ok(flown.length > 100 && flown.some(([k]) => k) && flown.every(([, k]) => k === 1), 'the computer flies the host\'s ship, and the guest their own');
    assert.deepEqual([guest.fightNames[0], guest.playersHere()], ['Computer wingman', [1]]);
    guest.togglePause();
    assert.equal(guest.state, 'paused');
    guest.togglePause();
    finish(guest, 9, 9);
    guest.tick(1 / 60);
    assert.deepEqual([guest.state, guest.coop.run!.won, typeof guest.coop.run!.picked[0]], ['between', 2, 'number']);
    guest.coop.choose(1, 0);
    assert.equal(guest.state, 'playing');
    finish(guest, 0, 0);
    guest.tick(1 / 60);
    assert.deepEqual([guest.state, !!guest.parted, session.mayCarryOn, guest.coop.bestRuns.map((x) => x.won)], ['over', true, false, [2]]);
    guest.leaveParted();
    assert.deepEqual([guest.state, guest.online], ['menu', null]);
  }
});

test('a guest whose host is gone between two fights, or has only gone quiet, can play on alone too', async () => {
  const r = await run();
  win(r, 9, 9);
  r.guest.coop.choose(1, 0);
  r.settle();
  r.guestLink.drop();
  assert.deepEqual([r.guest.state, !!r.guest.parted], ['between', true]);
  r.guest.online!.carryOn();
  assert.equal(r.guest.state, 'playing', 'both have settled');

  const q = await run(), { guest } = q;
  q.hostLink.loses = () => true;
  for (let i = 0; !guest.online!.mayCarryOn; i++) { assert.ok(i < 600); guest.tick(1 / 60); }
  guest.online!.carryOn();
  q.settle();
  assert.deepEqual([guest.state, guest.online!.alone, q.host.online!.goneFor], ['playing', true, 'Your partner left the game.']);
});

test('a host the computer flies for is not robbed of the run by a guest who is back with a newer game, or sends far too much', async () => {
  for (const how of ['newer', 'flood'] as const) {
    const r = await run(), { host } = r;
    win(r, 9, 9);
    r.hostLink.drop();
    host.online!.carryOn();
    r.rejoin(await browser());
    if (how === 'newer') host.online!.receive({ type: 'hello', v: PROTOCOL_VERSION + 1, config: '' } as Received);
    else for (let i = 0; i < 1000 && !host.parted; i++) host.online!.receive({ type: 'name', who: 1, name: `${i}` });
    assert.deepEqual([host.state, host.online!.closed, host.online!.mayCarryOn], ['between', true, true], how);
    host.online!.carryOn();
    host.coop.choose(0, 0);
    const { time } = host.world!;
    host.tick(0.1);
    assert.deepEqual([host.state, host.fightNames[1], host.world!.time > time], ['playing', 'Computer wingman', true]);
  }
});

test('a guest who is back to watch before the host noticed that they were lost gets the seat as the host carries on', async () => {
  const r = await run(), { host } = r;
  r.guestLink.loses = () => true; // their browser crashed
  wait(500);
  const back = await browser();
  r.watch(back, { token: 'secret' });
  for (let i = 0; !host.online!.mayCarryOn; i++) { assert.ok(i < 600); host.tick(1 / 60); }
  host.online!.carryOn();
  r.settle();
  assert.deepEqual([host.online!.covered, back.joining], [true, 'TEST']);
});

test('a host who waits for a guest is told once nobody can join with the room code any more', async () => {
  const r = await run(), { host } = r, link = r.hostLink as unknown as NetLink, lobby = new OnlineLobby(host);
  r.hostLink.broker = 'lost';
  lobby.brokerChanged(link, 'gone');
  assert.equal(host.online!.noWayBack, '', 'nobody needs it while both play');
  r.hostLink.drop();
  lobby.brokerChanged(link, 'lost');
  assert.equal(host.online!.noWayBack, '');
  lobby.brokerChanged(link, 'gone');
  assert.equal(host.online!.noWayBack, 'Your partner lost the connection, and nobody can join with your room code any more.');
  lobby.brokerChanged(link, 'back');
  assert.equal(host.online!.noWayBack, '', 'the server can be reached again after all');

  // The same if it stopped working before they were lost: their seat is kept, for when it does again.
  const s = await run(), sLobby = new OnlineLobby(s.host);
  s.hostLink.broker = 'gone';
  s.hostLink.drop();
  assert.match(s.host.online!.noWayBack, /nobody can join/);
  sLobby.brokerChanged(s.hostLink as unknown as NetLink, 'back');
  assert.equal(s.host.online!.noWayBack, '');
  await backAgain(s);
  assert.equal(s.guest.state, 'playing');

  // Also of one who said goodbye. And at the end of a run flown on, the room says how it stands itself.
  const q = await run(), qLobby = new OnlineLobby(q.host), qLink = q.hostLink as unknown as NetLink;
  q.guest.leaveOnline();
  q.settle();
  q.hostLink.broker = 'gone';
  qLobby.brokerChanged(qLink, 'gone');
  assert.equal(q.host.online!.noWayBack, 'Your partner left the game. Nobody can join with your room code any more.');
  q.host.online!.carryOn();
  finish(q.host, 0, 0);
  q.host.tick(1 / 60);
  assert.equal(q.host.parted!.reason, 'Your partner left the game. Your room code has stopped working too, so host again and send the new one.');
});

test('a guest who is back on the same page still knows that they play by the host\'s tweaks', async () => {
  const r = await run({ 'config/gauntlet.json': { choices: 2 } }), { guest } = r;
  assert.equal(guest.online!.hostTweaks, 1);
  r.hostLink.drop();
  r.rejoin(guest);
  await r.until(() => r.host.online!.absence === null, 'the guest has the match');
  assert.deepEqual([guest.state, guest.online!.hostTweaks], ['playing', 1]);
});

test('a kept run only makes way for more of the same run', () => {
  const record = (won: number, points: number) => ({ at: 5, won, points }) as CoopRecord;
  assert.deepEqual(withCoopRun([record(2, 450)], record(1, 150)).map((x) => x.won), [2]);
  assert.deepEqual(withCoopRun([record(2, 450)], record(3, 700)).map((x) => x.won), [3]);
});

test('each run is counted once, also one that a guest finishes alone', async () => {
  const wins = () => counted.filter((c) => c.startsWith('gauntlet/coop-won'));
  clearReports();
  const r = await run();
  win(r, 0, 0);
  assert.deepEqual(wins(), ['gauntlet/coop-won-0']);
  clearReports();
  const q = await run();
  q.host.leaveOnline();
  q.settle();
  q.guest.online!.carryOn();
  finish(q.guest, 0, 0);
  q.guest.tick(1 / 60);
  assert.deepEqual([q.guest.state, wins()], ['over', ['gauntlet/coop-won-0']]);
});

test('a tab out of sight says that the partner is ready, until they are not, and a spectator\'s says nothing', async () => {
  const r = await run(), { host } = r, fan = await browser();
  r.watch(fan);
  r.settle();
  win(r, 9, 9);
  host.hidden = fan.hidden = true;
  r.guest.coop.choose(1, 0);
  r.settle();
  assert.deepEqual([host.notices, fan.notices], [['Your partner is ready'], []]);
  r.guest.coop.choose(1, 0);
  r.settle();
  assert.deepEqual(host.notices, []);
});

test('in a gauntlet the other player is a partner, not an opponent', async () => {
  const r = inPicker(await room()), { host } = r;
  r.guest.leaveOnline();
  r.settle();
  host.hidden = true;
  r.join(await browser());
  assert.deepEqual(host.notices, ['Your partner has joined!']);
  host.online!.receive({ type: 'hello', v: PROTOCOL_VERSION - 1, config: '' } as Received);
  assert.match(host.awaiting!.reason, /^Your partner's copy of the game is older/);
  const lobby = new OnlineLobby(host), link = {} as NetLink;
  Object.assign(lobby, { pending: link, code: 'TEST' });
  lobby.brokerChanged(link, 'back');
  assert.equal(lobby.status, 'Waiting for your partner to join...');
});

test('someone who comes to watch while the computer flies for the guest sees that', async () => {
  const r = await run();
  r.hostLink.drop();
  r.host.online!.carryOn();
  r.guest = r.host; // (nobody is there)
  const fan = await browser();
  r.watch(fan);
  r.settle();
  assert.deepEqual([fan.state, fan.online!.absent, fan.fightNames[1]], ['playing', false, 'Computer wingman']);
});

test('nobody new gets the seat of a run whose guest left', async () => {
  const r = await run();
  let closed = 0;
  const { closeSeat } = r.hostLink;
  r.hostLink.closeSeat = function () { closed++; return closeSeat.call(this); };
  r.hostLink.token = '';
  r.hostLink.drop();
  assert.deepEqual([closed, r.host.online!.absence], [1, 'gone']);
});

test('a pick is taken back by opening the settings, and kept with the run once the next fight begins', async () => {
  const r = await run(), { guest } = r;
  win(r, 9, 9);
  guest.coop.choose(1, 1);
  r.settle();
  guest.openSidePage('settings');
  r.settle();
  assert.deepEqual(r.all((g) => g.coop.run!.picked), [[null, null], [null, null]]);
  guest.openSidePage(null);
  const kept = () => r.all((g) => { const [{ upgrades, repairs, partner }] = g.coop.bestRuns; return upgrades.length + repairs + partner.upgrades.length + partner.repairs; });
  assert.deepEqual(kept(), [0, 0]);
  chooseBoth(r);
  assert.deepEqual([guest.state, kept()], ['playing', [2, 2]]);
});

// ---------------------------------------------------------------- what each of them sees and presses

/** The real game hosts, or has joined. */
async function seated(seat: 'host' | 'guest') {
  const p = await openGame(), other = await browser();
  other.myName = 'Ann';
  const r = (seat === 'host' ? await meet(p.game, other) : await meet(other, p.game)) as unknown as AnyRoom;
  return { p, r, other };
}
/** What the screen between two fights says of each player. */
const columns = (p: BareGame) => p.all('data-player').filter((html) => html.includes('data-offer')).map(words);
const offers = (p: BareGame, i: number) => [0, 1, 2].flatMap((k) => p.all(`data-offer="${i}.${k}"`));

test('the start rings close in on the two players\' ships, not on the computers\'', async () => {
  for (const seat of ['host', 'guest'] as const) {
    const { p: { game }, r } = await seated(seat);
    game.setRendering(true);
    fighting(r);
    assert.deepEqual(game.world!.ships.map((s) => !!game.renderer.shipView(s.id)!.highlight), [true, true, false, false], seat);
  }
});

test('no start ring closes in on the ship that the computer flies for a player who is gone, and it is back when they are', async () => {
  const ringed = (game: BareGame['game']) => game.world!.ships.map((s) => !!game.renderer.shipView(s.id)!.highlight?.mesh.visible);
  /** Win this fight and begin the next. */
  const next = (host: MatchFlow, play: (frames: number) => void, pick: () => void) => {
    const until = (state: string) => { for (let i = 0; i < 400 && host.state !== state; i++) play(1); assert.equal(host.state, state); };
    finish(host, 9, 9);
    until('between');
    pick();
    until('playing');
    play(12);
  };
  for (const seat of ['host', 'guest'] as const) {
    const { p, r } = await seated(seat), { game } = p;
    game.setRendering(true);
    fighting(r);
    (seat === 'host' ? r.hostLink : r.guestLink).drop();
    game.online!.carryOn();
    next(game, (n) => p.tick(n), () => game.coop.choose(game.online!.me, 0));
    assert.deepEqual(ringed(game), seat === 'host' ? [true, false, false, false] : [false, true, false, false], seat);
    if (seat === 'guest') continue;
    finish(game);
    p.tickUntil(() => game.state === 'over', 400);
    assert.equal(game.online!.wingman, null);
    game.watchReplay();
    for (let i = 0; i < 400 && game.overlay !== 'replay'; i++) { p.tick(1); await new Promise((done) => { setImmediate(done); }); }
    p.tick(2);
    assert.ok(game.overlay === 'replay' && game.world!.time < 1);
    assert.deepEqual(ringed(game), [true, false, false, false], 'nor in the replay, with the room open for someone else by then');
  }
  // Someone who watches hears that the computer flies only after the fight has come.
  const r = await run(), { game } = await openGame(), { host } = r;
  r.watch(game as unknown as FakeGame);
  r.settle();
  game.setRendering(true);
  r.hostLink.drop();
  host.online!.carryOn();
  next(host, (n) => r.run(n), () => host.coop.choose(0, 0));
  assert.deepEqual([game.state, game.fightNames[1], ringed(game)], ['playing', 'Computer wingman', [true, false, false, false]]);
  (await backAgain(r)).online!.lock!.request = 'resume';
  r.settle();
  next(host, (n) => r.run(n), () => { host.coop.choose(0, 0); r.guest.coop.choose(1, 0); });
  assert.deepEqual([game.state, ringed(game)], ['playing', [true, true, false, false]]);
});

test('the menu online has the gauntlet for two, and no run for one', async () => {
  const { p, r } = await seated('host');
  p.game.setMode('gauntlet');
  r.settle();
  assert.deepEqual(r.all((g) => [g.mode, g.coop.isPicked, g.gauntlet.today]), [['gauntlet', true, false], ['gauntlet', true, false]]);
  assert.ok(!p.shows('players-switch') && !p.shows('gauntlet'));
  assert.equal(p.all('data-player').length, 2);
  p.press('Quote');
  assert.ok(p.game.coop.isPicked, 'player 2\'s key sends nobody off');
});

for (const [me, seat] of (['host', 'guest'] as const).entries()) test(`the ${seat} picks with either set of keys, sees what the other is doing, and can't pick for them`, async () => {
  const { p, r } = await seated(seat), them = 1 - me;
  fighting(r);
  win(r, 9, 9);
  p.tick(70);
  const html = () => columns(p);
  assert.match(html()[me], /\(you\)/);
  assert.match(html()[them], /^Ann ?Choosing/);
  assert.ok(offers(p, them).every((o) => o.includes('disabled=""')) && offers(p, me).every((o) => !o.includes('disabled=""')));
  p.press('KeyK');
  assert.equal(p.game.coop.choice[me], 1);
  p.press('KeyF');
  r.settle();
  assert.deepEqual(r.all((g) => g.coop.run!.picked[me]), [1, 1]);
  assert.match(html()[me], /Ready/);
  assert.match(p.text('announcer'), /picked/);
  assert.equal(p.text('btn-between-quit'), 'Leave online game (hold Esc)');
  (me ? r.host : r.guest).coop.choose(them, 0);
  r.settle();
  assert.equal(p.game.state, 'playing');
  r.run(30);
  inStep(r);
});

test('the host of a run whose guest is lost is offered to carry on or to end it, in a fight, paused and between two', async () => {
  const { p, r } = await seated('host');
  fighting(r);
  r.hostLink.drop();
  p.tick(30);
  assert.match(p.text('net-wait'), /^Ann lost connection\. Waiting for them to come back\.\.\. ?Carry on with a computer wingman \(Enter\) ?End the run \(hold Esc\)$/);
  assert.match(p.text('announcer'), /Ann lost connection/);
  p.tick(60);
  p.press('Enter');
  p.tick(5);
  assert.ok(!p.shows('net-wait') && p.game.online!.covered);
  p.press('Escape');
  p.tick(5);
  assert.equal(p.game.onlinePaused, true, 'it can be paused');
  p.press('Escape');
  p.tick(5);
  assert.equal(p.game.onlinePaused, false);

  const q = await seated('host');
  fighting(q.r);
  q.p.press('Escape');
  q.r.run(20);
  assert.ok(q.p.shows('pause'));
  q.r.hostLink.drop();
  q.p.tick(80);
  assert.ok(q.p.shows('btn-carry-on'));
  q.p.press('Enter');
  q.p.tick(5);
  assert.deepEqual([q.p.game.onlinePaused, q.p.game.online!.covered], [false, true], 'and it goes on at once');

  const s = await seated('host');
  fighting(s.r);
  win(s.r, 9, 9);
  s.r.guest.leaveOnline();
  s.r.settle();
  s.p.tick(70);
  assert.match(s.p.text('gauntlet-between'), /Ann left the game\. ?Carry on with a computer wingman \(Enter\) ?End the run \(hold Esc\)/);
  s.p.press('Enter');
  assert.match(columns(s.p)[1], /^Computer wingman ?Ready/);
  assert.ok(!s.p.shows('btn-carry-on') && !s.p.shows('btn-stop-waiting'));
});

test('a guest whose host is lost sees the fight they were in, and that the game tries to get back; Enter plays on alone', async () => {
  const { p, r } = await seated('guest'), { game } = p;
  fighting(r);
  game.lobby.join = async (_code, back = null) => { game.lobby.back = back; }; // (no matchmaking here)
  r.guestLink.drop();
  p.tick(70);
  assert.match(p.text('stopped'), /^The run waits ?Lost the connection to Ann\. Trying to get back to them\.\.\. ?Carry on with a computer wingman \(Enter\) ?End the run \(Esc\)$/);
  assert.match(p.text('announcer'), /The run waits\. Lost the connection to Ann\./);
  game.lobby.back = null;
  game.lobby.setStatus('Could not get back into the fight.', true);
  assert.match(p.text('stopped'), /Lost the connection to Ann\. Could not get back into the fight\./);
  p.press('Enter');
  p.tick(5);
  assert.ok(!p.shows('stopped') && game.state === 'playing');
  const { x } = game.world!.ships[1];
  p.down('KeyI'); // (either set of keys)
  p.tick(20);
  p.up('KeyI');
  assert.notEqual(game.world!.ships[1].x, x);
  p.blur();
  assert.equal(game.state, 'paused', 'as a run at home does when its player looks away');
  assert.match(p.text('pause'), /End the run/);
  assert.ok(!p.shows('net-info'), 'there is no connection to tell of');
  p.press('Escape');
  p.strike(0, 1);
  p.tickUntil(() => game.state === 'over', 400);
  assert.match(p.text('over'), /Lost the connection to Ann\./);
  assert.ok(!p.shows('btn-carry-on') && !p.shows('btn-rematch'));
  p.tick(70);
  p.press('Escape');
  assert.deepEqual([game.state, game.online], ['menu', null]);
});

test('nobody is offered a wingman in a duel, or while the other player only takes a moment', async () => {
  const r = await room();
  r.hostLink.token = r.guestLink.token = 'secret';
  r.ready();
  r.run(20);
  r.hostLink.drop();
  assert.equal(r.host.online!.mayCarryOn, false);
  const q = await run();
  assert.deepEqual(q.all((g) => g.online!.mayCarryOn), [false, false]);
  wait(1);
  const said: NetMessage['type'][] = [];
  q.hostLink.loses = (m) => { said.push(m.type); return false; };
  q.host.online!.carryOn();
  assert.deepEqual([q.host.online!.covered, said], [false, []]);
});

test('in an online pause, Enter is for the button it highlights: it never leaves a host who only looks elsewhere', async () => {
  const { p, r, other } = await seated('guest');
  fighting(r);
  (other as FakeGame).hide();
  r.settle();
  p.tick(200);
  assert.match(p.text('btn-carry-on'), /^Carry on with a computer wingman$/, 'the button is there, without the key');
  p.press('Enter');
  p.press('KeyS');
  p.tick(5);
  assert.deepEqual([p.game.online!.alone, p.game.onlinePaused], [false, true]);
  p.press('Enter');
  assert.deepEqual([p.game.state, p.game.online], ['menu', null], 'that was "Leave online game"');

  const q = await seated('host');
  fighting(q.r);
  q.p.press('Escape');
  q.r.run(20);
  q.r.hostLink.drop();
  q.p.tick(80);
  q.p.press('KeyS');
  q.p.press('Enter');
  assert.deepEqual([q.p.game.state, q.p.game.online], ['menu', null]);
});

test('an Enter pressed just as carrying on is offered does nothing', async () => {
  for (const how of ['quiet', 'lost'] as const) {
    const { p, r } = await seated(how === 'quiet' ? 'guest' : 'host');
    fighting(r);
    if (how === 'quiet') { r.hostLink.loses = () => true; p.tickUntil(() => p.game.online!.mayCarryOn, 400); } else r.hostLink.drop();
    p.press('Enter');
    p.tick(2);
    assert.equal(p.game.online!.covered, false, how);
    p.tick(70);
    p.press('Enter');
    p.tick(2);
    assert.equal(p.game.online!.covered, true, how);
  }
});

test('a guest who flies on alone sees no cloaked computers in a pause, and keeps the run when the browser keeps the page', async () => {
  const { p, r } = await seated('guest'), { game } = p;
  fighting(r);
  r.guestLink.drop();
  game.online!.carryOn();
  game.togglePause();
  assert.deepEqual([game.state, [...game.playersShips()]], ['paused', game.world!.ships.slice(0, 2).map((s) => s.id)]);
  game.pageClosing(true);
  assert.deepEqual([game.state, !!game.coop.run, game.online!.alone], ['paused', true, true]);
});

test('whoever carries on alone gets the countdown that the host had set, and so do those who watch', async () => {
  const start = async () => { const r = inPicker(await room({ host: { 'config/campaign.json': { countdown: 2 } } })); r.ready(); r.run(180); return r; };
  const r = await start();
  r.watch(await browser());
  r.settle();
  r.run(30);
  r.guestLink.drop();
  r.run(30);
  const { time } = r.host.world!;
  assert.ok(time > 0);
  r.host.online!.carryOn();
  r.run(80);
  assert.deepEqual([r.host, r.watchers[0]].map((g) => [g.countdown, g.world!.time]), [['1', time], ['1', time]]);
  r.run(70);
  assert.ok(r.host.world!.time > time && r.watchers[0].world!.time > time);

  const q = await start(), { guest } = q;
  q.hostLink.drop();
  guest.online!.carryOn();
  assert.equal(guest.countdown, '2', 'not its own');
});
