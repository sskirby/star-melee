// The pilot arena's saved fights (src/replay/saved-fight.ts) play again as they were flown, and its results name pilots that are there.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { still, weightless } from '../sim/arena.ts';
import { flyBout, type Entrant } from '../../../pilots/bouts.ts';
import { ARENA_PILOTS, RATED, WATCHED, type SavedRatings } from '../../../src/ai/arena-results.ts';
import { GuestPilot } from '../../../pilots/guest-pilot.ts';
import { Replay } from '../../../src/replay/replay.ts';
import {
  LONGEST_FIGHT,
  packKeys,
  recordingOf,
  unpackKeys,
  winnerOf,
  type SavedFight,
  type SavedFights,
} from '../../../src/replay/saved-fight.ts';
import { Fight } from '../../../src/sim/fight.ts';
import { arenaBouts, flyArenaFights, goesAsItDid } from '../../../pilots/arena-fights.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { readJson } from '../../support/read-json.ts';
import { playToEnd } from './replay.set-up.ts';
import { near } from '../../support/helpers.ts';

const arena = new URL('../../../pilots/arena/', import.meta.url);
const shipped = loadConfig(readJson);

test('keys are packed and unpacked as they were', () => {
  for (const steps of [[], [0], [3, 3, 3], [0, 0, 5, 0, 0, 0, 1]]) assert.deepEqual(unpackKeys(packKeys(steps)), steps);
  assert.deepEqual(packKeys([0, 0, 5]), [0, 2, 5, 1]);
});

test('a saved fight ends as it did when it was flown, also against a computer pilot', async () => {
  const { game, ships } = shipped,
    hunter: Entrant = {
      name: 'hunter',
      code: await readFile(new URL('../../../pilots/examples/hunter.js', import.meta.url), 'utf8'),
    };
  const entrants: Entrant[] = [hunter, hunter, { name: 'hard', skill: 'hard' }];
  for (const [seats, ship] of [
    [[0, 1], 'hive_kraken'],
    [[2, 0], 'psion_arbiter'],
    [[1, 2], 'teardrop_probe'],
  ] as const) {
    const { keys, seed, points, seconds, ends } = await flyBout(shipped, entrants, {
      seats: [...seats],
      ship,
      seed: 11,
      arena: 0,
      record: true,
    });
    const replay = new Replay(
      recordingOf(
        game,
        ships,
        { seats: ['', ''], ship, seed, keys: keys!, points, seconds },
        seats.map((n) => entrants[n].skill),
      ),
    );
    playToEnd(replay);
    assert.equal(replay.world.time, seconds);
    assert.deepEqual(
      replay.world.ships.map((s) => Math.max(0, s.crew)),
      ends.map((e) => e.crew),
    );
  }
});

test('every two pilots have three fights to watch, in different ships, and neither always sits first', () => {
  const bouts = arenaBouts(4);
  for (let a = 0; a < 4; a++)
    for (let b = a + 1; b < 4; b++) {
      const theirs = bouts.filter(({ seats }) => seats.includes(a) && seats.includes(b));
      assert.deepEqual(
        [theirs.length, new Set(theirs.map((f) => f.ship)).size, new Set(theirs.map((f) => f.seats[0])).size],
        [3, 3, 2],
      );
    }
  assert.equal(new Set(bouts.map((b) => b.ship)).size, 6);
});

const saved = (
  JSON.parse(await readFile(new URL('../../../public/arena-fights.json', import.meta.url), 'utf8')) as SavedFights
).fights;

test('every two pilots to watch have three saved fights', () => {
  for (const [n, { id: a }] of WATCHED.entries())
    for (const { id: b } of WATCHED.slice(n + 1)) {
      const theirs = saved.filter(({ seats }) => seats.includes(a) && seats.includes(b));
      assert.equal(theirs.length, 3, `${a} and ${b}: fly them with \`mise run arena-fights\``);
    }
});

test('the saved fights are in ships that there are', () => {
  assert.deepEqual(
    saved.filter(({ ship }) => !shipped.ships.some((s) => s.id === ship)),
    [],
  );
});

const hunter = await readFile(new URL('../../../pilots/examples/hunter.js', import.meta.url), 'utf8');

/** A fight just flown by the shipped rules, against the easy computer pilot in the second seat. */
async function flown(seed: number): Promise<SavedFight> {
  const { keys, points, seconds } = await flyBout(
    shipped,
    [
      { name: 'hunter', code: hunter },
      { name: 'easy', skill: 'easy' },
    ],
    { seats: [0, 1], ship: 'torch_corvette', seed, arena: 0, record: true },
  );
  return { seats: ['hunter', 'computer: easy'], ship: 'torch_corvette', seed, keys: keys!, points, seconds };
}
/** Fights by who won them. (Without the computer pilot at its skill, the last two go another way.) */
const FIRST_WON = await flown(4),
  SECOND_WON = await flown(1),
  BOTH_DIED = await flown(2);
const { game, ships } = shipped;
const tougher = ships.map((s) => ({ ...s, crew: s.crew * 100 })),
  frail = ships.map((s) => ({ ...s, crew: 1 }));
