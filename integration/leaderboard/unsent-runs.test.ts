// Runs that were sent to the shared leaderboard and didn't arrive: kept in the browser, and tried again by
// themselves (src/leaderboard/unsent-runs.ts, src/leaderboard/leaderboard.ts), until there is a button for it (src/gauntlet/ui/gauntlet-ui.tsx).
import { clearReports, counted, errors } from '../../unit/src/telemetry/fakes/reports.ts'; // (first: see there)
import { afterEach, beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame, type BareGame } from '../support/bare-game.ts';
import { openReleased } from '../support/gauntlet-player.ts';
import { MAX_HELD } from '../../src/leaderboard/held-runs.ts';
import { parseUnsent } from '../../src/leaderboard/unsent-runs.ts';
import type { SentRun } from '../../src/leaderboard/sent-run.ts';

const KEY = 'starMelee.unsentRuns';
const run = (seed: number, release = 'a'.repeat(40)): SentRun => ({
  release,
  ship: 'talon_interceptor',
  seed,
  picks: [0],
  keys: 'AAAA',
  points: 9,
});
/** When they were sent: just now. */
const AT = Date.now(),
  DAY = 24 * 60 * 60_000;
const saved = (...runs: object[]) => ({ [KEY]: JSON.stringify(runs) });
const inBrowser = (p: BareGame): any[] => JSON.parse(p.page.localStorage.getItem(KEY) ?? '[]');

/** The seed and name of each run sent, and what the service says to the next ones. */
let asked: [seed: number, name: string][] = [];
let answer: (seed: number, name: string) => object | Error | Promise<object>;
const down = () => new Error('offline'),
  taken = () => ({ taken: true });
const { fetch } = globalThis;
beforeEach(() => {
  asked = [];
  clearReports();
  answer = down;
  mock.timers.enable({ apis: ['setTimeout'] });
  globalThis.fetch = async (_url, init) => {
    const { seed, name } = JSON.parse(String(init!.body));
    asked.push([seed, name]);
    const said = await answer(seed, name);
    if (said instanceof Error) throw said;
    return said instanceof Response ? said : new Response(JSON.stringify(said));
  };
});
afterEach(() => {
  globalThis.fetch = fetch;
  mock.timers.reset();
});

/** Let the answers arrive. */
const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise(setImmediate);
};
const pass = async (seconds: number) => {
  mock.timers.tick(seconds * 1000);
  await settle();
};
/** The gauntlet's side of the menu. */
async function menu(browser: Record<string, string> = {}): Promise<BareGame> {
  const p = await openGame({ saved: browser });
  p.game.setMyName('Ann');
  p.game.setMode('gauntlet');
  return p;
}
/** A game as released, on the result of a run that was lost after one win. (The fights are cut short: no run is played again here.) */
async function finishedRun(): Promise<BareGame> {
  const p = await openReleased();
  p.game.startMatch({ seed: 1 });
  p.destroy(1);
  p.game.gauntlet.choose(0);
  p.game.gauntlet.choose(0); // (the way)
  p.destroy(0);
  assert.deepEqual([p.game.state, p.game.gauntlet.run!.won], ['over', 1]);
  return p;
}

/** A page sends a run, and closes before there is an answer. */
async function closedEarly() {
  const p = await menu();
  answer = () => new Promise(() => {});
  void p.game.gauntlet.leaderboard.send(run(1), 'Ann');
  return p;
}
/** The next visit after that, under another name, with the service back. */
async function visitAfterClosing() {
  const first = await closedEarly(),
    p = await menu(first.page.localStorage.all());
  p.game.setMyName('Bob');
  answer = taken;
  await pass(3);
  return p;
}

test('a run is kept before it is sent, so a page closed too early loses nothing', async () => {
  const p = await closedEarly();
  assert.deepEqual(inBrowser(p), [{ run: run(1), name: 'Ann', at: inBrowser(p)[0].at, tries: 0 }]);
  assert.ok(Date.now() - inBrowser(p)[0].at < 60_000);
});

test('a run left by a closed page goes by itself, under the name it was sent with', async () => {
  const p = await visitAfterClosing();
  assert.deepEqual(asked, [
    [1, 'Ann'],
    [1, 'Ann'],
  ]);
  assert.deepEqual(inBrowser(p), []);
});

test('a run that went by itself is counted, and leaves no button', async () => {
  const p = await visitAfterClosing();
  assert.deepEqual(
    counted.filter((c) => c.includes('leaderboard')),
    ['leaderboard/sent'],
  );
  assert.ok(!p.board().shows('btn-resend'));
});

test('a run that went by itself is not sent again', async () => {
  await visitAfterClosing();
  await pass(1000);
  assert.equal(asked.length, 2);
});

test('a run whose answer got lost is done with once the service says that it has it', async () => {
  const p = await menu();
  await p.game.gauntlet.leaderboard.send(run(1), 'Ann');
  answer = () => ({ error: 'sent-before' });
  await pass(10);
  assert.deepEqual([asked.length, inBrowser(p), p.game.gauntlet.leaderboard.sending], [2, [], 'sent-before']);
});

