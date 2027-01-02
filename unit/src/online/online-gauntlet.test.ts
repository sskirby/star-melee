// The gauntlet for two played together online (src/online/online-gauntlet.ts): a run that both play through, and who watches it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../telemetry/fakes/reports.ts'; // (first: see there)
import { browser, room, Room } from './room.ts';
import { addWatcher, bothTakeFirst } from './online-room.ts';
import { withCoopRun, type CoopRecord } from '../../../src/gauntlet/coop.ts';
import type { NetLink } from '../../../src/online/net.ts';
import { OnlineLobby } from '../../../src/online/online-lobby.ts';
import { PROTOCOL_VERSION } from '../../../src/online/protocol.ts';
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
  anyPressed,
  bothPicked,
  firstWon,
  odd,
  tell,
  watchedRun,
} from './online-gauntlet.set-up.ts';
import { PLAYER_1, PLAYER_2, playerNumber } from '../../../src/config/players.ts';

const enemies = (g: OnlineGame) => g.world!.ships.slice(2).map((s) => [s.x, s.y, s.angle]);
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
  assert.ok(r.host.online!.fight.hostTicks!.inputs.slice(2).some(anyPressed));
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
    r.all((g) => [0, 1].map((i) => g.coop.run!.offers(playerNumber(i)))),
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
  r.host.coop.choose(PLAYER_1, 1);
  r.host.coop.choose(PLAYER_2, 1); // not the host's to pick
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
    { seed } = r.host.online!.match!.start;
  r.ready();
  r.run(30);
  inStep(r);
  assert.deepEqual(
    [r.host.coop.run!.won, r.guest.online!.gauntlet.taken, r.host.online!.match!.start.seed],
    [0, [], seed],
    '(the tests draw one seed)',
  );
});

test('a guest who takes their pick back just as the host starts the next fight is too late, on both screens', async () => {
  const r = await run();
  win(r, 9, 9);
  r.guest.coop.choose(PLAYER_2, 0);
  r.settle();
  r.guest.coop.choose(PLAYER_2, 0); // taken back, on its way
  r.host.coop.choose(PLAYER_1, 0);
  r.settle();
  assert.deepEqual([r.host.state, r.guest.state], ['playing', 'playing']);
  r.run(60);
  inStep(r);
  assert.deepEqual(odd(r), [[], []]);
  win(r, 9, 9);
  // In time, it counts.
  r.guest.coop.choose(PLAYER_2, 0);
  r.guest.coop.choose(PLAYER_2, 0);
  r.guest.coop.choose(PLAYER_2, 2);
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
    r.all((g) => g.coop.run!.offers(PLAYER_1).length),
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
  r.guest.coop.choose(PLAYER_2, 1);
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
  r.watchers[1].coop.choose(PLAYER_1, 0);
  assert.equal(r.watchers[1].coop.run!.picked[0], null, 'they pick nothing');
  r.host.coop.choose(PLAYER_1, 0);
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
  const was = r.guest.online!.fight.hostTicks;
  finish(r.host, 9, 9);
  r.play(2, 60, lag);
  assert.deepEqual([r.host.state, r.guest.state], ['between', 'between']);
  for (const [i, g] of [r.host, r.guest].entries()) g.coop.choose(playerNumber(i), 0);
  r.play(0.5, 60, lag);
  assert.notEqual(r.guest.online!.fight.hostTicks, was);
}
/** Plays on, and returns the longest input delay that the guest had meanwhile, in ticks. */
function longestDelay(r: Room, seconds: number, lag: number): number {
  let longest = 0;
  r.play(seconds, 60, lag, () => {
    longest = Math.max(longest, r.guest.online!.fight.hostTicks!.delayTicks);
  });
  return longest;
}

test('the next fight of a run starts with the input delay the last one needed', async () => {
  const r = await run(),
    lag = 0.05;
  r.play(16, 60, lag);
  const settled = r.guest.online!.fight.hostTicks!.delayTicks;
  for (let fight = 1; fight < 3; fight++) {
    onToNextFight(r, lag);
    const longest = longestDelay(r, 2, lag);
    assert.ok(longest <= settled + 4, `${settled} ticks, then up to ${longest}`);
  }
});

test("a guest who is back on the same page still knows that they play by the host's tweaks", async () => {
  const r = await run({ 'config/gauntlet.json': { choices: 2 } }),
    { guest } = r;
  assert.deepEqual([guest.ruleset.from, guest.fightTweaked], ['host', 'yes']);
  r.hostLink.drop();
  r.rejoin(guest);
  r.settleTo(() => r.host.online!.lostGuest === null, 'the guest has the match');
  assert.deepEqual([guest.state, guest.ruleset.from, guest.fightTweaked], ['playing', 'host', 'yes']);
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

/** Between two fights, with the host's tab and a spectator's out of sight, the guest has picked. */
async function pickedUnseen() {
  const r = await run(),
    { host } = r,
    fan = await addWatcher(r);
  win(r, 9, 9);
  host.hidden = fan.hidden = true;
  r.guest.coop.choose(PLAYER_2, 0);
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
  r.guest.coop.choose(PLAYER_2, 0);
  r.settle();
  assert.deepEqual(host.notices, []);
});

/** The partner has left the gauntlet's picker, and a new one joins the host, whose tab is out of sight. */
async function newPartner() {
  const r = inPicker(await room()),
    { host } = r;
  r.guest.goingOnline.leave();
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

/** The guest picked between two fights, and then opened the settings. */
async function pickedThenSettings(): Promise<Room> {
  const r = await run();
  win(r, 9, 9);
  r.guest.coop.choose(PLAYER_2, 1);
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
