// The shared leaderboard on the gauntlet's screens (src/leaderboard/leaderboard.ts, src/gauntlet/ui/run-lists.tsx and send-run.tsx), in the real game. (Its service: unit/services/leaderboard/cloudflare/worker.test.ts.)
import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { clearReports, errors, logs } from '../../unit/src/telemetry/fakes/reports.ts'; // (first: see there)
import { setTimeout as sleep } from 'node:timers/promises';
import { openGame, words, type BareGame } from '../support/bare-game.ts';
import { openReleased } from '../support/gauntlet-player.ts';
import { htmlOf } from '../support/react.ts';
import { Leaderboard, LEADERBOARD_URL, shownRuns } from '../../src/leaderboard/leaderboard.ts';
import {
  asSentRun,
  hashOf,
  MARK_LENGTH,
  SEASON,
  SEASON_NEWS,
  type SentRun,
  type ShownRun,
} from '../../src/leaderboard/sent-run.ts';

const RUN: ShownRun = {
  id: 3,
  name: 'Ann',
  ship: 'talon_interceptor',
  points: 300,
  won: 2,
  of: 8,
  upgrades: ['gyros'],
  repairs: 1,
  at: 5,
  balance: 3,
};

/** What the service was asked, and the answer it gives next (an Error: it can't be reached). */
let asked: { url: string; method: string; type: string | null; body: any }[] = [];
let answer: { status?: number; body: unknown } | Error;
const { fetch } = globalThis;
beforeEach(() => {
  asked = [];
  answer = { body: { runs: [RUN] } };
  globalThis.fetch = async (url, init) => {
    asked.push({
      url: String(url),
      method: init?.method ?? 'GET',
      type: new Request(url, init).headers.get('content-type'),
      body: init?.body && JSON.parse(String(init.body)),
    });
    assert.ok(init?.signal, 'a service that never answers is given up on');
    if (answer instanceof Error) throw answer;
    return new Response(typeof answer.body === 'string' ? answer.body : JSON.stringify(answer.body), {
      status: answer.status ?? 200,
    });
  };
});
afterEach(() => {
  globalThis.fetch = fetch;
});

/** Wait until the answer has been read, which takes a few turns of Node's loop. */
const answered = async (waiting: () => boolean) => {
  while (waiting()) await sleep(1);
};

/** A game as released, on the result of a run that was lost after one win. (The fights are cut short: no run is played again here.) */
async function finishedRun(name = '') {
  const p = await openReleased();
  p.game.setMyName(name);
  winAndLose(p);
  return p;
}
function winAndLose(p: BareGame): void {
  p.game.startMatch({ seed: 1 });
  p.destroy(1);
  p.game.gauntlet.choose(0);
  p.game.gauntlet.choose(0); // (the way)
  p.destroy(0);
  asked = asked.filter((a) => a.method === 'POST'); // (the list that its place is told from: asked for below)
  assert.deepEqual([p.game.state, p.game.gauntlet.run!.won], ['over', 1]);
}
const SENDING = (p: BareGame) => () => p.game.gauntlet.leaderboard.sending === 'sending';
/** A name is typed on the result screen, the button is pressed, and the run is on its way. */
async function onItsWay() {
  const p = await finishedRun();
  p.game.setMyName('Sean');
  answer = { status: 202, body: { taken: true } };
  p.game.gauntlet.send();
  return p;
}
/** The same once the service has taken it. */
async function sent() {
  const p = await onItsWay();
  await answered(SENDING(p));
  return p;
}

test('without a name, nothing is said of a finished run unasked', async () => {
  const p = await finishedRun();
  assert.equal(p.game.gauntlet.leaderboard.sending, null);
});

test('a run is not sent under a name that is none', async () => {
  const p = await finishedRun();
  p.game.setMyName('Player 1'); // which is no name
  p.game.gauntlet.send();
  assert.equal(asked.length, 0);
  p.assertSays('send-run', 'Type a name first');
});

test('while a run is on its way, the button is off but keeps the focus', async () => {
  const p = await onItsWay();
  assert.equal(p.ariaDisabled('id="btn-send-run"'), 'true');
  assert.equal(p.disabled('id="btn-send-run"'), false, 'which would lose the focus, and the next Enter starts a run');
});

test('nobody is typing in the name box as the answer takes it away, because it goes with the press', async () => {
  assert.ok(!(await onItsWay()).shows('run-name'));
});