/** A run failed to be sent, and twice more when tried again by itself. */
async function failedThrice() {
  const p = await menu();
  await p.game.gauntlet.leaderboard.send(run(1), 'Ann');
  await pass(10);
  await pass(60);
  return p;
}
/** The same some minutes and another try later. */
async function failedForLong() {
  const p = await failedThrice();
  await pass(60);
  await pass(300);
  return p;
}
/** A second run failed too. */
async function twoStuck() {
  const p = await failedForLong();
  p.game.gauntlet.leaderboard.nextRun();
  await p.game.gauntlet.leaderboard.send(run(2), 'Ann');
  return p;
}
/** The button for them was pressed, and nothing got through yet. `asked` counts from the press. */
async function sendingAgain() {
  const p = await twoStuck();
  asked = [];
  p.game.gauntlet.resend();
  return p;
}
/** Pressed once more, with the service back. */
async function allSent() {
  const p = await sendingAgain();
  await settle();
  answer = taken;
  p.game.gauntlet.resend();
  await settle();
  return p;
}

test('there is no button before a run has failed three times', async () => {
  const p = await menu();
  await p.game.gauntlet.leaderboard.send(run(1), 'Ann');
  for (const seconds of [10, 60]) {
    await pass(seconds);
    assert.ok(!p.board().shows('btn-resend'));
  }
  assert.equal(asked.length, 3);
});

test('a run is still tried by itself after it failed three times', async () => {
  await failedThrice();
  await pass(60);
  assert.equal(asked.length, 4);
});

test("the owner hears once that runs can't be sent", async () => {
  await failedForLong();
  assert.deepEqual(
    errors.map(({ err, tags }) => [err.message, tags]),
    [["A run can't be sent to the leaderboard", { why: 'down' }]],
  );
});

for (const [why, body] of [
  ['breaks down', '{"error":"broken"}'],
  ['is full', '{"error":"full"}'],
  ['answers with a page', '<html>Bad gateway'],
]) {
  test(`while the service ${why}, a run waits, and the game reports nothing`, async () => {
    answer = () => new Response(body, { status: 503 });
    const p = await failedForLong();
    assert.equal(inBrowser(p).length, 1);
    assert.equal(errors.length, 0);
  });
}

/** A run that failed twice for another reason meets a broken service, as often as this. */
async function brokenAfterTwo(times: number) {
  const p = await menu(saved({ run: run(1), name: 'Ann', at: AT, tries: 2 }));
  answer = () => new Response('{"error":"broken"}', { status: 500 });
  await pass(3);
  for (let i = 1; i < times; i++) await pass(300);
  assert.equal(inBrowser(p)[0].excused, times);
  answer = () => new Response('{"error":"secret"}', { status: 400 });
  return p;
}

test('a run is reported once it failed three times for other reasons than a broken service', async () => {
  await brokenAfterTwo(2);
  assert.equal(errors.length, 0);
  await pass(300);
  assert.equal(errors.length, 1);
});

test('a run that was reported is not reported again', async () => {
  const p = await brokenAfterTwo(1);
  for (let i = 0; i < 4; i++) await pass(300);
  assert.ok(inBrowser(p)[0].tries > 4);
  assert.equal(errors.length, 1);
});

test('one lost connection while the service is broken is not reported', async () => {
  const p = await menu(saved({ run: run(1), name: 'Ann', at: AT, tries: 5, excused: 5 }));
  await pass(3);
  assert.equal(inBrowser(p)[0].tries, 6);
  assert.equal(errors.length, 0);
});

test('a run that was reported is not reported on the next visit', async () => {
  const first = await failedForLong();
  assert.equal(errors.length, 1);
  await menu(first.page.localStorage.all());
  await pass(3);
  assert.equal(errors.length, 1);
});

test('the owner hears of a run that is always sent too often', async () => {
  answer = () => new Response('{"error":"too-often"}', { status: 429 });
  await failedForLong();
  assert.deepEqual(
    errors.map(({ tags }) => tags.why),
    ['too-often'],
  );
});

test('after failing for long, the leaderboard says that a run has not arrived', async () => {
  const p = await failedForLong();
  p.board().assertSays('leaderboard', "A run you sent hasn't reached the leaderboard yet.");
  p.assertSays('announcer', "hasn't reached");
});

test('while the leaderboard is closed, its button is marked if a run has not arrived', async () => {
  const p = await failedForLong();
  p.assertSays('btn-board', 'Leaderboard!: there is news of a run you sent');
  p.assertNeverSays('announcer', "hasn't reached");
});

test('the button is marked, too, if a run was given up', async () => {
  const p = await menu(saved({ run: run(1), name: 'Ann', at: AT, tries: 1, over: 'refused' }));
  p.assertSays('btn-board', 'Leaderboard!');
});

test('the button of the leaderboard has no mark while all is well', async () => {
  assert.equal((await menu()).text('btn-board'), 'Leaderboard');
});

test('one button stands for all the runs that have not arrived', async () => {
  const p = await twoStuck();
  p.board().assertSays('leaderboard', "2 runs you sent haven't reached");
  assert.equal(p.board().all('id="btn-resend"').length, 1);
});

