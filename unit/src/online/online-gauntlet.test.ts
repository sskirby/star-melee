// The gauntlet for two played together online (src/online/online-gauntlet.ts): whole runs on every side at once, and what becomes of one when either
// player is lost or leaves. (Its rules: unit/src/gauntlet/coop.test.ts. On the screens: integration/online/gauntlet.test.ts. At one keyboard:
// integration/gauntlet/coop.test.ts.)
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { clearReports, counted } from '../telemetry/fakes/reports.ts'; // (first: see there)
import { browser, room, shipped, wait, Room, type RoomLink } from './room.ts';
import {
  allPaused,
  backAgain,
  goesOnAlone,
  pause,
  resume,
  tickUntil,
  addWatcher,
  bothTakeFirst,
} from './online-room.ts';
import { withCoopRun, type CoopRecord } from '../../../src/gauntlet/coop.ts';
import type { NetLink } from '../../../src/online/net.ts';
import { packInput } from '../../../src/replay/packed-input.ts';
import { OnlineLobby } from '../../../src/online/online-lobby.ts';
import type { FakeGame } from './fakes/game.ts';
import { PROTOCOL_VERSION, type NetMessage, type Received } from '../../../src/online/protocol.ts';
import type { OnlineGame } from '../../../src/online/online-game.ts';
import { shipById } from '../../support/helpers.ts';
import {
  inLine,
  inPicker,
  fighting,
  run,
  finish,
  win,
  runs,
  same,
  inStep,
  type AnyRoom,
} from './online-gauntlet.set-up.ts';
import { assertSays } from '../../support/says.ts';

const odd = (r: AnyRoom) => r.all((g) => [...g.online!.odd]);
const enemies = (g: OnlineGame) => g.world!.ships.slice(2).map((s) => [s.x, s.y, s.angle]);

/** What the other side says to `g`, whatever it is. */
const tell = (g: OnlineGame, msg: object) => g.online!.receive(msg as Received);
/** Whether any of these keys, by the tick they were pressed on, has something held down. */
const anyPressed = (keys: Map<number, number>) => [...keys.values()].some(Boolean);

/** A run in its first fight, with someone watching. */
async function watchedRun(): Promise<Room> {
  const r = await run();
  await addWatcher(r);
  return r;
}
/** ...won by the host's ship, with 9 crew left. The guest's was lost. */
async function firstWon(): Promise<Room> {
  const r = await watchedRun();
  win(r, 9, 0);
  return r;
}
/** ...and both have picked their second offer or so, which starts the next fight. `taken`: what the host takes down. */
async function bothPicked() {
  const r = await firstWon(),
    { taken } = r.host.online!.gauntlet;
  r.host.coop.choose(0, 1);
  r.guest.coop.choose(1, 2);
  r.settle();
  return { r, taken };
}
/** ...in which both ships were lost. */
async function runLost() {
  const { r } = await bothPicked();
  r.run(60);
  win(r, 0, 0);
  return r;
}

test('a run online is the same fight on every screen', async () => {
  const r = await watchedRun();
  r.guest.held = { ...r.guest.held, thrust: true };
  r.run(240);
  inStep(r);
});

test("the computers of a run online fly, by the host's keys", async () => {
  const r = await watchedRun(),
    before = enemies(r.host);
  r.run(240);
  assert.notDeepEqual(enemies(r.guest), before);
  assert.ok(r.host.online!.hostTicks!.inputs.slice(2).some(anyPressed));
});

test('a fight won online takes every screen to the choices', async () => {
  const r = await firstWon();
  assert.deepEqual(
    r.all((g) => [g.state, g.overlay, g.coop.run!.won]),
    r.all(() => ['between', 'gauntlet', 1]),
  );
});

test('every screen of a run online has the same offers', async () => {
  const r = await firstWon();
  same(
    r.all((g) => [0, 1].map((i) => g.coop.run!.offers(i))),
    'offers',
  );
});

test('a player lost in a fight that the other won is towed, on every screen', async () => {
  const r = await firstWon();
  assert.deepEqual(
    r.all((g) => g.coop.run!.towed),
    r.all(() => [false, true]),
  );
});

test('the host cannot pick for its guest', async () => {
  const r = await firstWon();
  r.host.coop.choose(0, 1);
  r.host.coop.choose(1, 1); // not the host's to pick
  r.settle();
  assert.deepEqual(
    r.all((g) => g.coop.run!.picked),
    r.all(() => [1, null]),
  );
});

test('a guest cannot pick for the host', async () => {
  const r = await firstWon();
  tell(r.host, { type: 'choose', who: 0, k: 0, pick: 1 });
  assert.deepEqual([r.host.coop.run!.picked, [...r.host.online!.odd]], [[null, null], ['choose']]);
});

test('the computers of a run online fly as well as the stop says, not as the players', async () => {
  const r = await run(),
    { seats } = r.host.coop.run!.start;
  assert.ok(seats[2].skill, 'the stop has a skill');
  assert.deepEqual(
    r.host.online!.gauntlet['pilots'].slice(2).map((p) => p.skill),
    seats.slice(2).map((s) => s.skill),
  );
});

test("a guest's pick is taken down by the host, and by the guest as the host says", async () => {
  const { r, taken } = await bothPicked();
  assert.deepEqual([taken, r.guest.online!.gauntlet.taken], [[[1, 2]], [[1, 2]]]);
});

test('the next fight of a run online has both picks, and is the same on every screen', async () => {
  const { r } = await bothPicked();
  r.run(60);
  inStep(r);
  assert.deepEqual(
    r.all((g) => g.coop.run!.runs.map((o) => o.upgrades.length)),
    r.all(() => [1, 1]),
  );
});

test('a run lost online is over on every screen', async () => {
  const r = await runLost();
  assert.deepEqual(
    r.all((g) => [g.state, g.coop.run!.over, g.coop.run!.won]),
    r.all(() => ['over', true, 1]),
  );
});

test('both players keep the run, once, as the same run, and a spectator does not', async () => {
  const r = await runLost();
  assert.deepEqual(
    [r.host, r.guest, r.watchers[0]].map((g) => g.coop.bestRuns.length),
    [1, 1, 0],
  );
  assert.deepEqual(r.host.coop.bestRuns, r.guest.coop.bestRuns);
});

test('nothing out of turn is said in a whole run online', async () => {
  const r = await runLost();
  assert.deepEqual(odd(r), [[], [], []]);
});

test('ready after a run begins a new one', async () => {
  const r = await runLost(),
    { seed } = r.host.online!.start!;
  r.ready();
  r.run(30);
  inStep(r);
  assert.deepEqual(
    [r.host.coop.run!.won, r.guest.online!.gauntlet.taken, r.host.online!.start!.seed],
    [0, [], seed],
    '(the tests draw one seed)',
  );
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
  assert.deepEqual(
    r.all((g) => g.coop.run!.picked),
    [
      [null, 2],
      [null, 2],
    ],
  );
});

test("a run by the host's own rules is played by them on both screens, and kept by neither", async () => {
  const r = await run({ 'config/gauntlet.json': { choices: 2, graft: 0, towedCrew: 1 } });
  win(r, 9, 0);
  assert.deepEqual(
    r.all((g) => g.coop.run!.offers(0).length),
    [2, 2],
  );
  assert.deepEqual(
    r.all((g) => g.coop.run!.runs[1].crew),
    [12, 12],
  );
  assert.deepEqual(
    r.all((g) => g.coop.bestRuns),
    [[], []],
  );
});

