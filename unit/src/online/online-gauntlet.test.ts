// The gauntlet for two played together online (src/online/online-gauntlet.ts): whole runs on every side at once, what becomes of one when
// either player is lost or leaves, and the screens and keys of each. (Its rules: unit/src/gauntlet/coop.test.ts. At one keyboard: integration/gauntlet/coop.test.ts.)
import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { clearReports, counted } from '../telemetry/fakes/reports.ts'; // (first: see there)
import { openGame, words, type BareGame } from '../../../integration/support/bare-game.ts';
import { browser, meet, room, shipped, wait, Room } from './room.ts';
import { withCoopRun, type CoopRecord } from '../../../src/gauntlet/coop.ts';
import type { NetLink } from '../../../src/online/net.ts';
import { packInput } from '../../../src/replay/packed-input.ts';
import { OnlineLobby } from '../../../src/online/online-lobby.ts';
import { newPage } from '../../support/fakes/page.ts';
import type { FakeGame } from './fakes/game.ts';
import { PROTOCOL_VERSION, type NetMessage, type Received } from '../../../src/online/protocol.ts';
import type { OnlineGame } from '../../../src/online/online-game.ts';
import { inALine, shipById } from '../../support/helpers.ts';
import type { TweakFiles } from '../../../src/config/types.ts';

const CONCORD = 'concord_explorer', TALON = 'talon_interceptor';
beforeEach(() => { newPage(); }); // or the best runs of the test before would be there
type AnyRoom = Room<OnlineGame & { tick(dt: number): void }, OnlineGame & { tick(dt: number): void }>;

// Runs here are a plain line of fights, unless it is tried what comes of a choice of ways: in the config of every browser ("shipped" is theirs), and in tweaks.
inALine(shipped);
const { fights } = shipped.gauntlet;
const inLine = (tweaks: TweakFiles = {}): TweakFiles => ({ ...tweaks, 'config/gauntlet.json': { fights, ...tweaks['config/gauntlet.json'] as object } });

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
const run = async (tweaks?: TweakFiles) => fighting(await room({ host: tweaks && inLine(tweaks) }));

/** Whoever says how the fight on this screen ends has it end with this much crew left on each player's ship. */
function finish(g: OnlineGame, ...crew: number[]): void {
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
  const { hostTicks } = r.host.online!;
  hostTicks!.request = 'pause';
  r.runUntil(() => r.all((g) => g.online!.hostTicks!.paused).every(Boolean), 'all are paused');
  same(runs(r), 'run');
  same(r.all((g) => g.world!.ships.map((s) => [s.cfg.id, s.x, s.y, s.angle, s.crew, s.energy])), 'ships');
  assert.deepEqual(r.all((g) => g.online!.hostTicks!.resyncs), r.all(() => 0));
  hostTicks!.request = 'resume';
  r.runUntil(() => !r.all((g) => g.online!.hostTicks!.paused).some(Boolean), 'all go on');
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
  r.settleTo(() => r.host.online!.absence === null, 'the guest has the match');
  r.settle();
  return guest;
}
const odd = (r: AnyRoom) => r.all((g) => [...g.online!.odd]);
const assertSays = (text: string, part: string) => assert.ok(text.includes(part), `"${part}" is not in: ${text}`);

const enemies = (g: OnlineGame) => g.world!.ships.slice(2).map((s) => [s.x, s.y, s.angle]);