test('while the button sends the runs it is off, and pressing it again sends nothing more', async () => {
  const p = await sendingAgain(),
    button = p.board().html('id="btn-resend"');
  assert.ok(button.includes('aria-disabled="true"') && button.includes('Sending…'), button);
  p.game.gauntlet.resend();
  await settle();
  assert.deepEqual(asked, [
    [1, 'Ann'],
    [2, 'Ann'],
  ]);
});

test('pressed in vain, the button stays', async () => {
  const p = await sendingAgain();
  await settle();
  const button = p.board().html('id="btn-resend"');
  assert.ok(button.includes('aria-disabled="false"') && button.includes('Send again'), button);
});

test('a press that gets through sends every run, says so, and takes the button away', async () => {
  const p = await allSent();
  assert.deepEqual(inBrowser(p), []);
  assert.ok(!p.board().shows('btn-resend'));
  p.board().assertSays('leaderboard', 'All your runs are sent');
});

test('that all runs are sent is no longer said after the next run', async () => {
  const p = await allSent();
  p.game.gauntlet.leaderboard.nextRun();
  p.game.render();
  p.board().assertNeverSays('leaderboard', 'All your runs are sent');
});

test('that all runs are sent is said for a few seconds only', async () => {
  const p = await menu(),
    send = async (seed: number) => {
      p.game.gauntlet.leaderboard.unsent.add(run(seed), 'Ann');
      p.game.gauntlet.leaderboard.unsent.change(run(seed), { tries: 3 });
      p.game.gauntlet.resend();
      await settle();
      p.board().assertSays('leaderboard', 'All your runs are sent');
    };
  answer = taken;
  await send(1);
  await pass(5);
  p.board().assertSays('leaderboard', 'All your runs are sent');
  await send(2); // said anew, for as long again
  await pass(5);
  p.board().assertSays('leaderboard', 'All your runs are sent');
  await pass(1);
  p.board().assertNeverSays('leaderboard', 'All your runs are sent');
});

test('failed tries count from one visit to the next, and it goes on trying', async () => {
  const p = await menu(saved({ run: run(1), name: 'Ann', at: AT, tries: 2 }));
  assert.ok(!p.board().shows('btn-resend'));
  await pass(3);
  assert.ok(p.board().shows('btn-resend'));
  await pass(59);
  assert.equal(asked.length, 1);
  answer = taken;
  await pass(1);
  assert.equal(asked.length, 2);
  assert.ok(!p.board().shows('btn-resend'));
});

test('a connection that is back is used at once', async () => {
  const p = await menu(saved({ run: run(1), name: 'Ann', at: AT, tries: 3 }));
  await pass(3);
  answer = taken;
  p.page.window.send('online');
  await pass(3);
  assert.deepEqual([asked.length, inBrowser(p)], [2, []]);
});

test('one press while a try is under way waits for it, and then sends the rest', async () => {
  const p = await menu(
    saved(
      { run: run(1), name: 'Ann', at: AT, tries: 3 },
      { run: run(2), name: 'Ann', at: AT, tries: 3, badName: true },
    ),
  );
  let reply = (_: object): void => {};
  answer = () =>
    new Promise((r) => {
      reply = r;
    });
  await pass(3);
  p.game.gauntlet.resend();
  await settle();
  assert.deepEqual(asked, [[1, 'Ann']]);
  answer = async () => {
    assert.ok(p.game.gauntlet.leaderboard.resending, 'until its own round is done');
    return { taken: true };
  };
  reply({ taken: true });
  await settle();
  assert.deepEqual(asked, [
    [1, 'Ann'],
    [2, 'Ann'],
  ]);
  assert.deepEqual([inBrowser(p), p.game.gauntlet.leaderboard.resending], [[], false]);
});

test('a refusal that goes for every run ends the round, any other does not', async () => {
  const p = await menu(saved(...[1, 2, 3].map((seed) => ({ run: run(seed), name: 'Ann', at: AT, tries: 0 }))));
  answer = (seed) => (seed === 1 ? new Error('offline') : seed === 2 ? { error: 'too-often' } : { taken: true });
  await pass(3);
  assert.deepEqual(
    asked.map(([seed]) => seed),
    [1, 2],
  );
  assert.deepEqual(
    inBrowser(p).map((u) => u.tries),
    [1, 1, 0],
  );
  answer = (seed) => (seed === 1 ? { error: 'not-a-run' } : { taken: true });
  await pass(60);
  assert.deepEqual(
    inBrowser(p).map((u) => [u.run.seed, u.over]),
    [[1, 'refused']],
  );
  p.board().assertSays('leaderboard', "The leaderboard can't take a run you sent.");
  assert.deepEqual(
    errors.map(({ err }) => err.message),
    ['The leaderboard refused a run of this game'],
  );
});

/** A run was refused for the name that it was sent under, Ann. */
async function nameRefused() {
  const p = await menu(saved({ run: run(1), name: 'Ann', at: AT, tries: 0 }));
  answer = (_, name) => (name === 'Ann' ? { error: 'name' } : { taken: true });
  await pass(3);
  return p;
}
/** "Send again" is pressed, with this name. */
async function sendAs(p: BareGame, name: string) {
  p.game.setMyName(name);
  p.game.gauntlet.resend();
  await settle();
}