test("a guest with tweaked signatures plays the run with the host's", async () => {
  const r = fighting(await room({ host: inLine(), guest: { 'config/ships/iron_swarm.json': { signature: null } } }));
  assert.ok(shipById(r.guest.config.ships, 'iron_swarm').signature);
});

test('someone who comes to watch in the middle of a run has it as it stands, in a fight or between two', async () => {
  const r = await run();
  win(r, 9, 5);
  bothTakeFirst(r);
  r.run(40);
  await addWatcher(r);
  r.run(20);
  inStep(r);
  win(r, 9, 5);
  r.guest.coop.choose(1, 1);
  r.settle();
  await addWatcher(r);
  assert.deepEqual(
    r.watchers.map((g) => [g.state, g.coop.run!.won, g.coop.run!.picked]),
    [
      ['between', 2, [null, 1]],
      ['between', 2, [null, 1]],
    ],
  );
  same(runs(r), 'run');
  r.watchers[1].coop.choose(0, 0);
  assert.equal(r.watchers[1].coop.run!.picked[0], null, 'they pick nothing');
  r.host.coop.choose(0, 0);
  r.settle();
  r.run(30);
  inStep(r);
});

test('messages about a run that make no sense are ignored, and noted', async () => {
  const r = await run(),
    session = r.guest.online!;
  const say = (m: object) => tell(r.guest, m);
  say({ type: 'fight', k: 0, picks: [0, 0] });
  say({ type: 'choose', who: 0, k: 0, pick: 0 });
  assert.deepEqual([r.guest.state, [...session.odd]], ['playing', ['fight', 'choose']]);
  win(r, 9, 9);
  for (const picks of [undefined, [0], [0, 9], [0, '1'], [-1, 0]]) say({ type: 'fight', k: 1, picks });
  say({ type: 'fight', k: 2, picks: [0, 0] });
  for (const m of [
    { who: 1, k: 1, pick: 0 },
    { who: 0, k: 2, pick: 0 },
    { who: 0, k: 1, pick: 7 },
    { who: 0, k: 1 },
  ])
    say({ type: 'choose', ...m });
  assert.deepEqual([r.guest.state, r.guest.coop.run!.picked[0]], ['between', null]);
  bothTakeFirst(r);
  r.run(30);
  inStep(r);
});

/** A fight's result reached the guest between two fights, and the second began after it. */
async function strayResult() {
  const r = await run();
  win(r, 9, 9);
  tell(r.guest, { type: 'duel', k: 1, crew: [3, 3, 0, 0] });
  return r;
}

test("a fight's result that comes between two fights is ignored, and noted", async () => {
  const r = await strayResult();
  assert.deepEqual([r.guest.state, r.guest.coop.run!.won, [...r.guest.online!.odd]], ['between', 1, ['duel']]);
});

test('after a stray result the next fight is fought, and its own counts', async () => {
  const r = await strayResult();
  bothTakeFirst(r);
  r.run(30);
  inStep(r);
  win(r, 5, 5);
  assert.deepEqual(
    r.all((g) => [g.state, g.coop.run!.won]),
    r.all(() => ['between', 2]),
  );
  same(runs(r), 'run');
});

test("the first fight's result, sent again during the second, changes nothing", async () => {
  const r = await run();
  win(r, 9, 9);
  bothTakeFirst(r);
  tell(r.guest, { type: 'duel', k: 0, crew: [3, 3, 0, 0] });
  r.run(150); // over two fingerprint checks
  inStep(r);
});

/** Both ships are lost in this browser's copy of the fight, which then ends after ten steps, not the usual wait. */
function bothLostSoon(g: OnlineGame): void {
  finish(g, 0, 0);
  g.world!.endTimer = 9.5 * g.world!.dt;
}

for (const [what, drifted] of [
  ['can be replayed by both', false],
  ["can't be replayed by a guest whose fight went another way than the host's", true],
] as const) {
  test(`the last fight of a run ${what}`, async () => {
    const r = await run();
    for (const g of drifted ? [r.host] : [r.host, r.guest]) bothLostSoon(g);
    r.runUntil(() => r.all((g) => g.state).every((s) => s === 'over'), 'the run is over everywhere');
    assert.deepEqual(
      r.all((g) => !!g.recording?.complete),
      [true, !drifted],
    );
  });
}

/** The fight is won, both pick their first offer and the next one begins, all with messages under way this long. */
function onToNextFight(r: Room, lag: number): void {
  const was = r.guest.online!.hostTicks;
  finish(r.host, 9, 9);
  r.play(2, 60, lag);
  assert.deepEqual([r.host.state, r.guest.state], ['between', 'between']);
  for (const [i, g] of [r.host, r.guest].entries()) g.coop.choose(i, 0);
  r.play(0.5, 60, lag);
  assert.notEqual(r.guest.online!.hostTicks, was);
}
/** Plays on, and returns the longest input delay that the guest had meanwhile, in ticks. */
function longestDelay(r: Room, seconds: number, lag: number): number {
  let longest = 0;
  r.play(seconds, 60, lag, () => {
    longest = Math.max(longest, r.guest.online!.hostTicks!.delayTicks);
  });
  return longest;
}

test('the next fight of a run starts with the input delay the last one needed', async () => {
  const r = await run(),
    lag = 0.05;
  r.play(16, 60, lag);
  const settled = r.guest.online!.hostTicks!.delayTicks;
  for (let fight = 1; fight < 3; fight++) {
    onToNextFight(r, lag);
    const longest = longestDelay(r, 2, lag);
    assert.ok(longest <= settled + 4, `${settled} ticks, then up to ${longest}`);
  }
});

/** A run in its second fight, as its host would tell it to a guest that it takes back in, and such a `guest`, who hears it with this change. */
async function takenBack() {
  const r = await run();
  win(r, 9, 9);
  bothTakeFirst(r);
  r.run(10);
  const s = await room();
  s.guestLink.back = true;
  const send = (change: object = {}) => {
    const m = JSON.parse(JSON.stringify(r.host.online!.matchMessage({ withWorld: true })));
    tell(s.guest, { ...m, ...change });
  };
  return { guest: s.guest, start: r.host.online!.start, send };
}

test('a run that a guest is sent back into is checked', async () => {
  const { guest, start, send } = await takenBack();
  for (const bad of [
    { taken: undefined },
    { taken: [] },
    { taken: [[0, 9]] },
    { taken: [[0]] },
    { start: { ...start, at: 'now' } },
    { start: { ...start, at: undefined } },
  ])
    send(bad);
  assert.equal(guest.state, 'menu');
  send();
  assert.deepEqual([guest.state, guest.coop.run!.won], ['playing', 1]);
});

/** Both ships came through the first fight, the guest picked, and was then lost. */
async function lostBetween(): Promise<Room> {
  const r = await watchedRun();
  win(r, 9, 5);
  r.guest.coop.choose(1, 0);
  r.settle();
  r.hostLink.drop();
  r.settle();
  return r;
}
/** ...and came back after the host had picked and waited ten minutes. */
async function backBetween() {
  const r = await lostBetween();
  r.host.coop.choose(0, 1);
  r.pass(600);
  const back = await backAgain(r);
  return { r, back };
}
/** ...and picked, so the second fight is under way. */
async function secondFight(): Promise<Room> {
  const { r, back } = await backBetween();
  back.coop.choose(1, 0);
  r.settle();
  r.run(40);
  return r;
}

