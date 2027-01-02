// Fights between guest pilots, and the ratings that come of them (pilots/).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ships } from '../src/sim/arena.ts';
import {
  COMPUTERS,
  flyBout,
  MAX_SECONDS,
  pairsOf,
  PRACTICE_SHIPS,
  RATED_SHIPS,
  schedule,
  type Entrant,
  type Result,
} from '../../pilots/bouts.ts';
import { flyAll, ThinkingTime } from '../../pilots/pool.ts';
import { rate } from '../../pilots/ratings.ts';
import { loadConfig } from '../../src/config/config.ts';
import { readJson } from '../support/read-json.ts';
import { makeRng } from '../../src/maths/util.ts';
import { SLOTS } from '../../src/config/abilities/index.ts';
import type { GameConfig } from '../../src/config/types.ts';
import './authors.ts';
import { once } from '../support/once.ts';

const at = (file: string) => new URL(`../../pilots/${file}`, import.meta.url);
const hunter: Entrant = { name: 'hunter', code: await readFile(at('examples/hunter.js'), 'utf8') };
const idle: Entrant = { name: 'idle', code: 'function think() {}' };
const [easy] = COMPUTERS;

/** Made-up results: `wins` of every ten fights between two entrants go to the first. */
const results = (pairs: [number, number, number][], tens = 10): Result[] =>
  pairs.flatMap(([a, b, wins]) =>
    Array.from(
      { length: tens * 10 },
      (_, n): Result => ({
        seats: [a, b],
        ship: 'iron_swarm',
        seed: n,
        arena: n,
        points: n % 10 < wins ? 1 : 0,
        seconds: 30,
        body: 'planet',
        ends: [
          { crew: 1, killer: null },
          { crew: 1, killer: null },
        ],
        faults: [
          { count: 0, first: null, grounded: false },
          { count: 0, first: null, grounded: false },
        ],
        logs: [[], []],
      }),
    ),
  );

test('pilots are rated in other ships than they practise with, whose kinds of abilities they have met', () => {
  const kinds = (ids: readonly string[]) =>
    new Set(
      ids.flatMap((id) => {
        const s = ships.find((one) => one.id === id)!;
        return SLOTS.map((slot) => s[slot]!.type);
      }),
    );
  assert.deepEqual(
    RATED_SHIPS.filter((s) => (PRACTICE_SHIPS as readonly string[]).includes(s)),
    [],
  );
  assert.deepEqual(
    [...kinds(RATED_SHIPS)].filter((k) => !kinds(PRACTICE_SHIPS).has(k)),
    [],
  );
  // A key that has to be let go is flown quite differently, whatever the kind.
  const letGo = (ids: readonly string[]) =>
    ids.some((id) => SLOTS.some((slot) => 'burstOnRelease' in ships.find((one) => one.id === id)![slot]!));
  assert.deepEqual([letGo(RATED_SHIPS), letGo(PRACTICE_SHIPS)], [true, true]);
});

test('everybody meets everybody in the same arenas, from both places', () => {
  const bouts = schedule(3, ['a', 'b'], 4, 100);
  assert.equal(bouts.length, 3 * 4 * 2);
  for (const [a, b] of [
    [0, 1],
    [0, 2],
    [1, 2],
  ])
    for (const seats of [
      [a, b],
      [b, a],
    ]) {
      const mine = bouts.filter((x) => x.seats.join() === seats.join());
      assert.deepEqual(
        mine.map((x) => [x.ship, x.seed]),
        [
          ['a', 100],
          ['b', 101],
          ['a', 102],
          ['b', 103],
        ],
      );
    }
});

for (const ships of [['a', 'b'], ['a', 'b', 'c', 'd', 'e'], RATED_SHIPS])
  test(`every two of ${ships.length} ships meet once in the pairs for mixed fights`, () => {
    const pairs = pairsOf(ships).map((pair) => [...pair].sort().join());
    assert.equal(new Set(pairs).size, (ships.length * (ships.length - 1)) / 2);
    assert.equal(pairs.length, new Set(pairs).size);
    assert.ok(pairsOf(ships).every(([one, other]) => one !== other));
  });

// (With an odd number of ships one sits out each round of the pairs, so it can be two behind for a while.)
for (const [ships, most] of [
  [RATED_SHIPS, 1],
  [RATED_SHIPS.slice(1), 2],
] as const)
  test(`however few pairs of ${ships.length} ships are flown, no ship comes up over ${most} more often than another`, () => {
    for (let some = 1; some <= pairsOf(ships).length; some++) {
      const flown = pairsOf(ships).slice(0, some).flat(),
        times = ships.map((s) => flown.filter((f) => f === s).length);
      assert.ok(Math.max(...times) - Math.min(...times) <= most, `${some} pairs: ${times}`);
    }
  });

