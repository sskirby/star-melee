// The pilot arena's saved fights (src/saved-fight.ts) play again as they were flown, and its results name pilots that are there.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { still } from './arena.ts';
import { flyBout, type Entrant } from '../pilots/bouts.ts';
import { ARENA_PILOTS, RATED, WATCHED, type SavedRatings } from '../src/arena-results.ts';
import { GuestPilot } from '../src/guest-pilot.ts';
import { Replay } from '../src/replay.ts';
import { packKeys, recordingOf, unpackKeys, type SavedFight, type SavedFights } from '../src/saved-fight.ts';
import { World } from '../src/sim.ts';
import { arenaBouts, goesAsItDid } from '../tools/arena-fights.ts';
import { loadRoster } from '../tools/fights.ts';

const arena = new URL('../pilots/arena/', import.meta.url);
const shipped = await loadRoster();

test('keys are packed and unpacked as they were', () => {
  for (const steps of [[], [0], [3, 3, 3], [0, 0, 5, 0, 0, 0, 1]]) assert.deepEqual(unpackKeys(packKeys(steps)), steps);
  assert.deepEqual(packKeys([0, 0, 5]), [0, 2, 5, 1]);
});

test('a saved fight ends as it did when it was flown, also against a computer pilot', async () => {
  const { game, ships } = shipped, hunter: Entrant = { name: 'hunter', code: await readFile(new URL('../pilots/examples/hunter.js', import.meta.url), 'utf8') };
  const entrants: Entrant[] = [hunter, hunter, { name: 'hard', skill: 'hard' }];
  for (const [seats, ship] of [[[0, 1], 'hive_kraken'], [[2, 0], 'psion_arbiter'], [[1, 2], 'teardrop_probe']] as const) {
    const { keys, seed, points, seconds, ends } = await flyBout(shipped, entrants, { seats: [...seats], ship, seed: 11, arena: 0, record: true });
    const replay = new Replay(recordingOf(game, ships, { seats: ['', ''], ship, seed, keys: keys!, points, seconds }, seats.map((n) => entrants[n].skill)));
    while (!replay.over) replay.advance();
    assert.equal(replay.world.time, seconds);
    assert.deepEqual(replay.world.ships.map((s) => Math.max(0, s.crew)), ends.map((e) => e.crew));
  }
});

test('every two pilots have three fights to watch, in different ships, and neither always sits first', () => {
  const bouts = arenaBouts(4);
  for (let a = 0; a < 4; a++) for (let b = a + 1; b < 4; b++) {
    const theirs = bouts.filter(({ seats }) => seats.includes(a) && seats.includes(b));
    assert.deepEqual([theirs.length, new Set(theirs.map((f) => f.ship)).size, new Set(theirs.map((f) => f.seats[0])).size], [3, 3, 2]);
  }
  assert.equal(new Set(bouts.map((b) => b.ship)).size, 6);
});

const saved = (JSON.parse(await readFile(new URL('../public/arena-fights.json', import.meta.url), 'utf8')) as SavedFights).fights;

test('every two pilots to watch have three saved fights', () => {
  for (const [n, { id: a }] of WATCHED.entries()) for (const { id: b } of WATCHED.slice(n + 1)) {
    const theirs = saved.filter(({ seats }) => seats.includes(a) && seats.includes(b));
    assert.equal(theirs.length, 3, `${a} and ${b}: fly them with \`mise run arena-fights\``);
  }
});

test('the saved fights are in ships that there are', () => {
  assert.deepEqual(saved.filter(({ ship }) => !shipped.ships.some((s) => s.id === ship)), []);
});

/** A fight just flown by these rules, that the first seat wins. */
async function won(): Promise<SavedFight> {
  const code = await readFile(new URL('../pilots/examples/hunter.js', import.meta.url), 'utf8');
  const { keys, points, seconds } = await flyBout(shipped, [{ name: 'hunter', code }, { name: 'easy', skill: 'easy' }], { seats: [0, 1], ship: 'torch_corvette', seed: 11, arena: 0, record: true });
  assert.equal(points, 1);
  return { seats: ['hunter', 'computer: easy'], ship: 'torch_corvette', seed: 11, keys: keys!, points, seconds };
}

test('a saved fight goes as it did while the rules are the same', async () => assert.ok(goesAsItDid(shipped, await won())));

test('a saved fight that now ends otherwise doesn\'t go as it did', async () => {
  const { game, ships } = shipped, tougher = ships.map((s) => ({ ...s, crew: s.crew * 100 }));
  assert.ok(!goesAsItDid({ game, ships: tougher }, await won()));
});

test('a rating is saved as the page reads it', async (t) => {
  const file = path.join(await mkdtemp(path.join(tmpdir(), 'ratings-')), 'results.json');
  t.after(() => rm(path.dirname(file), { recursive: true }));
  await promisify(execFile)(process.execPath, ['pilots/run.ts', 'pilots/examples/hunter.js', '--arenas', '1', '--seed', '5', '--save', file], { cwd: new URL('..', import.meta.url) });
  const saved = JSON.parse(await readFile(file, 'utf8')) as SavedRatings;
  assert.deepEqual(Object.keys(saved), Object.keys(RATED));
  assert.deepEqual([saved.seed, saved.fights, saved.ratings.map((r) => r.id).sort()], [5, 12, ['computer: easy', 'computer: hard', 'computer: normal', 'hunter']]);
  assert.deepEqual(Object.keys(saved.ratings[0]), Object.keys(RATED.ratings[0]));
});

test('everybody in the arena\'s results has a pilot that can fly, and every pilot there is rated', async () => {
  const files = (await readdir(arena)).filter((f) => f.endsWith('.js')).map((f) => f.slice(0, -3)).sort();
  assert.deepEqual(ARENA_PILOTS.filter((p) => p.maker).map((p) => p.id).sort(), files);
  assert.equal(RATED.ratings.find((r) => r.id === 'computer: normal')?.rating, 1000);
  assert.deepEqual(WATCHED.filter((p) => p.skill).map((p) => p.skill), ['hard']);
  const ship = shipped.ships.find((s) => s.id === 'torch_corvette')!;
  for (const id of files) {
    const pilot = await GuestPilot.board(new World(still, [ship, ship], { seed: 7 }), 0, await readFile(new URL(`${id}.js`, arena), 'utf8'), { seconds: 180 });
    pilot.update();
    assert.deepEqual([id, pilot.faults.first, pilot.faults.grounded], [id, null, false]);
  }
});