test('a guest lost between two fights has its pick open again', async () => {
  const r = await lostBetween();
  assert.deepEqual(
    [r.host, ...r.watchers].map((g) => g.coop.run!.picked),
    [
      [null, null],
      [null, null],
    ],
  );
});

test('a host waits for a guest lost in a run for as long as it takes', async () => {
  const r = await lostBetween();
  r.host.coop.choose(0, 1);
  r.pass(600);
  assert.deepEqual([r.host.state, r.host.online!.lostGuest, r.host.online!.givesUpIn], ['between', 'lost', null]);
});

test("a guest lost between two fights comes back to the run as it stands, with the host's pick", async () => {
  const { back } = await backBetween();
  assert.deepEqual([back.state, back.coop.run!.picked], ['between', [1, null]]);
});

test('a guest back between two fights picks, and the next fight is in step', async () => {
  const r = await secondFight();
  inStep(r);
});

test("the fight after a return counts as any other: a pause in it is nobody's return", async () => {
  const { r, back } = await backBetween();
  assert.deepEqual(
    r.all((g) => g.online!.resumed),
    [false, false, false],
    'there is nothing to resume between fights',
  );
  back.coop.choose(1, 0);
  r.settle();
  pause(r.host);
  r.runUntil(() => allPaused(r), 'all paused');
  assert.deepEqual(
    r.all((g) => g.online!.resumed),
    [false, false, false],
  );
});

test('a fight of a run stands still while its lost guest is away', async () => {
  const r = await secondFight();
  r.hostLink.drop();
  const { tick } = r.host.online!.hostTicks!;
  r.run(60);
  assert.equal(r.host.online!.hostTicks!.tick, tick);
});

test('a guest back in the middle of a fight of a run finds it paused, and it goes on in step', async () => {
  const r = await secondFight();
  r.hostLink.drop();
  r.run(60);
  const back = await backAgain(r);
  assert.equal(r.host.online!.hostTicks!.paused, true);
  resume(back);
  r.run(60);
  inStep(r);
  assert.deepEqual(odd(r), [[], [], []]);
});

const names = (r: Room) => [r.host.fightNames[1], r.watchers[0].fightNames[1]];

/** A run with a spectator, whose guest is lost. */
async function guestLost(): Promise<Room> {
  const r = await watchedRun();
  r.hostLink.drop();
  r.settle();
  return r;
}
/** ...and the host carried on. */
async function carriedOn(): Promise<Room> {
  const r = await guestLost();
  r.host.online!.gauntlet.carryOn();
  return r;
}
/** ...and won the fight, the computer's ship all but lost. */
async function wingmanBetween(): Promise<Room> {
  const r = await carriedOn();
  win(r, 9, 1);
  return r;
}
/** ...and picked, so the next fight is under way. */
async function wingmanNextFight(): Promise<Room> {
  const r = await wingmanBetween();
  r.host.coop.choose(0, 0);
  r.settle();
  r.run(60);
  return r;
}
/** ...and the guest returned. */
async function returned() {
  const r = await wingmanNextFight();
  const back = await backAgain(r);
  return { r, back };
}

test('a host is offered a computer wingman once its guest is lost, not before', async () => {
  const r = await watchedRun();
  assert.equal(r.host.online!.gauntlet.mayCarryOn, false);
  r.hostLink.drop();
  r.settle();
  assert.deepEqual(
    [r.host.online!.gauntlet.mayCarryOn, r.host.online!.mayStopWaiting, r.watchers[0].online!.guestLost],
    [true, true, true],
  );
});

test("the fight goes on with the computer flying the lost guest's ship, and nobody waited for", async () => {
  const r = await carriedOn(),
    session = r.host.online!,
    { tick } = session.hostTicks!;
  r.run(120);
  assert.ok(session.hostTicks!.tick > tick + 200);
  assert.ok(anyPressed(session.hostTicks!.inputs[1]));
  assert.deepEqual([session.gauntlet.mayCarryOn, session.mayStopWaiting, r.host.netWaiting()], [false, false, false]);
});

test("every screen names the computer wingman in the lost guest's place", async () => {
  const r = await carriedOn();
  r.run(120);
  assert.deepEqual([...names(r), r.watchers[0].online!.guestLost], ['Computer wingman', 'Computer wingman', false]);
});

test('the computer wingman picks for itself, and spectators see what it picked', async () => {
  const r = await wingmanBetween(),
    { picked } = r.host.coop.run!;
  assert.equal(typeof picked[1], 'number');
  assert.deepEqual(r.watchers[0].coop.run!.picked, picked);
});

test('a run flown with the computer goes into the next fight, the same for a spectator', async () => {
  const r = await wingmanNextFight();
  assert.deepEqual([r.host.state, r.watchers[0].fightNames[1]], ['playing', 'Computer wingman']);
  same(
    [r.host, r.watchers[0]].map((g) => g.coop.run!.runs.map((o) => o.repairs)),
    'run',
  );
});

test('a computer wingman with next to no crew left has repairs', async () => {
  const r = await wingmanNextFight();
  assert.equal(r.host.coop.run!.runs[1].repairs, 1);
});

test('one person with a computer wingman is one person, so on Auto the ships have no markers', async () => {
  const r = await wingmanNextFight();
  assert.deepEqual(
    [r.host, r.watchers[0]].map((g) => g.severalFly),
    [false, false],
  );
});

test('two people fly again once the guest is back from the computer', async () => {
  const { r } = await returned();
  assert.equal(r.host.severalFly, true);
});

test('a guest who returns takes their ship back from the computer, with the match paused', async () => {
  const { r } = await returned(),
    session = r.host.online!;
  assert.deepEqual([session.gauntlet.covered, session.hostTicks!.paused, ...names(r)], [false, true, '', '']);
});

/** ...and resumed, turning left, for a second. */
async function flyingAgain() {
  const match = await returned(),
    { r, back } = match;
  resume(back);
  back.held = { ...back.held, left: true };
  r.run(60);
  return match;
}
/** ...and was lost once more, and the computer flew on to the screen between two fights. */
async function backAfterSecondLoss() {
  const { r } = await flyingAgain();
  r.hostLink.drop();
  r.host.online!.gauntlet.carryOn();
  win(r, 9, 9);
  const again = await backAgain(r);
  return { r, again };
}

test("a returned guest's own keys fly their ship again", async () => {
  const { r } = await flyingAgain(),
    { hostTicks } = r.host.online!;
  inStep(r);
  assert.equal(hostTicks!.inputs[1].get(hostTicks!.tick - 1), 2);
});

test('a guest lost once more can be flown for again', async () => {
  const { r } = await flyingAgain();
  r.hostLink.drop();
  assert.equal(r.host.online!.gauntlet.mayCarryOn, true);
});

test('a guest back between two fights picks for themselves, whatever the computer picked', async () => {
  const { r, again } = await backAfterSecondLoss();
  assert.deepEqual(
    [again.state, r.host.coop.run!.picked, again.coop.run!.picked],
    ['between', [null, null], [null, null]],
  );
});

test('a run that the computer flew twice goes on in step, with nothing out of turn', async () => {
  const { r } = await backAfterSecondLoss();
  bothTakeFirst(r);
  r.run(30);
  inStep(r);
  assert.deepEqual(odd(r), [[], [], []]);
});