test('in mixed fights both pilots fly each ship, in the same arena', () => {
  const bouts = schedule(2, [['a', 'b']], 1, 7),
    flies = (pilot: number) => bouts.map((b) => [b.ship, b.otherShip][b.seats.indexOf(pilot)]);
  assert.deepEqual(
    [flies(0), flies(1)],
    [
      ['a', 'b'],
      ['b', 'a'],
    ],
  );
  assert.deepEqual(
    bouts.map((b) => [b.seed, b.arena]),
    [
      [7, 0],
      [7, 0],
    ],
  );
});

test('in a mixed fight each pilot is told what it flies and what the enemy flies', async () => {
  const asks: Entrant = {
    name: 'asks',
    code: 'function start({ ship, enemyShip }) { log(ship.id); log(enemyShip.id); } function think() {}',
  };
  const {
    results: [{ logs }],
  } = await flyAll([asks, asks], schedule(2, [['iron_swarm', 'hive_kraken']], 1, 1), { threads: 1, seconds: 1 });
  assert.deepEqual(logs, [
    ['iron_swarm', 'hive_kraken'],
    ['hive_kraken', 'iron_swarm'],
  ]);
});

test('a rating 100 points higher means winning 64% of the fights', () => {
  const [first, second] = rate(
    results([[0, 1, 6.4]], 1000).map((r, n) => ({ ...r, points: n % 100 < 64 ? 1 : 0 })),
    1,
  );
  assert.deepEqual([first.entrant, second.entrant, second.rating], [0, 1, 1000]);
  assert.ok(Math.abs(first.rating - 1100) < 1, String(first.rating));
  assert.ok(Math.abs(first.share - 0.64) < 1e-9 && first.fights === 10_000);
});

test('ratings are the ones that fit best, for pilots that never lost too', () => {
  const pairs: [number, number, number][] = [
      [0, 1, 10],
      [1, 2, 10],
      [2, 3, 10],
      [0, 2, 10],
      [1, 3, 10],
      [0, 3, 10],
    ],
    fights = results(pairs, 12);
  const rated = rate(fights, 3),
    strength = (e: number) => (rated.find((r) => r.entrant === e)!.rating * Math.LN10) / 400;
  assert.deepEqual(
    rated.map((r) => r.entrant),
    [0, 1, 2, 3],
  );
  /** The points its rating promises it from 121 fights with each of these. */
  const promised = (e: number, others: number[]) =>
    others.reduce((t, o) => t + 121 / (1 + Math.exp(strength(o) - strength(e))), 0);
  // At the best fit everybody has as many points (with half a one more for each opponent) as its rating promises.
  for (const e of [0, 1, 2, 3]) {
    const others = [0, 1, 2, 3].filter((o) => o !== e),
      got = others.reduce((t, o) => t + (e < o ? 120 : 0) + 0.5, 0);
    assert.ok(Math.abs(promised(e, others) - got) < 1e-6);
  }
});

test("who has no fights that count doesn't change the ratings of the others", () => {
  const some = results([
    [0, 2, 7],
    [0, 4, 9],
    [2, 4, 6],
  ]);
  assert.deepEqual(
    rate(some, 4).map((r) => r.entrant),
    [0, 2, 4],
  );
  assert.deepEqual(rate([], 0), []);
});

/** In how many of 200 sets of made-up fights, won by chance, the range of the winner's rating holds the true one. */
function timesHeld(chance: number, arenas: number, rng: () => number): number {
  const truth = 1000 + 400 * Math.log10(chance / (1 - chance));
  let held = 0;
  for (let k = 0; k < 200; k++) {
    const [r] = rate(
      Array.from({ length: arenas * 2 }, (_, n) => ({
        ...results([[0, 1, 0]], 1)[0],
        arena: n >> 1,
        points: rng() < chance ? 1 : 0,
      })),
      1,
    ).filter((one) => one.entrant === 0);
    if (r.low <= truth && truth <= r.high) held++;
  }
  return held;
}

test('the range of a rating holds the true one 19 times in 20, whether the fights are close or one-sided', () => {
  const rng = makeRng(5);
  for (const [chance, arenas] of [
    [0.5, 24],
    [0.75, 24],
    [0.97, 24],
    [0.6, 1],
  ]) {
    const held = timesHeld(chance, arenas, rng);
    assert.ok(held >= 180, `${held} of 200 with a chance of ${chance} in ${arenas} arenas`);
  }
});

test("fights that go the same way in the same arena make a rating less sure than if they didn't", () => {
  const width = (of: (n: number) => number) => {
    const [r] = rate(
      results([[0, 1, 5]], 10).map((one, n) => ({ ...one, arena: of(n) })),
      1,
    );
    return r.high - r.low;
  };
  // The same results, but ten arenas in which all ten fights went one way.
  assert.ok(width((n) => (n % 10 < 5 ? 0 : 5) + Math.floor(n / 20)) > 1.5 * width((n) => n));
});