test('a finished run is sent once, however often the button is pressed', async () => {
  const p = await onItsWay();
  p.game.gauntlet.send();
  await answered(SENDING(p));
  p.game.gauntlet.send();
  assert.equal(asked.length, 1);
});

test('a run is sent as plain text, under the name typed on the result screen', async () => {
  const p = await sent();
  assert.equal(
    asked[0].type,
    'text/plain;charset=UTF-8',
    'a browser asks first before it sends anything else, which the service refuses',
  );
  assert.deepEqual([asked[0].url, asked[0].method, asked[0].body.name], [LEADERBOARD_URL, 'POST', 'Sean']);
  assert.deepEqual(asSentRun(asked[0].body), p.game.gauntlet.toSend);
});

test('once a run is taken, the result says so, and has neither button nor name box', async () => {
  const p = await sent();
  assert.ok(
    p
      .text('send-run')
      .startsWith('Sent! It should appear on the leaderboard within a few minutes if it makes the best 100.'),
    p.text('send-run'),
  );
  p.assertSays('announcer', 'Sent! ');
  assert.ok(!p.shows('btn-send-run') && !p.shows('run-name'));
});

test('the announcement stays over the replay, so that a screen reader hears it once', async () => {
  const p = await sent();
  p.press('KeyR');
  p.tickUntil(() => p.game.overlay === 'replay', 600);
  p.assertSays('announcer', 'Sent! ');
});

test('the result of a duel afterwards says nothing of the run that was sent', async () => {
  const p = await sent(),
    { game } = p;
  p.press('Escape');
  game.setMode('duel');
  p.press('Enter');
  p.destroy(1);
  assert.equal(game.overlay, 'over');
  p.assertNeverSays('announcer', 'Sent! ');
});

test('the next run has not been sent', async () => {
  const p = await sent();
  p.game.startMatch({ seed: 3 });
  assert.equal(p.game.gauntlet.leaderboard.sending, null);
});

test('a run with nothing won has nothing to send', async () => {
  answer = { body: { taken: true } };
  const p = await finishedRun('Sean');
  await answered(SENDING(p));
  asked = [];
  p.game.startMatch({ seed: 3 });
  p.destroy(0);
  assert.ok(!p.shows('send-run'));
  assert.equal(asked.length, 0);
});

/** A run finished with a name, which the service takes. It is on its way. */
async function goingByItself() {
  answer = { status: 202, body: { taken: true } };
  return finishedRun('Sean');
}
/** After that run arrived, it is sent again, and the service answers like this. */
async function sentAgain(said: typeof answer) {
  const p = await goingByItself(),
    { gauntlet } = p.game;
  await answered(SENDING(p));
  gauntlet.leaderboard.nextRun();
  answer = said;
  gauntlet.send(true);
  await answered(SENDING(p));
  return p;
}
/** The result says nothing of the run, and asks for nothing. */
function assertQuiet(p: BareGame): void {
  assert.equal(p.text('send-run'), '');
  for (const word of ['Sending', 'Sent', 'sent already']) p.assertNeverSays('announcer', word);
  assert.ok(!p.shows('btn-send-run') && !p.shows('run-name'));
}

test('with a name, a finished run is sent by itself', async () => {
  const p = await goingByItself();
  assert.deepEqual([asked.length, asked[0].body.name], [1, 'Sean']);
  assert.deepEqual(asSentRun(asked[0].body), p.game.gauntlet.toSend);
});

test('a run that sends itself says nothing, on its way or once taken', async () => {
  const p = await goingByItself();
  assertQuiet(p);
  await answered(SENDING(p));
  assert.equal(p.game.gauntlet.leaderboard.sending, 'taken');
  assertQuiet(p);
});

test('a run that sends itself and turns out to be there already says nothing', async () => {
  assertQuiet(await sentAgain({ status: 409, body: { error: 'sent-before' } }));
});

test('what goes wrong with a run that sends itself is said', async () => {
  const p = await sentAgain(new Error('offline'));
  p.assertSays('send-run', "can't be reached");
  p.assertSays('announcer', "can't be reached");
});

test('once something was said to go wrong, so is that the run arrived after all', async () => {
  const p = await sentAgain(new Error('offline'));
  answer = { status: 202, body: { taken: true } };
  await p.game.gauntlet.leaderboard.resend('Sean');
  assert.ok(p.text('send-run').startsWith('Sent! '), p.text('send-run'));
  p.assertSays('announcer', 'Sent! ');
});

const BAD_NAME = { status: 400, body: { error: 'name' } };