test('a guest who is lost again on their way back leaves the computer flying', async () => {
  const r = await run(),
    session = r.host.online!;
  r.hostLink.drop();
  session.gauntlet.carryOn();
  r.rejoin(await browser());
  assert.equal(session.lostGuest, 'back');
  r.hostLink.drop();
  const { tick } = session.hostTicks!;
  r.host.tick(1 / 60);
  assert.deepEqual([session.lostGuest, session.gauntlet.covered, session.hostTicks!.tick > tick], ['lost', true, true]);
  await backAgain(r);
  assert.equal(session.gauntlet.covered, false);
});

/** End the fight on this page, which nobody else plays along with, and play the frame that sees it. */
function finishAlone(g: OnlineGame & { tick(dt: number): void }, ...crew: number[]): void {
  finish(g, ...crew);
  g.tick(1 / 60);
}

/** A run whose guest was lost between two fights, flown on with the computer into the next fight. */
async function flownOn() {
  const r = await run(),
    { host } = r;
  win(r, 9, 9);
  r.hostLink.drop();
  host.online!.gauntlet.carryOn();
  host.coop.choose(0, 0);
  return r;
}

test('a run flown on with the computer ends as any other', async () => {
  const { host } = await flownOn();
  assert.equal(host.state, 'playing');
  finishAlone(host, 0, 0);
  assert.deepEqual(
    [host.state, host.stranded?.reason, host.online!.waiting, host.online!.gauntlet.mayCarryOn],
    ['over', 'Your partner lost the connection and did not come back.', true, false],
  );
  assert.deepEqual(
    host.coop.bestRuns.map((x) => x.won),
    [1],
  );
});

test('once a run flown on with the computer is over, the room is open again', async () => {
  const r = await flownOn();
  finishAlone(r.host, 0, 0);
  const next = await browser();
  r.join(next);
  r.settle();
  assert.equal(next.state, 'menu');
});

test('whoever watches a run lost with the computer wingman stays in the room', async () => {
  const r = await carriedOn(),
    [watcher] = r.watchers;
  win(r, 0, 0);
  assert.deepEqual([watcher.state, watcher.stranded], ['over', null]);
});

test('a guest who is just on their way back as the computer loses the run for them joins again, as a newcomer', async () => {
  const r = await run(),
    { host } = r;
  r.hostLink.drop();
  host.online!.gauntlet.carryOn();
  const half = await browser();
  r.rejoin(half);
  finishAlone(host, 0, 0);
  assert.deepEqual([host.state, host.online!.waiting, host.online!.lostGuest], ['over', true, null]);
  wait(1000);
  assert.equal(half.joining, 'TEST');
  r.join(half);
  r.settleTo(() => host.online!.guestConfig === host.online!.configHash, "the guest has the host's config");
  r.ready();
  r.run(20);
  inStep(r);
});

for (const [when, between] of [
  ['in the middle of a fight', false],
  ['between two fights', true],
] as const) {
  /** A run whose guest left at this point. */
  const guestLeft = async () => {
    const r = await run();
    if (between) win(r, 9, 9);
    r.guest.leaveOnline();
    r.settle();
    return r;
  };

  test(`a guest who leaves a run ${when} leaves the host the choice too`, async () => {
    const { host } = await guestLeft();
    assert.deepEqual(
      [host.online!.seat!.whyQuit, host.online!.gauntlet.mayCarryOn, host.stranded],
      ['Your partner left the game.', true, null],
    );
  });

  test(`a host whose guest left a run ${when} can end it, and the room is open again`, async () => {
    const { host } = await guestLeft();
    host.online!.stopWaiting();
    assert.deepEqual([host.online!.waiting, host.state], [true, 'menu']);
  });
}

test('the host can carry on when nobody can join with the room code any more', async () => {
  const r = await run();
  r.hostLink.broker = 'gone';
  r.hostLink.drop();
  assertSays(r.host.online!.noWayBack, 'nobody can join');
  r.host.online!.gauntlet.carryOn();
  r.host.tick(1 / 60);
  assert.deepEqual([r.host.state, r.host.online!.gauntlet.covered], ['playing', true]);
});

test('the host can carry on when the guest had only gone quiet', async () => {
  const r = await run(),
    { host } = r;
  r.guestLink.loses = () => true;
  tickUntil(
    host,
    () => host.online!.gauntlet.mayCarryOn,
    'the host may carry on',
    () => r.settle(),
  );
  host.online!.gauntlet.carryOn();
  const { tick } = host.online!.hostTicks!;
  host.tick(0.1);
  assert.deepEqual([host.online!.lostGuest, host.online!.hostTicks!.tick > tick], ['lost', true]);
});

const HOST_GONE = {
  lost: (r: Room) => r.guestLink.drop(),
  left: (r: Room) => {
    r.host.leaveOnline();
    r.settle();
  },
  stopped: (r: Room) => {
    r.guestLink.loses = () => true;
    tickUntil(r.host, () => r.host.online!.mayStopWaiting, 'the host may stop waiting');
    r.host.online!.stopWaiting();
    r.settle();
  },
};

/** The keys that the recording of `g`'s fight took down for each step of what `play` does: [player 1's, player 2's]. */
function keysRecordedWhile(g: FakeGame, play: () => void): number[][] {
  const { recording } = g,
    { steps } = recording!;
  play();
  return Array.from({ length: recording!.steps - steps }, (_, i) =>
    [0, 1].map((ship) => packInput(recording!.at(steps + i, ship))),
  );
}
/** The keys of one who holds down thrust and nothing else, as a recording has them. */
const ONLY_THRUST = 1;

for (const [how, what, joining, returns] of [
  ['lost', 'is lost', 'TEST', true],
  ['left', 'left', null, undefined],
  ['stopped', 'stopped waiting', null, undefined],
] as const) {
  /** The guest of a run in its second fight, whose host is gone this way. `time`: how far the fight had got. */
  const hostGone = async () => {
    const r = await run(),
      { guest } = r;
    win(r, 9, 9);
    bothTakeFirst(r);
    r.run(30);
    const { time } = guest.world!;
    HOST_GONE[how](r);
    return { guest, session: guest.online!, time };
  };
  /** ...and who carried on alone. */
  const alone = async () => {
    const gone = await hostGone();
    gone.session.gauntlet.carryOn();
    return gone;
  };
  test(`a guest whose host ${what} is offered to play the run on alone`, async () => {
    const { guest, session } = await hostGone();
    assert.deepEqual(
      [guest.state, session.gauntlet.mayCarryOn, guest.joining, guest.stranded!.returns],
      ['stopped', true, joining, returns],
    );
  });

  test(`a guest whose host ${what} carries on with the fight from where it stood`, async () => {
    const { guest, time } = await alone();
    assert.deepEqual([guest.state, guest.stranded, guest.world!.time >= time], ['playing', null, true]);
  });

  test(`a guest whose host ${what} flies on alone, with the computer in the host's ship`, async () => {
    const { guest } = await alone();
    const { x } = guest.world!.ships[1];
    guest.held = { ...guest.held, thrust: true };
    const flown = keysRecordedWhile(guest, () => goesOnAlone(guest, 60));
    assert.notEqual(guest.world!.ships[1].x, x);
    assert.ok(
      flown.length > 100 && flown.some(([theirs]) => theirs) && flown.every(([, own]) => own === ONLY_THRUST),
      "the computer flies the host's ship, and the guest their own",
    );
    assert.deepEqual([guest.fightNames[0], guest.playersHere()], ['Computer wingman', [1]]);
  });

  test(`a guest whose host ${what} can pause the run that they play alone`, async () => {
    const { guest } = await alone();
    guest.togglePause();
    assert.equal(guest.state, 'paused');
    guest.togglePause();
    assert.equal(guest.state, 'playing');
  });

  /** ...and who won the fight, with the computer still in the host's ship. */
  const wonAlone = async () => {
    const gone = await alone();
    goesOnAlone(gone.guest, 60);
    finishAlone(gone.guest, 9, 9);
    return gone;
  };

  test(`a guest whose host ${what} goes on to the next fight once they have picked`, async () => {
    const { guest } = await wonAlone();
    assert.deepEqual([guest.state, guest.coop.run!.won, typeof guest.coop.run!.picked[0]], ['between', 2, 'number']);
    guest.coop.choose(1, 0);
    assert.equal(guest.state, 'playing');
  });

  test(`a guest whose host ${what} has the computers fly the ships of the next fight too`, async () => {
    const { guest } = await wonAlone();
    guest.coop.choose(1, 0);
    const { world, online } = guest;
    assert.deepEqual(
      online!.gauntlet['pilots'].map((p) => p.world === world && p.ship),
      world!.ships,
    );
  });

  test(`a guest whose host ${what} reads that again at the end of the run played alone`, async () => {
    const { guest, session } = await hostGone(),
      { reason } = guest.stranded!;
    session.gauntlet.carryOn();
    finishAlone(guest, 0, 0);
    assert.equal(guest.stranded!.reason, reason);
  });

  test(`a guest whose host ${what} keeps the run they lose alone, and can leave`, async () => {
    const { guest, session } = await wonAlone();
    guest.coop.choose(1, 0);
    finishAlone(guest, 0, 0);
    assert.deepEqual(
      [guest.state, !!guest.stranded, session.gauntlet.mayCarryOn, guest.coop.bestRuns.map((x) => x.won)],
      ['over', true, false, [2]],
    );
    guest.leaveStranded();
    assert.deepEqual([guest.state, guest.online], ['menu', null]);
  });
}