test('a refused name is said, with a box for another and the button', async () => {
  const p = await nameRefused();
  p.board().assertSays('leaderboard', 'The leaderboard refuses the name on a run you sent. Try another');
  assert.ok(p.shows('unsent-name') && p.board().shows('btn-resend'));
});

test('a run with a refused name is not tried alone', async () => {
  await nameRefused();
  await pass(1000);
  assert.equal(asked.length, 1);
});

test('a run with a refused name is not sent again without a name', async () => {
  const p = await nameRefused();
  await sendAs(p, '');
  assert.equal(asked.length, 1);
  p.board().assertSays('leaderboard', 'Type a name first');
});

test('a run with a refused name is sent once another is given', async () => {
  const p = await nameRefused();
  await sendAs(p, 'Bob');
  assert.deepEqual([asked.at(-1), inBrowser(p)], [[1, 'Bob'], []]);
  p.board().assertSays('leaderboard', 'All your runs are sent');
});

test("a good name goes on every refused run at once, and those that one press doesn't get sent go by themselves", async () => {
  const p = await menu(
    saved(...[1, 2, 3, 4, 5].map((seed) => ({ run: run(seed), name: 'Rude', at: AT, tries: 0, badName: true }))),
  );
  let left = 2;
  answer = () => (left-- > 0 ? { taken: true } : { error: 'too-often' });
  p.game.gauntlet.resend();
  await settle();
  assert.deepEqual(
    inBrowser(p).map((u) => [u.run.seed, u.name, u.badName]),
    [3, 4, 5].map((seed) => [seed, 'Ann', undefined]),
  );
  p.board().assertNeverSays('leaderboard', 'refuses the name');
  answer = taken;
  await pass(60);
  assert.deepEqual(inBrowser(p), []);
});

test('a run that went by itself counts that try, one that the player sent does not', async () => {
  const p = await menu();
  for (const byItself of [true, false]) {
    p.game.gauntlet.leaderboard.nextRun();
    await p.game.gauntlet.leaderboard.send(run(byItself ? 1 : 2), 'Ann', { byItself });
  }
  assert.deepEqual(
    inBrowser(p).map((u) => u.tries),
    [1, 0],
  );
});

const NOW_RELEASE = 'b'.repeat(40);
/** Two runs of an older release and one of the newest, sent long ago but for the third, six days after the newest came out. */
async function sixDaysOn() {
  const p = await menu(
    saved(
      { run: run(1), name: 'Ann', at: 1, tries: 0 },
      { run: run(2, NOW_RELEASE), name: 'Ann', at: 1, tries: 0 },
      { run: run(3), name: 'Ann', at: Date.now(), tries: 0 },
    ),
  );
  p.game.gauntlet.leaderboard.release = { id: NOW_RELEASE, at: Date.now() - 6 * DAY };
  await pass(3);
  return p;
}
/** The same, eight days after. */
async function eightDaysOn() {
  const p = await sixDaysOn();
  p.game.gauntlet.leaderboard.release = { id: NOW_RELEASE, at: Date.now() - 8 * DAY };
  await pass(60);
  return p;
}
/** The next visit after that, with the service back. */
async function visitAfterGivingUp() {
  const before = await eightDaysOn(),
    p = await menu(before.page.localStorage.all());
  answer = taken;
  await pass(3);
  return p;
}

test('a run of an older release is still tried for a week after it was replaced', async () => {
  await sixDaysOn();
  assert.deepEqual(
    asked.map(([seed]) => seed),
    [1, 2, 3],
    'it may have been replaced as late as six days ago',
  );
});

test('a run that the leaderboard no longer takes is given up, and the player told', async () => {
  const p = await eightDaysOn();
  assert.deepEqual(
    asked.map(([seed]) => seed),
    [1, 2, 3, 2, 3],
    'the third was sent after this page was released: perhaps from a newer one',
  );
  p.board().assertSays('leaderboard', 'A run you sent is too old for the leaderboard now.OK');
});

test("a run that was given up is in nobody's way", async () => {
  await visitAfterGivingUp();
  assert.equal(asked.length, 7);
});

test('that a run was given up is said on later visits too, until the player has read it', async () => {
  const p = await visitAfterGivingUp();
  p.board().assertSays('leaderboard', 'too old');
  p.game.gauntlet.leaderboard.forgetOver();
  p.board().assertNeverSays('leaderboard', 'too old', 'OK');
  assert.deepEqual(inBrowser(p), []);
});

test('two tabs share the runs, and one that can save nothing still tries', async () => {
  const p = await menu(saved({ run: run(1), name: 'Ann', at: AT, tries: 0 }));
  p.page.localStorage.setItem(KEY, '[]'); // another tab sent it
  await pass(3);
  assert.equal(asked.length, 0);
  p.page.localStorage.setItem = () => {
    throw new Error('full');
  };
  await p.game.gauntlet.leaderboard.send(run(2), 'Ann');
  answer = taken;
  await pass(10);
  assert.equal(asked.length, 2);
  await pass(1000);
  assert.equal(asked.length, 2);
});

