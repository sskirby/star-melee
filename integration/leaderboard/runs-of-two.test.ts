// The shared lists of runs of two in the real game: their menu, today's run for two, and what is sent, renamed and deleted, at one keyboard and online.
// (That a run comes to the same when it is played again: coop-replay.test.ts. The service: unit/services/leaderboard/cloudflare/worker.two-players.test.ts.)
import { clearReports, counted } from '../../unit/src/telemetry/fakes/reports.ts'; // (first: see there)
import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { openGame, words, type BareGame } from '../support/bare-game.ts';
import { flyCoopRun, flyOnlineRun, openForTwo, openOnline } from '../support/coop-player.ts';
import { htmlOf } from '../support/react.ts';
import { browser, meet } from '../../unit/src/online/room.ts';
import { inALine } from '../../unit/support/helpers.ts';
import type { SentMatch } from '../../src/match/match-usage.ts';
import type { DayRun } from '../../src/leaderboard/day.ts';
import { playRun } from '../../src/leaderboard/gauntlet-replay.ts';
import type { OnlineSession } from '../../src/online/online.ts';
import { checkStart } from '../../src/online/received-checks.ts';
import { hashOf, MARK_LENGTH, type SentRun, type ShownRun } from '../../src/leaderboard/sent-run.ts';
import { PLAYER_1, PLAYER_2 } from '../../src/config/players.ts';

const { RunList } = await import('../../src/gauntlet/ui/run-lists.tsx'); // (which only bare-game.ts makes Node able to read)

const DAY = 20811;
/** What everyone flies today, alone and in twos. */
const ALONE: DayRun = {
  day: DAY,
  seed: 7,
  ship: 'nova_ascendant',
  opponents: [
    'iron_swarm',
    'chrome_raider',
    'grid_racer',
    'mire_leech',
    'kharr_raptor',
    'variable_kestrel',
    'concord_explorer',
    'red_marlin',
  ],
};
/** Whom each of the two flies against today, in turn. */
const FACED = [
  'iron_swarm',
  'chrome_raider',
  'grid_racer',
  'mire_leech',
  'kharr_raptor',
  'variable_kestrel',
  'talon_interceptor',
  'red_marlin',
];
const IN_TWOS = {
  day: DAY,
  seed: 1,
  ship: 'nova_ascendant',
  partner: 'concord_explorer',
  opponents: FACED.flatMap((id) => [id, id]),
} satisfies DayRun;
const SHOWN: ShownRun = {
  id: 3,
  name: 'Ann & Ben',
  ship: 'talon_interceptor',
  partner: { ship: 'red_marlin', upgrades: [], repairs: 1 },
  points: 300,
  won: 2,
  of: 8,
  upgrades: ['gyros'],
  repairs: 1,
  at: 5,
  balance: 3,
};
const SOLO: ShownRun = { ...SHOWN, id: 4, name: 'Zed', partner: undefined };

type Sent = SentRun & { name: string; beside?: string; secret: string };
let sent: Sent[], renames: { name: string; beside?: string }[], listed: ShownRun[];
const { fetch } = globalThis;
beforeEach(() => {
  clearReports();
  [sent, renames] = [[], []];
  listed = [SHOWN];
  globalThis.fetch = async (at, init) => {
    const url = new URL(String(at)),
      two = url.searchParams.get('players') === '2',
      body = init?.body && JSON.parse(String(init.body));
    if (url.origin === location.origin) return new Response(''); // (the game's own page, for a newer release)
    if (url.pathname.endsWith('/rename')) {
      renames.push(body);
      return new Response('{"renamed":true}');
    }
    if (body) {
      sent.push(body);
      return new Response('{"taken":true,"deletable":true}');
    }
    const runs = two ? listed : [SOLO];
    return Response.json(
      url.pathname.endsWith('/daily') ? { today: DAY, left: 3_600_000, run: two ? IN_TWOS : ALONE, runs } : { runs },
    );
  };
});
afterEach(() => {
  globalThis.fetch = fetch;
});

// ---------------------------------------------------------------- situations

/** Until nothing is being loaded or sent. */
async function settled({ game: { gauntlet, coop } }: Pick<BareGame, 'game'>): Promise<void> {
  for (let quiet = 0; quiet < 5; quiet++) {
    await sleep(0);
    const { leaderboard } = gauntlet;
    if (leaderboard.loading || leaderboard.sending === 'sending' || coop.daily.loading || coop.listThen === 'loading')
      quiet = 0;
  }
}
/** Two players on the gauntlet's menu. */
async function menuForTwo(): Promise<BareGame> {
  const p = await openGame();
  p.game.setMode('gauntlet');
  p.game.coop.setTogether(true);
  return p;
}
/** Today's run is picked for the two, and has come. */
async function pickToday(p: BareGame): Promise<void> {
  p.game.coop.setToday(true);
  void p.game.coop.daily.loadToday(); // (the screen's own effect: they don't run here)
  await settled(p);
}
/** ...with today's run picked. */
async function todayForTwo(): Promise<BareGame> {
  const p = await menuForTwo();
  await pickToday(p);
  return p;
}
/** ...with the shared list of their own ships up. */
async function sharedList(): Promise<BareGame> {
  const p = await menuForTwo();
  p.game.gauntlet.openBoard();
  void p.game.gauntlet.leaderboard.open(true); // (as above)
  await settled(p);
  return p;
}
/** This browser's game, and another one whose player is Ann. */
async function twoBrowsers() {
  const p = await openGame(),
    other = await browser();
  inALine(p.game.config);
  other.myName = 'Ann';
  return { p, other };
}
function toGauntlet(r: Awaited<ReturnType<typeof meet>>): void {
  r.host.setMode('gauntlet');
  r.settle();
}
/** The gauntlet's menu online, the real game hosting Ann. */
async function onlineAsHost() {
  const { p, other } = await twoBrowsers(),
    r = await meet(p.game, other);
  toGauntlet(r);
  return { p, r, other };
}
/** The gauntlet's menu online, the real game as the guest of Ann. */
async function onlineAsGuest() {
  const { p, other } = await twoBrowsers(),
    r = await meet(other, p.game);
  toGauntlet(r);
  return { p, r, other };
}
const picked = (p: BareGame, name: string): boolean =>
  p.all('aria-pressed="true"').some((button) => words(button) === name);

