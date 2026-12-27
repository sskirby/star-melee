// A player whose name the leaderboard found rude: how they hear that their run has a stand-in, and choose another name
// (src/leaderboard.ts, src/gauntlet-ui.tsx). What the service and Claude do: test/leaderboard-names.test.ts.
import { afterEach, beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame, type BareGame } from './bare-game.ts';
import { goodRun } from './gauntlet-player.ts';
import { hashOf, MARK_LENGTH, type ShownRun } from '../src/sent-run.ts';

const secretOf = (id: number): string => String(id).padStart(32, '0');
const entry = async (id: number, more: Partial<ShownRun> = {}): Promise<ShownRun> => ({ id, name: 'Pilot 4821', ship: 'talon_interceptor', points: 9, won: 1, of: 8, upgrades: [], repairs: 0, at: 1, balance: 1, mark: (await hashOf(secretOf(id))).slice(0, MARK_LENGTH), standIn: true, ...more });

let runs: ShownRun[] = [], daily: object, renames: { secrets: string[]; name: string }[] = [], said: { status?: number; body: object } | Error;
const { fetch } = globalThis;
beforeEach(async () => {
  runs = [await entry(1)];
  daily = {};
  renames = [];
  said = { body: { renamed: [1] } };
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1e12 });
  globalThis.fetch = async (url, init) => {
    if (String(url).endsWith('/daily')) return new Response(JSON.stringify(daily));
    if (!String(url).endsWith('/rename')) return new Response(JSON.stringify({ runs }));
    renames.push(JSON.parse(String(init!.body)));
    if (said instanceof Error) throw said;
    return new Response(JSON.stringify(said.body), { status: said.status ?? 200 });
  };
});
afterEach(() => { globalThis.fetch = fetch; mock.timers.reset(); });
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise(setImmediate); };

/** The gauntlet's menu, for the player who sent the runs with these ids, once the list is there. */
async function menu(sent = [1]): Promise<BareGame> {
  const p = await openGame({ saved: { 'kirbyMelee.sentRuns': JSON.stringify(sent.map((id) => ({ ship: 'talon_interceptor', seed: id, secret: secretOf(id), arrived: true }))) } });
  p.game.setMode('gauntlet');
  await p.game.gauntlet.leaderboard.load();
  await settle();
  return p;
}
/** The service has answered. (Hashing the secrets takes a few turns of Node's loop.) */
const answered = async (p: BareGame) => { while (p.game.gauntlet.leaderboard.renaming === 'renaming') await new Promise(setImmediate); };
/** ... who typed this name and pressed Rename. */
async function renamed(name: string): Promise<BareGame> {
  const p = await menu();
  p.game.setMyName(name);
  p.game.gauntlet.rename();
  await answered(p);
  return p;
}

test('a player whose name was replaced reads so on the menu, and can type another', async () => {
  const p = await menu();
  p.assertSays('gauntlet', 'Your run is listed as Pilot 4821, because the name on it looked rude. Choose another.', 'Rename');
  assert.ok(p.shows('another-name'));
});

test('a screen reader hears it too', async () => {
  const p = await menu();
  p.assertSays('announcer', 'Your run is listed as Pilot 4821');
});

test('several replaced names are told of at once', async () => {
  runs = [await entry(1), await entry(2)];
  const p = await menu([1, 2]);
  p.assertSays('gauntlet', '2 of your runs are listed under a name like Pilot 4821');
});

test('nobody else hears of it', async () => {
  const p = await menu([2]);
  assert.ok(!p.shows('btn-rename'));
});

test('a player whose name is fine hears nothing', async () => {
  runs = [await entry(1, { name: 'Ann', standIn: undefined })];
  const p = await menu();
  assert.ok(!p.shows('btn-rename'));
});

test('a name replaced on the day\'s list is told of too', async () => {
  runs = [];
  daily = { today: 20811, left: 1000, run: null, runs: [await entry(1)] };
  const p = await menu();
  await p.game.gauntlet.daily.loadToday();
  p.assertSays('gauntlet', 'Your run is listed as Pilot 4821');
});

test('the new name is sent with the secrets of the replaced runs alone', async () => {
  runs = [await entry(1), await entry(2, { name: 'Ann', standIn: undefined })];
  const p = await menu([1, 2]);
  p.game.setMyName('Juno');
  p.game.gauntlet.rename();
  await answered(p);
  assert.deepEqual(renames, [{ secrets: [secretOf(1)], name: 'Juno' }]);
});

test('the player is thanked for a new name for a moment, and not asked again', async () => {
  const p = await renamed('Juno');
  p.assertSays('gauntlet', 'Thanks! The new name shows within a few minutes.');
  assert.ok(!p.shows('btn-rename'));
  mock.timers.tick(6000);
  p.assertNeverSays('gauntlet', 'Thanks!');
});

test('a player whose new name is found rude as well is asked again', async () => {
  const p = await renamed('Juno');
  mock.timers.tick(4 * 60_000);
  await p.game.gauntlet.leaderboard.load();
  p.assertSays('gauntlet', 'Your run is listed as Pilot 4821');
});

test('without a name nothing is sent', async () => {
  const p = await renamed('');
  assert.deepEqual(renames, []);
  p.assertSays('gauntlet', 'Type a name first');
});

for (const [why, answer, text] of [
  ['the leaderboard refuses the name', { status: 400, body: { error: 'name' } }, 'That name can\'t go on the leaderboard.'],
  ['it is the name that was found rude', { body: { renamed: [] } }, 'That name can\'t go on the leaderboard.'],
  ['there were too many tries', { status: 429, body: { error: 'too-often' } }, 'Too many tries at once.'],
  ['the leaderboard can\'t be reached', new TypeError('offline'), 'The leaderboard can\'t be reached right now.'],
] as const) {
  test(`the player reads why they weren't renamed, and may try again: ${why}`, async () => {
    said = answer;
    const p = await renamed('Juno');
    p.assertSays('gauntlet', text, 'Rename');
  });
}

test('a name that is always refused is pointed out before it is sent', async () => {
  const p = await goodRun();
  p.game.setMyName('fuck');
  p.assertSays('send-run', 'That name can\'t go on the leaderboard. Try another.');
  p.game.setMyName('Cockburn');
  p.assertNeverSays('send-run', 'can\'t go on the leaderboard');
});