test("what makes no sense in the browser's storage is left out", () => {
  const good = { run: run(1), name: 'Ann', at: AT, tries: 1 };
  for (const junk of [null, 'x', '{}', '[null, 4, {}]', 'null']) assert.deepEqual(parseUnsent(junk), []);
  assert.deepEqual(
    parseUnsent(
      JSON.stringify([
        good,
        { ...good, name: 5 },
        { ...good, at: 'x' },
        { ...good, run: { ...run(2), ship: 7 } },
        { ...good, tries: 'x' },
        { ...good, badName: true },
      ]),
    ),
    [good, { ...good, tries: 0 }, { ...good, badName: true }],
  );
});

/** Each saved run, not tried yet. */
const several = (...seeds: number[]) =>
  saved(...seeds.map((seed) => ({ run: run(seed), name: 'Ann', at: AT, tries: 0 })));

test('a service that is full is asked less and less often, however many runs wait', async () => {
  const p = await menu(several(1, 2, 3));
  answer = () => ({ error: 'full' });
  await pass(3);
  for (let i = 0; i < 60; i++) await pass(10);
  assert.equal(asked.length, 4, 'in ten minutes');
  assert.ok(p.board().shows('btn-resend'));
});

test('sending too often is no failure while runs get through, and waits a minute', async () => {
  const p = await menu(several(1, 2, 3, 4, 5, 6));
  let left = 2;
  answer = () => (left-- > 0 ? { taken: true } : { error: 'too-often' });
  await pass(3);
  assert.equal(asked.length, 3);
  await pass(59);
  assert.equal(asked.length, 3);
  for (let i = 0; i < 2; i++) {
    left = 2;
    await pass(60);
    assert.ok(!p.board().shows('btn-resend'));
  }
  assert.deepEqual([inBrowser(p), errors], [[], []]);
  // Nothing gets through at all: somebody else sends from this address.
  await p.game.gauntlet.leaderboard.send(run(7), 'Ann');
  for (let i = 0; i < 3; i++) await pass(60);
  assert.ok(p.board().shows('btn-resend'));
});

test('a connection that comes back during a round counts, and brings what another tab left', async () => {
  const p = await menu(several(1));
  let fail = (): void => {};
  answer = () =>
    new Promise((_, reject) => {
      fail = () => reject(new Error('offline'));
    });
  await pass(3);
  p.page.window.send('online');
  fail();
  await settle();
  answer = taken;
  await pass(3);
  assert.equal(asked.length, 2);
  p.page.localStorage.setItem(KEY, several(2)[KEY]);
  p.page.window.send('online');
  await pass(3);
  assert.deepEqual(asked.at(-1), [2, 'Ann']);
});

test('a run sent while a round goes on is not sent again by that round', async () => {
  const p = await menu(several(1)),
    board = p.game.gauntlet.leaderboard;
  let first = (_: object): void => {};
  const answers: Record<number, object> = {
    1: new Promise<object>((r) => {
      first = r;
    }),
    2: { taken: true },
  };
  answer = (seed) => answers[seed];
  board.unsent.add(run(2), 'Ann');
  await pass(3); // the first hangs
  await board.send(run(2), 'Ann');
  assert.equal(board.sending, 'taken');
  first({ taken: true });
  await settle();
  assert.deepEqual(
    asked.map(([seed]) => seed),
    [1, 2],
  );
  assert.equal(board.sending, 'taken');
});

/** A run was sent as "Rude", and called "Bob" before the service refused the name. */
async function renamedMeanwhile() {
  const p = await menu(),
    board = p.game.gauntlet.leaderboard,
    answers: Record<number, object> = {};
  let refuse = (_: object): void => {};
  answers[3] = new Promise<object>((r) => {
    refuse = r;
  });
  answer = (seed) => answers[seed];
  const sending = board.send(run(3), 'Rude');
  board.unsent.add(run(3), 'Bob');
  refuse({ error: 'name' });
  await sending;
  return { p, board, answers };
}

test('a refusal of a name that was changed meanwhile does not count against the new one', async () => {
  const { p, board } = await renamedMeanwhile();
  assert.deepEqual([board.sending, inBrowser(p)[0].name, inBrowser(p)[0].badName], ['down', 'Bob', undefined]);
});

test('a round sends a run by its new name, and leaves alone one that is under way', async () => {
  const { p, board, answers } = await renamedMeanwhile();
  answers[3] = { taken: true };
  answers[4] = new Promise(() => {});
  board.nextRun();
  void board.send(run(4), 'Ann');
  await pass(10);
  assert.deepEqual(asked, [
    [3, 'Rude'],
    [4, 'Ann'],
    [3, 'Bob'],
  ]);
  p.page.window.send('online');
  await pass(3);
  assert.equal(asked.length, 3);
});