// ---------------------------------------------------------------- the menu

test('the menu for two has both lists of ships, and a button for the leaderboard', async () => {
  const p = await menuForTwo();
  assert.equal(p.all('data-player').length, 2);
  p.assertSays('players', 'Player 1', 'Player 2');
  p.assertSays('btn-board', 'Leaderboard');
});

test("the two's best runs of this browser are beside everyone's", async () => {
  const p = (await menuForTwo()).board();
  p.assertSays('own-runs', 'Your best runs', 'None yet. Win a fight to get on the list.');
  p.assertSays('all-runs', "Everyone's", 'Season');
});

test('the leaderboard of two has both ships of each run, and no run of one', async () => {
  const p = await sharedList();
  p.board().assertSays('leaderboard', 'Season', 'Ann & Ben', 'Talon Interceptor & Red Marlin', '300');
  p.board().assertNeverSays('leaderboard', 'Zed');
});

const timesIn = (line: string, words: string) => line.split(words).length - 1;

test("an upgrade of another pair's that this copy of the game hasn't got is called the same for both players", async () => {
  const p = await menuForTwo(),
    runs = [{ ...SHOWN, upgrades: ['x'], partner: { ...SHOWN.partner!, upgrades: ['x'] } }],
    line = words(
      htmlOf(RunList<ShownRun>, { g: p.game, className: '', runs, first: SHOWN.id, marked: () => false } as never),
    );
  assert.equal(timesIn(line, "An upgrade you don't have"), 2, line);
});

test('the leaderboard of one has no run of two', async () => {
  const p = await sharedList();
  p.game.coop.setTogether(false);
  void p.game.gauntlet.leaderboard.open(false);
  await settled(p);
  p.board().assertSays('leaderboard', 'Zed');
  p.board().assertNeverSays('leaderboard', 'Ann & Ben');
});

// The four lists: who is on them, by the switches over them. `otherSeat`: the second seat of whoever has the other kind of run on the menu.
const LISTS = [
  {
    two: false,
    otherSeat: 'player',
    today: false,
    shown: ['One player', 'Custom run'],
    has: 'Zed',
    hasNot: 'Ann & Ben',
  },
  {
    two: true,
    otherSeat: 'empty',
    today: false,
    shown: ['Two players', 'Custom run'],
    has: 'Ann & Ben',
    hasNot: 'Zed',
  },
  {
    two: false,
    otherSeat: 'player',
    today: true,
    shown: ['One player', "Today's run"],
    has: 'Zed',
    hasNot: 'Ann & Ben',
  },
  {
    two: true,
    otherSeat: 'empty',
    today: true,
    shown: ['Two players', "Today's run"],
    has: 'Ann & Ben',
    hasNot: 'Zed',
  },
];
/** The list of everyone's runs has come. (As the screen's own effects would have it, which don't run here.) */
async function listLoaded(p: BareGame): Promise<void> {
  const { board, boardMode, leaderboard } = p.game.gauntlet;
  void (board.today ? boardMode.daily.loadToday() : leaderboard.open(board.two));
  await settled(p);
}
const allPicked = (p: BareGame, buttons: string[]): boolean => buttons.every((button) => picked(p, button));
/** The menu has one thing picked, and the leaderboard's switches were set to another. */
async function switchedTo(two: boolean, today: boolean): Promise<BareGame> {
  const p = await menuForTwo(),
    { gauntlet, coop } = p.game;
  coop.setTogether(!two);
  p.game.runMode.setToday(!today);
  gauntlet.openBoard();
  gauntlet.showBoard({ two });
  gauntlet.showBoard({ today });
  await listLoaded(p);
  return p;
}
for (const { two, otherSeat, today, shown, has, hasNot } of LISTS) {
  const name = shown.join(', ').toLowerCase();
  test(`the leaderboard opens on the list of what is picked on the menu: ${name}`, async () => {
    const p = await menuForTwo();
    p.game.coop.setTogether(two);
    p.game.runMode.setToday(today);
    p.game.gauntlet.openBoard();
    assert.ok(allPicked(p, shown));
    await listLoaded(p);
    p.assertSays('all-runs', has);
    p.assertNeverSays('all-runs', hasNot);
  });

  test(`its switches lead to the list of ${name}`, async () => {
    const p = await switchedTo(two, today);
    p.assertSays('all-runs', has);
    p.assertSays('announcer', `Leaderboard: ${name}.`);
  });

  test(`its switches to ${name} change nothing on the menu`, async () => {
    const { gauntlet, coop } = (await switchedTo(two, today)).game;
    assert.deepEqual([coop.secondSeat, gauntlet.todayPicked], [otherSeat, !today]);
  });
}

// This browser's own runs, one on each of the four lists, known by their points.
const OWN = [
  { two: false, today: false, points: '111' },
  { two: true, today: false, points: '222' },
  { two: false, today: true, points: '333' },
  { two: true, today: true, points: '444' },
];
const ownRun = (points: number) => ({ ...SHOWN, at: points, points, partner: undefined }) as never;
/** Two players on the menu, whose browser has one run of its own on each of the four lists. */
async function withOwnRunOnEachList(): Promise<BareGame> {
  const p = await menuForTwo(),
    { gauntlet, coop } = p.game;
  gauntlet.bestRuns = [ownRun(111)];
  coop.bestRuns = [ownRun(222)];
  gauntlet.dayRuns = [{ day: DAY, runs: [ownRun(333)] }];
  coop.dayRuns = [{ day: DAY, runs: [ownRun(444)] }];
  return p;
}
const ownPointsShown = (p: BareGame): string[] =>
  OWN.map((o) => o.points).filter((n) => p.text('own-runs').includes(n));

for (const { two, today, points } of OWN) {
  test(`"Your best runs" goes with the switches: ${two ? 'two players' : 'one player'}, ${today ? "today's run" : 'custom run'}`, async () => {
    const p = await withOwnRunOnEachList();
    p.game.gauntlet.openBoard();
    p.game.gauntlet.showBoard({ two, today });
    await listLoaded(p);
    assert.deepEqual(ownPointsShown(p), [points]);
  });
}

