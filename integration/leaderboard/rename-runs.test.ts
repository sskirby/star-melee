// Giving a run on the leaderboard the name its player has now, and the mark on one whose name was found rude (src/leaderboard/leaderboard.ts,
// src/gauntlet/ui/run-lists.tsx). What the service and Claude do: unit/services/leaderboard/github-actions/rude-names/check.test.ts. In its line on the list: e2e/gauntlet/gauntlet.spec.ts.
import { clearReports, errors } from '../../unit/src/telemetry/fakes/reports.ts'; // (first: see there)
import { afterEach, beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame, type BareGame } from '../support/bare-game.ts';
import { goodRun } from '../support/gauntlet-player.ts';
import { htmlOf } from '../support/react.ts';
import type { Daily } from '../../src/leaderboard/daily.ts';
import { hashOf, MARK_LENGTH, SEASON, type ShownRun } from '../../src/leaderboard/sent-run.ts';

const { RunList, SharedRuns } = await import('../../src/gauntlet/ui/run-lists.tsx'); // (which only bare-game.ts makes Node able to read)

const secretOf = (id: number): string => String(id).padStart(32, '0');
const entry = async (id: number, more: Partial<ShownRun> = {}): Promise<ShownRun> => ({
  id,
  name: 'Pilot 4821',
  ship: 'talon_interceptor',
  points: 9,
  won: 1,
  of: 8,
  upgrades: [],
  repairs: 0,
  at: 1,
  balance: 1,
  mark: (await hashOf(secretOf(id))).slice(0, MARK_LENGTH),
  standIn: true,
  ...more,
});

let runs: ShownRun[],
  renames: { secret: string; name: string; sameDay: string[] }[],
  said: { status?: number; body: object } | Error;
const { fetch, setTimeout: realTimeout } = globalThis; // (the clock is the test's)
beforeEach(async () => {
  runs = [await entry(1), await entry(2, { name: 'Ann', standIn: undefined })];
  renames = [];
  clearReports();
  said = { body: { renamed: true } };
  mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1e12 });
  globalThis.fetch = async (url, init) => {
    if (!String(url).endsWith('/rename')) return new Response(JSON.stringify({ runs }));
    renames.push(JSON.parse(String(init!.body)));
    if (said instanceof Error) throw said;
    return new Response(JSON.stringify(said.body), { status: said.status ?? 200 });
  };
});
afterEach(() => {
  globalThis.fetch = fetch;
  mock.timers.reset();
});

/** The lists on their way, of whichever season or day. */
const loads = new Set<Promise<void>>();
/** From now on, what this loads is among them. */
function noteLoads<Which extends unknown[]>(lists: { load(...which: Which): Promise<void> }): void {
  const load = lists.load.bind(lists);
  lists.load = (...which) => {
    const loading = load(...which);
    loads.add(loading);
    return loading.finally(() => loads.delete(loading));
  };
}
/** The game of the player who sent the runs with these ids and is called this now, once the list is there. */
async function player(sent = [1, 2], name = 'Juno', day?: number): Promise<BareGame> {
  const p = await openGame({
    saved: {
      'starMelee.name': name,
      'starMelee.sentRuns': JSON.stringify(
        sent.map((id) => ({
          ship: 'talon_interceptor',
          seed: id,
          secret: secretOf(id),
          arrived: true,
          ...(day && { day }),
        })),
      ),
    },
  });
  const { leaderboard, daily } = p.game.gauntlet;
  noteLoads(leaderboard);
  noteLoads(daily);
  noteLoads(p.game.coop.daily);
  p.game.setMode('gauntlet');
  await leaderboard.load();
  return p;
}
const listed = (component: unknown, { game: g }: BareGame, first?: number): string =>
  htmlOf(component as never, { g, two: false, className: '', runs, first, marked: () => true } as never);
/** The shared list. */
const list = (p: BareGame): string => listed(SharedRuns, p);
/** The list, with this run's line open. */
const opened = (p: BareGame, id: number): string => listed(RunList, p, id);
const isMarked = (p: BareGame): boolean => list(p).includes('stand-in');
const hasButton = (p: BareGame, id: number): boolean => opened(p, id).includes('btn-rename');
/** The player presses the button of a run. */
async function renamed(run = runs[0]): Promise<BareGame> {
  const p = await player();
  await p.game.gauntlet.rename(run);
  return p;
}
/** So many seconds go by, and whatever is loaded meanwhile arrives. */
async function pass(seconds: number): Promise<void> {
  const moment = () =>
    new Promise((resolve) => {
      realTimeout(resolve, 1);
    });
  for (let s = 0; s < seconds; s += 10) {
    mock.timers.tick(10_000);
    do await moment();
    while (loads.size);
  }
}

test("a player's run whose name was replaced has a mark, whose note says why and what to do", async () => {
  const p = await player();
  assert.ok(
    list(p).includes(
      'title="This name is a placeholder, as the one on this run looked rude. Open the run to give it another."',
    ),
  );
});