test('what was sent late may not count, and the player is told', async () => {
  const p = await menu(saved({ run: run(1), name: 'Ann', at: Date.now() - 8 * DAY, tries: 3 }));
  answer = taken;
  p.game.gauntlet.resend();
  await settle();
  p.board().assertSays('leaderboard', 'An older run has reached the leaderboard, perhaps too late to count.');
  p.board().assertNeverSays('leaderboard', 'All your runs are sent');
  p.assertSays('announcer', 'too late to count');
});

test('a refused name is not blamed for the other runs', async () => {
  const p = await menu(
    saved(
      { run: run(1), name: 'Ann', at: AT, tries: 0, badName: true },
      { run: run(2), name: 'Ann', at: AT, tries: 1 },
    ),
  );
  p.board().assertSays('leaderboard', 'refuses the name on a run you sent');
  p.board().assertNeverSays('leaderboard', '2 runs', 'reached');
  await pass(3);
  await pass(60);
  p.board().assertSays(
    'leaderboard',
    "A run you sent hasn't reached the leaderboard yet. The leaderboard refuses the name on a run",
  );
  assert.deepEqual(
    asked.map(([seed]) => seed),
    [2, 2],
  );
});

test('a run sent again keeps count of its tries, and of when it was first sent', async () => {
  const p = await menu(saved({ run: run(1), name: 'Ann', at: 5, tries: 2, excused: 1 }));
  assert.deepEqual(p.game.gauntlet.leaderboard.unsent.add(run(1), 'Bob'), {
    run: run(1),
    name: 'Bob',
    at: 5,
    tries: 2,
    excused: 1,
  });
});

test('a browser that stores nothing says so, and leaves alone what other tabs stored', async () => {
  const p = await finishedRun(),
    { game, page } = p,
    { setItem } = page.localStorage;
  game.setMyName('Ann');
  page.localStorage.setItem = () => {
    throw new Error('full');
  };
  game.gauntlet.send();
  await settle();
  p.assertSays('send-run', 'sent by itself later. Keep this page open until then: your browser stores nothing.');
  page.localStorage.setItem = setItem; // (there is room again)
  page.localStorage.setItem(KEY, several(9)[KEY]);
  game.gauntlet.leaderboard.unsent.remove(game.gauntlet.toSend!);
  assert.deepEqual(
    inBrowser(p).map((u) => u.run.seed),
    [9],
  );
});

/** The result of a run that is not sent yet, with an older one that has failed for long. */
async function resultWithStuckRun() {
  const p = await finishedRun(),
    { game } = p,
    board = game.gauntlet.leaderboard;
  game.setMyName('Ann');
  board.unsent.add(run(901), 'Ann');
  board.unsent.change(run(901), { tries: 3 });
  game.render();
  return p;
}
/** The same once the run of the result is sent. The older one still fails. */
async function resultSent() {
  const p = await resultWithStuckRun();
  answer = (seed) => (seed === 901 ? new Error('offline') : { taken: true, deletable: true });
  p.game.gauntlet.send();
  await settle();
  return p;
}

test('before its run is sent, the result has no button for older ones', async () => {
  const p = await resultWithStuckRun();
  assert.ok(!p.shows('btn-resend') && p.shows('btn-send-run'), 'first things first');
  p.assertNeverSays('announcer', 'reached');
});

test('once its run is sent, the result says that an older one has not arrived, with the button', async () => {
  const p = await resultSent();
  assert.ok(p.text('send-run').startsWith('Sent! '), p.text('send-run'));
  assert.ok(
    p.text('send-run').endsWith("A run you sent hasn't reached the leaderboard yet.Send again"),
    p.text('send-run'),
  );
  p.assertSays('announcer', "hasn't reached");
});

test('the word on an older run stays over the replay, or it is read again after it', async () => {
  const p = await resultSent();
  p.press('KeyR');
  p.tickUntil(() => p.game.overlay === 'replay', 600);
  p.assertSays('announcer', "hasn't reached");
});

test('a run on screen that another tab sends is said to be there already', async () => {
  const p = await resultSent(),
    board = p.game.gauntlet.leaderboard;
  board.sending = 'down'; // as if it were still to go here
  p.page.window.send('online');
  await pass(3);
  assert.equal(board.sending, 'sent-before');
});

const STUCK = { run: run(901), name: 'Ann', at: AT, tries: 3 };
/** The menu with a run that has failed for long, and two more that were not tried yet. */
const threeWaiting = () =>
  menu(saved(STUCK, { ...STUCK, run: run(902), tries: 0 }, { ...STUCK, run: run(903), tries: 0 }));
/** "Send again", and the service answers each run like this. */
async function sendAllAgain(p: BareGame, answers: typeof answer) {
  answer = answers;
  p.game.gauntlet.resend();
  await settle();
}
/** All but the last of the three got through, which was sent too soon. */
async function oneLeft() {
  const p = await threeWaiting();
  await sendAllAgain(p, (seed) => (seed === 903 ? { error: 'too-often' } : { taken: true }));
  return p;
}
/** The menu after the one run there was turned out to be one that can't be sent. */
async function onlyRunRefused() {
  const p = await menu(saved(STUCK));
  await sendAllAgain(p, () => ({ error: 'not-a-run' }));
  return p;
}

