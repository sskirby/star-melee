// Giving a run on the leaderboard another name, and the mark on one whose name was found rude (src/leaderboard.ts,
// src/gauntlet-ui.tsx). What the service and Claude do: test/leaderboard-names.test.ts. In its line on the list: e2e/gauntlet.spec.ts.
import { clearReports, errors } from './fakes/reports.ts'; // (first: see there)
import { afterEach, beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame, type BareGame } from './bare-game.ts';
import { goodRun } from './gauntlet-player.ts';
import { htmlOf } from './react.ts';
import { hashOf, MARK_LENGTH, type ShownRun } from '../src/sent-run.ts';

const { SharedRuns } = await import('../src/gauntlet-ui.tsx'); // (which only bare-game.ts makes Node able to read)

const secretOf = (id: number): string => String(id).padStart(32, '0');
const entry = async (id: number, more: Partial<ShownRun> = {}): Promise<ShownRun> => ({ id, name: 'Pilot 4821', ship: 'talon_interceptor', points: 9, won: 1, of: 8, upgrades: [], repairs: 0, at: 1, balance: 1, mark: (await hashOf(secretOf(id))).slice(0, MARK_LENGTH), standIn: true, ...more });

let runs: ShownRun[], renames: { secret: string; name: string }[], said: { status?: number; body: object } | Error;
const { fetch } = globalThis;
beforeEach(async () => {
  runs = [await entry(1), await entry(2, { name: 'Ann', standIn: undefined })];
  renames = [];
  clearReports();
  said = { body: { renamed: true } };
  mock.timers.enable({ apis: ['Date'], now: 1e12 });
  globalThis.fetch = async (url, init) => {
    if (!String(url).endsWith('/rename')) return new Response(JSON.stringify({ runs }));
    renames.push(JSON.parse(String(init!.body)));
    if (said instanceof Error) throw said;
    return new Response(JSON.stringify(said.body), { status: said.status ?? 200 });
  };
});
afterEach(() => { globalThis.fetch = fetch; mock.timers.reset(); });

/** The game of the player who sent the runs with these ids, once the list is there. */
async function player(sent = [1, 2]): Promise<BareGame> {
  const p = await openGame({ saved: { 'kirbyMelee.sentRuns': JSON.stringify(sent.map((id) => ({ ship: 'talon_interceptor', seed: id, secret: secretOf(id), arrived: true }))) } });
  await p.game.gauntlet.leaderboard.load();
  return p;
}
const list = ({ game: g }: BareGame): string => htmlOf(SharedRuns, { g, className: '' });
const isMarked = (p: BareGame): boolean => list(p).includes('stand-in');
/** They ask for this name for a run. */
async function renamed(name: string, run = runs[0]): Promise<BareGame> {
  const p = await player();
  await p.game.gauntlet.leaderboard.rename(run, name);
  return p;
}

test('a player\'s run whose name was replaced has a mark, whose note says why and what to do', async () => {
  const p = await player();
  assert.ok(list(p).includes('title="The name on this run looked rude, so it goes by this one for now. Open the run and press Rename to choose another."'));
});

test('nobody else sees the mark', async () => assert.ok(!isMarked(await player([2]))));

test('a run with a name of its player\'s own has no mark', async () => {
  runs = [runs[1]];
  assert.ok(!isMarked(await player()));
});

test('a new name is sent with the secret of that run', async () => {
  await renamed(' Juno ');
  assert.deepEqual(renames, [{ secret: secretOf(1), name: 'Juno' }]);
});

test('a run whose name was fine can be renamed too', async () => {
  const p = await renamed('Juno', runs[1]);
  assert.deepEqual(renames, [{ secret: secretOf(2), name: 'Juno' }]);
  assert.equal(p.game.gauntlet.leaderboard.comingName(runs[1]), 'Juno');
});

test('the mark goes while the new name is on its way', async () => {
  const p = await renamed('Juno');
  assert.equal(p.game.gauntlet.leaderboard.comingName(runs[0]), 'Juno');
  assert.ok(!isMarked(p));
});

test('the mark is back if the new name was found rude as well', async () => {
  const p = await renamed('Juno');
  mock.timers.tick(5 * 60_000);
  assert.ok(isMarked(p));
});

test('nothing is on its way once the list has the new name', async () => {
  const p = await renamed('Juno');
  assert.equal(p.game.gauntlet.leaderboard.comingName({ id: 1, name: 'Juno' }), null);
});

test('without a name nothing is sent', async () => {
  const p = await renamed('');
  assert.deepEqual(renames, []);
  assert.deepEqual(p.game.gauntlet.leaderboard.renaming, { id: 1, how: 'nameless' });
});

for (const [why, answer, how, reports] of [
  ['the leaderboard refuses the name', { status: 400, body: { error: 'name' } }, 'name', 0],
  ['it is the name that was found rude', { body: { renamed: false } }, 'name', 0],
  ['there were too many tries', { status: 429, body: { error: 'too-often' } }, 'too-often', 0],
  ['the leaderboard can\'t be reached', new TypeError('offline'), 'down', 0],
  ['the service is broken', { status: 500, body: {} }, 'down', 1],
] as const) {
  test(`a run stays as it is, and may be tried again: ${why}`, async () => {
    said = answer;
    const p = await renamed('Juno');
    assert.deepEqual(p.game.gauntlet.leaderboard.renaming, { id: 1, how });
    assert.ok(isMarked(p));
    assert.equal(errors.length, reports);
  });
}

test('a name that is always refused is pointed out before it is sent', async () => {
  const p = await goodRun();
  p.game.setMyName('fuck');
  p.assertSays('send-run', 'That name can\'t go on the leaderboard. Try another.');
  p.game.setMyName('Cockburn');
  p.assertNeverSays('send-run', 'can\'t go on the leaderboard');
});