test('a guest whose host is gone between two fights can play on alone too', async () => {
  const r = await run();
  win(r, 9, 9);
  r.guest.coop.choose(1, 0);
  r.settle();
  r.guestLink.drop();
  assert.deepEqual([r.guest.state, !!r.guest.stranded], ['between', true]);
  r.guest.online!.gauntlet.carryOn();
  assert.equal(r.guest.state, 'playing', 'both have settled');
});

/** Nothing more of the host's arrives, and the guest plays on until they may carry on alone. */
function hostGoesQuiet(r: Room): void {
  r.hostLink.loses = () => true;
  tickUntil(r.guest, () => r.guest.online!.gauntlet.mayCarryOn, 'the guest may carry on');
}

test('a guest whose host has only gone quiet can play on alone too', async () => {
  const r = await run(),
    { guest } = r;
  hostGoesQuiet(r);
  guest.online!.gauntlet.carryOn();
  r.settle();
  assert.deepEqual(
    [guest.state, guest.online!.gauntlet.alone, r.host.online!.seat!.whyQuit],
    ['playing', true, 'Your partner left the game.'],
  );
});

/** The guest of a run whose host has only gone quiet, for long enough that the guest carried on alone. `before`: what the host does first. */
async function quietHostLeft(before: (host: FakeGame) => void = () => {}) {
  const r = await run(),
    { guest } = r;
  before(r.host);
  r.settle();
  hostGoesQuiet(r);
  guest.online!.gauntlet.carryOn();
  return guest;
}

test('a guest who played on without a host gone quiet reads that the connection was lost', async () => {
  const guest = await quietHostLeft();
  finishAlone(guest, 0, 0);
  assert.ok(guest.stranded!.reason.startsWith('Lost the connection to '), guest.stranded!.reason);
});

test("a guest who plays on alone no longer waits for the host's page to answer", async () => {
  const guest = await quietHostLeft();
  assert.equal(guest.netWaiting(), false);
});

test('a guest who plays on alone no longer hears that the host looks elsewhere', async () => {
  const guest = await quietHostLeft((host) => host.hide());
  assert.equal(guest.online!.theirAway, false);
});

const ROBBERS: [string, (host: FakeGame) => void][] = [
  ['is back with a newer game', (host) => tell(host, { type: 'hello', v: PROTOCOL_VERSION + 1, config: '' })],
  [
    'sends far too much',
    (host) => {
      for (let i = 0; i < 1000 && !host.stranded; i++) tell(host, { type: 'name', who: 1, name: `${i}` });
    },
  ],
];
for (const [what, says] of ROBBERS) {
  test(`a host the computer flies for is not robbed of the run by a guest who ${what}`, async () => {
    const r = await run(),
      { host } = r;
    win(r, 9, 9);
    r.hostLink.drop();
    host.online!.gauntlet.carryOn();
    r.rejoin(await browser());
    says(host);
    assert.deepEqual([host.state, host.online!.closed, host.online!.gauntlet.mayCarryOn], ['between', true, true]);
    host.online!.gauntlet.carryOn();
    host.coop.choose(0, 0);
    const { time } = host.world!;
    host.tick(0.1);
    assert.deepEqual([host.state, host.fightNames[1], host.world!.time > time], ['playing', 'Computer wingman', true]);
  });
}

test('a guest who is back to watch before the host noticed that they were lost gets the seat as the host carries on', async () => {
  const r = await run(),
    { host } = r;
  r.guestLink.loses = () => true; // their browser crashed
  wait(500);
  const back = await browser();
  r.watch(back, { token: 'secret' });
  tickUntil(host, () => host.online!.gauntlet.mayCarryOn, 'the host may carry on');
  host.online!.gauntlet.carryOn();
  r.settle();
  assert.deepEqual([host.online!.gauntlet.covered, back.joining], [true, 'TEST']);
});

/** A run, and the host's dialog, which hears from the matchmaking server. */
async function withLobby() {
  const r = await run(),
    { host } = r,
    lobby = new OnlineLobby(host);
  const server = (state: 'lost' | 'gone' | 'back') => lobby.brokerChanged(r.hostLink as unknown as NetLink, state);
  return { r, host, server };
}
/** ...whose room code stopped working before the guest was lost. */
async function deadCodeThenLost() {
  const run = await withLobby();
  run.r.hostLink.broker = 'gone';
  run.r.hostLink.drop();
  return run;
}

test('a host is not told that its room code stopped working while both play', async () => {
  const { r, host, server } = await withLobby();
  r.hostLink.broker = 'lost';
  server('gone');
  assert.equal(host.online!.noWayBack, '');
});

test('a host who waits for a guest is told once nobody can join with the room code any more, and not before', async () => {
  const { r, host, server } = await withLobby();
  r.hostLink.broker = 'lost';
  server('gone');
  r.hostLink.drop();
  server('lost');
  assert.equal(host.online!.noWayBack, '');
  server('gone');
  assert.equal(
    host.online!.noWayBack,
    'Your partner lost the connection, and nobody can join with your room code any more.',
  );
});

test('the notice of a dead room code goes once the matchmaking server can be reached again after all', async () => {
  const { r, host, server } = await withLobby();
  r.hostLink.drop();
  server('gone');
  assert.notEqual(host.online!.noWayBack, '');
  server('back');
  assert.equal(host.online!.noWayBack, '');
});

test('a room code that stopped working before the guest was lost is told of as they go', async () => {
  const { host } = await deadCodeThenLost();
  assertSays(host.online!.noWayBack, 'nobody can join');
});

// Their seat is kept, for when the server does come back.
test('a guest lost while the room code did not work gets back in once it does', async () => {
  const { r, host, server } = await deadCodeThenLost();
  server('back');
  assert.equal(host.online!.noWayBack, '');
  await backAgain(r);
  assert.equal(r.guest.state, 'playing');
});