test("a leaderboard open on today's run moves on when the day ends, also over the menu of a custom run", async (t) => {
  const p = await menuForTwo(),
    { gauntlet, coop } = p.game;
  gauntlet.openBoard();
  gauntlet.showBoard({ today: true });
  await listLoaded(p);
  const ended = coop.daily.ends + 1;
  t.mock.method(Date, 'now', () => ended);
  p.tick(5);
  assert.ok(coop.daily.loading);
});

test('the leaderboard has a button to try again if the day cannot be reached', async () => {
  const p = await menuForTwo();
  globalThis.fetch = async () => Promise.reject(new Error('offline'));
  p.game.gauntlet.openBoard();
  p.game.gauntlet.showBoard({ today: true });
  await listLoaded(p);
  p.assertSays('all-runs', "Today's run can't be reached right now.", 'Try again');
});

test("the box of today's map says why it has none", async () => {
  globalThis.fetch = async () => Promise.reject(new Error('offline'));
  const p = await todayForTwo();
  p.assertSays('todays-map', "Today's map", "Today's run can't be reached right now.");
});

test("player 2 can leave their seat beside today's run", async () => {
  const p = await todayForTwo();
  assert.ok(p.shows('btn-remove-player'));
});

test('the leaderboard goes as the other player picks another mode', async () => {
  const { p, r } = await onlineAsGuest();
  p.game.gauntlet.openBoard();
  r.host.setMode('duel');
  r.settle();
  assert.ok(!p.shows('leaderboard'));
});

test('the leaderboard goes as the host leaves, if the menu is back at another mode', async () => {
  const { p, r } = await onlineAsGuest();
  p.game.gauntlet.openBoard();
  r.host.goingOnline.leave();
  r.settle();
  assert.equal(p.game.mode, 'duel');
  assert.ok(!p.shows('leaderboard'));
});

test('from the settings there is no way back to the leaderboard in another mode', async () => {
  const { p, r } = await onlineAsGuest();
  p.game.gauntlet.openBoard();
  p.game.gauntlet.leaderboard.leftAt = SHOWN.id;
  p.game.openSidePage('settings');
  r.host.setMode('duel');
  r.settle();
  p.press('Escape');
  assert.ok(!p.shows('settings'));
  assert.ok(!p.shows('leaderboard'));
});

test('the button that closes the leaderboard names its key', async () => {
  const p = await sharedList();
  assert.equal(p.text('btn-panel-done'), 'Done (Esc)');
});

test('Escape closes the leaderboard', async () => {
  const p = await sharedList();
  p.press('Escape');
  assert.ok(!p.shows('leaderboard'));
  assert.ok(p.shows('btn-board'));
});

test('under the open leaderboard no key picks a ship', async () => {
  const p = await sharedList(),
    before = p.game.picks[1].ship;
  p.press(p.game.config.controls.players[1].down!);
  assert.equal(p.game.picks[1].ship, before);
});

test('from the settings, opened for another name, the way back is to the leaderboard', async () => {
  const p = await sharedList();
  p.game.gauntlet.leaderboard.leftAt = SHOWN.id;
  p.game.openSidePage('settings');
  p.press('Escape');
  assert.ok(p.shows('leaderboard'));
});

for (const [name, there, back] of [
  ['the keys', (p: BareGame) => p.game.openSidePage('keys'), (p: BareGame) => p.game.openSidePage('settings')],
  ['the tweaks editor', (p: BareGame) => p.game.openEditor(), (p: BareGame) => p.game.closeEditor()],
] as const)
  test(`the way back is the same after a look at ${name}`, async () => {
    const p = await sharedList();
    p.game.gauntlet.leaderboard.leftAt = SHOWN.id;
    p.game.openSidePage('settings');
    there(p);
    back(p);
    assert.ok(p.shows('settings'), 'first to the settings');
    p.press('Escape');
    assert.ok(p.shows('leaderboard'));
  });

test('from settings opened by themselves the way back is to the menu', async () => {
  const p = await sharedList();
  p.game.openSidePage(null);
  p.game.gauntlet.leaderboard.leftAt = SHOWN.id; // (a list that had no such run left it)
  p.game.openSidePage('settings');
  p.press('Escape');
  assert.ok(!p.shows('leaderboard'));
});

// ---------------------------------------------------------------- today's run

test("today's run for two shows who flies which ship, and pairs on its map", async () => {
  const p = await todayForTwo();
  p.assertSays(
    'players',
    'Your ships',
    'Nova Ascendant',
    'Player 1',
    'Concord Explorer',
    'Player 2',
    "Today's map",
    'Iron Swarm and Iron Swarm',
  );
});

test('the leaderboard of today for two has the time to the next run', async () => {
  const p = await todayForTwo();
  p.board().assertSays('leaderboard', 'Your best runs', 'Today, ', 'Ann & Ben', 'Next run in');
});

test("today's run for two has the day's ships, opponents and seed, whatever was picked", async () => {
  const p = await todayForTwo(),
    { game } = p;
  game.choose(PLAYER_1, 'red_marlin');
  game.startMatch();
  const { runs } = game.coop.run!;
  assert.deepEqual(
    runs.map((r) => r.base.id),
    [IN_TWOS.ship, IN_TWOS.partner],
  );
  assert.deepEqual(
    runs.map((r) => r.opponents.map((s) => s.id)),
    [FACED, FACED],
  );
  assert.equal(runs[0].seed, IN_TWOS.seed);
});

test("today's run for two is counted", async () => {
  const p = await todayForTwo();
  p.game.startMatch();
  assert.ok(counted.includes('gauntlet/coop-daily'));
});

/** Today's run, with a computer as wingman who flies it on Hard. */
async function todayWithWingman(): Promise<BareGame> {
  const p = await menuForTwo();
  p.game.coop.addWingman();
  p.game.setSkill(PLAYER_2, 'hard');
  await pickToday(p);
  return p;
}