test('a name that the leaderboard refuses brings the box for another, and the button', async () => {
  const p = await sentAgain(BAD_NAME);
  assert.ok(p.shows('btn-send-run') && p.shows('run-name'));
});

test('a refused run is sent under the next name typed, and the button keeps the focus', async () => {
  const p = await sentAgain(BAD_NAME);
  answer = { status: 202, body: { taken: true } };
  p.game.setMyName('Bob');
  p.game.gauntlet.send();
  assert.ok(p.shows('btn-send-run'));
  await answered(SENDING(p));
  assert.equal(asked.at(-1)!.body.name, 'Bob');
});

/** Press the button, with this to come of it, and give what the result then says. */
async function press(p: BareGame, next: typeof answer): Promise<string> {
  answer = next;
  p.game.gauntlet.send();
  await answered(SENDING(p));
  return p.text('send-run');
}
/** The result of a run that was sent by the button, and this came of it. */
async function refused(said: typeof answer) {
  const p = await finishedRun();
  p.game.setMyName('Sean');
  return { p, says: await press(p, said) };
}
type Failure = [what: string, said: typeof answer, words: string];
/** After these, the run can be sent again. */
const NOT_TAKEN: Failure[] = [
  ["that can't be reached", new Error('offline'), "can't be reached"],
  ['that answers with a page', { status: 502, body: '<html>Bad gateway' }, "can't be reached"],
  ['that fails in a new way', { status: 500, body: { error: 'something new' } }, "can't be reached"],
  ['that was sent to too often', { status: 429, body: { error: 'too-often' } }, 'sent by itself in a minute'],
  ['that is full', { status: 503, body: { error: 'full' } }, 'sent by itself later'],
  ['that refuses the name', BAD_NAME, 'Try another'],
];
/** After these, there is no point. */
const FOR_GOOD: Failure[] = [
  ['that has the run', { status: 409, body: { error: 'sent-before' } }, 'sent already'], // (the first answer may have got lost)
  ['that can never take the run', { status: 400, body: { error: 'not-a-run' } }, "can't take this run"],
];
for (const [what, said, words] of [...NOT_TAKEN, ...FOR_GOOD]) {
  test(`a run sent to a leaderboard ${what} is told why it was not taken`, async () => {
    const { says } = await refused(said);
    assert.ok(says.includes(words), says);
  });
}

/** Press the button once for each of these to come of it. */
async function pressForEach(p: BareGame, failures: Failure[]): Promise<void> {
  for (const [, said] of failures) await press(p, said);
}

test('a run that was not taken can be sent again and again', async () => {
  const p = await finishedRun();
  p.game.setMyName('Sean');
  await pressForEach(p, NOT_TAKEN);
  assert.equal(asked.length, 6);
});

test('there is nothing to press for a run that goes by itself', async () => {
  const { p } = await refused({ status: 503, body: { error: 'full' } });
  assert.ok(!p.shows('btn-send-run'));
});

test('a refused name leaves the button to send the run with another', async () => {
  const { p } = await refused(BAD_NAME);
  assert.ok(p.shows('btn-send-run'));
});

for (const error of ['sent-before', 'not-a-run']) {
  test(`there is no button left after the answer "${error}"`, async () => {
    const { p } = await refused({ status: 400, body: { error } });
    assert.ok(!p.shows('btn-send-run'));
  });
}

test('an answer about the last run says nothing about the next', async () => {
  const p = await finishedRun(),
    { game } = p;
  game.setMyName('Sean');
  answer = { body: { taken: true } };
  const sending = game.gauntlet.leaderboard.send(game.gauntlet.toSend!, 'Sean');
  assert.equal(game.gauntlet.leaderboard.sending, 'sending');
  game.startMatch({ seed: 3 });
  await sending;
  assert.equal(game.gauntlet.leaderboard.sending, null);
});

/** A list that has been loaded, though it was asked for again while that was under way. `drawn`: how often it changed. */
async function loaded() {
  let drawn = 0;
  const board = new Leaderboard(() => {
    drawn++;
  });
  const loading = board.load();
  void board.load();
  await loading;
  return { board, drawn };
}

test('the list is asked for once when it is looked at, though it is asked for again meanwhile', async () => {
  const { board, drawn } = await loaded();
  assert.deepEqual(
    asked.map((a) => a.url),
    [`${LEADERBOARD_URL}?season=${SEASON}`],
  );
  assert.deepEqual([board.runs, board.down, drawn], [[RUN], false, 2]);
});