const played = (fight: SavedFight, rules = game, roster = ships) =>
  recordingOf(rules, roster, fight, [undefined, 'easy']);

for (const [name, fight, points] of [
  ['the first seat won', FIRST_WON, 1],
  ['the second seat won', SECOND_WON, 0],
  ['nobody won', BOTH_DIED, 0.5],
] as const) {
  test(`a saved fight that ${name} goes as it did while the rules are the same`, () => {
    assert.equal(fight.points, points);
    assert.ok(goesAsItDid(shipped, fight));
  });
  test(`a saved fight that ${name} doesn't go as it did once both survive it`, () =>
    assert.ok(!goesAsItDid({ game, ships: tougher }, fight)));
}

test("a saved fight in a ship that is gone doesn't go as it did", () => {
  assert.ok(!goesAsItDid({ game, ships: ships.filter((s) => s.id !== FIRST_WON.ship) }, FIRST_WON));
});

test('a fight whose end takes longer than when it was saved gets to finish', () => {
  const { endDelay } = game.match,
    recording = played(FIRST_WON, { ...game, match: { ...game.match, endDelay: endDelay + 1 } });
  assert.equal(winnerOf(recording), 0);
  near(recording.world.time - FIRST_WON.seconds, 1, 0.1, 'seconds after the win');
});

test('a fight that is decided sooner than when it was saved stops then', () => {
  const recording = played(FIRST_WON, game, frail);
  assert.ok(recording.world.over);
  assert.ok(recording.steps * recording.world.dt < FIRST_WON.seconds - 1, String(recording.steps));
});

test('nobody knows who wins when the keys run out with both still flying', () =>
  assert.equal(winnerOf(played(FIRST_WON, game, tougher)), 'unknown'));

test('nobody wins a fight that lasted as long as one may', () => {
  const steps = Math.round(LONGEST_FIGHT / game.physics.timestep),
    idle = [0, steps];
  const recording = recordingOf(
    weightless,
    ships,
    { ...FIRST_WON, keys: [idle, idle], points: 0.5, seconds: LONGEST_FIGHT },
    [undefined, undefined],
  );
  assert.equal(winnerOf(recording), 'nobody');
});

test("the arena's fights aren't saved when a pilot takes too long", async () => {
  await assert.rejects(flyArenaFights({ patience: 1, seconds: 1, threads: 2 }), /Took too long: .*Nothing was saved/);
});

/** What the pilot runner saves as it rates the hunter in one arena. */
async function savedRatings(t: TestContext, ...args: string[]): Promise<SavedRatings> {
  const file = path.join(await mkdtemp(path.join(tmpdir(), 'ratings-')), 'results.json');
  t.after(() => rm(path.dirname(file), { recursive: true }));
  await promisify(execFile)(
    process.execPath,
    ['pilots/run.ts', 'pilots/examples/hunter.js', '--arenas', '1', ...args, '--save', file],
    { cwd: new URL('../../..', import.meta.url) },
  );
  return JSON.parse(await readFile(file, 'utf8')) as SavedRatings;
}

test('a rating is saved as the page reads it', async (t) => {
  const saved = await savedRatings(t, '--seed', '5');
  assert.deepEqual(Object.keys(saved), Object.keys(RATED));
  assert.deepEqual(
    [saved.seed, saved.fights, saved.ratings.map((r) => r.id).sort()],
    [5, 12, ['computer: easy', 'computer: hard', 'computer: normal', 'hunter']],
  );
  assert.deepEqual(Object.keys(saved.ratings[0]), Object.keys(RATED.ratings[0]));
});

test('saved ratings of mixed fights say so', async (t) => {
  assert.equal((await savedRatings(t, '--mixed')).mixed, true);
});

const pilotFiles = (await readdir(arena))
  .filter((f) => f.endsWith('.js'))
  .map((f) => f.slice(0, -3))
  .sort();

test("the arena's results have a pilot for every file, and a file for every pilot with a maker", () => {
  assert.deepEqual(
    ARENA_PILOTS.filter((p) => p.maker)
      .map((p) => p.id)
      .sort(),
    pilotFiles,
  );
});

test('the ratings are counted from the normal computer pilot, at 1000', () => {
  assert.equal(RATED.ratings.find((r) => r.id === 'computer: normal')?.rating, 1000);
});

test('the only computer pilot to watch is the hard one', () => {
  assert.deepEqual(
    WATCHED.filter((p) => p.skill).map((p) => p.skill),
    ['hard'],
  );
});

for (const id of pilotFiles)
  test(`the arena's pilot ${id} can fly`, async () => {
    const ship = shipped.ships.find((s) => s.id === 'torch_corvette')!;
    const pilot = await GuestPilot.board(
      new Fight(still, [ship, ship], { seed: 7 }),
      0,
      await readFile(new URL(`${id}.js`, arena), 'utf8'),
      { seconds: 180 },
    );
    pilot.update();
    assert.deepEqual([pilot.faults.first, pilot.faults.grounded], [null, false]);
  });