test('a seat that could not be kept for the guest stays closed once the matchmaking server is back', async () => {
  const { r, host, server } = await withLobby();
  r.hostLink.token = '';
  r.hostLink.drop();
  server('back');
  assertSays(host.online!.noWayBack, 'nobody can join');
});

/** ...whose guest said goodbye, and then the room code stopped working. */
async function deadCodeAfterGoodbye() {
  const run = await withLobby(),
    { r } = run;
  r.guest.leaveOnline();
  r.settle();
  r.hostLink.broker = 'gone';
  run.server('gone');
  return run;
}

test('a host whose guest left is told too once nobody can join with the room code', async () => {
  const { host } = await deadCodeAfterGoodbye();
  assert.equal(host.online!.noWayBack, 'Your partner left the game. Nobody can join with your room code any more.');
});

test('at the end of a run flown on with a dead room code, the host is told to host again', async () => {
  const { host } = await deadCodeAfterGoodbye();
  host.online!.gauntlet.carryOn();
  finishAlone(host, 0, 0);
  assert.equal(
    host.stranded!.reason,
    'Your partner left the game. Your room code has stopped working too, so host again and send the new one.',
  );
});

test("a guest who is back on the same page still knows that they play by the host's tweaks", async () => {
  const r = await run({ 'config/gauntlet.json': { choices: 2 } }),
    { guest } = r;
  assert.equal(guest.online!.hostTweaks, 1);
  r.hostLink.drop();
  r.rejoin(guest);
  r.settleTo(() => r.host.online!.lostGuest === null, 'the guest has the match');
  assert.deepEqual([guest.state, guest.online!.hostTweaks], ['playing', 1]);
});

test('a kept run only makes way for more of the same run', () => {
  const record = (won: number, points: number) => ({ at: 5, won, points }) as CoopRecord;
  assert.deepEqual(
    withCoopRun([record(2, 450)], record(1, 150)).map((x) => x.won),
    [2],
  );
  assert.deepEqual(
    withCoopRun([record(2, 450)], record(3, 700)).map((x) => x.won),
    [3],
  );
});

/** The wins of runs that were counted since the reports were last cleared. */
const countedWins = () => counted.filter((c) => c.startsWith('gauntlet/coop-won'));

test('each run is counted once', async () => {
  clearReports();
  const r = await run();
  win(r, 0, 0);
  assert.deepEqual(countedWins(), ['gauntlet/coop-won-0']);
});

test('a run that a guest finishes alone is counted once too', async () => {
  clearReports();
  const r = await run();
  r.host.leaveOnline();
  r.settle();
  r.guest.online!.gauntlet.carryOn();
  finishAlone(r.guest, 0, 0);
  assert.deepEqual([r.guest.state, countedWins()], ['over', ['gauntlet/coop-won-0']]);
});

/** Between two fights, with the host's tab and a spectator's out of sight, the guest has picked. */
async function pickedUnseen() {
  const r = await run(),
    { host } = r,
    fan = await addWatcher(r);
  win(r, 9, 9);
  host.hidden = fan.hidden = true;
  r.guest.coop.choose(1, 0);
  r.settle();
  return { r, host, fan };
}

test('a tab out of sight says that the partner is ready', async () => {
  const { host } = await pickedUnseen();
  assert.deepEqual(host.notices, ['Your partner is ready']);
});

test("a spectator's tab out of sight says nothing of a partner who is ready", async () => {
  const { fan } = await pickedUnseen();
  assert.deepEqual(fan.notices, []);
});

test('a tab out of sight no longer says that the partner is ready once they are not', async () => {
  const { r, host } = await pickedUnseen();
  r.guest.coop.choose(1, 0);
  r.settle();
  assert.deepEqual(host.notices, []);
});

/** The partner has left the gauntlet's picker, and a new one joins the host, whose tab is out of sight. */
async function newPartner() {
  const r = inPicker(await room()),
    { host } = r;
  r.guest.leaveOnline();
  r.settle();
  host.hidden = true;
  r.join(await browser());
  return host;
}

test('in a gauntlet the other player who joins is a partner, not an opponent', async () => {
  const host = await newPartner();
  assert.deepEqual(host.notices, ['Your partner has joined!']);
});

test("in a gauntlet an older copy of the game is the partner's, not an opponent's", async () => {
  const host = await newPartner();
  tell(host, { type: 'hello', v: PROTOCOL_VERSION - 1, config: '' });
  assert.ok(host.awaiting!.reason.startsWith("Your partner's copy of the game is older"), host.awaiting!.reason);
});

test('in a gauntlet the Play online dialog waits for a partner, not an opponent', async () => {
  const lobby = new OnlineLobby(await newPartner()),
    link = {} as NetLink;
  Object.assign(lobby, { pending: link, code: 'TEST' });
  lobby.brokerChanged(link, 'back');
  assert.equal(lobby.status, 'Waiting for your partner to join...');
});

test('someone who comes to watch while the computer flies for the guest sees that', async () => {
  const r = await run();
  r.hostLink.drop();
  r.host.online!.gauntlet.carryOn();
  r.guest = r.host; // (nobody is there)
  const fan = await addWatcher(r);
  assert.deepEqual([fan.state, fan.online!.guestLost, fan.fightNames[1]], ['playing', false, 'Computer wingman']);
});

/** Counts how often the host closes the seat on this link from now on. */
function seatClosings(link: RoomLink) {
  const made = { count: 0 };
  const { closeSeat } = link;
  link.closeSeat = function () {
    made.count++;
    return closeSeat.call(this);
  };
  return made;
}

test('nobody new gets the seat of a run whose guest left', async () => {
  const r = await run();
  const closed = seatClosings(r.hostLink);
  r.hostLink.token = '';
  r.hostLink.drop();
  assert.deepEqual([closed.count, r.host.online!.lostGuest], [1, 'lost']);
});

/** The guest picked between two fights, and then opened the settings. */
async function pickedThenSettings(): Promise<Room> {
  const r = await run();
  win(r, 9, 9);
  r.guest.coop.choose(1, 1);
  r.settle();
  r.guest.openSidePage('settings');
  r.settle();
  return r;
}
/** How many upgrades and repairs, both players' together, are in the best run that each browser has kept. */
const keptPicks = (r: AnyRoom) =>
  r.all((g) => {
    const [{ upgrades, repairs, partner }] = g.coop.bestRuns;
    return upgrades.length + repairs + partner.upgrades.length + partner.repairs;
  });

test('a pick is taken back by opening the settings', async () => {
  const r = await pickedThenSettings();
  assert.deepEqual(
    r.all((g) => g.coop.run!.picked),
    [
      [null, null],
      [null, null],
    ],
  );
});

test('a pick is kept with the run only once the next fight begins', async () => {
  const r = await pickedThenSettings(),
    { guest } = r;
  guest.openSidePage(null);
  assert.deepEqual(keptPicks(r), [0, 0]);
  bothTakeFirst(r);
  assert.deepEqual([guest.state, keptPicks(r)], ['playing', [2, 2]]);
});

// ---------------------------------------------------------------- which way to go