test("a list that was loaded stays if it can't be loaded again", async () => {
  const { board } = await loaded();
  answer = new Error('offline');
  await board.load();
  assert.deepEqual([board.runs, board.down, board.loading], [[RUN], true, false]);
});

const NO_SEASON = { body: { error: 'season' }, status: 400 };
/** A list that the service refuses. `downs`: whether it was down, each time it changed. */
async function neverLoaded() {
  answer = NO_SEASON;
  const downs: boolean[] = [],
    board: Leaderboard = new Leaderboard(() => {
      downs.push(board.down);
    });
  await board.load();
  return { board, downs };
}

test("a list that was never there and can't be loaded is down", async () => {
  const { board } = await neverLoaded();
  assert.deepEqual([board.runs, board.down], [null, true]);
});

test('"Try again" stays, with the focus, until there is a list', async () => {
  const { board, downs } = await neverLoaded();
  await board.load();
  answer = { body: { runs: [] } };
  await board.load();
  assert.deepEqual(downs, [false, true, true, true, true, false]);
});

/** The shared leaderboard on the menu. `html` draws it anew. */
async function sharedList() {
  const { game } = await openGame(),
    { SharedRuns } = await import('../../src/gauntlet/ui/run-lists.tsx');
  return {
    game,
    board: game.gauntlet.leaderboard,
    html: () => htmlOf(SharedRuns, { g: game, two: false, className: '' }),
  };
}
const items = (html: string) => [...html.matchAll(/<li.*?<\/li>/gs)].map(([li]) => li);
const own = (html: string) => items(html).map((li) => li.includes('aria-current'));

test('the list says that it is loading', async () => {
  assert.ok(words((await sharedList()).html()).endsWith('Loading…'));
});

test("a list that can't be loaded says why there is none", async () => {
  const { board, html } = await sharedList();
  board.down = true;
  assert.ok(words(html()).includes("can't be reached right now. Try again"), words(html()));
});

test('an empty list says that nobody is on it', async () => {
  const { board, html } = await sharedList();
  board.runs = [];
  assert.ok(words(html()).includes('nobody is on its list yet'), words(html()));
});

test('an empty new season says why the list started anew', async () => {
  const { board, html } = await sharedList();
  board.runs = [];
  assert.ok(words(html()).includes(`Season ${SEASON} has begun`) && words(html()).includes(SEASON_NEWS), words(html()));
});

test('an empty new season offers the runs of the one before', async () => {
  const { board, html } = await sharedList();
  board.runs = [];
  assert.ok(words(html()).endsWith(`See the runs of season ${SEASON - 1}`), words(html()));
});

/** The player has gone back from the newest season, which has RUN, to the one before, which has these. */
const BEFORE: ShownRun[] = [
  { ...RUN, id: 8, name: 'Bea', balance: 2 },
  { ...RUN, id: 9, name: 'Cy', balance: 1 },
];
async function seasonBefore() {
  const list = await sharedList();
  await list.board.load();
  answer = { body: { runs: BEFORE } };
  list.board.go(-1);
  await answered(() => list.board.loading);
  return list;
}

test('going back a season asks for its runs', async () => {
  await seasonBefore();
  assert.equal(asked.at(-1)!.url, `${LEADERBOARD_URL}?season=${SEASON - 1}`);
});

test('an earlier season has its own runs and says which it is', async () => {
  const { board, html } = await seasonBefore();
  assert.deepEqual(board.runs, BEFORE);
  assert.ok(words(html()).startsWith(`‹Season ${SEASON - 1} · older rules›`), words(html()));
});

test('no run of an earlier season is dimmed for its balance version', async () => {
  const { board, html } = await seasonBefore();
  board.balance = 4;
  assert.deepEqual(entries(html()), [
    ['v2', false],
    ['v1', false],
  ]);
  assert.ok(!words(html()).includes('Balance is now'), words(html()));
});

test('there is no season after the newest or before the first', async () => {
  const { board } = await sharedList();
  board.go(1);
  assert.equal(board.season, SEASON);
  board.season = 1;
  board.go(-1);
  assert.equal(board.season, 1);
});

/** The answer about the newest season is held back until the test gives it. */
function holdTheNewestSeason() {
  const late = Promise.withResolvers<Response>(),
    usual = globalThis.fetch;
  globalThis.fetch = (url, init) => (String(url).endsWith(`=${SEASON}`) ? late.promise : usual(url, init));
  return late;
}
/** From here on, no answer comes about any season but the newest. */
function neverAnswerAboutOtherSeasons(): void {
  const usual = globalThis.fetch,
    never = new Promise<Response>(() => {});
  globalThis.fetch = (url, init) => (String(url).endsWith(`=${SEASON}`) ? usual(url, init) : never);
}

