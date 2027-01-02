// The daily run in the real game: what everyone flies on a day, its lists, and what is sent of it. (Its service: unit/services/leaderboard/cloudflare/worker.daily.test.ts.)
import { clearReports, counted, errors, logs } from '../../unit/src/telemetry/fakes/reports.ts'; // (first: see there)
import { afterEach, beforeEach, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { openGame, type BareGame } from '../support/bare-game.ts';
import { flyRun, openReleased } from '../support/gauntlet-player.ts';
import { loadDayRuns, parseDayRuns, parseLocalChoices, saveDayRun } from '../../src/match/choices.ts';
import { DAYS_KEPT, dayName, type DayRun } from '../../src/leaderboard/day.ts';
import { RENAMED_SHIPS } from '../../src/config/old-ship-ids.ts';
import { readDay } from '../../src/leaderboard/daily.ts';
import { GauntletRun } from '../../src/gauntlet/gauntlet.ts';
import { playRun } from '../../src/leaderboard/gauntlet-replay.ts';
import type { SentMatch } from '../../src/match/match-usage.ts';
import { asSentRun, type SentRun, type ShownRun } from '../../src/leaderboard/sent-run.ts';
import { PLAYER_1 } from '../../src/config/players.ts';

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
    'grid_racer',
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
/** Whatever is on its way to the leaderboard is there. */
const arrived = async ({ game }: BareGame) => {
  while (game.gauntlet.leaderboard.sending === 'sending') await sleep(1);
};
/** What was last sent to the service. */
const lastSent = () => asked.findLast((a) => a.body)!.body;
/** What the service says of a day that it has a run for, with nobody on its list. */
const unlisted = (day: number, today: number) => ({ today, left: HOUR, run: { ...RUN, day }, runs: [] });
/** What the service says once the next day has begun: its run, for which everyone flies the Red Marlin. */
const tomorrow = () => ({ today: DAY + 1, left: HOUR, run: { ...RUN, day: DAY + 1, ship: 'red_marlin' }, runs: [] });
/** This device's clock stands at this time. */
const setClock = (t: TestContext, at: number) => t.mock.method(Date, 'now', () => at);
/**
 * From here the service keeps to itself what it has to say of a day. What this returns makes it say it, of the day
 * that was asked for (`'today'`: asked for with no day).
 */
function holdDays(): (day: number | 'today', said: object) => void {
  const { fetch } = globalThis,
    waiting = new Map<number | 'today', (said: object) => void>();
  globalThis.fetch = async (at, init) => {
    const url = new URL(String(at)),
      day = url.searchParams.get('day');
    if (url.origin === location.origin) return fetch(at, init);
    const said = await new Promise<object>((resolve) => {
      waiting.set(day === null ? 'today' : Number(day), resolve);
    });
    return new Response(JSON.stringify(said));
  };
  return (day, said) => waiting.get(day)!(said);
}
/** The game with today's run picked, somebody at the keys. `wins`: how many they try for. */
async function openToday(wins?: number): Promise<BareGame> {
  const p = await openReleased(wins);
  p.game.gauntlet.setToday(true);
  void p.game.gauntlet.daily.loadToday(); // (the screen's own effect: they don't run here)
  await loaded(p);
  return p;
}

test('the menu shows the ship and the map that everyone flies today', async () => {
  const p = await openToday();
  p.assertSays(
    'players',
    'Nova Ascendant',
    'Everyone flies this ship today',
    "Today's map1Iron Swarm",
    '4Boss: The Kraken',
    '8Boss: The flagship',
  );
});

/** Another ship was picked while today's run was, and the fight started. */
async function flyingToday(): Promise<BareGame> {
  const p = await openToday();
  p.game.choose(PLAYER_1, 'red_marlin');
  p.game.startMatch();
  return p;
}

test("today's run has the ship, opponents and seed that everyone has, whatever was picked", async () => {
  const { game } = await flyingToday(),
    run = game.gauntlet.run!;
  assert.deepEqual([run.base.id, run.seed, run.opponents.map((s) => s.id)], [RUN.ship, RUN.seed, RUN.opponents]);
  assert.deepEqual(
    game.world!.ships.map((s) => s.cfg.id),
    [RUN.ship, RUN.opponents[0]],
  );
});

test("a start of today's run is counted", async () => {
  await flyingToday();
  assert.ok(counted.includes('gauntlet/daily'));
});

test("back from today's run, a run of one's own has the ship that was picked", async () => {
  const { game } = await flyingToday();
  game.showMenu();
  game.gauntlet.setToday(false);
  game.startMatch({ seed: 5 });
  assert.deepEqual([game.gauntlet.run!.base.id, game.gauntlet.run!.seed, game.gauntlet.runOf], ['red_marlin', 5, null]);
});

test("the usage service is told that it was today's run", async () => {
  const p = await openToday(),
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

/** The upgrades that are offered after each win, in a run of today's ship where these offers are taken. */
function offersOf(config: BareGame['game']['config'], picks: number[]): string[][] {
  const run = new GauntletRun(config.ships.find((s) => s.id === RUN.ship)!, config, 77);
  return picks.map((pick) => {
    run.finishFight(run.ship.crew);
    const offered = run.offers.flatMap((o) => ('upgrade' in o && !o.upgrade.graft ? [o.upgrade.id] : []));
    run.take(pick);
    return offered;
  });
}
const notAmong = (ids: string[], others: string[]) => ids.filter((id) => !others.includes(id));
/** Two players of one run, who take other offers. */
async function twoPlayers() {
  const {
    game: { config },
  } = await openGame();
  return { config, a: offersOf(config, [0, 0, 0, 0]), b: offersOf(config, [2, 1, 2, 1]) };
}

test('players of the same run are first offered the same upgrades', async () => {
  const { config, a, b } = await twoPlayers();
  assert.deepEqual([a[0].length, a[0]], [config.gauntlet.choices, b[0]]);
});

test("later offers differ only by what one of the players can't take any more", async () => {
  const { a, b } = await twoPlayers();
  a.forEach((ids, i) => assert.ok(notAmong(ids, b[i]).length <= i, `win ${i + 1}`));
});

test('an upgrade that is new in the game does not change what else is offered', async () => {
  const { config, a } = await twoPlayers(),
    { gauntlet } = config,
    upgrades = [{ ...gauntlet.upgrades[0], id: 'brand-new' }, ...gauntlet.upgrades];
  const more = offersOf({ ...config, gauntlet: { ...gauntlet, upgrades } }, [0])[0];
  assert.deepEqual(notAmong(more, [...a[0], 'brand-new']), []);
});

test('a run of another seed has opponents too', async () => {
  const { config } = await twoPlayers();
  const run = new GauntletRun(config.ships.find((s) => s.id === RUN.ship)!, config, 78);
  assert.notDeepEqual(run.opponents, []);
});

/** What a ship had for an id before it was renamed, if it was. */
const oldIdOf = (id: string): string => Object.entries(RENAMED_SHIPS).find(([, is]) => is === id)?.[0] ?? id;

test('each try is sent with its day and a number of its own, and comes to the same when it is played again', async () => {
  // (one story: the run takes seconds to fly, and again each time that it is played)
  const p = await openToday(Infinity),
    { game } = p;
  game.setMyName('Sean');
  flyRun(p, 4);
  assert.ok(game.gauntlet.run!.won > 2, 'the seed of RUN brings a long run');
  const sent = game.gauntlet.toSend!;
  assert.deepEqual([sent.day, sent.seed, sent.ship], [DAY, 4, RUN.ship]);
  assert.deepEqual(asSentRun(lastSent()), sent, 'by itself');
  const { points, won } = playRun(game.config, { ...sent, of: RUN });
  assert.deepEqual([points, won], [sent.points, game.gauntlet.run!.won]);
  const drawnEarlier = { ...RUN, opponents: RUN.opponents.map(oldIdOf) };
  assert.equal(playRun(game.config, { ...sent, of: drawnEarlier }).points, points, 'drawn before ships were renamed');
  assert.throws(() => playRun(game.config, sent), /that day/);
  assert.throws(() => playRun(game.config, { ...sent, of: { ...RUN, day: DAY - 1 } }), /that day/);
  await arrived(p);
  assert.equal(p.text('send-run'), '', 'which is nothing to tell the player of');
  game.gauntlet.leaderboard.nextRun();
  game.gauntlet.send();
  await arrived(p);
  p.assertSays('send-run', "The day's leaderboard shows your best run"); // (once they press the button)
  p.assertSays('announcer', "The day's leaderboard shows your best run");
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

const goBack = (daily: BareGame['game']['gauntlet']['daily'], times: number) => {
  for (let i = 0; i < times; i++) daily.go(-1);
};

test('the lists go back as many days as are kept, and no further', async () => {
  const { game } = await openToday();
  goBack(game.gauntlet.daily, 20);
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
  assert.equal(p.ariaDisabled('id="btn-fight"'), 'true');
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
  setClock(t, game.gauntlet.daily.ends + 1);
  days = tomorrow;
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

/** An open menu, and a service that has today's run for every day. */
async function openWithTheSameRunEveryDay(): Promise<BareGame> {
  days = (day = DAY) => unlisted(day, DAY);
  return openToday();
}
/** The same, looking back at the day before. */
async function lookingBack(): Promise<BareGame> {
  const p = await openWithTheSameRunEveryDay();
  p.game.gauntlet.daily.go(-1);
  await loaded(p);
  return p;
}
/** The menu stays open as the day ends. */
async function endTheDay(t: TestContext, p: BareGame): Promise<void> {
  setClock(t, p.game.gauntlet.daily.ends + 1);
  days = tomorrow;
  asked = [];
  p.tick(5);
  await loaded(p);
}
function assertShowsTheNewDay(p: BareGame): void {
  assert.equal(asked.length, 1);
  p.assertSays('players', 'Red Marlin', 'Everyone flies this ship today');
  p.board().assertSays('leaderboard', `Today, ${dayName(DAY + 1)}`, 'Next run in 1 h');
  p.assertSays('announcer', "Today's run: you fly the Red Marlin. The map: Iron Swarm, then ");
}

test('an open menu asks nothing while the day lasts', async () => {
  const p = await openWithTheSameRunEveryDay();
  asked = [];
  p.tick(5);
  assert.deepEqual(asked, []);
});

test('an open menu that looks back asks nothing while the day lasts', async () => {
  const p = await lookingBack();
  asked = [];
  p.tick(5);
  assert.deepEqual(asked, []);
});

test('a menu that stays open on today moves on when the day ends', async (t) => {
  const p = await openWithTheSameRunEveryDay();
  await endTheDay(t, p);
  assertShowsTheNewDay(p);
});

test('a menu that stays open on the day before moves on when the day ends', async (t) => {
  const p = await lookingBack();
  await endTheDay(t, p);
  assertShowsTheNewDay(p);
});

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

/** The day before turns out to be gone: the service says so, and that it is the next day. */
async function dayGone(): Promise<BareGame> {
  const p = await openToday(),
    { daily } = p.game.gauntlet;
  days = (day = DAY + 1) => (day === DAY - 1 ? 400 : unlisted(day, DAY + 1));
  daily.go(-1);
  await loaded(p);
  return p;
}
/** After that, that day was looked at again and could not be loaded. */
async function dayFailed(): Promise<BareGame> {
  const p = await dayGone();
  days = () => new Error('offline');
  p.game.gauntlet.daily.go(-2);
  await loaded(p);
  return p;
}
/** From today the player looks back at that day once more, and the service has not answered yet. */
async function tryingTheDayAgain() {
  const p = await dayFailed(),
    { daily } = p.game.gauntlet;
  days = () => ({ today: DAY + 1, left: HOUR, run: null, runs: [] });
  daily.go(2);
  await loaded(p);
  const say = holdDays();
  daily.go(-2);
  await answered();
  return { p, say };
}

test('a day that has gone leads back to today', async () => {
  const { daily } = (await dayGone()).game.gauntlet;
  assert.deepEqual([daily.day, daily.today, daily.down], [DAY + 1, DAY + 1, false]);
});

test('a day that could not be loaded says so', async () => {
  const p = await dayFailed();
  p.board().assertSays('leaderboard', "can't be reached right now. Try again");
});

test('another try at a day that failed says that it is loading', async () => {
  const { p } = await tryingTheDayAgain();
  p.board().assertSays('leaderboard', 'Loading…');
});

test('a day that failed before is shown when another try gets it', async () => {
  const { p, say } = await tryingTheDayAgain();
  say(DAY - 1, { today: DAY + 1, left: HOUR, run: null, runs: [] });
  await loaded(p);
  p.board().assertSays('leaderboard', 'Nobody is on the list of that day');
});

/** The next day has begun, and the service answers only when it is asked for a day by its number. */
function onlyEarlierDaysCanBeReached(): void {
  days = (day) => (day === undefined ? new Error('offline') : unlisted(day, DAY + 1));
}

test("while today's run can't be loaded, the player is left alone with an earlier day", async (t) => {
  const p = await openToday(),
    { daily } = p.game.gauntlet;
  setClock(t, daily.ends + 1);
  onlyEarlierDaysCanBeReached();
  daily.go(-1);
  await loaded(p);
  p.tick();
  await loaded(p);
  assert.deepEqual([daily.day, daily.down, daily.listDown], [DAY - 1, true, false]);
  p.assertSays('players', "can't be reached right now. Try again");
  p.board().assertSays('leaderboard', 'Nobody is on the list of that day');
});

/** The player looked back two days, one after the other, and the first answer has come, which says it is today. */
async function firstAnswerIsLate() {
  const p = await openToday(),
    { daily } = p.game.gauntlet,
    say = holdDays();
  daily.go(-1);
  await answered();
  daily.go(-1);
  await answered();
  say(DAY - 1, unlisted(DAY - 1, DAY));
  await answered();
  return { p, daily, say };
}

test('an answer that comes late changes nothing about the day on show', async () => {
  const { daily } = await firstAnswerIsLate();
  assert.deepEqual([daily.day, daily.loading], [DAY - 2, true], 'still on the way');
});

test('an answer that says it is an earlier day than was known is not believed about that', async () => {
  const { p, daily, say } = await firstAnswerIsLate();
  say(DAY - 2, unlisted(DAY - 2, DAY - 1));
  await loaded(p);
  assert.equal(daily.today, DAY, 'it does not become yesterday again');
});

/** The day ends while the menu looks back, and an hour later it asks for the new day again, with no answer yet. */
async function newDayOnItsWay(t: TestContext) {
  const p = await openToday(),
    { daily } = p.game.gauntlet;
  daily.go(-1);
  await loaded(p);
  const ended = daily.ends + 1;
  setClock(t, ended);
  days = () => new Error('offline');
  p.tick();
  await loaded(p);
  assert.equal(daily.down, true);
  setClock(t, ended + HOUR);
  const say = holdDays();
  p.tick();
  await answered();
  return { p, daily, say };
}

test('an arrow pressed while the new day loads in the background is obeyed at once', async (t) => {
  const { p, daily, say } = await newDayOnItsWay(t);
  daily.go(1);
  p.board().assertSays('leaderboard', dayName(DAY)); // (to today, which is loading already)
  daily.go(-2);
  await answered();
  say('today', unlisted(DAY + 1, DAY + 1));
  await answered();
  assert.deepEqual([daily.day, daily.down, daily.run?.day], [DAY - 2, false, DAY + 1]);
  say(DAY - 2, unlisted(DAY - 2, DAY + 1));
  await loaded(p);
  p.board().assertSays('leaderboard', dayName(DAY - 2));
});

test("today's run is seen when it comes, also after the day that was asked for later", async (t) => {
  const p = await openToday(),
    { daily } = p.game.gauntlet;
  setClock(t, daily.ends + 1);
  const say = holdDays();
  p.tick();
  await answered();
  daily.go(-1);
  await answered();
  say(DAY - 1, unlisted(DAY - 1, DAY + 1));
  await loaded(p);
  say('today', unlisted(DAY + 1, DAY + 1));
  await answered();
  p.assertSays('players', 'Nova Ascendant', 'Everyone flies this ship today');
  p.board().assertSays('leaderboard', dayName(DAY - 1));
});

/** The run on today's list is known to be deleted. */
async function shownRunGone(): Promise<BareGame> {
  const p = await openToday();
  p.board().assertSays('leaderboard', 'Ann');
  p.game.gauntlet.leaderboard.gone.add(SHOWN.id);
  p.game.render();
  return p;
}
const deletionDone = async ({ game }: BareGame) => {
  while (game.gauntlet.leaderboard.deleting === 'deleting') await sleep(1);
};

test("deleted runs leave the day's list at once", async () => {
  const p = await shownRunGone();
  p.board().assertNeverSays('leaderboard', 'Ann');
});

test("the day's list is loaded again after runs are deleted", async () => {
  const p = await shownRunGone();
  asked = [];
  p.game.gauntlet.deleteSent();
  await deletionDone(p);
  await loaded(p);
  assert.deepEqual(
    asked.map((a) => a.url),
    ['/runs/daily'],
  );
});

/** From here the service answers whatever is sent to it with this error. */
function refuseSends(error: string): void {
  const { fetch } = globalThis;
  globalThis.fetch = async (at, init) =>
    init?.method === 'POST' ? new Response(JSON.stringify({ error })) : fetch(at, init);
}
/** A run of today was sent, by a device whose clock is a month ahead, and the service said it was full. */
async function sentOnAWrongClock(t: TestContext) {
  const p = await openToday(),
    { leaderboard } = p.game.gauntlet,
    run: SentRun = { release: 'a'.repeat(40), ship: RUN.ship, seed: 9, picks: [], keys: 'AA==', points: 5, day: DAY };
  setClock(t, Date.now() + 30 * 24 * HOUR);
  refuseSends('full');
  await leaderboard.send(run, 'Ann');
  t.after(() => leaderboard.stop());
  return { leaderboard, run };
}

test("a run is not given up as too old because this device's clock says so", async (t) => {
  const { leaderboard, run } = await sentOnAWrongClock(t);
  assert.equal(leaderboard.sent.has(run), true);
});

test('a run is given up as too old when the service says that its day is over', async (t) => {
  const { leaderboard, run } = await sentOnAWrongClock(t);
  refuseSends('day-over');
  await leaderboard.resend('Ann');
  assert.deepEqual([leaderboard.unsent.find(run)?.over, leaderboard.sent.has(run)], ['old', false]);
});

test('the secrets of daily runs are forgotten with their days, and the others are kept', async () => {
  const p = await openToday(),
    { game } = p,
    run = { release: 'a'.repeat(40), ship: RUN.ship, picks: [], keys: 'AA==', points: 5 };
  const { sent } = game.gauntlet.leaderboard;
  sent.secretOf({ ...run, seed: 1, day: DAY - DAYS_KEPT });
  sent.secretOf({ ...run, seed: 2, day: DAY - DAYS_KEPT + 1 });
  sent.secretOf({ ...run, seed: 3, day: undefined });
  await game.gauntlet.daily.loadToday();
  assert.deepEqual(
    sent.read().map((s) => s.seed),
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

/** Today's run was picked with the first player's own key. */
async function pickedByKey() {
  const p = await openReleased(),
    { secondary, down } = p.game.config.controls.players[0];
  p.press(secondary);
  return { p, game: p.game, secondary, down: down! };
}

test("a player's own key picks today's run", async () => {
  const { game } = await pickedByKey();
  assert.equal(game.gauntlet.today, true);
});

test("with today's run picked, no key picks a ship from the list that is out of sight", async () => {
  const { p, game, down } = await pickedByKey(),
    { ship } = game.picks[0];
  p.press(down);
  assert.equal(game.picks[0].ship, ship);
});

test("that today's run was picked is remembered", async () => {
  const { game } = await pickedByKey();
  assert.deepEqual([game.localChoices.today, parseLocalChoices(JSON.stringify(game.localChoices)).today], [true, true]);
});

test("a remembered choice of today's run that makes no sense is left out", () => {
  assert.equal(parseLocalChoices('{"today":1}').today, undefined);
});

test("the same key again goes back to a ship of one's own", async () => {
  const { p, game, secondary } = await pickedByKey();
  p.press(secondary);
  assert.equal(game.gauntlet.today, false);
});

const GOOD_DAY = { today: DAY, left: 5, run: RUN, runs: [SHOWN] };

test('what a service says of a day is believed', () => assert.deepEqual(readDay(GOOD_DAY).run, RUN));

test('a service may have no run for a day', () => assert.equal(readDay({ ...GOOD_DAY, run: null }).run, null));

for (const [what, bad] of [
  ['nothing', null],
  ['only a list', { runs: [] }],
  ['a day with less than no time left', { ...GOOD_DAY, left: -1 }],
  ['a day with no list', { ...GOOD_DAY, runs: null }],
  ['a run with no opponents', { ...GOOD_DAY, run: { ...RUN, opponents: [] } }],
  ['a run whose ship is a number', { ...GOOD_DAY, run: { ...RUN, ship: 5 } }],
] as const) {
  test(`a service that says ${what} is not believed`, () => assert.throws(() => readDay(bad)));
}

const dayRun = (at: number, points: number) => ({
  at,
  ship: RUN.ship,
  points,
  won: 1,
  of: 8,
  upgrades: [],
  repairs: 0,
});
/** Runs of as many days as are kept: two of the first day, and one of each day after. */
function runsOfAllKeptDays(): ReturnType<typeof saveDayRun> {
  let all = saveDayRun(1, dayRun(1, 10), []);
  all = saveDayRun(1, dayRun(2, 20), all);
  for (let day = 2; day <= DAYS_KEPT; day++) all = saveDayRun(day, dayRun(day * 10, 5), all);
  return all;
}

test('the browser keeps the runs of a day, the best first', () => {
  const all = runsOfAllKeptDays();
  assert.deepEqual([all.length, all.at(-1)!.runs.map((r) => r.points)], [DAYS_KEPT, [20, 10]]);
});

test('a run of one day more than are kept pushes out the oldest day', () => {
  const all = saveDayRun(DAYS_KEPT + 1, dayRun(99, 5), runsOfAllKeptDays());
  assert.deepEqual([all.length, all.at(-1)!.day], [DAYS_KEPT, 2]);
});

test('saved days that make no sense are left out', () => {
  assert.deepEqual(parseDayRuns('[{"day":"x"},null,{"day":3,"runs":5}]'), [{ day: 3, runs: [] }]);
});

test('no more days are loaded than are kept', () => assert.deepEqual(loadDayRuns().length <= DAYS_KEPT, true));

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

test("a day's run that was drawn before its ships were renamed is flown with those ships", () => {
  const drawn = { ...RUN, ship: 'scrap_krusha', opponents: ['grid_lightjet', 'hex_bloom'] };
  const { ship, opponents } = readDay({ ...GOOD_DAY, run: drawn }).run!;
  assert.deepEqual([ship, opponents], ['scrap_crusher', ['grid_racer', 'hex_bloom']]);
});

test("a day's run of two that was drawn before the second ship was renamed is flown with that ship", () =>
  assert.equal(readDay({ ...GOOD_DAY, run: { ...RUN, partner: 'psion_arbiter' } }, true).run!.partner, 'storm_herald'));