const { missions } = shipped.gauntlet;
/** A run, with someone watching, in which the first fight is won. After it comes a ship or an ace, and after that a tug of war. */
async function onAMap(): Promise<Room> {
  const [, second, third] = shipped.gauntlet.fights;
  second.stops = ['ship', 'ace'];
  third.stops = ['mission'];
  shipped.gauntlet.missions = missions.filter((m) => m.id === 'tug');
  const r = await watchedRun();
  win(r, 9, 9);
  return r;
}
/** ...and both have picked their upgrade, so that the ways are up. */
async function atTheFork(): Promise<Room> {
  const r = await onAMap();
  bothTakeFirst(r);
  return r;
}
/** The guest picks this way, and then the host that one. */
function pickWays(r: AnyRoom, guest: number, host: number): void {
  r.guest.coop.choose(1, guest);
  r.host.coop.choose(0, host);
  r.settle();
}
const progress = (r: AnyRoom) => r.all((g) => [g.state, g.coop.run!.ways, g.coop.run!.path]);

/** How often the host's own game sounds what its player does, from now on. */
const soundsOf = ({ host }: AnyRoom) => mock.method(host, 'acted', () => {}).mock;

test('an upgrade that is taken back makes no sound of one', async () => {
  const r = await onAMap();
  r.host.coop.choose(0, 0);
  const acted = soundsOf(r);
  r.host.coop.choose(0, 0);
  assert.equal(r.host.coop.run!.picked[0], null);
  assert.equal(acted.callCount(), 0);
});

test('picking a way is not heard as an upgrade', async () => {
  const r = await atTheFork(),
    acted = soundsOf(r);
  pickWays(r, 0, 0);
  assert.equal(r.host.coop.run!.ways.length, 0);
  assert.equal(acted.callCount(), 0);
});

test('once both have their upgrade, every screen has the choice of a way', async () => {
  const r = await atTheFork();
  assert.deepEqual(
    progress(r),
    r.all(() => ['between', [0, 1], [0]]),
  );
  assert.deepEqual(odd(r), [[], [], []]);
});

test('the way that both picked is flown on every screen', async () => {
  const r = await atTheFork();
  pickWays(r, 1, 1);
  assert.deepEqual(
    progress(r),
    r.all(() => ['playing', [], [0, 1]]),
  );
  r.run(60);
  inStep(r);
  assert.deepEqual(odd(r), [[], [], []]);
});

test('online a press on a way only highlights it', async () => {
  const r = await atTheFork();
  r.guest.coop.lookAt(1);
  r.settle();
  assert.deepEqual([r.guest.coop.choice[1], ...r.all((g) => g.coop.run!.picked[1])], [1, ...r.all(() => null)]);
});

test('online the button settles on the way that is highlighted', async () => {
  const r = await atTheFork();
  r.guest.coop.lookAt(1);
  r.settle();
  r.guest.coop.fly();
  r.settle();
  assert.deepEqual(
    r.all((g) => g.coop.run!.picked[1]),
    r.all(() => 1),
  );
});

test('looking at another way online takes back the one that was settled on', async () => {
  const r = await atTheFork();
  r.guest.coop.choose(1, 1);
  r.settle();
  r.guest.coop.lookAt(0);
  r.settle();
  assert.deepEqual([r.guest.coop.choice[1], ...r.all((g) => g.coop.run!.picked[1])], [0, ...r.all(() => null)]);
});

test("two who can't agree on a way see the same one flown", async () => {
  const r = await atTheFork();
  pickWays(r, 1, 0);
  same(progress(r), 'way');
  assert.equal(r.host.state, 'playing');
  r.run(60);
  inStep(r);
});

/** ...where the guest has picked one, and someone has come to watch. */
async function watcherAtFork(): Promise<Room> {
  const r = await atTheFork();
  r.guest.coop.choose(1, 1);
  r.settle();
  await addWatcher(r);
  return r;
}

test('someone who comes to watch while the ways are up sees them', async () => {
  const r = await watcherAtFork();
  assert.deepEqual(
    progress(r),
    r.all(() => ['between', [0, 1], [0]]),
  );
  assert.deepEqual(
    r.all((g) => g.coop.run!.picked),
    r.all(() => [null, 1]),
  );
});

test('someone who came to watch while the ways were up sees the fight after', async () => {
  const r = await watcherAtFork();
  r.host.coop.choose(0, 1);
  r.settle();
  assert.deepEqual(
    progress(r),
    r.all(() => ['playing', [], [0, 1]]),
  );
  assert.deepEqual(
    odd(r),
    r.all(() => []),
  );
});

test('a guest who comes back while the ways are up picks one, and the run is in step', async () => {
  const r = await atTheFork();
  r.hostLink.drop();
  const guest = await backAgain(r);
  assert.deepEqual([guest.state, guest.coop.run!.ways], ['between', [0, 1]]);
  pickWays(r, 1, 1);
  r.run(60);
  inStep(r);
});

test('the computer goes along with the way that the host picks', async () => {
  const r = await atTheFork();
  r.hostLink.drop();
  r.host.online!.gauntlet.carryOn();
  assert.deepEqual(r.host.coop.run!.picked, [null, null], 'and picks none by itself');
  r.host.coop.choose(0, 1);
  assert.deepEqual([r.host.state, r.host.coop.run!.path], ['playing', [0, 1]]);
});

test('a guest left alone picks the way for both', async () => {
  const r = await atTheFork();
  r.guestLink.drop();
  r.guest.online!.gauntlet.carryOn();
  r.guest.coop.choose(1, 0);
  assert.deepEqual([r.guest.state, r.guest.coop.run!.path], ['playing', [0, 0]]);
});

/** The ace is beaten: there are two picks each. */
async function aceBeaten(): Promise<Room> {
  const r = await atTheFork(),
    way = r.host.coop.run!.map[1].findIndex((s) => s.kind === 'ace');
  pickWays(r, way, way);
  r.run(30);
  win(r, 9, 9);
  return r;
}

test('after an ace both pick twice, and then the next fight begins', async () => {
  const r = await aceBeaten();
  bothTakeFirst(r);
  assert.deepEqual(
    r.all((g) => [g.state, g.coop.run!.picksLeft]),
    r.all(() => ['between', 1]),
  );
  bothTakeFirst(r);
  same(runs(r), 'run');
  assert.deepEqual(
    r.all((g) => g.state),
    r.all(() => 'playing'),
  );
  r.run(30);
  inStep(r);
});

test('the second pick after an ace starts from the first offer again', async () => {
  const r = await aceBeaten();
  r.host.coop.choose(0, 1);
  r.guest.coop.choose(1, 2);
  r.settle();
  assert.deepEqual(
    r.all((g) => [g.coop.run!.picksLeft, g.coop.choice]),
    r.all(() => [1, [0, 0]]),
  );
});

/** The mission after it is under way. */
async function missionFlown(): Promise<Room> {
  const r = await aceBeaten();
  bothTakeFirst(r);
  bothTakeFirst(r);
  r.run(30);
  return r;
}
/** ...and has failed, though both ships are still there. */
async function missionFailed(): Promise<Room> {
  const r = await missionFlown(),
    { world } = r.host;
  for (const [i, s] of world!.ships.entries()) if (i < 2) Object.assign(s, { alive: false, flewOff: true }); // (as when the others have towed the wreck away)
  world!.endTimer = 0.5 * world!.dt;
  r.runUntil(() => r.all((g) => g.state).every((s) => s !== 'playing'), 'the mission is over everywhere');
  return r;
}

test('a failed mission is one on every screen, and the run goes on', async () => {
  const r = await missionFailed();
  assert.deepEqual(
    r.all((g) => [g.state, g.coop.run!.failed, g.coop.run!.won]),
    r.all(() => ['between', true, 3]),
  );
  pickWays(r, 0, 0);
  assert.deepEqual(
    r.all((g) => g.state),
    r.all(() => 'playing'),
  );
});