test('a season whose answer comes after the player went on does not take the place of the one on show', async () => {
  const { board } = await sharedList(),
    late = holdTheNewestSeason(),
    loading = board.load();
  answer = { body: { runs: BEFORE } };
  board.go(-1);
  await answered(() => board.loading);
  late.resolve(new Response(JSON.stringify({ runs: [RUN] })));
  await loading;
  assert.deepEqual(board.runs, BEFORE);
  board.season = SEASON;
  assert.deepEqual(board.runs, [RUN]);
});

test("a season that can't be reached once the player went on is not said of the one on show", async () => {
  const { board } = await sharedList(),
    late = holdTheNewestSeason(),
    loading = board.load();
  board.season = SEASON - 1;
  late.reject(new Error('offline'));
  await loading;
  assert.equal(board.down, false);
});

test('a load that fails once the player went on leaves the next one under way', async () => {
  const { board } = await sharedList(),
    late = holdTheNewestSeason(),
    loading = board.load();
  neverAnswerAboutOtherSeasons();
  board.go(-1);
  late.reject(new Error('offline'));
  await loading;
  assert.deepEqual([board.loading, board.down], [true, false]);
});

test('an earlier season with no runs is not said to have just begun', async () => {
  const { board, html } = await sharedList();
  board.season = SEASON - 1;
  board.runs = [];
  assert.ok(words(html()).endsWith('Nobody is on the list of that season.'), words(html()));
});

/** Which of the two arrows, back and on, lead nowhere. */
const deadEnds = (html: string) =>
  ['before', 'after'].filter((way) =>
    new RegExp(
      `<button[^>]*aria-label="The season ${way}"[^>]*aria-disabled="true"|<button[^>]*aria-disabled="true"[^>]*aria-label="The season ${way}"`,
    ).test(html),
  );

test('at the newest season only the arrow back leads somewhere', async () => {
  assert.deepEqual(deadEnds((await sharedList()).html()), ['after']);
});

test('at the first season only the arrow on leads somewhere', async () => {
  const { board, html } = await sharedList();
  board.season = 1;
  assert.deepEqual(deadEnds(html()), ['before']);
});

test('from an earlier season the player can go on to the newest', async () => {
  const { board } = await seasonBefore();
  board.go(1);
  assert.equal(board.season, SEASON);
});

test("that one season can't be reached is not said of the next", async () => {
  const { board } = await sharedList();
  answer = new Error('offline');
  await board.load();
  answer = { body: { runs: BEFORE } };
  board.go(-1);
  assert.equal(board.down, false);
});

test("that the list of one player can't be reached is not said of the list for two", async () => {
  const { board } = await sharedList();
  answer = new Error('offline');
  await board.load();
  answer = { body: { runs: [] } };
  const opening = board.open(true);
  assert.equal(board.down, false);
  await opening;
});

test('the next look at the leaderboard begins with the newest season', async () => {
  const { board } = await seasonBefore();
  board.leave();
  assert.equal(board.season, SEASON);
});

test('a player who is back from changing their name still has the season they left', async () => {
  const { board } = await seasonBefore();
  board.leftAt = 8;
  board.leave();
  assert.equal(board.season, SEASON - 1);
});

test("a list from before is still shown after it couldn't be loaded again", async () => {
  const { board, html } = await sharedList();
  board.runs = [RUN];
  board.down = true;
  assert.equal(items(html()).length, 1, words(html()));
});

/** A list with four runs, of which only the first is the player's: the same name and the same run as their best. */
async function fourRuns() {
  const list = await sharedList(),
    { id, name, ...best } = RUN;
  list.game.setMyName(name);
  list.game.gauntlet.bestRuns = [best];
  list.board.runs = [
    RUN,
    { ...RUN, id: 4, repairs: 0 },
    { ...RUN, id: 5, name: 'Bob' },
    { ...RUN, id: 6, ship: 'not_yet_made' },
  ];
  return list;
}

test("the list marks which entries are the player's own", async () => {
  assert.deepEqual(own((await fourRuns()).html()), [true, false, false, false]);
});

test('an entry says who flew which ship', async () => {
  const [first] = items((await fourRuns()).html());
  assert.ok(words(first).includes('Ann Talon Interceptor'), words(first));
});