test("a computer wingman flies today's run as well as was picked", async () => {
  const { game } = await todayWithWingman();
  game.startMatch();
  const [, wingman] = game.flyers.controllers;
  assert.ok('ai' in wingman);
  assert.equal(wingman.ai.skill, 'hard');
});

test("today's run with a wingman is counted apart from that of two people", async () => {
  const p = await todayWithWingman();
  p.game.startMatch();
  assert.deepEqual(
    counted.filter((name) => name.endsWith('-daily')),
    ['gauntlet/wingman-daily'],
  );
});

test("a screen reader hears that a computer flies the second ship of today's run", async () => {
  const p = await todayWithWingman();
  p.assertSays('announcer', 'player 1 flies the', 'a computer wingman (Hard) flies the');
});

/** This player's tweaks give a run this many fights. */
function tweakFights({ game }: BareGame, count: number): void {
  const { fights } = game.config.gauntlet;
  while (fights.length < count) fights.push(fights[0]);
  fights.length = count;
}
for (const [fights, shown] of [
  [6, 6],
  [10, 8],
]) {
  test(`with ${fights} fights in this player's tweaks, ${shown} of today's run for two are flown`, async () => {
    const p = await menuForTwo();
    tweakFights(p, fights);
    await pickToday(p);
    const { ahead } = p.game.coop.todays!;
    assert.deepEqual([ahead.length, ahead.map.length], [shown, shown]);
  });
}

/** Player 1 pressed their special key. */
async function pressedSpecial() {
  const p = await menuForTwo(),
    { secondary } = p.game.config.controls.players[0];
  p.press(secondary);
  return { p, secondary };
}

test("player 1's special key switches to today's run", async () => {
  const { p } = await pressedSpecial();
  assert.equal(p.game.coop.today, true);
});

test("player 1's special key switches back from today's run", async () => {
  const { p, secondary } = await pressedSpecial();
  p.press(secondary);
  assert.equal(p.game.coop.today, false);
});

test("without today's run for two, Enter starts nothing and the menu says why", async () => {
  globalThis.fetch = () => Promise.reject(new Error('offline'));
  const p = await todayForTwo();
  p.press('Enter');
  assert.equal(p.game.state, 'menu');
  p.assertSays('players', "Today's run can't be reached right now.");
});

test("an older service's run of one is not taken for that of two", async () => {
  const answer = globalThis.fetch;
  globalThis.fetch = (at, init) => answer(String(at).replace('players=2', ''), init);
  const p = await todayForTwo();
  assert.equal(p.game.coop.todays, null);
});

test('a daily run of two is sent with its day, and comes to the same when it is played again', async () => {
  // (one story: a run takes seconds to fly)
  const p = await openForTwo(1),
    { game } = p;
  await pickToday(p);
  game.setMyName('Sean');
  flyCoopRun(p);
  const run = game.coop.toSend!;
  assert.deepEqual([run.day, run.ship, run.partner!.ship], [DAY, IN_TWOS.ship, IN_TWOS.partner]);
  assert.equal(playRun(game.config, { ...run, of: IN_TWOS }).points, run.points);
  assert.throws(() => playRun(game.config, { ...run, of: { ...IN_TWOS, partner: 'red_marlin' } }), /that day/);
  await settled(p);
  assert.deepEqual([sent.length, sent[0].day, sent[0].name], [1, DAY, 'Sean']);
  p.assertSays('over', 'Your best run of the day!', ' today.', 'Try again', 'To the menu');
  assert.deepEqual(
    [game.coop.bestRuns.length, game.coop.bestOf(DAY).length, game.gauntlet.bestOf(DAY).length],
    [0, 1, 0],
  );
});

// ---------------------------------------------------------------- what is sent

test('a finished run of two sends itself, and its place is told', async () => {
  // (one story, as above)
  const p = await openForTwo(1);
  p.game.setMyName('Sean');
  flyCoopRun(p);
  await settled(p);
  assert.deepEqual([sent.length, sent[0].name], [1, 'Sean']);
  assert.ok(!sent[0].beside);
  p.assertSays('over', 'That would be ', ' this season.', 'This run · Nova Ascendant & Concord Explorer');
});

/** Sean and Ben have flown a run at one keyboard, which was sent by itself. */
async function flownBySeanAndBen(): Promise<BareGame> {
  const p = await openForTwo(1);
  p.game.setMyName('Sean');
  p.game.coop.setPartnerName('Ben');
  flyCoopRun(p);
  await settled(p);
  return p;
}
/** Ben has flown one with a player 1 who has no name, so that it is kept. */
async function keptWithBen(): Promise<BareGame> {
  const p = await openForTwo(1);
  p.game.coop.setPartnerName('Ben');
  flyCoopRun(p);
  await settled(p);
  return p;
}

test('a run at one keyboard goes under both names that were typed on the menu', async () => {
  await flownBySeanAndBen();
  assert.deepEqual(names(), [['Sean', 'Ben']]);
});

test("a run keeps player 2's name from when it began", async () => {
  const p = await openForTwo(1),
    { coop } = p.game;
  p.game.setMyName('Sean');
  coop.setPartnerName('Ben');
  const { save } = coop;
  coop.save = (run) => {
    coop.setPartnerName('Zed'); // (while it is still on)
    save.call(coop, run);
  };
  flyCoopRun(p);
  await settled(p);
  assert.deepEqual(names(), [['Sean', 'Ben']]);
});

test('a run with a computer wingman after one with player 2 is called by the name of player 1 alone', async () => {
  const p = await flownBySeanAndBen();
  p.game.showMenu();
  p.game.coop.addWingman();
  p.game.startMatch({ seed: 1 });
  assert.equal(p.game.coop.listedName, 'Sean');
});

test("a run kept for player 1's name has player 2's once it goes", async () => {
  const p = await keptWithBen();
  p.game.setMyName('Sean');
  p.game.coop.send();
  await settled(p);
  assert.deepEqual(names(), [['Sean', 'Ben']]);
});

test("a run kept for player 1's name has player 2's after a reload too", async (t) => {
  const { page } = await keptWithBen(),
    p = await openGame({ saved: page.localStorage.all() });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  p.game.setMyName('Sean');
  p.game.gauntlet.nameGiven();
  t.mock.timers.tick(3_000);
  t.mock.timers.reset();
  await settled(p);
  assert.deepEqual(names(), [['Sean', 'Ben']]);
});