/** A run in its first fight, with someone watching. */
async function watchedRun(): Promise<Room> {
  const r = await run();
  r.watch(await browser());
  r.settle();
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
  const r = await firstWon(), { taken } = r.host.online!.gauntlet;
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

test('the computers of a run online fly, by the host\'s keys', async () => {
  const r = await watchedRun(), before = enemies(r.host);
  r.run(240);
  assert.notDeepEqual(enemies(r.guest), before);
  assert.ok(r.host.online!.hostTicks!.inputs.slice(2).some((keys) => [...keys.values()].some(Boolean)));
});

test('a fight won online takes every screen to the choices', async () => {
  const r = await firstWon();
  assert.deepEqual(r.all((g) => [g.state, g.overlay, g.coop.run!.won]), r.all(() => ['between', 'gauntlet', 1]));
});

test('every screen of a run online has the same offers', async () => {
  const r = await firstWon();
  same(r.all((g) => [0, 1].map((i) => g.coop.run!.offers(i))), 'offers');
});

test('a player lost in a fight that the other won is towed, on every screen', async () => {
  const r = await firstWon();
  assert.deepEqual(r.all((g) => g.coop.run!.towed), r.all(() => [false, true]));
});

test('the host cannot pick for its guest', async () => {
  const r = await firstWon();
  r.host.coop.choose(0, 1);
  r.host.coop.choose(1, 1); // not the host's to pick
  r.settle();
  assert.deepEqual(r.all((g) => g.coop.run!.picked), r.all(() => [1, null]));
});

test('a guest cannot pick for the host', async () => {
  const r = await firstWon();
  r.host.online!.receive({ type: 'choose', who: 0, k: 0, pick: 1 } as Received);
  assert.deepEqual([r.host.coop.run!.picked, [...r.host.online!.odd]], [[null, null], ['choose']]);
});

test('the computers of a run online fly as well as the stop says, not as the players', async () => {
  const r = await run(), { seats } = r.host.coop.run!.start;
  assert.ok(seats[2].skill, 'the stop has a skill');
  assert.deepEqual(r.host.online!.gauntlet['pilots'].slice(2).map((p) => p.skill), seats.slice(2).map((s) => s.skill));
});

test('a guest\'s pick is taken down by the host, and by the guest as the host says', async () => {
  const { r, taken } = await bothPicked();
  assert.deepEqual([taken, r.guest.online!.gauntlet.taken], [[[1, 2]], [[1, 2]]]);
});

test('the next fight of a run online has both picks, and is the same on every screen', async () => {
  const { r } = await bothPicked();
  r.run(60);
  inStep(r);
  assert.deepEqual(r.all((g) => g.coop.run!.runs.map((o) => o.upgrades.length)), r.all(() => [1, 1]));
});

test('a run lost online is over on every screen', async () => {
  const r = await runLost();
  assert.deepEqual(r.all((g) => [g.state, g.coop.run!.over, g.coop.run!.won]), r.all(() => ['over', true, 1]));
});

test('both players keep the run, once, as the same run, and a spectator does not', async () => {
  const r = await runLost();
  assert.deepEqual([r.host, r.guest, r.watchers[0]].map((g) => g.coop.bestRuns.length), [1, 1, 0]);
  assert.deepEqual(r.host.coop.bestRuns, r.guest.coop.bestRuns);
});

test('nothing out of turn is said in a whole run online', async () => {
  const r = await runLost();
  assert.deepEqual(odd(r), [[], [], []]);
});

test('ready after a run begins a new one', async () => {
  const r = await runLost(), { seed } = r.host.online!.start!;
  r.ready();
  r.run(30);
  inStep(r);
  assert.deepEqual([r.host.coop.run!.won, r.guest.online!.gauntlet.taken, r.host.online!.start!.seed], [0, [], seed], '(the tests draw one seed)');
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
  const r = await run({ 'config/gauntlet.json': { choices: 2, graft: 0, towedCrew: 1 } });
  win(r, 9, 0);
  assert.deepEqual(r.all((g) => g.coop.run!.offers(0).length), [2, 2]);
  assert.deepEqual(r.all((g) => g.coop.run!.runs[1].crew), [12, 12]);
  assert.deepEqual(r.all((g) => g.coop.bestRuns), [[], []]);
});

test('a guest with tweaked signatures plays the run with the host\'s', async () => {
  const r = fighting(await room({ host: inLine(), guest: { 'config/ships/iron_swarm.json': { signature: null } } }));
  assert.ok(shipById(r.guest.config.ships, 'iron_swarm').signature);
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

/** A fight's result reached the guest between two fights, and the second began after it. */
async function strayResult() {
  const r = await run();
  win(r, 9, 9);
  r.guest.online!.receive({ type: 'duel', k: 1, crew: [3, 3, 0, 0] } as Received);
  return r;
}

test('a fight\'s result that comes between two fights is ignored, and noted', async () => {
  const r = await strayResult();
  assert.deepEqual([r.guest.state, r.guest.coop.run!.won, [...r.guest.online!.odd]], ['between', 1, ['duel']]);
});

test('after a stray result the next fight is fought, and its own counts', async () => {
  const r = await strayResult();
  chooseBoth(r);
  r.run(30);
  inStep(r);
  win(r, 5, 5);
  assert.deepEqual(r.all((g) => [g.state, g.coop.run!.won]), r.all(() => ['between', 2]));
  same(runs(r), 'run');
});

test('the first fight\'s result, sent again during the second, changes nothing', async () => {
  const r = await run();
  win(r, 9, 9);
  chooseBoth(r);
  r.guest.online!.receive({ type: 'duel', k: 0, crew: [3, 3, 0, 0] } as Received);
  r.run(150); // over two fingerprint checks
  inStep(r);
});

for (const [what, drifted] of [['can be replayed by both', false], ['can\'t be replayed by a guest whose fight went another way than the host\'s', true]] as const) {
  test(`the last fight of a run ${what}`, async () => {
    const r = await run();
    for (const g of drifted ? [r.host] : [r.host, r.guest]) { finish(g, 0, 0); g.world!.endTimer = 9.5 * g.world!.dt; }
    r.runUntil(() => r.all((g) => g.state).every((s) => s === 'over'), 'the run is over everywhere');
    assert.deepEqual(r.all((g) => !!g.recording?.complete), [true, !drifted]);
  });
}

test('the next fight of a run starts with the input delay the last one needed', async () => {
  const r = await run(), lag = 0.05;
  r.play(16, 60, lag);
  const settled = r.guest.online!.hostTicks!.delayTicks;
  for (let fight = 1; fight < 3; fight++) {
    const was = r.guest.online!.hostTicks;
    finish(r.host, 9, 9);
    r.play(2, 60, lag);
    assert.deepEqual([r.host.state, r.guest.state], ['between', 'between']);
    for (const [i, g] of [r.host, r.guest].entries()) g.coop.choose(i, 0);
    r.play(0.5, 60, lag);
    assert.notEqual(r.guest.online!.hostTicks, was);
    let longest = 0;
    r.play(2, 60, lag, () => { longest = Math.max(longest, r.guest.online!.hostTicks!.delayTicks); });
    assert.ok(longest <= settled + 4, `${settled} ticks, then up to ${longest}`);
  }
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
  for (const bad of [{ taken: undefined }, { taken: [] }, { taken: [[0, 9]] }, { taken: [[0]] }, { start: { ...start, at: 'now' } }, { start: { ...start, at: undefined } }]) send(bad);
  assert.equal(s.guest.state, 'menu');
  send();
  assert.deepEqual([s.guest.state, s.guest.coop.run!.won], ['playing', 1]);
});

/** Both ships came through the first fight, the guest picked, and was then lost. */
async function lostBetween(): Promise<Room> {
  const r = await run();
  r.watch(await browser());
  r.settle();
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
  assert.deepEqual([r.host, ...r.watchers].map((g) => g.coop.run!.picked), [[null, null], [null, null]]);
});

test('a host waits for a guest lost in a run for as long as it takes', async () => {
  const r = await lostBetween();
  r.host.coop.choose(0, 1);
  r.pass(600);
  assert.deepEqual([r.host.state, r.host.online!.absence, r.host.online!.givesUpIn], ['between', 'gone', null]);
});

test('a guest lost between two fights comes back to the run as it stands, with the host\'s pick', async () => {
  const { back } = await backBetween();
  assert.deepEqual([back.state, back.coop.run!.picked], ['between', [1, null]]);
});

test('a guest back between two fights picks, and the next fight is in step', async () => {
  const r = await secondFight();
  inStep(r);
});

test('the fight after a return counts as any other: a pause in it is nobody\'s return', async () => {
  const { r, back } = await backBetween();
  assert.deepEqual(r.all((g) => g.online!.resumed), [false, false, false], 'there is nothing to resume between fights');
  back.coop.choose(1, 0);
  r.settle();
  r.host.online!.hostTicks!.request = 'pause';
  r.runUntil(() => r.all((g) => g.online!.hostTicks!.paused).every(Boolean), 'all paused');
  assert.deepEqual(r.all((g) => g.online!.resumed), [false, false, false]);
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
  back.online!.hostTicks!.request = 'resume';
  r.run(60);
  inStep(r);
  assert.deepEqual(odd(r), [[], [], []]);
});

const names = (r: Room) => [r.host.fightNames[1], r.watchers[0].fightNames[1]];

/** A run with a spectator, whose guest is lost. */
async function guestLost(): Promise<Room> {
  const r = await run();
  r.watch(await browser());
  r.settle();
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
  const r = await run();
  r.watch(await browser());
  r.settle();
  assert.equal(r.host.online!.gauntlet.mayCarryOn, false);
  r.hostLink.drop();
  r.settle();
  assert.deepEqual([r.host.online!.gauntlet.mayCarryOn, r.host.online!.mayStopWaiting, r.watchers[0].online!.absent], [true, true, true]);
});

test('the fight goes on with the computer flying the lost guest\'s ship, and nobody waited for', async () => {
  const r = await carriedOn(), session = r.host.online!, { tick } = session.hostTicks!;
  r.run(120);
  assert.ok(session.hostTicks!.tick > tick + 200);
  assert.ok([...session.hostTicks!.inputs[1].values()].some(Boolean));
  assert.deepEqual([session.gauntlet.mayCarryOn, session.mayStopWaiting, r.host.netWaiting()], [false, false, false]);
});

test('every screen names the computer wingman in the lost guest\'s place', async () => {
  const r = await carriedOn();
  r.run(120);
  assert.deepEqual([...names(r), r.watchers[0].online!.absent], ['Computer wingman', 'Computer wingman', false]);
});

test('the computer wingman picks for itself, and spectators see what it picked', async () => {
  const r = await wingmanBetween(), { picked } = r.host.coop.run!;
  assert.equal(typeof picked[1], 'number');
  assert.deepEqual(r.watchers[0].coop.run!.picked, picked);
});

test('a run flown with the computer goes into the next fight, the same for a spectator', async () => {
  const r = await wingmanNextFight();
  assert.deepEqual([r.host.state, r.watchers[0].fightNames[1]], ['playing', 'Computer wingman']);
  same([r.host, r.watchers[0]].map((g) => g.coop.run!.runs.map((o) => o.repairs)), 'run');
});

test('a computer wingman with next to no crew left has repairs', async () => {
  const r = await wingmanNextFight();
  assert.equal(r.host.coop.run!.runs[1].repairs, 1);
});

test('one person with a computer wingman is one person, so on Auto the ships have no markers', async () => {
  const r = await wingmanNextFight();
  assert.deepEqual([r.host, r.watchers[0]].map((g) => g.severalFly), [false, false]);
});

/** A run whose host sees it in the real game, drawn. */
async function drawnRun() {
  const p = await openGame({ tweaks: inLine() }), r = fighting(await meet(p.game, await browser()));
  p.game.setRendering(true);
  return { p, r };
}
/** How many ships have a marker: under them, and in the HUD's boxes. */
function markers(p: BareGame): [ships: number, boxes: number] {
  const { game } = p;
  game.tick(1 / 60);
  return [game.world!.ships.filter((s) => game.renderer.shipView(s.id)?.mark.mesh.visible).length, [...p.html('id="hud"').matchAll(/<svg class="mark /g)].length];
}

test('every ship has a marker while two fly a run', async () => {
  const { p } = await drawnRun();
  assert.deepEqual(markers(p), [4, 4]);
});

/** ...whose guest was lost, and the host carried on with a computer wingman. */
async function drawnWithWingman() {
  const { p, r } = await drawnRun();
  r.hostLink.drop();
  p.game.online!.gauntlet.carryOn();
  return p;
}

test('the markers go in the middle of a fight as the computer takes over for a lost partner', async () => {
  assert.deepEqual(markers(await drawnWithWingman()), [0, 0]);
});

test('there are still no markers on the result of a run that was ended with a computer wingman', async () => {
  const p = await drawnWithWingman(), { game } = p;
  finish(game, 0, 0, 9, 9);
  for (let i = 0; game.state === 'playing' && i < 60; i++) game.tick(1 / 60);
  assert.equal(game.state, 'over');
  assert.deepEqual(markers(p), [0, 0]);
});

test('two people fly again once the guest is back from the computer', async () => {
  const { r } = await returned();
  assert.equal(r.host.severalFly, true);
});

test('a guest who returns takes their ship back from the computer, with the match paused', async () => {
  const { r } = await returned(), session = r.host.online!;
  assert.deepEqual([session.gauntlet.covered, session.hostTicks!.paused, ...names(r)], [false, true, '', '']);
});

/** ...and resumed, turning left, for a second. */
async function flyingAgain() {
  const match = await returned(), { r, back } = match;
  back.online!.hostTicks!.request = 'resume';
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

test('a returned guest\'s own keys fly their ship again', async () => {
  const { r } = await flyingAgain(), { hostTicks } = r.host.online!;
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
  assert.deepEqual([again.state, r.host.coop.run!.picked, again.coop.run!.picked], ['between', [null, null], [null, null]]);
});

test('a run that the computer flew twice goes on in step, with nothing out of turn', async () => {
  const { r } = await backAfterSecondLoss();
  chooseBoth(r);
  r.run(30);
  inStep(r);
  assert.deepEqual(odd(r), [[], [], []]);
});

test('a guest who is lost again on their way back leaves the computer flying', async () => {
  const r = await run(), session = r.host.online!;
  r.hostLink.drop();
  session.gauntlet.carryOn();
  r.rejoin(await browser());
  assert.equal(session.absence, 'back');
  r.hostLink.drop();
  const { tick } = session.hostTicks!;
  r.host.tick(1 / 60);
  assert.deepEqual([session.absence, session.gauntlet.covered, session.hostTicks!.tick > tick], ['gone', true, true]);
  await backAgain(r);
  assert.equal(session.gauntlet.covered, false);
});

test('a run flown on with the computer ends as any other, and then the room is open again', async () => {
  const r = await run(), { host } = r;
  win(r, 9, 9);
  r.hostLink.drop();
  host.online!.gauntlet.carryOn();
  host.coop.choose(0, 0);
  assert.equal(host.state, 'playing');
  finish(host, 0, 0);
  for (let i = 0; host.state === 'playing' && i < 60; i++) host.tick(1 / 60);
  assert.deepEqual([host.state, host.parted?.reason, host.online!.waiting, host.online!.gauntlet.mayCarryOn], ['over', 'Your partner lost the connection and did not come back.', true, false]);
  assert.deepEqual(host.coop.bestRuns.map((x) => x.won), [1]);
  const next = await browser();
  r.join(next);
  r.settle();
  assert.equal(next.state, 'menu');
});

test('whoever watches a run lost with the computer wingman stays in the room', async () => {
  const r = await carriedOn(), [watcher] = r.watchers;
  win(r, 0, 0);
  assert.deepEqual([watcher.state, watcher.parted], ['over', null]);
});

test('a guest who is just on their way back as the computer loses the run for them joins again, as a newcomer', async () => {
  const r = await run(), { host } = r;
  r.hostLink.drop();
  host.online!.gauntlet.carryOn();
  const half = await browser();
  r.rejoin(half);
  finish(host, 0, 0);
  for (let i = 0; host.state === 'playing' && i < 60; i++) host.tick(1 / 60);
  assert.deepEqual([host.state, host.online!.waiting, host.online!.absence], ['over', true, null]);
  wait(1000);
  assert.equal(half.joining, 'TEST');
  r.join(half);
  r.settleTo(() => host.online!.guestConfig === host.online!.configHash, 'the guest has the host\'s config');
  r.ready();
  r.run(20);
  inStep(r);
});

for (const [when, between] of [['in the middle of a fight', false], ['between two fights', true]] as const) {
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
    assert.deepEqual([host.online!.seat!.goneFor, host.online!.gauntlet.mayCarryOn, host.parted], ['Your partner left the game.', true, null]);
  });

  test(`a host whose guest left a run ${when} can end it, and the room is open again`, async () => {
    const { host } = await guestLeft();
    host.online!.stopWaiting();
    assert.deepEqual([host.online!.waiting, host.state], [true, 'menu']);
  });
}

test('the host can carry on when nobody can join with the room code any more, or the guest had only gone quiet', async () => {
  const r = await run();
  r.hostLink.broker = 'gone';
  r.hostLink.drop();
  assertSays(r.host.online!.noWayBack, 'nobody can join');
  r.host.online!.gauntlet.carryOn();
  r.host.tick(1 / 60);
  assert.deepEqual([r.host.state, r.host.online!.gauntlet.covered], ['playing', true]);

  const q = await run();
  q.guestLink.loses = () => true;
  for (let i = 0; !q.host.online!.gauntlet.mayCarryOn; i++) { assert.ok(i < 600); q.host.tick(1 / 60); q.settle(); }
  q.host.online!.gauntlet.carryOn();
  const { tick } = q.host.online!.hostTicks!;
  q.host.tick(0.1);
  assert.deepEqual([q.host.online!.absence, q.host.online!.hostTicks!.tick > tick], ['gone', true]);
});

const HOST_GONE = {
  lost: (r: Room) => r.guestLink.drop(),
  left: (r: Room) => { r.host.leaveOnline(); r.settle(); },
  stopped: (r: Room) => {
    r.guestLink.loses = () => true;
    for (let i = 0; !r.host.online!.mayStopWaiting; i++) { assert.ok(i < 600); r.host.tick(1 / 60); }
    r.host.online!.stopWaiting();
    r.settle();
  },
};

for (const [how, what, joining, returns] of [
  ['lost', 'is lost', 'TEST', true], ['left', 'left', null, undefined], ['stopped', 'stopped waiting', null, undefined],
] as const) {
  /** The guest of a run in its second fight, whose host is gone this way. `time`: how far the fight had got. */
  const hostGone = async () => {
    const r = await run(), { guest } = r;
    win(r, 9, 9);
    chooseBoth(r);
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
  const play = (guest: FakeGame) => { for (let i = 0; i < 60; i++) guest.tick(1 / 60); };
  /** End the fight with this much crew on each ship, and play the frame that sees it. */
  const end = (guest: FakeGame, ...crew: number[]) => { finish(guest, ...crew); guest.tick(1 / 60); };

  test(`a guest whose host ${what} is offered to play the run on alone`, async () => {
    const { guest, session } = await hostGone();
    assert.deepEqual([guest.state, session.gauntlet.mayCarryOn, guest.joining, guest.parted!.returns], ['stopped', true, joining, returns]);
  });

  test(`a guest whose host ${what} carries on with the fight from where it stood`, async () => {
    const { guest, time } = await alone();
    assert.deepEqual([guest.state, guest.parted, guest.world!.time >= time], ['playing', null, true]);
  });

  test(`a guest whose host ${what} flies on alone, with the computer in the host's ship`, async () => {
    const { guest } = await alone();
    const { x } = guest.world!.ships[1];
    guest.held = { ...guest.held, thrust: true };
    const { recording } = guest, { steps } = recording!;
    play(guest);
    assert.notEqual(guest.world!.ships[1].x, x);
    const flown = Array.from({ length: recording!.steps - steps }, (_, i) => [0, 1].map((ship) => packInput(recording!.at(steps + i, ship))));
    assert.ok(flown.length > 100 && flown.some(([k]) => k) && flown.every(([, k]) => k === 1), 'the computer flies the host\'s ship, and the guest their own');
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
    play(gone.guest);
    end(gone.guest, 9, 9);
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
    assert.deepEqual(online!.gauntlet['pilots'].map((p) => p.world === world && p.ship), world!.ships);
  });

  test(`a guest whose host ${what} reads that again at the end of the run played alone`, async () => {
    const { guest, session } = await hostGone(), { reason } = guest.parted!;
    session.gauntlet.carryOn();
    end(guest, 0, 0);
    assert.equal(guest.parted!.reason, reason);
  });

  test(`a guest whose host ${what} keeps the run they lose alone, and can leave`, async () => {
    const { guest, session } = await wonAlone();
    guest.coop.choose(1, 0);
    end(guest, 0, 0);
    assert.deepEqual([guest.state, !!guest.parted, session.gauntlet.mayCarryOn, guest.coop.bestRuns.map((x) => x.won)], ['over', true, false, [2]]);
    guest.leaveParted();
    assert.deepEqual([guest.state, guest.online], ['menu', null]);
  });
}

test('a guest whose host is gone between two fights, or has only gone quiet, can play on alone too', async () => {
  const r = await run();
  win(r, 9, 9);
  r.guest.coop.choose(1, 0);
  r.settle();
  r.guestLink.drop();
  assert.deepEqual([r.guest.state, !!r.guest.parted], ['between', true]);
  r.guest.online!.gauntlet.carryOn();
  assert.equal(r.guest.state, 'playing', 'both have settled');

  const q = await run(), { guest } = q;
  q.hostLink.loses = () => true;
  for (let i = 0; !guest.online!.gauntlet.mayCarryOn; i++) { assert.ok(i < 600); guest.tick(1 / 60); }
  guest.online!.gauntlet.carryOn();
  q.settle();
  assert.deepEqual([guest.state, guest.online!.gauntlet.alone, q.host.online!.seat!.goneFor], ['playing', true, 'Your partner left the game.']);
});

/** The guest of a run whose host has only gone quiet, for long enough that the guest carried on alone. `before`: what the host does first. */
async function quietHostLeft(before: (host: FakeGame) => void = () => {}) {
  const r = await run(), { guest } = r;
  before(r.host);
  r.settle();
  r.hostLink.loses = () => true;
  for (let i = 0; !guest.online!.gauntlet.mayCarryOn; i++) { assert.ok(i < 3000); guest.tick(1 / 60); }
  guest.online!.gauntlet.carryOn();
  return guest;
}

test('a guest who played on without a host gone quiet reads that the connection was lost', async () => {
  const guest = await quietHostLeft();
  finish(guest, 0, 0);
  guest.tick(1 / 60);
  assert.ok(guest.parted!.reason.startsWith('Lost the connection to '), guest.parted!.reason);
});

test('a guest who plays on alone no longer waits for the host\'s page to answer', async () => {
  const guest = await quietHostLeft();
  assert.equal(guest.netWaiting(), false);
});

test('a guest who plays on alone no longer hears that the host looks elsewhere', async () => {
  const guest = await quietHostLeft((host) => host.hide());
  assert.equal(guest.online!.theirAway, false);
});

test('a host the computer flies for is not robbed of the run by a guest who is back with a newer game, or sends far too much', async () => {
  for (const how of ['newer', 'flood'] as const) {
    const r = await run(), { host } = r;
    win(r, 9, 9);
    r.hostLink.drop();
    host.online!.gauntlet.carryOn();
    r.rejoin(await browser());
    if (how === 'newer') host.online!.receive({ type: 'hello', v: PROTOCOL_VERSION + 1, config: '' } as Received);
    else for (let i = 0; i < 1000 && !host.parted; i++) host.online!.receive({ type: 'name', who: 1, name: `${i}` });
    assert.deepEqual([host.state, host.online!.closed, host.online!.gauntlet.mayCarryOn], ['between', true, true], how);
    host.online!.gauntlet.carryOn();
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
  for (let i = 0; !host.online!.gauntlet.mayCarryOn; i++) { assert.ok(i < 600); host.tick(1 / 60); }
  host.online!.gauntlet.carryOn();
  r.settle();
  assert.deepEqual([host.online!.gauntlet.covered, back.joining], [true, 'TEST']);
});

/** A run, and the host's dialog, which hears from the matchmaking server. */
async function withLobby() {
  const r = await run(), { host } = r, lobby = new OnlineLobby(host);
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
  assert.equal(host.online!.noWayBack, 'Your partner lost the connection, and nobody can join with your room code any more.');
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
  const run = await withLobby(), { r } = run;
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
  finish(host, 0, 0);
  host.tick(1 / 60);
  assert.equal(host.parted!.reason, 'Your partner left the game. Your room code has stopped working too, so host again and send the new one.');
});

test('a guest who is back on the same page still knows that they play by the host\'s tweaks', async () => {
  const r = await run({ 'config/gauntlet.json': { choices: 2 } }), { guest } = r;
  assert.equal(guest.online!.hostTweaks, 1);
  r.hostLink.drop();
  r.rejoin(guest);
  r.settleTo(() => r.host.online!.absence === null, 'the guest has the match');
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
  q.guest.online!.gauntlet.carryOn();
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
  assert.ok(host.awaiting!.reason.startsWith("Your partner's copy of the game is older"), host.awaiting!.reason);
  const lobby = new OnlineLobby(host), link = {} as NetLink;
  Object.assign(lobby, { pending: link, code: 'TEST' });
  lobby.brokerChanged(link, 'back');
  assert.equal(lobby.status, 'Waiting for your partner to join...');
});

test('someone who comes to watch while the computer flies for the guest sees that', async () => {
  const r = await run();
  r.hostLink.drop();
  r.host.online!.gauntlet.carryOn();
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

// ---------------------------------------------------------------- which way to go

const { missions } = shipped.gauntlet;
afterEach(() => { inALine(shipped).gauntlet.missions = missions; });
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
  chooseBoth(r);
  return r;
}
/** The guest picks this way, and then the host that one. */
function pickWays(r: AnyRoom, guest: number, host: number): void {
  r.guest.coop.choose(1, guest);
  r.host.coop.choose(0, host);
  r.settle();
}
const progress = (r: AnyRoom) => r.all((g) => [g.state, g.coop.run!.ways, g.coop.run!.path]);

test('once both have their upgrade, every screen has the choice of a way', async () => {
  const r = await atTheFork();
  assert.deepEqual(progress(r), r.all(() => ['between', [0, 1], [0]]));
  assert.deepEqual(odd(r), [[], [], []]);
});

test('the way that both picked is flown on every screen', async () => {
  const r = await atTheFork();
  pickWays(r, 1, 1);
  assert.deepEqual(progress(r), r.all(() => ['playing', [], [0, 1]]));
  r.run(60);
  inStep(r);
  assert.deepEqual(odd(r), [[], [], []]);
});

test('online a press on a way only highlights it, and the button settles on it', async () => {
  const r = await atTheFork();
  r.guest.coop.lookAt(1);
  r.settle();
  assert.deepEqual([r.guest.coop.choice[1], ...r.all((g) => g.coop.run!.picked[1])], [1, ...r.all(() => null)]);
  r.guest.coop.fly();
  r.settle();
  assert.deepEqual(r.all((g) => g.coop.run!.picked[1]), r.all(() => 1));
});

test('looking at another way online takes back the one that was settled on', async () => {
  const r = await atTheFork();
  r.guest.coop.choose(1, 1);
  r.settle();
  r.guest.coop.lookAt(0);
  r.settle();
  assert.deepEqual([r.guest.coop.choice[1], ...r.all((g) => g.coop.run!.picked[1])], [0, ...r.all(() => null)]);
});

test('two who can\'t agree on a way see the same one flown', async () => {
  const r = await atTheFork();
  pickWays(r, 1, 0);
  same(progress(r), 'way');
  assert.equal(r.host.state, 'playing');
  r.run(60);
  inStep(r);
});

test('someone who comes to watch while the ways are up sees them, and the fight after', async () => {
  const r = await atTheFork();
  r.guest.coop.choose(1, 1);
  r.settle();
  r.watch(await browser());
  r.settle();
  assert.deepEqual(progress(r), r.all(() => ['between', [0, 1], [0]]));
  assert.deepEqual(r.all((g) => g.coop.run!.picked), r.all(() => [null, 1]));
  r.host.coop.choose(0, 1);
  r.settle();
  assert.deepEqual(progress(r), r.all(() => ['playing', [], [0, 1]]));
  assert.deepEqual(odd(r), r.all(() => []));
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
  const r = await atTheFork(), way = r.host.coop.run!.map[1].findIndex((s) => s.kind === 'ace');
  pickWays(r, way, way);
  r.run(30);
  win(r, 9, 9);
  return r;
}

test('after an ace both pick twice, and then the next fight begins', async () => {
  const r = await aceBeaten();
  chooseBoth(r);
  assert.deepEqual(r.all((g) => [g.state, g.coop.run!.picksLeft]), r.all(() => ['between', 1]));
  chooseBoth(r);
  same(runs(r), 'run');
  assert.deepEqual(r.all((g) => g.state), r.all(() => 'playing'));
  r.run(30);
  inStep(r);
});

test('the second pick after an ace starts from the first offer again', async () => {
  const r = await aceBeaten();
  r.host.coop.choose(0, 1);
  r.guest.coop.choose(1, 2);
  r.settle();
  assert.deepEqual(r.all((g) => [g.coop.run!.picksLeft, g.coop.choice]), r.all(() => [1, [0, 0]]));
});

/** The mission after it is under way. */
async function missionFlown(): Promise<Room> {
  const r = await aceBeaten();
  chooseBoth(r);
  chooseBoth(r);
  r.run(30);
  return r;
}
/** ...and has failed, though both ships are still there. */
async function missionFailed(): Promise<Room> {
  const r = await missionFlown(), { world } = r.host;
  for (const [i, s] of world!.ships.entries()) if (i < 2) Object.assign(s, { alive: false, left: true }); // (as when the others have towed the wreck away)
  world!.endTimer = 0.5 * world!.dt;
  r.runUntil(() => r.all((g) => g.state).every((s) => s !== 'playing'), 'the mission is over everywhere');
  return r;
}

test('a failed mission is one on every screen, and the run goes on', async () => {
  const r = await missionFailed();
  assert.deepEqual(r.all((g) => [g.state, g.coop.run!.failed, g.coop.run!.won]), r.all(() => ['between', true, 3]));
  pickWays(r, 0, 0);
  assert.deepEqual(r.all((g) => g.state), r.all(() => 'playing'));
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
  r.watch(await browser());
  r.settle();
}

test('a host whose page reloads between two picks still has the first, and so has everyone', async () => {
  const r = await aceBeaten();
  chooseBoth(r);
  const before = runs(r)[0];
  await hostReloaded(r);
  assert.deepEqual(runs(r), r.all(() => before));
  assert.deepEqual(r.all((g) => [g.state, g.coop.run!.picksLeft]), r.all(() => ['between', 1]));
  chooseBoth(r);
  assert.deepEqual(r.all((g) => g.state), r.all(() => 'playing'));
  r.run(30);
  inStep(r);
});

test('a mission is counted once, also if the host reloads after it', async () => {
  clearReports();
  const r = await missionFailed(), missions = () => counted.filter((c) => /^gauntlet\/coop-.*-failed$/.test(c)).length;
  assert.equal(missions(), 1);
  await hostReloaded(r);
  assert.equal(missions(), 1);
});

test('a run whose host reloaded between two fights is counted once it is over', async () => {
  clearReports();
  const r = await aceBeaten();
  await hostReloaded(r);
  chooseBoth(r);
  chooseBoth(r);
  r.run(30);
  win(r, 0, 0);
  assert.equal(r.host.state, 'over');
  assert.deepEqual(counted.filter((c) => c.startsWith('gauntlet/coop-won')), [`gauntlet/coop-won-${r.host.coop.run!.won}`]);
});

test('a host whose page reloads after a failed mission has it failed still, as has everyone', async () => {
  const r = await missionFailed(), before = runs(r)[0];
  await hostReloaded(r);
  assert.deepEqual(runs(r), r.all(() => before));
  assert.deepEqual(r.all((g) => g.coop.run!.failed), r.all(() => true));
});

test('someone who comes to watch after a failed mission sees the run as it stands, also in the next fight', async () => {
  const r = await missionFailed();
  pickWays(r, 0, 0);
  r.watch(await browser());
  r.settle();
  same(runs(r), 'run');
  assert.deepEqual(r.watchers.map((g) => g.state), ['playing', 'playing']);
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

test('whoever watches hears how a mission ended, even if their page missed that a bigger ship had come', async () => {
  const r = await missionFlown(), [watcher] = r.watchers, seat = watcher.world!.ships.findIndex((s) => s.side === 1);
  watcher.world!.ships[seat].crewMax = 1; // (as if a tiny ship were still there)
  const crew = watcher.world!.ships.map((_, i) => (i === seat ? 5 : 0));
  watcher.online!.receive({ type: 'duel', k: watcher.online!.results.length, crew, energy: crew.map(() => 0) } as never);
  assert.equal(watcher.state, 'over');
});

// ---------------------------------------------------------------- what each of them sees and presses

/** Whether this button shows the bar that fills as it is held. */
const filled = (p: BareGame, id: string): boolean => p.html(`id="${id}"`).includes('linear-gradient');

/** The real game hosts, or has joined. */
async function seated(seat: 'host' | 'guest') {
  const p = await openGame(), other = await browser();
  inALine(p.game.config);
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

const ringed = (game: BareGame['game']) => game.world!.ships.map((s) => !!game.renderer.shipView(s.id)!.highlight?.mesh.visible);
/** Win this fight and begin the next. */
function nextFight(host: OnlineGame, play: (frames: number) => void, pick: () => void) {
  const until = (state: string) => { for (let i = 0; i < 400 && host.state !== state; i++) play(1); assert.equal(host.state, state); };
  finish(host, 9, 9);
  until('between');
  pick();
  until('playing');
  play(12);
}

// (Grouped: drawing the fights takes over a second, and the replay needs the run that was flown.)
for (const seat of ['host', 'guest'] as const) test(`no start ring closes in on the ship that the computer flies for the gone ${seat === 'host' ? 'guest' : 'host'}`, async () => {
  const { p, r } = await seated(seat), { game } = p;
  game.setRendering(true);
  fighting(r);
  (seat === 'host' ? r.hostLink : r.guestLink).drop();
  game.online!.gauntlet.carryOn();
  nextFight(game, (n) => p.tick(n), () => game.coop.choose(game.online!.me, 0));
  assert.deepEqual(ringed(game), seat === 'host' ? [true, false, false, false] : [false, true, false, false]);
  if (seat === 'guest') return;
  // Nor in the replay, with the room open for someone else by then.
  finish(game);
  p.tickUntil(() => game.state === 'over', 400);
  assert.equal(game.online!.gauntlet.wingman, null);
  game.rewatch.watch();
  for (let i = 0; i < 400 && game.overlay !== 'replay'; i++) { p.tick(1); await new Promise((done) => { setImmediate(done); }); }
  p.tick(2);
  assert.ok(game.overlay === 'replay' && game.world!.time < 1);
  assert.deepEqual(ringed(game), [true, false, false, false]);
});

// (Someone who watches hears that the computer flies only after the fight has come. Grouped, as drawing is slow.)
test('a spectator sees no start ring on the computer wingman, and sees it again once the guest is back', async () => {
  const r = await run(), { game } = await openGame(), { host } = r;
  inALine(game.config);
  r.watch(game as unknown as FakeGame);
  r.settle();
  game.setRendering(true);
  r.hostLink.drop();
  host.online!.gauntlet.carryOn();
  nextFight(host, (n) => r.run(n), () => host.coop.choose(0, 0));
  assert.deepEqual([game.state, game.fightNames[1], ringed(game)], ['playing', 'Computer wingman', [true, false, false, false]]);
  (await backAgain(r)).online!.hostTicks!.request = 'resume';
  r.settle();
  nextFight(host, (n) => r.run(n), () => { host.coop.choose(0, 0); r.guest.coop.choose(1, 0); });
  assert.deepEqual([game.state, ringed(game)], ['playing', [true, true, false, false]]);
});

test('the menu online has the gauntlet for two, and no run for one', async () => {
  const { p, r } = await seated('host');
  p.game.setMode('gauntlet');
  r.settle();
  assert.deepEqual(r.all((g) => [g.mode, g.coop.isPicked, g.gauntlet.today]), [['gauntlet', true, false], ['gauntlet', true, false]]);
  p.game.showOptions(true);
  assert.ok(!p.shows('players-switch') && !p.shows('gauntlet'));
  assert.equal(p.all('data-player').length, 2);
  p.press('Quote');
  assert.ok(p.game.coop.isPicked, 'player 2\'s key sends nobody off');
});

for (const [me, seat] of (['host', 'guest'] as const).entries()) {
  const them = 1 - me;
  /** The real game in the `seat`, between the first fight and the second. */
  const choosing = async () => {
    const { p, r } = await seated(seat);
    fighting(r);
    win(r, 9, 9);
    p.tick(70);
    return { p, r };
  };
  /** ...where this player has picked their second offer. */
  const picked = async () => {
    const { p, r } = await choosing();
    p.press('KeyK');
    p.press('KeyF');
    r.settle();
    return { p, r };
  };

  test(`the ${seat}'s screen between two fights marks its own column, the only one whose offers it can press`, async () => {
    const { p } = await choosing();
    assert.match(columns(p)[me], /\(you\)/);
    assert.match(columns(p)[them], /^Ann ?Choosing/);
    assert.ok(offers(p, them).every((o) => o.includes('disabled=""')) && offers(p, me).every((o) => !o.includes('disabled=""')));
    assert.equal(p.text('btn-between-quit'), 'Leave online game (hold Esc)');
  });

  test(`between two fights, the ${seat}'s Leave in the status line has to be held`, async () => {
    const { p } = await choosing();
    assert.equal(p.text('btn-leave'), 'Leave (hold)');
  });

  test(`holding the ${seat}'s Leave below the offers does not fill the status line's`, async () => {
    const { p } = await choosing();
    p.game.holdButton('leave');
    p.tick(10);
    assert.deepEqual(['btn-between-quit', 'btn-leave'].map((id) => filled(p, id)), [true, false]);
  });

  test(`letting go of one Leave does not cut short a hold of the other, on the ${seat}'s screen`, async () => {
    const { p } = await choosing();
    p.game.holdButton('hangUp');
    p.game.releaseButton('leave');
    p.game.holdOn(1.1);
    assert.equal(p.game.online, null);
  });

  test(`the ${seat} picks with either set of keys, and both screens have the pick`, async () => {
    const { p, r } = await choosing();
    p.press('KeyK');
    assert.equal(p.game.coop.choice[me], 1);
    p.press('KeyF');
    r.settle();
    assert.deepEqual(r.all((g) => g.coop.run!.picked[me]), [1, 1]);
    assert.ok(columns(p)[me].includes('Ready'), columns(p)[me]);
    assert.ok(p.text('announcer').includes('picked'), p.text('announcer'));
  });

  test(`the ${seat} sees that the other has picked`, async () => {
    const { p, r } = await choosing();
    (me ? r.host : r.guest).coop.choose(them, 1);
    r.settle();
    assert.ok(columns(p)[them].includes('Ready'), columns(p)[them]);
  });

  test(`the ${seat} can still leave the run after picking`, async () => {
    const { p } = await picked();
    assert.equal(p.text('btn-between-quit'), 'Leave online game (hold Esc)');
  });

  test(`the next fight begins in step for the ${seat} once the other picks too`, async () => {
    const { p, r } = await picked();
    (me ? r.host : r.guest).coop.choose(them, 0);
    r.settle();
    assert.equal(p.game.state, 'playing');
    r.run(30);
    inStep(r);
  });
}

/** The real game hosts a run in its first fight. */
async function hosting() {
  const seat = await seated('host');
  fighting(seat.r);
  return seat;
}
/** ...whose guest was lost, half a second ago. */
async function hostLosesGuest() {
  const seat = await hosting();
  seat.r.hostLink.drop();
  seat.p.tick(30);
  return seat;
}
/** ...and the host carried on. */
async function hostCarriedOn() {
  const seat = await hostLosesGuest(), { p } = seat;
  p.tick(60);
  p.press('Enter');
  p.tick(5);
  return seat;
}

test('the host of a run whose guest is lost in a fight is offered to carry on or to end it', async () => {
  const { p } = await hostLosesGuest();
  assert.equal(p.text('net-wait'), 'Ann lost connection. Waiting for them to come back...Carry on with a computer wingman (Enter)End the run (hold Esc)');
  assert.ok(p.text('announcer').includes('Ann lost connection'), p.text('announcer'));
});

test('Enter has the computer fly on for a lost guest', async () => {
  const { p } = await hostCarriedOn();
  assert.ok(!p.shows('net-wait') && p.game.online!.gauntlet.covered);
});

test('a run flown on with the computer can be paused and resumed', async () => {
  const { p } = await hostCarriedOn();
  p.press('Escape');
  p.tick(5);
  assert.equal(p.game.onlinePaused, true);
  p.press('Escape');
  p.tick(5);
  assert.equal(p.game.onlinePaused, false);
});

/** A run that the host paused, whose guest was then lost. */
async function pausedThenLost() {
  const seat = await hosting(), { p, r } = seat;
  p.press('Escape');
  r.run(20);
  assert.ok(p.shows('pause'));
  r.hostLink.drop();
  p.tick(80);
  return seat;
}

test('a host can carry on from a pause too, and the fight goes on at once', async () => {
  const { p } = await pausedThenLost();
  assert.ok(p.shows('btn-carry-on'));
  p.press('Enter');
  p.tick(5);
  assert.deepEqual([p.game.onlinePaused, p.game.online!.gauntlet.covered], [false, true]);
});

/** The guest left between two fights. */
async function leftBetween() {
  const seat = await hosting(), { p, r } = seat;
  win(r, 9, 9);
  r.guest.leaveOnline();
  r.settle();
  p.tick(70);
  return seat;
}

test('a host whose guest left between two fights is offered to carry on or to end the run', async () => {
  const { p } = await leftBetween();
  assert.ok(p.text('gauntlet-between').includes('Ann left the game.Carry on with a computer wingman (Enter)End the run (hold Esc)'), p.text('gauntlet-between'));
});

/** The guest is lost between two fights, and may still come back. */
async function lostWhileChoosing() {
  const seat = await hosting(), { p, r } = seat;
  win(r, 9, 9);
  r.hostLink.drop();
  p.tick(70);
  return seat;
}
test('a host who chooses while its guest is lost sees that nobody can join any more, until somebody can', async () => {
  const { p, r } = await lostWhileChoosing(), notice = 'nobody can join with your room code any more.';
  p.game.lobby.brokerChanged(r.hostLink as unknown as NetLink, 'gone');
  p.assertSays('gauntlet-between', notice);
  p.game.lobby.brokerChanged(r.hostLink as unknown as NetLink, 'back');
  p.assertNeverSays('gauntlet-between', notice);
});

const where = ({ game }: BareGame) => [game.state, game.overlay];

test('between two fights with the guest there, nothing offers to stop waiting', async () => {
  const { p, r } = await hosting();
  win(r, 9, 9);
  p.tick(70);
  assert.deepEqual([...where(p), p.shows('btn-stop-waiting')], ['between', 'gauntlet', false]);
});

test('between two fights a host whose guest is lost can hold a button to end the run', async () => {
  const { p } = await lostWhileChoosing();
  p.assertSays('gauntlet-between', 'Ann lost connection. Waiting for them to come back...');
  assert.equal(p.text('btn-stop-waiting'), 'End the run (hold Esc)');
});

test('the button to stop waiting, let go of too early, does nothing', async () => {
  const { p } = await lostWhileChoosing(), { game } = p;
  game.holdButton('stopWaiting');
  p.tick(30);
  game.releaseButton('stopWaiting');
  p.tick(90);
  assert.deepEqual(where(p), ['between', 'gauntlet']);
});

test('a tap of Esc does nothing to the wait between two fights', async () => {
  const { p } = await lostWhileChoosing();
  p.press('Escape');
  p.tick(5);
  assert.deepEqual(where(p), ['between', 'gauntlet']);
});

test('Esc held fills the button that stops the wait', async () => {
  const { p } = await lostWhileChoosing();
  p.down('Escape');
  p.tick(30);
  assert.match(p.html('id="btn-stop-waiting"'), / (49|50|51)[.\d]*%/);
});

for (const [how, hold] of [['the button', (p) => p.game.holdButton('stopWaiting')], ['Esc', (p) => p.down('Escape')]] as [string, (p: BareGame) => void][]) {
  test(`between two fights, holding ${how} stops the wait, and keeps the room`, async () => {
    const { p } = await lostWhileChoosing();
    hold(p);
    p.tick(66);
    assert.equal(p.game.online!.waiting, true);
  });
}

test('a computer wingman taken on between two fights is ready, and nothing more is offered', async () => {
  const { p } = await leftBetween();
  p.press('Enter');
  assert.match(columns(p)[1], /^Computer wingman ?Ready/);
  assert.ok(!p.shows('btn-carry-on') && !p.shows('btn-stop-waiting'));
});

/** The real game has joined a run, and lost its host. */
async function guestLosesHost() {
  const { p, r } = await seated('guest'), { game } = p;
  fighting(r);
  game.lobby.join = async (_code, back = null) => { game.lobby.back = back; }; // (no matchmaking here)
  r.guestLink.drop();
  p.tick(70);
  return { p, game };
}
/** ...and then heard that it could not get back. */
async function gaveUpGettingBack() {
  const lost = await guestLosesHost(), { game } = lost;
  game.lobby.back = null;
  game.lobby.setStatus('Could not get back into the fight.', true);
  return lost;
}
/** ...and pressed Enter, to play on alone. */
async function playsAlone() {
  const lost = await gaveUpGettingBack(), { p } = lost;
  p.press('Enter');
  p.tick(5);
  return lost;
}
test('a guest whose host is lost is told that the run waits, and that the game tries to get back', async () => {
  const { p } = await guestLosesHost();
  assert.equal(p.text('stopped'), 'The run waitsLost the connection to Ann. Trying to get back to them...Carry on with a computer wingman (Enter)End the run (Esc)');
  p.assertSays('announcer', 'The run waits. Lost the connection to Ann.');
});

test('a guest who cannot get back into the run is told so', async () => {
  const { p } = await gaveUpGettingBack();
  p.assertSays('stopped', 'Lost the connection to Ann. Could not get back into the fight.');
});

test('Enter has a guest who lost their host play on alone', async () => {
  const { p, game } = await playsAlone();
  assert.ok(!p.shows('stopped'));
  assert.equal(game.state, 'playing');
});

for (const key of ['KeyW', 'KeyI']) {
  test(`a guest playing on alone flies their ship with ${key}`, async () => {
    const { p, game } = await playsAlone();
    p.down(key);
    p.tick(2);
    assert.equal(game.world!.ships[1].thrusting, true);
  });
}

test('a guest who plays on alone no longer tries to get back to the host', async () => {
  const { p, game } = await guestLosesHost();
  assert.ok(game.lobby.back);
  p.press('Enter');
  assert.equal(game.lobby.back, null);
});

test('a guest who plays on alone between two fights is not offered it again', async () => {
  const { p, r } = await seated('guest');
  fighting(r);
  win(r, 9, 9);
  r.guestLink.drop();
  p.tick(70);
  assert.ok(p.shows('btn-carry-on'));
  p.press('Enter');
  assert.deepEqual([p.game.state, p.shows('btn-carry-on')], ['between', false]);
});

/** ...whose player then looks at another window. */
async function looksAway() {
  const lost = await playsAlone();
  lost.p.blur();
  return lost;
}

test('a run played alone pauses when its player looks away, as a run at home does', async () => {
  const { game } = await looksAway();
  assert.equal(game.state, 'paused');
});

test('the pause of a run played alone offers to end the run, and tells of no connection', async () => {
  const { p } = await looksAway();
  p.assertSays('pause', 'End the run');
  assert.ok(!p.shows('net-info'));
});

test('Esc resumes a run played alone', async () => {
  const { p, game } = await looksAway();
  p.press('Escape');
  assert.equal(game.state, 'playing');
});

test('a run played alone to its end says whose connection was lost, offers no rematch, and is left with Esc', async () => {
  const { p, game } = await playsAlone();
  p.strike(0, 1);
  p.tickUntil(() => game.state === 'over', 400);
  assert.ok(p.text('over').includes('Lost the connection to Ann.'), p.text('over'));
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
  assert.equal(r.host.online!.gauntlet.mayCarryOn, false);
  const q = await run();
  assert.deepEqual(q.all((g) => g.online!.gauntlet.mayCarryOn), [false, false]);
  wait(1);
  const said: NetMessage['type'][] = [];
  q.hostLink.loses = (m) => { said.push(m.type); return false; };
  q.host.online!.gauntlet.carryOn();
  assert.deepEqual([q.host.online!.gauntlet.covered, said], [false, []]);
});

test('in an online pause, Enter is for the button it highlights: it never leaves a host who only looks elsewhere', async () => {
  const { p, r, other } = await seated('guest');
  fighting(r);
  (other as FakeGame).hide();
  r.settle();
  p.tick(200);
  assert.equal(p.text('btn-carry-on'), 'Carry on with a computer wingman', 'the button is there, without the key');
  p.press('Enter');
  p.press('KeyS');
  p.tick(5);
  assert.deepEqual([p.game.online!.gauntlet.alone, p.game.onlinePaused], [false, true]);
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
    if (how === 'quiet') { r.hostLink.loses = () => true; p.tickUntil(() => p.game.online!.gauntlet.mayCarryOn, 400); } else r.hostLink.drop();
    p.press('Enter');
    p.tick(2);
    assert.equal(p.game.online!.gauntlet.covered, false, how);
    p.tick(70);
    p.press('Enter');
    p.tick(2);
    assert.equal(p.game.online!.gauntlet.covered, true, how);
  }
});

test('a guest who flies on alone sees no cloaked computers in a pause, and keeps the run when the browser keeps the page', async () => {
  const { p, r } = await seated('guest'), { game } = p;
  fighting(r);
  r.guestLink.drop();
  game.online!.gauntlet.carryOn();
  game.togglePause();
  assert.deepEqual([game.state, [...game.playersShips()]], ['paused', game.world!.ships.slice(0, 2).map((s) => s.id)]);
  game.pageClosing(true);
  assert.deepEqual([game.state, !!game.coop.run, game.online!.gauntlet.alone], ['paused', true, true]);
});

test('whoever carries on alone gets the countdown that the host had set, and so do those who watch', async () => {
  const start = async () => { const r = inPicker(await room({ host: inLine({ 'config/campaign.json': { countdown: 2 } }) })); r.ready(); r.run(180); return r; };
  const r = await start();
  r.watch(await browser());
  r.settle();
  r.run(30);
  r.guestLink.drop();
  r.run(30);
  const { time } = r.host.world!;
  assert.ok(time > 0);
  r.host.online!.gauntlet.carryOn();
  r.run(80);
  assert.deepEqual([r.host, r.watchers[0]].map((g) => [g.countdown, g.world!.time]), [['1', time], ['1', time]]);
  r.run(70);
  assert.ok(r.host.world!.time > time && r.watchers[0].world!.time > time);

  const q = await start(), { guest } = q;
  q.hostLink.drop();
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
  const r = await firstWon(), late = await browser();
  r.watch(late);
  r.settle();
  chooseBoth(r);
  r.runUntil(() => late.state === 'playing', 'they see the second fight');
  assert.deepEqual(matchesTold(late), ['match-went-on']);
});

test('a guest who is back between two fights tells the usage service that the run goes on', async () => {
  const r = await firstWon();
  r.hostLink.drop();
  assert.deepEqual(matchesTold(await backAgain(r)), ['match-went-on']);
});