test('a guest who comes back after a failed mission has the run as it stands', async () => {
  const r = await missionFailed();
  r.hostLink.drop();
  await backAgain(r);
  same(runs(r), 'run');
  assert.ok(r.guest.coop.run!.failed);
});

/** The host's page reloads, and the guest and a spectator come back to it. */
async function hostReloaded(r: Room): Promise<void> {
  assert.equal(r.reload(await browser()), true, 'the host has the run');
  await backAgain(r);
  await addWatcher(r);
}

test('a host whose page reloads between two picks still has the first, and so has everyone', async () => {
  const r = await aceBeaten();
  bothTakeFirst(r);
  const before = runs(r)[0];
  await hostReloaded(r);
  assert.deepEqual(
    runs(r),
    r.all(() => before),
  );
  assert.deepEqual(
    r.all((g) => [g.state, g.coop.run!.picksLeft]),
    r.all(() => ['between', 1]),
  );
  bothTakeFirst(r);
  assert.deepEqual(
    r.all((g) => g.state),
    r.all(() => 'playing'),
  );
  r.run(30);
  inStep(r);
});

test('a mission is counted once, also if the host reloads after it', async () => {
  clearReports();
  const r = await missionFailed(),
    countedFailures = () => counted.filter((c) => /^gauntlet\/coop-.*-failed$/.test(c)).length;
  assert.equal(countedFailures(), 1);
  await hostReloaded(r);
  assert.equal(countedFailures(), 1);
});

test('a run whose host reloaded between two fights is counted once it is over', async () => {
  clearReports();
  const r = await aceBeaten();
  await hostReloaded(r);
  bothTakeFirst(r);
  bothTakeFirst(r);
  r.run(30);
  win(r, 0, 0);
  assert.equal(r.host.state, 'over');
  assert.deepEqual(countedWins(), [`gauntlet/coop-won-${r.host.coop.run!.won}`]);
});

test('a host whose page reloads after a failed mission has it failed still, as has everyone', async () => {
  const r = await missionFailed(),
    before = runs(r)[0];
  await hostReloaded(r);
  assert.deepEqual(
    runs(r),
    r.all(() => before),
  );
  assert.deepEqual(
    r.all((g) => g.coop.run!.failed),
    r.all(() => true),
  );
});

test('someone who comes to watch after a failed mission sees the run as it stands, also in the next fight', async () => {
  const r = await missionFailed();
  pickWays(r, 0, 0);
  await addWatcher(r);
  same(runs(r), 'run');
  assert.deepEqual(
    r.watchers.map((g) => g.state),
    ['playing', 'playing'],
  );
});

test('the computer wingman picks twice after an ace', async () => {
  const r = await aceBeaten();
  r.hostLink.drop();
  r.host.online!.gauntlet.carryOn();
  r.host.coop.choose(0, 0);
  r.settle();
  assert.equal(r.host.coop.run!.picksLeft, 1);
  r.host.coop.choose(0, 0);
  r.settle();
  assert.deepEqual([r.host.state, r.host.coop.run!.runs.map((o) => o.picks.length)], ['playing', [3 + 1, 3 + 1]]);
});

/** This page missed that a bigger ship had come to the other side: there it is still a tiny one. Returns its place among the ships. */
function missedBiggerShip(g: FakeGame): number {
  const seat = g.world!.ships.findIndex((s) => s.side === 1);
  g.world!.ships[seat].crewMax = 1;
  return seat;
}

test('whoever watches hears how a mission ended, even if their page missed that a bigger ship had come', async () => {
  const r = await missionFlown(),
    [watcher] = r.watchers,
    seat = missedBiggerShip(watcher);
  const crew = watcher.world!.ships.map((_, i) => (i === seat ? 5 : 0));
  tell(watcher, { type: 'duel', k: watcher.online!.results.length, crew, energy: crew.map(() => 0) });
  assert.equal(watcher.state, 'over');
});

test('nobody is offered a computer wingman in a duel', async () => {
  const r = await room();
  r.hostLink.token = r.guestLink.token = 'secret';
  r.ready();
  r.run(20);
  r.hostLink.drop();
  assert.equal(r.host.online!.gauntlet.mayCarryOn, false);
});

/** The types of the messages that this end sends from now on. */
function sentBy(link: RoomLink): NetMessage['type'][] {
  const said: NetMessage['type'][] = [];
  link.loses = (m) => {
    said.push(m.type);
    return false;
  };
  return said;
}

test('nobody is offered a computer wingman while the other player only takes a moment', async () => {
  const r = await run();
  assert.deepEqual(
    r.all((g) => g.online!.gauntlet.mayCarryOn),
    [false, false],
  );
  wait(1);
  const said = sentBy(r.hostLink);
  r.host.online!.gauntlet.carryOn();
  assert.deepEqual([r.host.online!.gauntlet.covered, said], [false, []]);
});

/** A run under the countdown of two seconds that its host has set, in its first fight. */
async function countedDown(): Promise<Room> {
  const r = inPicker(await room({ host: inLine({ 'config/campaign.json': { countdown: 2 } }) }));
  r.ready();
  r.run(180);
  return r;
}

test('a host who carries on alone gets the countdown they had set, and so do those who watch', async () => {
  const r = await countedDown();
  await addWatcher(r);
  r.run(30);
  r.guestLink.drop();
  r.run(30);
  const { time } = r.host.world!;
  assert.ok(time > 0);
  r.host.online!.gauntlet.carryOn();
  r.run(80);
  assert.deepEqual(
    [r.host, r.watchers[0]].map((g) => [g.countdown, g.world!.time]),
    [
      ['1', time],
      ['1', time],
    ],
  );
  r.run(70);
  assert.ok(r.host.world!.time > time && r.watchers[0].world!.time > time);
});

test('a guest who carries on alone gets the countdown that the host had set, not their own', async () => {
  const r = await countedDown(),
    { guest } = r;
  r.hostLink.drop();
  guest.online!.gauntlet.carryOn();
  assert.equal(guest.countdown, '2', 'not its own');
});

/** Which matches this browser told the usage service of (src/online/online-log.ts). */
const matchesTold = (g: FakeGame) => g.steps.map((s) => s.step_name).filter((s) => s.startsWith('match-'));

test('a spectator tells the usage service of a run once, not of each fight', async () => {
  const { r } = await bothPicked();
  r.runUntil(() => r.watchers[0].coop.run!.won === 1 && r.watchers[0].state === 'playing', 'they see the second fight');
  assert.deepEqual(matchesTold(r.watchers[0]), ['match-went-on']);
});

test('a spectator who comes between two fights tells the usage service that the run goes on, not that it began', async () => {
  const r = await firstWon(),
    late = await addWatcher(r);
  bothTakeFirst(r);
  r.runUntil(() => late.state === 'playing', 'they see the second fight');
  assert.deepEqual(matchesTold(late), ['match-went-on']);
});

test('a guest who is back between two fights tells the usage service that the run goes on', async () => {
  const r = await firstWon();
  r.hostLink.drop();
  assert.deepEqual(matchesTold(await backAgain(r)), ['match-went-on']);
});

test('a guest whose host is gone tells the usage service that they are on their way back', async () => {
  const r = await run();
  r.hostLink.drop();
  assert.ok(r.guest.steps.some((s) => s.step_name === 'coming-back'));
});