test('nobody else sees the mark', async () => assert.ok(!isMarked(await player([2]))));

test("a run with a name of its player's own has no mark", async () => {
  runs = [runs[1]];
  assert.ok(!isMarked(await player()));
});

test('the button of a run gives it the name that its player has now', async () => {
  assert.ok(opened(await player(), 1).includes('Rename to <bdi>Juno</bdi>'));
});

test('the button sends that name with the secret of the run', async () => {
  await renamed();
  assert.deepEqual(renames, [{ secret: secretOf(1), name: 'Juno', sameDay: [] }]);
});

test('a run whose name was fine can be renamed too', async () => {
  const p = await renamed(runs[1]);
  assert.deepEqual(renames, [{ secret: secretOf(2), name: 'Juno', sameDay: [] }]);
  assert.equal(p.game.gauntlet.leaderboard.comingName(runs[1]), 'Juno');
});

test("the player's other runs of that day are sent along", async () => {
  const p = await player([1, 2, 3], 'Juno', 7);
  await p.game.gauntlet.rename(runs[0]);
  assert.deepEqual(renames[0].sameDay, [secretOf(2), secretOf(3)]);
});

test("a run that has the player's name already has no button", async () => {
  assert.ok(!hasButton(await player([1, 2], 'Ann'), 2));
});

test('a run of somebody else has no button', async () => assert.ok(!hasButton(await player([2]), 1)));

test('without a name there is a way to the settings instead, on a run whose name was replaced', async () => {
  const p = await player([1, 2], '');
  assert.ok(!hasButton(p, 1));
  assert.ok(opened(p, 1).includes('Set my name'));
});

test('without a name there is no way to the settings on a run with a name of its own', async () => {
  const p = await player([1, 2], '');
  assert.ok(!opened(p, 2).includes('Set my name'));
});

test("a name that is always refused can't be given to a run", async () => {
  const p = await player([1, 2], 'fuck');
  assert.ok(!hasButton(p, 1));
  assert.ok(opened(p, 1).includes('Your name can&#x27;t go on this run.'));
});

test('the mark goes while the new name is on its way', async () => {
  const p = await renamed();
  assert.ok(!isMarked(p));
  assert.ok(opened(p, 1).includes('It will be called <bdi class="font-bold">Juno</bdi> soon.'));
});

test('a page opened meanwhile knows that a new name is on its way', async () => {
  runs = [await entry(1, { renaming: true })];
  const p = await player();
  assert.ok(!isMarked(p));
  assert.ok(!hasButton(p, 1));
  assert.ok(opened(p, 1).includes('Its new name will be here soon.'));
});

test('the list shows the new name by itself once it is judged', async () => {
  const p = await renamed();
  runs = [await entry(1, { name: 'Juno', standIn: undefined })];
  await pass(30);
  assert.equal(p.game.gauntlet.leaderboard.runs![0].name, 'Juno');
  assert.equal(p.game.gauntlet.leaderboard.comingName(runs[0]), null);
});

test('the mark is back if the new name was found rude as well', async () => {
  const p = await renamed();
  runs = [await entry(1, { renaming: true })];
  await pass(120);
  assert.ok(!isMarked(p), 'it is still to be judged');
  runs = [await entry(1)];
  await pass(30);
  assert.ok(isMarked(p));
});

/** Counts how often the list is loaded from here on. */
function countLoads({ game }: BareGame): () => number {
  let count = 0;
  const { leaderboard } = game.gauntlet,
    { load } = leaderboard;
  leaderboard.load = async function (cache) {
    count++;
    await load.call(this, cache);
  };
  return () => count;
}

test('a list with a name still to be judged is not loaded again for ever', async () => {
  const p = await renamed(),
    loaded = countLoads(p);
  runs = [await entry(1, { renaming: true })];
  await pass(600);
  assert.equal(loaded(), 10);
});

test('the list is not loaded again during a fight', async () => {
  const p = await renamed(),
    loaded = countLoads(p);
  runs = [await entry(1, { renaming: true })];
  p.game.startMatch({ seed: 1 });
  await pass(60);
  assert.equal(loaded(), 0);
});

test('while one run is being renamed, no other can be', async () => {
  const p = await player(),
    first = p.game.gauntlet.rename(runs[0]);
  assert.match(opened(p, 2), /id="btn-rename"[^>]* aria-disabled="true"/);
  await p.game.gauntlet.rename(runs[1]);
  await first;
  assert.equal(renames.length, 1);
});

/** They renamed a run that turns out to be gone from the leaderboard. */
async function renamedGone(): Promise<BareGame> {
  const p = await player();
  said = { body: { renamed: false } };
  runs = [runs[1]]; // (loaded now, the list would take the line away, and the focus with it)
  await p.game.gauntlet.rename(p.game.gauntlet.leaderboard.runs![0]);
  return p;
}

test('a run that turns out to be gone when it is renamed keeps its line for now', async () => {
  const p = await renamedGone();
  assert.deepEqual(
    p.game.gauntlet.leaderboard.runs!.map((r) => r.id),
    [1, 2],
  );
});

