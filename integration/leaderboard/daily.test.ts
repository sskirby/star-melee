// The daily run in the real game: what everyone flies on a day, its lists, and what is sent of it. (Its service: unit/services/leaderboard/worker.daily.test.ts.)
import { clearReports, counted, errors, logs } from '../../unit/src/telemetry/fakes/reports.ts'; // (first: see there)
import { afterEach, beforeEach, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { openGame, type BareGame } from '../support/bare-game.ts';
import { flyRun, openReleased } from '../support/gauntlet-player.ts';
import { loadDayRuns, parseDayRuns, parseLocalChoices, saveDayRun } from '../../src/match/choices.ts';
import { DAYS_KEPT, dayName, type DayRun } from '../../src/leaderboard/day.ts';
import { readDay } from '../../src/leaderboard/daily.ts';
import { GauntletRun } from '../../src/gauntlet/gauntlet.ts';
import { playRun } from '../../src/leaderboard/gauntlet-replay.ts';
import { asSentRun, type SentRun, type ShownRun } from '../../src/leaderboard/sent-run.ts';

const DAY = 20811,
  HOUR = 60 * 60_000;
/** What everyone flies today. (Its seed has to bring the player of integration/support/gauntlet-player.ts more than two wins.) */
const RUN: DayRun = {
  day: DAY,
  seed: 7,
  ship: 'nova_ascendant',
  opponents: [
    'iron_swarm',
    'chrome_raider',
    'grid_lightjet',
    'mire_leech',
    'kharr_raptor',
    'variable_kestrel',
    'concord_explorer',
    'red_marlin',
  ],
};
const SHOWN: ShownRun = {
  id: 3,
  name: 'Ann',
  ship: RUN.ship,
  points: 300,
  won: 2,
  of: 8,
  upgrades: ['gyros'],
  repairs: 1,
  at: 5,
  balance: 3,
};

let asked: { url: string; body?: SentRun }[] = [];
/** What the service says of a day (undefined: today). An Error: it can't be reached. */
let days: (day?: number) => unknown;
const { fetch } = globalThis;
beforeEach(() => {
  asked = [];
  clearReports();
  days = (day = DAY) => ({
    today: DAY,
    left: HOUR,
    run: day === DAY ? RUN : { ...RUN, day, ship: 'red_marlin' },
    runs: day === DAY ? [SHOWN] : [],
  });
  globalThis.fetch = async (at, init) => {
    const url = new URL(String(at)),
      day = url.searchParams.get('day');
    if (url.origin === location.origin) return new Response(''); // (the game's own page, for a newer release: src/app/updates.ts)
    asked.push({ url: `${url.pathname}${url.search}`, ...(init?.body && { body: JSON.parse(String(init.body)) }) });
    if (init?.method === 'POST') return new Response('{"taken":true}');
    const said = days(day === null ? undefined : Number(day));
    if (said instanceof Error) throw said;
    if (typeof said === 'number') return new Response('{"error":"day"}', { status: said });
    return new Response(typeof said === 'string' ? said : JSON.stringify(said));
  };
});
afterEach(() => {
  globalThis.fetch = fetch;
});

/** A few turns of the event loop: `fetch` above answers within them, however slow the machine is. */
const answered = async () => {
  for (let i = 0; i < 5; i++)
    await new Promise((next) => {
      setImmediate(next);
    });
};
const loaded = async ({ game }: BareGame) => {
  await answered();
  while (game.gauntlet.daily.loading) await sleep(1);
};
/** The game with today's run picked, somebody at the keys. `wins`: how many they try for. */
async function openToday(wins?: number): Promise<BareGame> {
  const p = await openReleased(wins);
  p.game.gauntlet.setToday(true);
  void p.game.gauntlet.daily.loadToday(); // (the screen's own effect: they don't run here)
  await loaded(p);
  return p;
}

test("today's run has the ship, opponents and seed that everyone has, whatever was picked", async () => {
  const p = await openToday(),
    { game } = p;
  p.assertSays(
    'players',
    'Nova Ascendant',
    'Everyone flies this ship today',
    "Today's map1Iron Swarm",
    '4Boss: The Kraken',
    '8Boss: The flagship',
  );
  game.choose(0, 'red_marlin');
  game.startMatch();
  const run = game.gauntlet.run!;
  assert.deepEqual([run.base.id, run.seed, run.opponents.map((s) => s.id)], [RUN.ship, RUN.seed, RUN.opponents]);
  assert.deepEqual(
    game.world!.ships.map((s) => s.cfg.id),
    [RUN.ship, RUN.opponents[0]],
  );
  assert.ok(counted.includes('gauntlet/daily'));
  game.showMenu();
  game.gauntlet.setToday(false);
  game.startMatch({ seed: 5 });
  assert.deepEqual([game.gauntlet.run!.base.id, game.gauntlet.run!.seed, game.gauntlet.runOf], ['red_marlin', 5, null]);
});

test('players of the same run are offered the same upgrades, whatever they picked before and whichever are new in the game', async () => {
  const {
      game: { config },
    } = await openGame(),
    { gauntlet } = config,
    ship = config.ships.find((s) => s.id === RUN.ship)!;
  const after = (picks: number[], rules = gauntlet) => {
    const run = new GauntletRun(ship, { ...config, gauntlet: rules }, 77);
    const offered: string[][] = [];
    for (const pick of picks) {
      run.record(run.ship.crew);
      offered.push(run.offers.flatMap((o) => ('upgrade' in o && !o.upgrade.graft ? [o.upgrade.id] : [])));
      run.take(pick);
    }
    return offered;
  };
  const a = after([0, 0, 0, 0]),
    b = after([2, 1, 2, 1]);
  assert.deepEqual([a[0].length, a[0]], [gauntlet.choices, b[0]]);
  // Only what one of them can't take any more may differ.
  a.forEach((ids, i) => assert.ok(ids.filter((id) => !b[i].includes(id)).length <= i, `win ${i + 1}`));
  const more = after([0], {
    ...gauntlet,
    upgrades: [{ ...gauntlet.upgrades[0], id: 'brand-new' }, ...gauntlet.upgrades],
  })[0];
  assert.ok(more.filter((id) => !a[0].includes(id) && id !== 'brand-new').length === 0);
  assert.notDeepEqual(new GauntletRun(ship, config, 78).opponents, [], 'and another seed has others');
});

test('each try is sent with its day and a number of its own, and comes to the same when it is played again', async () => {
  // (one story: the run takes seconds to fly, and again each time that it is played)
  const p = await openToday(Infinity),
    { game } = p,
    arrived = async () => {
      while (game.gauntlet.leaderboard.sending === 'sending') await sleep(1);
    };
  game.setMyName('Sean');
  flyRun(p, 4);
  assert.ok(game.gauntlet.run!.won > 2, 'the seed of RUN brings a long run');
  const sent = game.gauntlet.toSend!;
  assert.deepEqual([sent.day, sent.seed, sent.ship], [DAY, 4, RUN.ship]);
  assert.deepEqual(asSentRun(asked.findLast((a) => a.body)!.body), sent, 'by itself');
  const { points, won } = playRun(game.config, { ...sent, of: RUN });
  assert.deepEqual([points, won], [sent.points, game.gauntlet.run!.won]);
  assert.throws(() => playRun(game.config, sent), /that day/);
  assert.throws(() => playRun(game.config, { ...sent, of: { ...RUN, day: DAY - 1 } }), /that day/);
  await arrived();
  assert.equal(p.text('send-run'), '', 'which is nothing to tell the player of');
  game.gauntlet.leaderboard.nextRun();
  game.gauntlet.send();
  await arrived();
  for (const place of ['send-run', 'announcer']) p.assertSays(place, "The day's leaderboard shows your best run"); // (once they press the button)
  p.assertSays('over', 'Your best run of the day!', 'Try again', 'To the menu');
  assert.deepEqual(
    [game.gauntlet.bestRuns.length, game.gauntlet.bestOf(DAY).length, game.gauntlet.bestOf(DAY)[0].points],
    [0, 1, points],
    "on the day's list alone",
  );
  game.startMatch();
  assert.notEqual(game.gauntlet.runOf!.attempt, 4);
});

test('a day with fewer opponents than there are fights shows a map of as many stops', async () => {
  const p = await openToday(),
    { fights } = p.game.config.gauntlet;
  p.game.config = { ...p.game.config, gauntlet: { ...p.game.config.gauntlet, fights: [...fights, fights[1]] } };
  p.assertSays('players', '8Boss: The flagship');
  assert.equal(p.game.gauntlet.todays!.ahead.map.length, 8);
});

/** The menu, looking back at the list of the day before. */
async function dayBefore(): Promise<BareGame> {
  const p = await openToday();
  p.game.gauntlet.daily.go(-1);
  await loaded(p);
  return p;
}

test("with today's run the list is the day's, and says when the next run comes", async () => {
  const p = await openToday();
  p.board().assertSays('leaderboard', `Today, ${dayName(DAY)}`, 'Ann', '2 of 8300');
  p.board().assertSays('leaderboard', 'Next run in 1 h 0 min.');
});

test("there is no looking ahead to tomorrow's list", async () => {
  const { game } = await openToday();
  game.gauntlet.daily.go(1);
  assert.equal(game.gauntlet.daily.day, DAY);
});

test("the list of the day before has that day's ship, and no time to the next run", async () => {
  const p = await dayBefore();
  assert.equal(asked.at(-1)!.url, `/runs/daily?day=${DAY - 1}`);
  p.board().assertSays('leaderboard', `${dayName(DAY - 1)} · Red Marlin`, 'Nobody is on the list of that day');
  p.board().assertNeverSays('leaderboard', 'Next run');
});

test("looking back changes nothing about today's run", async () => {
  const { game } = await dayBefore();
  assert.equal(game.gauntlet.todays!.ships[0].id, RUN.ship);
});

test('the lists go back as many days as are kept, and no further', async () => {
  const { game } = await openToday();
  for (let i = 0; i < 20; i++) game.gauntlet.daily.go(-1);
  assert.equal(game.gauntlet.daily.day, DAY - DAYS_KEPT + 1);
});

test("with a ship of one's own the list is that of all runs", async () => {
  const p = await dayBefore();
  p.game.gauntlet.setToday(false);
  p.board().assertNeverSays('leaderboard', 'Dec');
  assert.match(p.text('players'), /Find|Random/);
});

/** Today's run is picked, and the service can't be reached. */
async function offline(): Promise<BareGame> {
  days = () => new Error('offline');
  return openToday();
}
/** After that the service answers, with a run that has a ship this copy of the game does not know. */
async function newerRelease(): Promise<BareGame> {
  const p = await offline();
  days = () => ({ today: DAY, left: HOUR, run: { ...RUN, opponents: ['from_a_newer_release'] }, runs: [] });
  await loaded(p);
  void p.game.gauntlet.daily.loadToday();
  await loaded(p);
  return p;
}

test("without today's run the menu says why, and the fight button is off", async () => {
  const p = await offline();
  p.assertSays('players', "can't be reached right now. Try again");
  assert.ok(p.html('id="btn-fight"').includes('aria-disabled="true"'), p.html('id="btn-fight"'));
});

test("without today's run Enter starts nothing", async () => {
  const p = await offline();
  p.press('Enter');
  assert.equal(p.game.state, 'menu');
});

test('a run from a newer release asks for a reload, and does not start', async () => {
  const p = await newerRelease();
  p.assertSays('players', 'Reload the page');
  p.press('Enter');
  assert.equal(p.game.state, 'menu');
});

test('a run from a newer release still only asks for a reload once the service is down', async () => {
  const p = await newerRelease(),
    { daily } = p.game.gauntlet;
  days = () => new Error('offline');
  void daily.loadToday();
  await loaded(p);
  assert.ok(daily.down);
  p.assertSays('players', 'Reload the page');
  p.assertNeverSays('players', 'Try again');
});

test("while today's run loads there is nothing to try again", async () => {
  const p = await openReleased();
  p.game.gauntlet.setToday(true);
  p.assertSays('players', "Loading today's run…");
  p.assertNeverSays('players', 'Try again');
});

test("nothing follows today's date", async () => {
  const p = await openToday();
  p.board().assertNeverSays('leaderboard', `${dayName(DAY)} ·`);
});

test("a ship of one's own needs no service", async () => {
  const p = await offline();
  p.game.gauntlet.setToday(false);
  p.press('Enter');
  assert.equal(p.game.state, 'playing');
});

test('once the day is over, "Try again" leads to the new day\'s run', async (t) => {
  const p = await openToday(),
    { game } = p;
  flyRun(p, 4);
  const later = game.gauntlet.daily.ends + 1;
  t.mock.method(Date, 'now', () => later);
  days = () => ({ today: DAY + 1, left: HOUR, run: { ...RUN, day: DAY + 1, ship: 'red_marlin' }, runs: [] });
  game.startMatch();
  assert.equal(game.overlay, 'menu');
  await loaded(p);
  p.assertSays('players', 'Red Marlin', 'Everyone flies this ship today');
  game.startMatch();
  assert.deepEqual(
    [game.gauntlet.run!.base.id, game.gauntlet.runOf!.day, game.gauntlet.run!.length],
    ['red_marlin', DAY + 1, 8],
  );
});

for (const [shows, back] of [
  ['today', false],
  ['the day before', true],
] as const) {
  test(`a menu that stays open on ${shows} moves on when the day ends`, async (t) => {
    days = (day = DAY) => ({ today: DAY, left: HOUR, run: { ...RUN, day }, runs: [] });
    const p = await openToday(),
      { game } = p,
      { daily } = game.gauntlet;
    if (back) {
      daily.go(-1);
      await loaded(p);
    }
    asked = [];
    p.tick(5);
    assert.deepEqual(asked, [], 'the day is not over');
    const ended = daily.ends + 1;
    t.mock.method(Date, 'now', () => ended);
    days = () => ({ today: DAY + 1, left: HOUR, run: { ...RUN, day: DAY + 1, ship: 'red_marlin' }, runs: [] });
    p.tick(5);
    await loaded(p);
    assert.equal(asked.length, 1);
    p.assertSays('players', 'Red Marlin', 'Everyone flies this ship today');
    p.board().assertSays('leaderboard', `Today, ${dayName(DAY + 1)}`, 'Next run in 1 h');
    p.assertSays('announcer', "Today's run: you fly the Red Marlin. The map: Iron Swarm, then ");
  });
}

/** An open menu as its day ends and the service answers with nonsense, an hour later. `times`: how often it asked. */
async function downForAnHour(t: TestContext) {
  const p = await openToday(),
    start = p.game.gauntlet.daily.ends + 1;
  let clock = start;
  t.mock.method(Date, 'now', () => clock);
  days = () => ({ error: 'broken' });
  asked = [];
  for (; clock < start + HOUR; clock += 5000) {
    p.tick();
    await loaded(p);
  }
  await answered();
  return { p, times: asked.length };
}
/** Today's run, picked while the service answers like this. */
async function openWhile(answer: unknown): Promise<BareGame> {
  days = () => answer;
  const p = await openToday();
  await answered();
  return p;
}

test('while the service is down as a day ends, an open menu asks less and less often, and says why', async (t) => {
  // (one test: an hour of the menu takes about a second)
  const { p, times } = await downForAnHour(t);
  assert.ok(times > 4 && times < 12, `${times} times in an hour`);
  p.board().assertNeverSays('leaderboard', 'Next run');
  p.board().assertNeverSays('leaderboard', 'Today,');
  p.assertSays('players', "can't be reached right now. Try again");
  assert.deepEqual(
    [errors.map((e) => e.err.message), logs.length],
    [["The daily run can't be loaded"], 0],
    'and the owner hears of it once',
  );
});

test('a day that the service refuses is reported with its status', async () => {
  await openWhile(404);
  assert.deepEqual(
    errors.map(({ err, tags }) => [err.message, tags.why]),
    [["The daily run can't be loaded", 'Error: Status 404']],
  );
});

test('a day that the service breaks down over is left to the service to report', async () => {
  const p = await openWhile(500);
  p.assertSays('players', "can't be reached right now");
  assert.deepEqual([errors.length, logs.length], [0, 0]);
});

test("a day that can't be read is reported, without what is in it", async () => {
  await openWhile('{"runs":[{"id":1,"name":Ann Smith"}]}');
  assert.deepEqual(
    errors.map(({ err, tags }) => [tags.why, String(err.cause)]),
    [['Error: No JSON', 'Error: No JSON']],
  );
});

test('a lost connection to the service is no error of ours', async () => {
  await openWhile(new Error('offline'));
  assert.deepEqual([errors.length, logs.map((l) => l.line)], [0, ['The daily run could not be reached']]);
});

test('a lost connection does not hide an error of the service that comes after', async () => {
  await openWhile({ error: 'broken' });
  const other = await openWhile(new Error('offline'));
  days = () => ({ error: 'broken' });
  await other.game.gauntlet.daily.loadToday();
  await answered();
  assert.equal(errors.length, 2);
});

test("a menu that does not show today's run asks nothing as a day ends", async (t) => {
  const p = await openToday(),
    later = p.game.gauntlet.daily.ends + HOUR;
  p.game.gauntlet.setToday(false);
  t.mock.method(Date, 'now', () => later);
  asked = [];
  p.tick(5);
  await loaded(p); // (it would be asked a moment after the tick, not during it)
  assert.deepEqual(asked, []);
});

test('a day that has gone leads back to today, and trouble with one day says nothing about another', async () => {
  const p = await openToday(),
    { daily } = p.game.gauntlet;
  days = (day = DAY + 1) => (day === DAY - 1 ? 400 : { today: DAY + 1, left: HOUR, run: { ...RUN, day }, runs: [] });
  daily.go(-1);
  await loaded(p);
  assert.deepEqual([daily.day, daily.today, daily.down], [DAY + 1, DAY + 1, false]);
  days = () => new Error('offline');
  daily.go(-2);
  await loaded(p);
  p.board().assertSays('leaderboard', "can't be reached right now. Try again");
  days = () => ({ today: DAY + 1, left: HOUR, run: null, runs: [] });
  daily.go(2);
  await loaded(p);
  const { fetch } = globalThis;
  let answer = () => {};
  globalThis.fetch = async (...asks) => {
    await new Promise<void>((resolve) => {
      answer = resolve;
    });
    return fetch(...asks);
  };
  daily.go(-2);
  await answered();
  p.board().assertSays('leaderboard', 'Loading…'); // (another try, which may do better)
  answer();
  await loaded(p);
  p.board().assertSays('leaderboard', 'Nobody is on the list of that day');
});

test("while today's run can't be loaded, the player is left alone with an earlier day", async (t) => {
  const p = await openToday(),
    { daily } = p.game.gauntlet,
    ended = daily.ends + 1;
  t.mock.method(Date, 'now', () => ended);
  days = (day) =>
    day === undefined ? new Error('offline') : { today: DAY + 1, left: HOUR, run: { ...RUN, day }, runs: [] };
  daily.go(-1);
  await loaded(p);
  p.tick();
  await loaded(p);
  assert.deepEqual([daily.day, daily.down, daily.listDown], [DAY - 1, true, false]);
  p.assertSays('players', "can't be reached right now. Try again");
  p.board().assertSays('leaderboard', 'Nobody is on the list of that day');
});

test('an answer that comes late changes nothing about the day on show, or about which day it is', async () => {
  const p = await openToday(),
    { daily } = p.game.gauntlet,
    answers: ((today: number) => void)[] = [];
  globalThis.fetch = async (at) => {
    const day = Number(new URL(String(at)).searchParams.get('day') ?? DAY);
    const today = await new Promise<number>((resolve) => {
      answers.push(resolve);
    });
    return new Response(JSON.stringify({ today, left: HOUR, run: { ...RUN, day }, runs: [] }));
  };
  daily.go(-1);
  await answered();
  daily.go(-1);
  await answered();
  answers[0](DAY);
  await answered();
  assert.deepEqual([daily.day, daily.loading], [DAY - 2, true], 'still on the way');
  answers[1](DAY - 1);
  await loaded(p);
  assert.equal(daily.today, DAY, 'it does not become yesterday again');
});

test('an arrow pressed while the new day loads in the background is obeyed at once', async (t) => {
  const p = await openToday(),
    { daily } = p.game.gauntlet,
    answers = new Map<number, () => void>();
  daily.go(-1);
  await loaded(p);
  const ended = daily.ends + 1;
  t.mock.method(Date, 'now', () => ended);
  days = () => new Error('offline');
  p.tick();
  await loaded(p);
  assert.equal(daily.down, true);
  t.mock.method(Date, 'now', () => ended + HOUR);
  globalThis.fetch = async (at) => {
    const day = Number(new URL(String(at)).searchParams.get('day') ?? DAY + 1);
    await new Promise<void>((resolve) => {
      answers.set(day, resolve);
    });
    return new Response(JSON.stringify({ today: DAY + 1, left: HOUR, run: { ...RUN, day }, runs: [] }));
  };
  p.tick();
  await answered();
  daily.go(1);
  p.board().assertSays('leaderboard', dayName(DAY)); // (to today, which is loading already)
  daily.go(-2);
  await answered();
  answers.get(DAY + 1)!();
  await answered();
  assert.deepEqual([daily.day, daily.down, daily.run?.day], [DAY - 2, false, DAY + 1]);
  answers.get(DAY - 2)!();
  await loaded(p);
  p.board().assertSays('leaderboard', dayName(DAY - 2));
});

test("today's run is seen when it comes, also after the day that was asked for later", async (t) => {
  const p = await openToday(),
    { daily } = p.game.gauntlet,
    ended = daily.ends + 1,
    answers = new Map<string | null, () => void>();
  t.mock.method(Date, 'now', () => ended);
  globalThis.fetch = async (at) => {
    const day = new URL(String(at)).searchParams.get('day');
    await new Promise<void>((resolve) => {
      answers.set(day, resolve);
    });
    return new Response(
      JSON.stringify({ today: DAY + 1, left: HOUR, run: { ...RUN, day: Number(day ?? DAY + 1) }, runs: [] }),
    );
  };
  p.tick();
  await answered();
  daily.go(-1);
  await answered();
  answers.get(`${DAY - 1}`)!();
  await loaded(p);
  answers.get(null)!();
  await answered();
  p.assertSays('players', 'Nova Ascendant', 'Everyone flies this ship today');
  p.board().assertSays('leaderboard', dayName(DAY - 1));
});

test("deleted runs leave the day's list at once, and it is loaded again", async () => {
  const p = await openToday(),
    { game } = p;
  p.board().assertSays('leaderboard', 'Ann');
  game.gauntlet.leaderboard.gone.add(SHOWN.id);
  game.render();
  p.board().assertNeverSays('leaderboard', 'Ann');
  asked = [];
  game.gauntlet.deleteSent();
  while (game.gauntlet.leaderboard.deleting === 'deleting') await sleep(1);
  await loaded(p);
  assert.deepEqual(
    asked.map((a) => a.url),
    ['/runs/daily'],
  );
});

test("a run is given up as too old only when the service says so, whatever this device's clock says", async (t) => {
  const p = await openToday(),
    { leaderboard } = p.game.gauntlet,
    run: SentRun = { release: 'a'.repeat(40), ship: RUN.ship, seed: 9, picks: [], keys: 'AA==', points: 5, day: DAY };
  const answers = globalThis.fetch,
    wrong = Date.now() + 30 * 24 * HOUR;
  t.mock.method(Date, 'now', () => wrong); // (this device's clock)
  let said = '{"error":"full"}';
  globalThis.fetch = async (at, init) => (init?.method === 'POST' ? new Response(said) : answers(at, init));
  await leaderboard.send(run, 'Ann');
  assert.equal(leaderboard.sent.has(run), true);
  said = '{"error":"day-over"}';
  await leaderboard.resend('Ann');
  assert.deepEqual([leaderboard.unsent.find(run)?.over, leaderboard.sent.has(run)], ['old', false]);
  leaderboard.stop();
});

test('the secrets of daily runs are forgotten with their days, and the others are kept', async () => {
  const p = await openToday(),
    { game } = p,
    run = { release: 'a'.repeat(40), ship: RUN.ship, picks: [], keys: 'AA==', points: 5 };
  for (const [seed, day] of [
    [1, DAY - DAYS_KEPT],
    [2, DAY - DAYS_KEPT + 1],
    [3, undefined],
  ] as const)
    game.gauntlet.leaderboard.sent.secretOf({ ...run, seed, day });
  await game.gauntlet.daily.loadToday();
  assert.deepEqual(
    game.gauntlet.leaderboard.sent.read().map((s) => s.seed),
    [2, 3],
  );
});

test("with tweaks that lack one of today's ships, the menu says that it is their doing", async () => {
  const p = await openToday(),
    { game } = p;
  game.config.ships = game.config.ships.filter((s) => s.id !== RUN.ship);
  game.tweaks = { ...game.tweaks, tweaked: 1 };
  game.render();
  p.assertSays('players', "Your tweaks take away some of today's ships");
});

test("a player's own key switches between the two, and the choice is remembered", async () => {
  const p = await openReleased(),
    { game } = p,
    { secondary, down } = game.config.controls.players[0];
  const { ship } = game.picks[0];
  p.press(secondary);
  assert.equal(game.gauntlet.today, true);
  p.press(down!);
  assert.equal(game.picks[0].ship, ship, 'the ship list is out of sight');
  assert.deepEqual(
    [
      game.localChoices.today,
      parseLocalChoices(JSON.stringify(game.localChoices)).today,
      parseLocalChoices('{"today":1}').today,
    ],
    [true, true, undefined],
  );
  p.press(secondary);
  assert.equal(game.gauntlet.today, false);
});

test('a service that says something else is not believed', () => {
  const good = { today: DAY, left: 5, run: RUN, runs: [SHOWN] };
  assert.deepEqual(readDay(good).run, RUN);
  assert.equal(readDay({ ...good, run: null }).run, null);
  for (const bad of [
    null,
    { runs: [] },
    { ...good, left: -1 },
    { ...good, runs: null },
    { ...good, run: { ...RUN, opponents: [] } },
    { ...good, run: { ...RUN, ship: 5 } },
  ])
    assert.throws(() => readDay(bad));
});

test('the browser keeps its runs of the last days, and what makes no sense is left out', () => {
  const run = (at: number, points: number) => ({ at, ship: RUN.ship, points, won: 1, of: 8, upgrades: [], repairs: 0 });
  let all = saveDayRun(1, run(1, 10), []);
  all = saveDayRun(1, run(2, 20), all);
  for (let day = 2; day <= DAYS_KEPT; day++) all = saveDayRun(day, run(day * 10, 5), all);
  assert.deepEqual([all.length, all.at(-1)!.runs.map((r) => r.points)], [DAYS_KEPT, [20, 10]]);
  all = saveDayRun(DAYS_KEPT + 1, run(99, 5), all);
  assert.deepEqual([all.length, all.at(-1)!.day], [DAYS_KEPT, 2]);
  assert.deepEqual(parseDayRuns('[{"day":"x"},null,{"day":3,"runs":5}]'), [{ day: 3, runs: [] }]);
  assert.deepEqual(loadDayRuns().length <= DAYS_KEPT, true);
});

test('the result of a daily run says where it would stand today', async () => {
  const p = await openToday(1);
  flyRun(p, 4);
  await answered();
  assert.ok(
    asked.some((a) => a.url === `/runs/daily?day=${DAY}`),
    'it asks for the day it flew',
  );
  p.assertSays('over', 'today.');
});

/** The result of a daily run sent as Sean, with this on the day's list under that name. */
async function againToday(points: number) {
  days = (day = DAY) => ({
    today: DAY,
    left: HOUR,
    run: day === DAY ? RUN : { ...RUN, day },
    runs: [{ ...SHOWN, name: 'Sean', points }],
  });
  const p = await openToday(1);
  p.game.setMyName('Sean');
  flyRun(p, 4);
  await answered();
  return p;
}

test('an earlier run of the day that was better is said to stay', async () => {
  const p = await againToday(1e6);
  p.assertSays('over', 'Your run of 1,000,000 points stays 1st today.');
});

test('once the service has gone on to the next day, a run of the day before is not placed today', async () => {
  const p = await againToday(1);
  p.game.gauntlet.daily.today = DAY + 1;
  p.game.render();
  p.assertSays('over', 'That would be 1st that day.');
});

test("once the day has ended, its place is no longer called today's", async () => {
  const p = await againToday(1);
  p.game.gauntlet.daily.ends = Date.now() - 1;
  p.game.render();
  p.assertSays('over', 'That would be 1st that day.');
});