test('an entry with a ship that this copy of the game lacks says so', async () => {
  const last = items((await fourRuns()).html())[3];
  assert.ok(words(last).includes("Ann A ship you don't have"), words(last));
});

/** The mark that the list shows for a run of `RUN`'s ship with this seed that was sent from this browser. */
const markOfSent = async (board: Leaderboard, seed: number) =>
  (await hashOf(board.sent.secretOf({ ship: RUN.ship, seed } as SentRun).secret)).slice(0, MARK_LENGTH);

test("runs sent from this browser stay the player's own under an earlier name", async () => {
  const { game, board, html } = await sharedList(),
    sentHere = await markOfSent(board, 1);
  answer = {
    body: {
      runs: [
        { ...RUN, name: 'Old name', mark: sentHere },
        { ...RUN, id: 4, mark: 'f'.repeat(MARK_LENGTH) },
        { ...RUN, id: 5 },
      ],
    },
  };
  game.setMyName('New name');
  await board.load();
  assert.deepEqual(own(html()), [true, false, false]);
});

/** Does this on a page with no `crypto.subtle`, as one that isn't served securely. */
async function withoutSubtleCrypto(act: () => Promise<unknown>): Promise<void> {
  const { subtle } = crypto;
  Object.defineProperty(crypto, 'subtle', { value: undefined, configurable: true });
  try {
    await act();
  } finally {
    Object.defineProperty(crypto, 'subtle', { value: subtle, configurable: true });
  }
}

test('a page that has no means to work out marks, as one not served securely, still has the list', async () => {
  const board = new Leaderboard(() => {});
  board.sent.secretOf({ ship: RUN.ship, seed: 1 } as SentRun);
  await withoutSubtleCrypto(() => board.load());
  assert.deepEqual([board.runs, board.down, board.isMine({ mark: RUN.mark })], [[RUN], false, false]);
});