test('the same fight between guests goes the same way each time', async () => {
  const roster = loadConfig(readJson),
    random: Entrant = {
      name: 'random',
      code: 'function think() { log(Math.random()); log(1); return { turn: Math.random() - 0.5, thrust: Math.random() < 0.3, primary: true }; }',
    };
  const [bout] = schedule(2, ['iron_swarm'], 1, 3);
  const [one, two] = [await flyBout(roster, [hunter, random], bout), await flyBout(roster, [hunter, random], bout)];
  assert.deepEqual(one, two);
  assert.deepEqual([one.faults[0].count, one.faults[1].count, one.logs[1].length], [0, 0, 60]);
});

/** The rules without what could end a fight of two pilots who do nothing: asteroids, power-ups, flares and jets. */
const withNothingToDieOf = <G extends GameConfig>(game: G): G => ({
  ...game,
  asteroids: { ...game.asteroids, count: [0, 0] as [number, number] },
  powerUps: { ...game.powerUps, enabled: false },
  centralBody: { ...game.centralBody, solarFlares: undefined, ionJets: undefined },
});

test('a fight that nobody has won in time is a draw', async () => {
  const roster = loadConfig(readJson),
    rules = { ...roster, game: withNothingToDieOf(roster.game) };
  const { points, seconds } = await flyBout(rules, [idle, idle], {
    seats: [0, 1],
    ship: 'iron_swarm',
    seed: 1,
    arena: 0,
  });
  assert.equal(points, 0.5);
  assert.ok(Math.abs(seconds - MAX_SECONDS) < 0.1, String(seconds));
});

test('fights can be given less time, which the pilots are told', async () => {
  const asks: Entrant = { name: 'asks', code: 'function start({ seconds }) { log(seconds); } function think() {}' };
  const {
    results: [{ points, seconds, logs }],
  } = await flyAll([asks, idle], schedule(2, ['iron_swarm'], 1, 1), { threads: 1, seconds: 1 });
  assert.equal(points, 0.5);
  assert.ok(Math.abs(seconds - 1) < 0.1, String(seconds));
  assert.deepEqual(logs[0], ['1']);
});

test('the example pilot beats one that does nothing, and holds its own against the easy computer', async () => {
  const { results: flown, disqualified } = await flyAll([hunter, idle, easy], schedule(3, PRACTICE_SHIPS, 6, 1000));
  assert.deepEqual(disqualified, []);
  assert.equal(flown.length, 36);
  assert.deepEqual(flown.flatMap((r) => r.faults.map((f) => f.first)).filter(Boolean), []);
  const share = Object.fromEntries(rate(flown, 2).map((r) => [r.entrant, r.share]));
  assert.ok(share[0] > 0.6 && share[1] < 0.3, JSON.stringify(share));
});

// The engine doesn't count what these do.
for (const [what, code] of [
  [
    'never comes back',
    'let n = 0; function think({ enemy }) { if (++n > 5 && enemy.vx) [].indexOf.call({ length: 2 ** 53 - 1 }, 1); }',
  ],
  [
    'is slow over and over',
    'const a = new Uint8Array(1e7); function think() { for (let i = 0; i < 40; i++) a.indexOf(1); }',
  ],
  [
    'hangs while its log is read',
    'String.prototype.slice = () => ({ toString() { [].indexOf.call({ length: 2 ** 53 - 1 }, 1); } }); function think() { log(1); }',
  ],
] as const)
  test(`a pilot that ${what} is disqualified, and the others fight on`, async () => {
    const { results: flown, disqualified } = await flyAll(
      [idle, { name: 'hangs', code }, easy],
      schedule(3, ['iron_swarm'], 1, 1),
      { threads: 2, patience: 1500 },
    );
    assert.deepEqual(disqualified, [1]);
    assert.deepEqual(
      flown.map((r) => r.seats),
      [
        [0, 2],
        [2, 0],
      ],
    );
  });

/** After how many looks, 25 ms of patience apart, a pilot that is always at it is out, if its thread runs for `ran` ms between two of them. */
const looksUntilOut = (ran: number) => {
  const time = new ThinkingTime(1500, 0);
  for (let n = 1; n <= 1000; n++) if (time.look(0, n * ran)) return n;
  return Infinity;
};

test('a pilot is disqualified once its code has run for as long as it may', () => {
  assert.equal(looksUntilOut(25), 60);
});

test("time that a pilot waits for a busy machine doesn't count against it", () => {
  assert.equal(looksUntilOut(5), 300);
  assert.equal(looksUntilOut(0), Infinity);
});