test("a run that is only kept doesn't count as sent", async () => {
  const p = await keptWithBen();
  assert.equal(p.game.gauntlet.leaderboard.sent.wanted.length, 0);
});

test("a kept run has player 2's name after another tab deleted the runs", async () => {
  const p = await keptWithBen(),
    { sent: secrets, unnamed } = p.game.gauntlet.leaderboard;
  secrets.write([]);
  unnamed.write([]);
  p.game.setMyName('Sean');
  p.game.coop.send();
  await settled(p);
  assert.deepEqual(names(), [['Sean', 'Ben']]);
});

test("the name of player 2 at this keyboard isn't on a run online", async () => {
  const { game, fly } = await aboutToFly('Ann');
  game.coop.partnerName = 'Zed';
  await fly();
  assert.deepEqual(names(), [['Ann', 'Ben']]);
});

test("player 2's name is remembered", async () => {
  const p = await openForTwo(1);
  p.game.coop.setPartnerName('Ben');
  assert.equal(localStorage.getItem('starMelee.partnerName'), 'Ben');
  const again = await openGame({ saved: { 'starMelee.partnerName': 'Ben' } });
  assert.equal(again.game.coop.partnerName, 'Ben');
});

const NAME_REFUSED = "This name can't go on the leaderboard";
/** What the menu says in the column, or today's card, of each player. */
const saysOf = (p: BareGame): [string, string] => {
  const [one, two] = p.text('players').split('Player 2');
  return [one, two];
};

test('names that the leaderboard takes are not said to be refused', async () => {
  const p = await menuForTwo();
  p.game.setMyName('Sean');
  p.game.coop.setPartnerName('Ben');
  p.assertNeverSays('players', NAME_REFUSED);
});

for (const [menu, open] of [
  ['a custom run', menuForTwo],
  ["today's run", todayForTwo],
] as const) {
  test(`on the menu of ${menu}, a name of player 1's that the leaderboard would refuse is said to be one`, async () => {
    const p = await open();
    p.game.setMyName('fuck');
    assert.deepEqual(
      saysOf(p).map((said) => said.includes(NAME_REFUSED)),
      [true, false],
    );
  });

  test(`on the menu of ${menu}, a name of player 2's that the leaderboard would refuse is said to be one`, async () => {
    const p = await open();
    p.game.coop.setPartnerName('fuck');
    assert.deepEqual(
      saysOf(p).map((said) => said.includes(NAME_REFUSED)),
      [false, true],
    );
  });

  test(`on the menu of ${menu}, each player has one box, with their own name`, async () => {
    const p = await open();
    p.game.setMyName('Sean');
    p.game.coop.setPartnerName('Ben');
    assert.deepEqual(
      [0, 1].map((i) => p.all(`id="seat-name-${i}"`).map((box) => /value="(.*?)"/.exec(box)?.[1])),
      [['Sean'], ['Ben']],
    );
  });
}

test('a refused name is said to be one by touch too', async () => {
  const p = await menuForTwo();
  p.game.touchUi = true;
  p.game.coop.setPartnerName('fuck');
  p.assertSays('players', 'Player 2', NAME_REFUSED);
});

test("on today's run only player 2's seat can be emptied", async () => {
  const p = await todayForTwo();
  assert.equal(p.all('id="btn-remove-player"').length, 1);
});

test('online the menu has no box for the name of player 2', async () => {
  const { p } = await onlineAsHost();
  assert.equal(p.shows('seat-name-1'), false);
});

test('without a name, a run of two goes once one is given', async () => {
  // (one story, as above)
  const p = await openForTwo(1);
  flyCoopRun(p);
  await settled(p);
  assert.equal(sent.length, 0);
  assert.ok(p.shows('btn-send-run'));
  p.game.setMyName('Sean');
  p.game.coop.send();
  await settled(p);
  assert.equal(sent[0].name, 'Sean');
});

/** A host with this name (`''`: none) is about to fly a run with Ben that has a win in it. `shared`: what Ben's browser gets to keep. */
async function aboutToFly(host: string) {
  const { p, game, r } = await openOnline(1);
  game.setMyName(host);
  r.guest.myName = 'Ben';
  for (const g of [game, r.guest]) g.online!.sayName();
  r.settle();
  const shared: unknown[] = [];
  r.guest.gauntlet.leaderboard.sent.addShared = (run) => shared.push(run); // (here both browsers would keep it in the same place)
  return {
    p,
    r,
    game,
    shared,
    fly: async (at?: Parameters<typeof flyOnlineRun>[1]['at']) => {
      flyOnlineRun(r, { at });
      r.settle();
      await settled(p);
    },
  };
}
const names = () => sent.map(({ name, beside }) => [name, beside]);

test('a run online is sent once, by the host, under both names, and both may take it off the list', async () => {
  // (one story, as above)
  const { shared, fly } = await aboutToFly('Ann');
  await fly();
  assert.deepEqual(names(), [['Ann', 'Ben']]);
  const { ship, seed, secret } = sent[0];
  assert.deepEqual(shared, [{ ship, seed, secret, beside: 'Ann', besideFirst: true }]);
});

test("a host's later name goes beside that of the guest who flew the run, whoever sits there now", async () => {
  // (one story, as above)
  const { p, r, game, shared, fly } = await aboutToFly('');
  await fly();
  assert.deepEqual([sent.length, shared.length], [0, 1]);
  r.guest.goingOnline.leave();
  r.settle();
  assert.equal(game.coop.listedName.includes('Ben'), true); // (what its place is told from)
  const zed = await browser();
  zed.myName = 'Zed';
  r.join(zed);
  r.settle();
  game.setMyName('Ann');
  game.coop.send();
  await settled(p);
  assert.deepEqual(names(), [['Ann', 'Ben']]);
});

test("a run kept for a name keeps the guest's", async (t) => {
  const { p, game, fly } = await aboutToFly('');
  await fly();
  game.goingOnline.leave();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  game.setMyName('Ann');
  game.gauntlet.nameGiven();
  t.mock.timers.tick(3_000);
  t.mock.timers.reset();
  await settled(p);
  assert.deepEqual(names(), [['Ann', 'Ben']]);
});