test('the player hears it if the run is no longer on the leaderboard', async () => {
  const p = await renamedGone();
  runs = [...p.game.gauntlet.leaderboard.runs!];
  assert.deepEqual(p.game.gauntlet.leaderboard.renaming, { id: 1, name: 'Juno', how: 'gone' });
  assert.ok(opened(p, 1).includes('This run is no longer on the leaderboard.'));
});

test("why a run wasn't renamed is forgotten once the player has another name", async () => {
  said = new TypeError('offline');
  const p = await renamed(),
    why = 'The leaderboard can&#x27;t be reached';
  assert.ok(opened(p, 1).includes(why));
  p.game.setMyName('Nova');
  assert.ok(!opened(p, 1).includes(why));
});

for (const [why, answer, how, reports] of [
  ['the leaderboard refuses the name', { status: 400, body: { error: 'name' } }, 'name', 0],
  ['there were too many tries', { status: 429, body: { error: 'too-often' } }, 'too-often', 0],
  ["the leaderboard can't be reached", new TypeError('offline'), 'down', 0],
  ['the service is broken, which it reports itself', { status: 500, body: {} }, 'down', 0],
  ['the service refuses what the game sent', { status: 400, body: { error: 'secret' } }, 'down', 1],
] as const) {
  test(`a run stays as it is, and may be tried again: ${why}`, async () => {
    said = answer;
    const p = await renamed();
    assert.deepEqual(p.game.gauntlet.leaderboard.renaming, { id: 1, name: 'Juno', how });
    assert.ok(isMarked(p));
    assert.equal(errors.length, reports);
  });
}

test('a service that refuses to rename is reported with its status', async () => {
  said = { status: 400, body: { error: 'secret' } };
  await renamed();
  assert.deepEqual(
    errors.map(({ err, tags }) => [err.message, tags.why]),
    [["Runs can't be renamed on the leaderboard", '400']],
  );
});

test('a name that is always refused is pointed out before a run is sent under it', async () => {
  const p = await goodRun();
  p.game.setMyName('fuck');
  p.assertSays('send-run', "That name can't go on the leaderboard. Try another.");
});

test('nothing is said of a name that only has a rude word in it', async () => {
  const p = await goodRun();
  p.game.setMyName('Cockburn');
  p.assertNeverSays('send-run', "can't go on the leaderboard");
});

test('the settings say so too, where the name is changed', async () => {
  const p = await openGame();
  p.game.openSidePage('settings');
  p.assertNeverSays('settings', "Can't go on the leaderboard");
  p.game.setMyName('fuck');
  p.assertSays('settings', "Can't go on the leaderboard");
});

/** From here the list of season 1 has no runs. */
function seasonOneIsEmpty(): void {
  const newest = globalThis.fetch;
  globalThis.fetch = async (url, init) =>
    String(url).endsWith('season=1') ? new Response(JSON.stringify({ runs: [] })) : newest(url, init);
}

test("a new name arrives on its season's list while the player looks at another season", async () => {
  const p = await player(),
    { leaderboard } = p.game.gauntlet;
  seasonOneIsEmpty();
  runs = [{ ...runs[0], renaming: true }];
  await p.game.gauntlet.rename(runs[0]);
  leaderboard.season = 1;
  await leaderboard.load();
  await pass(60);
  runs = [{ ...runs[0], name: 'Juno', standIn: undefined, renaming: undefined }];
  await pass(40);
  leaderboard.season = SEASON;
  assert.equal(leaderboard.runs![0].name, 'Juno');
});

/** The lists of today: where the service has each, and who loads it. */
const TODAYS: [whose: string, address: string, daily: (p: BareGame) => Daily][] = [
  ['for one', '/daily', (p) => p.game.gauntlet.daily],
  ['for two', '/daily?players=2', (p) => p.game.coop.daily],
];
/** Only this list of today has runs, and no season's. */
function todayAt(address: string): void {
  const { fetch: renaming } = globalThis,
    run = { day: 5, seed: 1, ship: 'talon_interceptor', partner: 'talon_interceptor', opponents: ['iron_swarm'] };
  globalThis.fetch = async (url, init) => {
    if (String(url).endsWith('/rename')) return renaming(url, init);
    return Response.json(String(url).endsWith(address) ? { today: 5, left: 1e7, run, runs } : { runs: [] });
  };
}
for (const [whose, address, dailyOf] of TODAYS)
  test(`a new name arrives on today's list ${whose} by itself once it is judged`, async () => {
    todayAt(address);
    const p = await player(),
      daily = dailyOf(p);
    runs = [await entry(1, { renaming: true })];
    await daily.loadToday();
    await p.game.gauntlet.rename(runs[0]);
    await pass(60);
    runs = [await entry(1, { name: 'Juno', standIn: undefined })];
    await pass(40);
    assert.equal(daily.list!.runs[0].name, 'Juno');
  });