/** A list with runs on several balance versions, in a copy of the game on version 4. */
async function versions() {
  const list = await sharedList();
  list.board.runs = [
    RUN,
    { ...RUN, id: 4, balance: 4 },
    { ...RUN, id: 5, balance: null },
    { ...RUN, id: 6, balance: 5 },
  ];
  list.board.balance = 4;
  return list;
}
/** The same without the run on version 5, which leaves this copy's version the newest. */
async function upToDate() {
  const list = await versions();
  list.board.runs = list.board.runs!.slice(0, 3);
  return list;
}
/** Each entry's version, and whether it is dimmed as older. */
const entries = (html: string) =>
  items(html).map((li) => [/ class="version[^>]*>(.*?)</.exec(li)?.[1] ?? null, li.includes(' older ')]);

test('each run says which balance version it was flown on, and those on older ones are dimmed', async () => {
  assert.deepEqual(entries((await versions()).html()), [
    ['v3', true],
    ['v4', true],
    [null, false],
    ['v5', false],
  ]);
});

test('a copy of the game that is behind says which balance version is the newest', async () => {
  const says = words((await versions()).html());
  assert.ok(says.includes('Balance is now v5Only v5 runs'), says);
});

test("with none newer on the list, the copy's own balance version is the newest", async () => {
  const { html } = await upToDate();
  assert.deepEqual(entries(html()), [
    ['v3', true],
    ['v4', false],
    [null, false],
  ]);
  assert.ok(words(html()).includes('Balance is now v4Only v4 runs'), words(html()));
});

test('with nothing older on the list, nothing is said of leaving runs out', async () => {
  const { board, html } = await upToDate();
  board.runs = board.runs!.slice(1);
  assert.ok(!html().includes('Only v4'), html());
});

test("a copy that can't tell its own balance version says nothing of it", async () => {
  const { board, html } = await upToDate();
  board.runs = board.runs!.slice(1);
  board.balance = null;
  assert.ok(!html().includes('Balance is now') && !html().includes(' older '), html());
});

test('the list shows 100 runs, though the service sends more', async () => {
  const { board, html } = await sharedList();
  board.runs = Array.from({ length: 150 }, (_, id) => ({ ...RUN, id }));
  assert.equal(items(html()).length, 100); // (the rest are for the newest version's own list)
});

test('entries that make no sense are left out of the list', () => {
  const junk = [null, 4, { ...RUN, name: 5 }, { ...RUN, points: -1 }, { ...RUN, upgrades: [{}] }, { ...RUN, id: '3' }];
  assert.deepEqual(shownRuns({ runs: [...junk, RUN, { ...RUN, balance: 'x' }] }), [RUN, { ...RUN, balance: null }]);
});

for (const [what, said] of [
  ['nothing', null],
  ['a text', 'x'],
  ['an answer with no runs', {}],
  ['a number in place of the runs', { runs: 5 }],
] as const) {
  test(`${what} is no list of runs`, () => assert.throws(() => shownRuns(said)));
}

/** The result of a released run, once the list it would go on has come. `runs`: what is on that list. */
async function placed(runs: ShownRun[] = [RUN]) {
  answer = { body: { runs } };
  const p = await finishedRun();
  await answered(() => p.game.gauntlet.listThen === 'loading');
  return p;
}

test('the result says where the run would stand this season', async () => {
  const p = await placed();
  p.assertSays(
    'over',
    'That would be 2nd this season.',
    `Ann · ${p.game.shipById(RUN.ship)!.name}`,
    '300',
    `This run · ${p.game.shipById(p.game.gauntlet.toSend!.ship)!.name}`,
  );
});

test("a season's list has every run of a player, so a better one of their own hides no place", async () => {
  const p = await placed([{ ...RUN, name: 'Sean' }]);
  p.game.setMyName('Sean');
  p.game.render();
  p.assertSays('over', 'That would be 2nd this season.');
});

test("a screen reader is told which of the runs around the place is the player's", async () => {
  const p = await placed(),
    marked = p.all('aria-current="true"').map(words);
  assert.ok(
    marked.some((row) => row.includes('This run')),
    marked.join(),
  );
  assert.ok(!marked.some((row) => row.includes('Ann')), marked.join());
});

test('a screen reader hears the place', async () => {
  const p = await placed();
  p.assertSays('announcer', 'That would be 2nd this season.');
});

test('a run that would not get on the list is told how far off it is', async () => {
  const p = await placed(Array.from({ length: 100 }, (_, i) => ({ ...RUN, id: i, points: 1e6 })));
  p.assertSays('over', 'short of the best 100 this season.');
});

test("a place that can't be looked up is said to be unknown", async () => {
  answer = new Error('offline');
  const p = await finishedRun();
  await answered(() => p.game.gauntlet.listThen === 'loading');
  p.assertSays('over', "can't be looked up right now");
});

test("a run that can't go on the leaderboard is given no place", async () => {
  const p = await openReleased();
  p.game.release = { ...p.game.release, id: 'dev' };
  winAndLose(p);
  p.assertNeverSays('over', 'That would be');
  assert.equal(p.game.gauntlet.listThen, null);
});

/** The addresses asked from here on, which the end of a run does not drop from them. */
function noteAddresses(): string[] {
  const urls: string[] = [],
    usual = globalThis.fetch;
  globalThis.fetch = (url, init) => {
    urls.push(String(url));
    return usual(url, init);
  };
  return urls;
}

test("the list asked for is this season's", async () => {
  answer = { body: { runs: [] } };
  const p = await openReleased(),
    urls = noteAddresses();
  winAndLose(p);
  assert.deepEqual(urls, [`${LEADERBOARD_URL}?season=${SEASON}`]);
});

test('while the list is on its way, that is said', async () => {
  const p = await finishedRun();
  p.assertSays('over', 'Looking up your place');
});

for (const sending of ['not-a-run', 'day-over'] as const) {
  test(`a run that is refused as "${sending}" is promised no place`, async () => {
    const p = await placed();
    p.game.gauntlet.leaderboard.sending = sending;
    p.game.render();
    p.assertNeverSays('over', 'That would be');
  });
}

test('a run deleted since the list came does not count', async () => {
  const p = await placed();
  p.game.gauntlet.leaderboard.gone.add(RUN.id);
  p.game.render();
  p.assertSays('over', 'That would be 1st this season.');
});

test('a list that comes after the next run has begun is left alone', async () => {
  const late = Promise.withResolvers<Response>();
  globalThis.fetch = () => late.promise;
  const p = await finishedRun();
  p.game.startMatch({ seed: 2 });
  late.resolve(new Response('{"runs":[]}'));
  await sleep(5); // lint-ok sleep: the list of the run before should not arrive
  assert.equal(p.game.gauntlet.listThen, null);
});

test("a screen reader hears that the place can't be looked up", async () => {
  answer = new Error('offline');
  const p = await finishedRun();
  await answered(() => p.game.gauntlet.listThen === 'loading');
  p.assertSays('announcer', "can't be looked up");
});

for (const sending of ['nameless', 'name'] as const) {
  test(`what is wrong with a ${sending} run's name takes the line of its place`, async () => {
    const p = await placed();
    p.game.gauntlet.leaderboard.sending = sending;
    p.game.render();
    assert.ok(!words(p.html('id="over"')).includes('That would be'));
  });
}

/** A leaderboard that has looked a place up once while offline, and then twice with an answer that makes no sense. */
async function lookedUpThrice() {
  clearReports();
  const board = new Leaderboard(() => {});
  answer = new Error('offline');
  await board.listNow();
  answer = { body: 'oops' };
  await board.listNow();
  await board.listNow();
}

test("a lookup that can't reach the service is logged, as the player can mend it", async () => {
  await lookedUpThrice();
  assert.equal(logs.length, 1);
});

test('an answer that makes no sense is reported once, also after the service could not be reached', async () => {
  await lookedUpThrice();
  assert.equal(errors.length, 1);
});

/** A leaderboard whose list has been asked for twice, and that got this both times. */
async function listAskedTwice(said: typeof answer) {
  clearReports();
  const board = new Leaderboard(() => {});
  answer = said;
  await board.load();
  await board.load();
  return board;
}

test('a list that the service breaks down over is left to the service to report', async () => {
  const board = await listAskedTwice({ status: 500, body: { error: 'broken' } });
  assert.deepEqual([errors.length, logs.length], [0, 0]);
  assert.ok(board.down);
});

test('a list that the service refuses is reported once, with its status', async () => {
  const board = await listAskedTwice({ status: 400, body: { error: 'season' } });
  assert.deepEqual(
    errors.map(({ err, tags }) => [err.message, tags.why]),
    [["The leaderboard can't be loaded", 'Error: Status 400']],
  );
  assert.ok(board.down);
});

test("a list that can't be read is reported, without what is in it", async () => {
  await listAskedTwice({ body: '{"runs":[{"id":1,"name":Ann Smith"}]}' });
  assert.deepEqual(
    errors.map(({ err, tags }) => [err.message, tags.why, String(err.cause)]),
    [["The leaderboard can't be loaded", 'Error: No JSON', 'Error: No JSON']],
  );
});

/** Every answer from here on is cut off on its way. */
function cutAnswersOff(): void {
  const lost = { start: (c: ReadableStreamDefaultController) => c.error(new Error('lost')) };
  globalThis.fetch = async () => new Response(new ReadableStream(lost));
}

test('a list that is cut off on its way is logged, as the player can mend it', async () => {
  cutAnswersOff();
  clearReports();
  await new Leaderboard(() => {}).load();
  assert.deepEqual([errors.length, logs.length], [0, 1]);
});

test("a lookup whose answer can't be read is reported, without what is in it", async () => {
  clearReports();
  answer = { body: '{"runs":[{"id":1,"name":Ann Smith"}]}' };
  await new Leaderboard(() => {}).listNow();
  assert.deepEqual(
    errors.map(({ err, tags }) => [tags.why, String(err.cause)]),
    [['Error: No JSON', 'Error: No JSON']],
  );
});

for (const [status, what, reports] of [
  [400, 'reported', ['Error: Status 400']],
  [500, 'left to the service to report', []],
] as const) {
  test(`a place that can't be looked up, with status ${status}, is ${what}`, async () => {
    clearReports();
    answer = { status, body: { error: 'broken' } };
    await new Leaderboard(() => {}).listNow();
    assert.deepEqual([errors.map(({ tags }) => tags.why), logs.length], [reports, 0]);
  });
}

test("a list that can't be reached is logged once, as the player can mend it", async () => {
  await listAskedTwice(new Error('offline'));
  assert.deepEqual([errors.length, logs.map((l) => l.line)], [0, ['The leaderboard could not be reached']]);
});

test('a run flown before its ship was renamed is shown with that ship', () =>
  assert.equal(shownRuns({ runs: [{ ...RUN, ship: 'grid_lightjet' }] })[0].ship, 'grid_racer'));

test('the ship that a partner flew before it was renamed is shown, and so is what they picked', () => {
  const partner = { ship: 'psion_arbiter', upgrades: ['graft:scrap_krusha'], repairs: 0 };
  assert.deepEqual(shownRuns({ runs: [{ ...RUN, partner }] })[0].partner, {
    ship: 'storm_herald',
    upgrades: ['graft:scrap_crusher'],
    repairs: 0,
  });
});