/** The guest's page never says that it has the secret of a run. */
function keepGuestSilentOnSecret({ guestLink }: Awaited<ReturnType<typeof aboutToFly>>['r']): void {
  const { send } = guestLink;
  guestLink.send = (msg) => {
    if (msg.type !== 'sent') send.call(guestLink, msg);
  };
}

test("a guest whose page doesn't say that it has the secret isn't named", async (t) => {
  const { p, r, game } = await aboutToFly('Ann');
  keepGuestSilentOnSecret(r);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  flyOnlineRun(r, {});
  r.settle();
  assert.equal(sent.length, 0);
  t.mock.timers.tick(3_000);
  t.mock.timers.reset();
  await settled(p);
  assert.deepEqual([names(), game.coop.listedName], [[['Ann', undefined]], 'Ann']);
});

test('a guest keeps one secret for a run, however many the host sends', async () => {
  const { r, game, shared, fly } = await aboutToFly('Ann');
  await fly();
  game.online!.gauntlet.share('1'.repeat(32));
  game.online!.gauntlet.share('2'.repeat(32));
  r.settle();
  assert.equal(shared.length, 1);
});

test('a guest keeps no secret for a run that is still on', async () => {
  const { r, game, shared } = await aboutToFly('Ann');
  game.online!.gauntlet.share('1'.repeat(32));
  r.settle();
  assert.equal(shared.length, 0);
});

test('a guest keeps no secret that the leaderboard would not take', async () => {
  const { game, shared, fly } = await aboutToFly(''),
    { gauntlet } = game.online!,
    share = gauntlet.share.bind(gauntlet);
  gauntlet.share = () => share('no secret');
  await fly();
  assert.equal(game.state, 'over');
  assert.equal(shared.length, 0);
});

/** The guest's line drops early in the second fight, and the host flies on. */
const loseGuestInSecondFight =
  ({ r, game }: Awaited<ReturnType<typeof aboutToFly>>) =>
  (fight: number, frame: number): void => {
    if (fight !== 1 || frame !== 30) return;
    r.hostLink.drop();
    game.online!.gauntlet.carryOn();
  };

test('a run online goes under the name of the host alone if the guest was lost before its end', async () => {
  const about = await aboutToFly('Ann');
  await about.fly(loseGuestInSecondFight(about));
  assert.deepEqual(names(), [['Ann', undefined]]);
});

/** What a browser keeps of a run that Ann hosted for Ben: Ann's, who flew it first, and Ben's. */
const OF_HOST = { beside: 'Ben' },
  OF_GUEST = { beside: 'Ann', besideFirst: true };
/** The list with that run, in the browser of one of the two, who is now called something else. */
async function renamedBy(kept: typeof OF_HOST | typeof OF_GUEST, now: string, name = 'Ann & Ben') {
  const secret = '1'.repeat(32),
    mark = (await hashOf(secret)).slice(0, MARK_LENGTH);
  listed = [{ ...SHOWN, mark, name }];
  const p = await openGame({
    saved: {
      'starMelee.name': now,
      'starMelee.sentRuns': JSON.stringify([{ ship: SHOWN.ship, seed: 1, secret, arrived: true, ...kept }]),
    },
  });
  p.game.setMode('gauntlet');
  p.game.coop.setTogether(true);
  p.game.gauntlet.openBoard();
  await p.game.gauntlet.leaderboard.open(true);
  const line = words(
    htmlOf(RunList<ShownRun>, { g: p.game, className: '', runs: listed, first: SHOWN.id, marked: () => true } as never),
  );
  await p.game.gauntlet.rename(listed[0]);
  return { p, line };
}

/** The run of Sean and Ben as the list has it, so that it can be renamed. */
async function listedOfSeanAndBen(): Promise<{ p: BareGame; run: ShownRun }> {
  const p = await flownBySeanAndBen(),
    run = { ...SHOWN, name: 'Sean & Ben', mark: (await hashOf(sent[0].secret)).slice(0, MARK_LENGTH) };
  return { p, run };
}

test("player 1's later name leaves player 2's on a run from one keyboard", async () => {
  const { p, run } = await listedOfSeanAndBen();
  p.game.setMyName('Cleo');
  await p.game.gauntlet.rename(run);
  assert.deepEqual([renames[0].name, renames[0].beside], ['Cleo', 'Ben']);
});

test("player 2's later name goes on a run from one keyboard too", async () => {
  const { p, run } = await listedOfSeanAndBen();
  p.game.coop.setPartnerName('Zed');
  await p.game.gauntlet.rename(run);
  assert.deepEqual([renames[0].name, renames[0].beside], ['Sean', 'Zed']);
});

test('the last name that player 2 gave a sent run stays on it once their box is empty', async () => {
  const { p, run } = await listedOfSeanAndBen();
  p.game.coop.setPartnerName('Zed');
  await p.game.gauntlet.rename(run);
  p.game.coop.setPartnerName('');
  await p.game.gauntlet.rename({ ...run, name: 'Pilot 1234', standIn: true });
  assert.deepEqual([renames[1].name, renames[1].beside], ['Sean', 'Zed']);
});

test("player 2's name stays on a sent run while their box is empty", async () => {
  const { p, run } = await listedOfSeanAndBen();
  p.game.coop.setPartnerName('');
  p.game.setMyName('Cleo');
  await p.game.gauntlet.rename(run);
  assert.deepEqual([renames[0].name, renames[0].beside], ['Cleo', 'Ben']);
});

test('a run from one keyboard whose names were refused says where player 2 changes theirs', async () => {
  const { p, run } = await listedOfSeanAndBen();
  listed = [{ ...run, name: 'Pilot 1234', standIn: true }];
  await p.game.gauntlet.leaderboard.open(true);
  const line = words(
    htmlOf(RunList<ShownRun>, { g: p.game, className: '', runs: listed, first: run.id, marked: () => true } as never),
  );
  assert.ok(line.includes("Player 2's name is changed on the menu for two."), line);
});