test("a pilot whose thread gets no processor for longer than it may think isn't disqualified", async () => {
  const { results: flown, disqualified } = await flyAll([idle, easy], schedule(2, ['iron_swarm'], 1, 1), {
    threads: 1,
    patience: 100,
    worker: new URL('./fakes/waiting-bout-worker.ts', import.meta.url),
  });
  assert.deepEqual(disqualified, []);
  assert.equal(flown.length, 2);
});

test('a pilot runs out of a very short time too, though processor time grows in steps', () => {
  assert.equal(new ThinkingTime(1, 0).look(0, 4), true);
});

test("a look that comes late doesn't put all the time before it on the pilot that is at it", () => {
  const time = new ThinkingTime(1500, 0);
  assert.equal(time.look(0, 5000), false);
});

test("the time of one pilot doesn't count against the other", () => {
  const time = new ThinkingTime(1500, 0),
    out = Array.from({ length: 118 }, (_, n) => time.look(n % 2, (n + 1) * 25));
  assert.ok(!out.includes(true));
  assert.equal(time.look(0, 119 * 25), true);
});

test("the fights that a pilot flew before it was disqualified don't count", async () => {
  // It hangs only once it meets the computer pilot, which turns.
  const late: Entrant = {
    name: 'late',
    code: 'let was; function think({ enemy }) { if (enemy && enemy.angle !== (was ??= enemy.angle)) [].indexOf.call({ length: 2 ** 53 - 1 }, 1); }',
  };
  const { results: flown, disqualified } = await flyAll([idle, late, easy], schedule(3, ['iron_swarm'], 1, 1), {
    threads: 1,
    patience: 1500,
  });
  assert.deepEqual(disqualified, [1]);
  assert.deepEqual(
    flown.map((r) => r.seats),
    [
      [0, 2],
      [2, 0],
    ],
  );
});

const command = (...args: string[]) =>
  spawnSync(process.execPath, [fileURLToPath(at('run.ts')), ...args], { encoding: 'utf8' });

test('the command rates pilots', () => {
  const { status, stderr, stdout } = command(fileURLToPath(at('examples/hunter.js')), '--arenas', '1');
  assert.equal(status, 0, stderr);
  assert.match(stdout, /^12 fights, with seed 1000, in talon_interceptor\./);
  assert.match(stdout, /^computer: normal +1000 /m);
  assert.match(stdout, /^hunter .* 0$/m);
});

test('the command flies mixed fights', () => {
  const { status, stderr, stdout } = command(fileURLToPath(at('examples/hunter.js')), '--arenas', '1', '--mixed');
  assert.equal(status, 0, stderr);
  assert.ok(stdout.startsWith('12 fights, with seed 1000, in talon_interceptor against concord_explorer.'), stdout);
});

for (const [what, args, complaint] of [
  ['no pilot named', [], /Which pilots/],
  ["a pilot that can't be read", ['nowhere.js'], /Can't read nowhere.js/],
  ['no arenas to fight in', ['x.js', '--arenas', '0'], /--arenas must be/],
  ['an option there is none of', ['x.js', '--arena', '2'], /--arena/],
] as const)
  test(`the command says what is wrong with ${what}`, () => {
    const { status, stderr } = command(...args);
    assert.equal(status, 1);
    assert.match(stderr, complaint);
  });

/**
 * Flies two pilots of the same name, each of which logs which of the two it is: once for a rating, and once with a seed
 * of 5. Run once for the tests below.
 */
const twoOfAName = once(async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'pilots-'));
  try {
    const files = ['a', 'b'].map((d) => path.join(dir, d, 'bot.js'));
    for (const [n, file] of files.entries()) {
      await mkdir(path.dirname(file));
      await writeFile(file, `function think({ time }) { if (!time) log('I am ${n}'); }`);
    }
    const run = (...args: string[]) => command(...files, '--arenas', '1', '--threads', '1', '--logs', ...args);
    return { files, rated: run('--rated'), seeded: run('--seed', '5') };
  } finally {
    await rm(dir, { recursive: true });
  }
});

test('the command tells pilots of the same name apart, and prints what they logged', async () => {
  const { files, rated, seeded } = await twoOfAName();
  for (const { stdout } of [rated, seeded])
    for (const [n, file] of files.entries())
      assert.ok(stdout.includes(`${file} logged, against `) && stdout.includes(`:\nI am ${n}\n`), stdout);
});

test('the command flies with the seed that it is given', async () => {
  const { seeded } = await twoOfAName();
  assert.ok(seeded.stdout.includes('with seed 5, in talon_interceptor.'), seeded.stdout);
});

test('the command draws the seed of a rating by lot', async () => {
  const { rated } = await twoOfAName();
  assert.ok(Number(/with seed (\d+), in torch_corvette\./.exec(rated.stdout)![1]) > 5000, rated.stdout);
});