test('after "Send again" the menu says that a run is still to be sent', async () => {
  const p = await oneLeft();
  p.board().assertSays('leaderboard', 'A run is still to be sent. It goes by itself.');
});

test('once the last run has gone by itself, nothing more is said', async () => {
  const p = await oneLeft();
  answer = taken;
  await pass(60);
  assert.deepEqual(inBrowser(p), []);
  p.board().assertNeverSays('leaderboard', 'to be sent', 'are sent');
});

test('with one run refused and two to go, OK is beside the words that are there to read', async () => {
  const p = await threeWaiting();
  await sendAllAgain(p, (seed) => (seed === 901 ? { error: 'not-a-run' } : new Error('offline')));
  p.board().assertSays(
    'leaderboard',
    "can't take a run you sent. 2 runs are still to be sent. They go by themselves.OK",
  );
});

test("a run that can't be sent at all is said so", async () => {
  (await onlyRunRefused()).board().assertSays('leaderboard', "can't take a run you sent.OK");
});

test("a run that can't be sent is never said to be sent, not after OK either", async () => {
  const p = await onlyRunRefused();
  p.game.gauntlet.leaderboard.forgetOver();
  p.board().assertNeverSays('leaderboard', 'are sent', "can't take");
});

for (const [name, said, words] of [
  ['that the older runs are sent', { taken: true }, 'All your runs are sent'],
  ["that an older run can't be taken", { error: 'not-a-run' }, "can't take a run you sent"],
] as const) {
  test(`on the result of a run just sent, "Send again" says ${name}`, async () => {
    const p = await resultWithStuckRun();
    await sendAllAgain(p, (seed) => (seed === 901 ? new Error('offline') : { taken: true }));
    p.game.gauntlet.send();
    await settle();
    answer = () => said;
    assert.ok(p.board().shows('btn-resend'));
    p.game.gauntlet.resend();
    await settle();
    p.assertSays('send-run', words);
    p.assertSays('announcer', words);
    assert.ok(!p.board().shows('btn-resend'));
  });
}

/** The result of a run that failed for long, and was then refused. */
async function resultRefused() {
  const p = await finishedRun();
  p.game.setMyName('Ann');
  p.game.gauntlet.send();
  for (const seconds of [10, 60, 60]) await pass(seconds);
  await sendAllAgain(p, () => ({ error: 'not-a-run' }));
  return p;
}

test('a run on screen that is refused after failing for long says so', async () => {
  assert.equal((await resultRefused()).text('send-run'), "The leaderboard can't take this run.");
});

test("the menu says too that the run of the last result can't be taken", async () => {
  const p = await resultRefused();
  p.game.showMenu();
  p.board().assertSays('leaderboard', "can't take a run you sent");
  p.board().assertNeverSays('leaderboard', 'are sent');
});

test('that older runs are sent is not said beside a run that is still to go', async () => {
  const p = await finishedRun(),
    { game } = p,
    board = game.gauntlet.leaderboard;
  game.setMyName('Ann');
  board.unsent.add(run(901), 'Ann');
  board.unsent.change(run(901), { tries: 3 });
  board.resume();
  answer = taken;
  await pass(3);
  answer = () => ({ error: 'full' });
  game.gauntlet.send();
  await settle();
  assert.ok(p.text('send-run').endsWith('sent by itself later.'), p.text('send-run'));
});

test('a new name that could not be sent yet goes by itself', async () => {
  const p = await menu(saved({ run: run(1), name: 'Rude', at: AT, tries: 0, badName: true }));
  p.game.gauntlet.resend();
  await settle();
  p.board().assertSays('leaderboard', 'A run is still to be sent. It goes by itself');
  answer = taken;
  await pass(60);
  assert.deepEqual(
    [asked, inBrowser(p)],
    [
      [
        [1, 'Ann'],
        [1, 'Ann'],
      ],
      [],
    ],
  );
});

test('a run that sends itself and arrives says nothing, and an older one that is stuck is called earlier', async () => {
  const p = await finishedRun(),
    { game } = p;
  game.setMyName('Ann');
  await game.gauntlet.leaderboard.send(run(99), 'Ann');
  game.gauntlet.leaderboard.unsent.change(run(99), { tries: 3 });
  game.gauntlet.leaderboard.nextRun();
  answer = (seed) => (seed === 99 ? down() : taken());
  game.gauntlet.send(true);
  await settle();
  assert.equal(game.gauntlet.leaderboard.sending, 'taken');
  assert.ok(p.text('send-run').startsWith("An earlier run hasn't reached the leaderboard yet."), p.text('send-run'));
});

/** A finished run with no name given, as its page leaves it behind. */
async function nameless(): Promise<{ p: BareGame; mine: SentRun }> {
  const p = await finishedRun(),
    { game } = p;
  assert.equal(game.myName, '');
  assert.equal(asked.length, 0);
  return { p, mine: game.gauntlet.toSend! };
}
const HELD = 'starMelee.heldRuns';