test('a run from one keyboard that is not renamed for want of a connection says only that', async () => {
  const { p, run } = await listedOfSeanAndBen();
  listed = [run];
  await p.game.gauntlet.leaderboard.open(true);
  p.game.coop.setPartnerName('Zed');
  p.game.gauntlet.leaderboard.renaming = { id: run.id, name: 'Sean', how: 'down' };
  const line = words(
    htmlOf(RunList<ShownRun>, { g: p.game, className: '', runs: listed, first: run.id, marked: () => true } as never),
  );
  assert.ok(line.includes("can't be reached") && !line.includes("Player 2's name is changed"), line);
});

test("player 2 at this keyboard has no say in a guest's name on a run online", async () => {
  const { p } = await renamedBy(OF_HOST, 'Cleo');
  p.game.coop.setPartnerName('Zed');
  await p.game.gauntlet.rename(listed[0]);
  assert.deepEqual([renames[1].name, renames[1].beside], ['Cleo', 'Ben']);
});

test('the host of a shared run may give it their new name, and the other name stays', async () => {
  const { line } = await renamedBy(OF_HOST, 'Cleo');
  assert.ok(line.includes('Rename to Cleo & Ben'), line);
  assert.deepEqual([renames[0].name, renames[0].beside], ['Cleo', 'Ben']);
});

test('its guest may too, and their name stays the second', async () => {
  const { line } = await renamedBy(OF_GUEST, 'Cleo');
  assert.ok(line.includes('Rename to Ann & Cleo'), line);
  assert.deepEqual([renames[0].name, renames[0].beside], ['Ann', 'Cleo']);
});

test('a shared run that has both names already has no button for another', async () => {
  const { line } = await renamedBy(OF_GUEST, 'Ben');
  assert.ok(!line.includes('Rename'), line);
});

test('the name that the other player has given themselves since stays', async () => {
  const { line } = await renamedBy(OF_HOST, 'Cleo', 'Ann & Zed');
  assert.ok(line.includes('Rename to Cleo & Zed'), line);
  assert.deepEqual([renames[0].name, renames[0].beside], ['Cleo', 'Zed']);
});

test("a name of player 2's that the leaderboard left out isn't offered again", async () => {
  const { line } = await renamedBy(OF_HOST, 'Ann', 'Ann');
  assert.ok(!line.includes('Rename'), line);
});

test("two tries at today's run for two are told apart", async () => {
  const p = await todayForTwo();
  p.game.startMatch();
  const first = p.game.coop.runOf!.attempt;
  p.game.startMatch();
  assert.notEqual(p.game.coop.runOf!.attempt, first);
});

test("the usage service is told that a run for two was today's", async () => {
  const p = await todayForTwo(),
    sent: SentMatch[] = [];
  p.game.sendUsage = (match) => {
    sent.push(match);
  };
  p.game.startMatch();
  p.game.quitMatch();
  assert.deepEqual(
    sent.map((m) => m.other_changed_options_json),
    [{ dailyRun: true }],
  );
});

test("the keys that pick ships do nothing to the players' own while today's run is up", async () => {
  const p = await todayForTwo(),
    ships = () => p.game.picks.map((pick) => pick.ship),
    before = ships();
  for (const { left, right, thrust } of p.game.config.controls.players)
    for (const key of [thrust, left, right]) p.press(key);
  assert.deepEqual(ships(), before);
});

test('once this browser has deleted its runs, the list of today for two is loaded again', async () => {
  const p = await todayForTwo();
  p.board().assertSays('leaderboard', 'Ann & Ben');
  listed = [];
  p.game.gauntlet.deleteSent();
  await settled(p);
  p.board().assertNeverSays('leaderboard', 'Ann & Ben');
});

// ---------------------------------------------------------------- today's run online

/** The host was ready, and then the guest switched to today's run. */
async function guestSwitchedToToday() {
  const { p, r, other } = await onlineAsGuest();
  other.online!.setReady();
  r.settle();
  p.game.coop.setToday(true);
  r.settle();
  return other;
}

test("the guest switches to today's run for both", async () => {
  const host = await guestSwitchedToToday();
  assert.equal(host.coop.today, true);
});

test("neither is ready any more once the guest has switched to today's run", async () => {
  const host = await guestSwitchedToToday();
  assert.deepEqual(
    host.picks.map((pick) => !!pick.ready),
    [false, false],
  );
});

test("online the key that switches to today's run does so for both, and back", async () => {
  const { p, r, other } = await onlineAsGuest(),
    { secondary } = p.game.config.controls.players[0];
  p.press(secondary);
  r.settle();
  assert.deepEqual([p.game.coop.today, other.coop.today], [true, true]);
  p.press(secondary);
  r.settle();
  assert.deepEqual([p.game.coop.today, other.coop.today], [false, false]);
});

test("the keys that pick ships online do nothing to the players' own while today's run is up", async () => {
  const { p, r } = await onlineAsHost(),
    ships = () => p.game.picks.map((pick) => pick.ship),
    before = ships();
  await pickToday(p);
  for (const { left, right, thrust } of p.game.config.controls.players)
    for (const key of [thrust, left, right]) p.press(key);
  r.settle();
  assert.deepEqual(ships(), before);
});

test("the switch to today's run online says nothing about this browser's own menu", async () => {
  const { p, r } = await onlineAsHost();
  p.game.coop.setToday(true);
  r.settle();
  p.game.goingOnline.leave();
  assert.equal(p.game.coop.today || p.game.gauntlet.today, false);
});

test("online, player 2's column says who they are over today's map", async () => {
  const { p } = await onlineAsHost();
  await pickToday(p);
  p.assertSays('players', 'You fly this ship today', 'Ann flies this ship today', 'Ann', "Today's map");
});

/** Both are ready for today's run, which the host has, and the fight is under way. */
async function bothFlyingToday() {
  const online = await onlineAsHost();
  await pickToday(online.p);
  online.r.settle();
  online.r.ready();
  online.r.run(30);
  return online;
}
/** The ships, the seed and the day of the run that this game flies. */
type Seated = BareGame['game'] | Awaited<ReturnType<typeof browser>>;
const flown = ({ coop }: Seated) => [coop.run!.runs.map((run) => run.base.id), coop.run!.runs[0].seed, coop.runOf!.day];
const shipsPicked = ({ picks }: Seated) => picks.map((pick) => pick.ship);