test('a run finished with no name is kept, and goes once one is given on the menu', async () => {
  const { p, mine } = await nameless(),
    { game } = p;
  answer = taken;
  game.gauntlet.nameGiven();
  await pass(3);
  assert.equal(asked.length, 0, 'still no name');
  game.setMyName('Ann');
  game.gauntlet.nameGiven();
  await pass(3);
  assert.deepEqual(asked, [[mine.seed, 'Ann']]);
  assert.equal(p.page.localStorage.getItem(HELD), null);
  game.gauntlet.nameGiven();
  await pass(1000);
  assert.equal(asked.length, 1);
});

test('leaving the settings, where the name is, sends a run that waited for one', async () => {
  const {
    p: { game },
    mine,
  } = await nameless();
  answer = taken;
  game.showMenu();
  game.openSidePage('settings');
  game.setMyName('Ann');
  await pass(3);
  assert.equal(asked.length, 0, 'it may be half typed');
  game.openSidePage(null);
  await pass(3);
  assert.deepEqual(asked, [[mine.seed, 'Ann']]);
});

test('leaving the settings for the config editor sends a run that waited for a name', async () => {
  const {
    p: { game },
    mine,
  } = await nameless();
  answer = taken;
  game.showMenu();
  game.openSidePage('settings');
  game.setMyName('Ann');
  game.openEditor();
  await pass(3);
  assert.deepEqual(asked, [[mine.seed, 'Ann']]);
});

test('held runs go as the next run starts, or with a run that is sent, and not just because the page opens', async () => {
  const { p, mine } = await nameless();
  answer = taken;
  const next = await menu(p.page.localStorage.all()); // (the name may be half of one, the page closed as it was typed)
  next.game.gauntlet.leaderboard.resume();
  await pass(1000);
  assert.equal(asked.length, 0);
  next.game.startMatch({ seed: 3 });
  await pass(3);
  assert.deepEqual(asked, [[mine.seed, 'Ann']]);

  asked = [];
  const other = await menu(p.page.localStorage.all());
  await other.game.gauntlet.leaderboard.send(run(99), 'Ann');
  await pass(10);
  assert.deepEqual(
    asked.map(([seed]) => seed).sort((a, b) => a - b),
    [mine.seed, 99].sort((a, b) => a - b),
  );
});

test('leaving the name box with nothing held does not hurry the runs that are unsent', async () => {
  const p = await menu(),
    { game } = p;
  await game.gauntlet.leaderboard.send(run(1), 'Ann');
  for (let n = 0; n < 4; n++) {
    game.gauntlet.nameGiven();
    await pass(2);
  }
  assert.equal(asked.length, 1, 'the next try is after ten seconds');
  await pass(2);
  assert.equal(asked.length, 2);
});

test('sending the held run on screen sends it once', async () => {
  const { p, mine } = await nameless(),
    { game } = p;
  answer = taken;
  game.setMyName('Ann');
  game.gauntlet.send();
  await settle();
  game.gauntlet.nameGiven();
  await pass(1000);
  assert.deepEqual(asked, [[mine.seed, 'Ann']]);
});

/** A run that was held eight days ago and one six days ago, after a name was given. */
async function held() {
  const p = await menu(saved());
  p.page.localStorage.setItem(
    HELD,
    JSON.stringify([
      { run: run(1), at: AT - 8 * DAY },
      { run: run(2), at: AT - 6 * DAY },
    ]),
  );
  p.game.gauntlet.nameGiven();
  return p;
}

test('held runs are dropped after a week, and the others are as old as they were', async () => {
  assert.deepEqual(
    inBrowser(await held()).map((u) => [u.run.seed, u.at]),
    [[2, AT - 6 * DAY]],
  );
});

test('a held run that is not too old goes once a name is given', async () => {
  await held();
  answer = taken;
  await pass(3);
  assert.deepEqual(asked, [[2, 'Ann']]);
});

/** More runs held than are kept. */
async function holdingTooMany() {
  const p = await menu(saved()),
    { leaderboard } = p.game.gauntlet;
  for (let seed = 1; seed <= MAX_HELD + 2; seed++) leaderboard.hold(run(seed));
  return leaderboard;
}

test('only the newest held runs are kept', async () => {
  assert.deepEqual(
    (await holdingTooMany()).held.all.map((h) => h.run.seed),
    Array.from({ length: MAX_HELD }, (_, i) => i + 3),
  );
});

test('deleting drops the held runs', async () => {
  const leaderboard = await holdingTooMany();
  await leaderboard.deleteSent();
  assert.deepEqual(leaderboard.held.all, []);
});

test('a held run released while others are being sent follows them shortly', async () => {
  const p = await menu(),
    { game } = p;
  let arrive!: (said: object) => void;
  answer = () =>
    new Promise((resolve) => {
      arrive = resolve;
    });
  game.gauntlet.leaderboard.unsent.add(run(1), 'Ann');
  game.gauntlet.leaderboard.resume();
  await pass(3);
  game.gauntlet.leaderboard.hold(run(2));
  game.gauntlet.nameGiven();
  answer = taken;
  arrive({ taken: true });
  await settle();
  await pass(3);
  assert.deepEqual(
    asked.map(([seed]) => seed),
    [1, 2],
  );
});