test("both fly today's run once both are ready, by the host's word", async () => {
  const { other, p } = await bothFlyingToday();
  const today = [[IN_TWOS.ship, IN_TWOS.partner], IN_TWOS.seed, DAY];
  assert.deepEqual([flown(p.game), flown(other)], [today, today]);
});

test("today's run online is counted once", async () => {
  await bothFlyingToday();
  assert.equal(counted.filter((name) => name === 'gauntlet/coop-daily').length, 1);
});

test("today's run online leaves both players' own ships picked", async () => {
  const { p, r, other } = await onlineAsHost();
  p.game.choose(PLAYER_1, 'red_marlin');
  other.choose(PLAYER_2, 'iron_swarm');
  await pickToday(p);
  r.settle();
  r.ready();
  r.run(30);
  assert.equal(p.game.state, 'playing');
  const own = ['red_marlin', 'iron_swarm'];
  assert.deepEqual([shipsPicked(p.game), shipsPicked(other)], [own, own]);
});

test("the host can't be ready before they know today's run", async () => {
  const { p, r } = await onlineAsHost();
  p.game.coop.setToday(true);
  r.settle();
  p.game.startMatch();
  assert.equal(p.game.picks[0].ready, false);
  p.assertSays('players', "Loading today's run…");
});

test('a guest whose page reaches no leaderboard may fly by the word of the host', async () => {
  const { p, r, other } = await onlineAsHost();
  await pickToday(p);
  r.settle();
  assert.equal(other.coop.todays, null);
  r.ready();
  r.run(30);
  assert.equal(other.state, 'playing');
});

test('a guest whose page has lost the leaderboard as the day ended may fly by the word of the host too', async () => {
  const { p, r } = await readyAsTheDayEnds(onlineAsGuest);
  globalThis.fetch = () => Promise.reject(new Error('offline'));
  p.game.tick(1 / 60);
  await settled(p);
  r.settle();
  assert.equal(r.host.picks[1].ready, true);
});

/** A player is ready for today's run, and then the day ends. */
async function readyAsTheDayEnds(joined: typeof onlineAsHost | typeof onlineAsGuest) {
  const { p, r, other } = await joined();
  p.game.coop.setToday(true);
  await pickToday(p);
  r.settle();
  p.game.startMatch();
  r.settle();
  const { me } = p.game.online!;
  assert.equal(other.picks[me].ready, true);
  p.game.coop.daily.ends = Date.now();
  return { p, r, other, me };
}
/** From here the service says that it is the next day, with a run of its own. */
function nextDayBegins(): void {
  const { fetch } = globalThis;
  globalThis.fetch = async (at, init) =>
    String(at).includes('/daily')
      ? Response.json({ today: DAY + 1, left: 3_600_000, run: { ...IN_TWOS, day: DAY + 1 }, runs: [] })
      : fetch(at, init);
}

for (const [seat, joined] of [
  ['host', onlineAsHost],
  ['guest', onlineAsGuest],
] as const)
  test(`a new day's run asks the ${seat} again if they are ready`, async () => {
    const { p, r, other, me } = await readyAsTheDayEnds(joined);
    nextDayBegins();
    p.game.tick(1 / 60);
    await settled(p);
    r.settle();
    assert.deepEqual([p.game.picks[me].ready, other.picks[me].ready], [false, false]);
  });

test("a guest who is ready just as the day ends doesn't start a run that nobody has seen", async () => {
  const { p, r, other } = await readyAsTheDayEnds(onlineAsHost);
  other.online!.setReady();
  r.settle();
  assert.deepEqual([p.game.state, p.game.picks[0].ready], ['menu', false]);
});

test('the leaderboard online opens on the list for two', async () => {
  const { p } = await onlineAsGuest();
  p.game.gauntlet.openBoard();
  assert.ok(picked(p, 'Two players'));
  assert.ok(picked(p, 'Custom run'));
});

test('whoever opens the leaderboard online is no longer ready', async () => {
  const { p, r, other } = await onlineAsHost();
  p.game.startMatch();
  r.settle();
  p.game.gauntlet.openBoard();
  r.settle();
  assert.equal(other.picks[0].ready, false);
});

test('online a screen reader says which ship is whose', async () => {
  const { p } = await onlineAsHost();
  await pickToday(p);
  p.assertSays('announcer', 'you fly the Nova Ascendant, Ann flies the Concord Explorer');
});

/** Would a guest of today's run take another of which the host says this? */
async function takes(change: Partial<DayRun>): Promise<boolean> {
  const { p, r, other } = await onlineAsGuest();
  other.coop.setToday(true);
  r.settle();
  for (const { coop } of [p.game, other]) await coop.daily.loadToday();
  r.ready();
  r.run(30);
  const { start } = (p.game.online as OnlineSession).match!;
  return !!checkStart(p.game as never, { type: 'start', ...start, daily: { ...start.daily!, ...change } });
}
const TAKEN: [string, Partial<DayRun>][] = [
  ['the day that has just begun', { day: DAY + 1 }],
  ['a day with more fights than here', { opponents: [...IN_TWOS.opponents, 'iron_swarm', 'iron_swarm'] }],
  ['a day with fewer fights than here', { opponents: IN_TWOS.opponents.slice(0, 12) }],
];
const REFUSED: [string, Partial<DayRun>][] = [
  ['a day far off', { day: DAY + 1000 }],
  ['a fight against one ship', { opponents: IN_TWOS.opponents.slice(1) }],
  ['no opponents', { opponents: [] }],
  ["a ship that we don't have", { partner: 'nobody' }],
  ["an opponent that we don't have", { opponents: [...IN_TWOS.opponents.slice(1), 'nobody'] }],
];
for (const [what, change] of TAKEN)
  test(`a guest takes ${what} from the host`, async () => assert.equal(await takes(change), true));
for (const [what, change] of REFUSED)
  test(`a guest refuses ${what} from the host`, async () => assert.equal(await takes(change), false));
