// The balance tool: its command line (tools/fights/simulate.ts) and its sums (tools/fights/fights.ts). And that the timing tool (tools/fights/bench.ts) runs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { calm, byId, ships, still } from '../../src/sim/arena.ts';
import { degrees } from '../../../src/maths/angles.ts';
import {
  fightSeed,
  fitScores,
  fly,
  flyPairing,
  recordOf,
  standardError,
  type Side,
} from '../../../tools/fights/fights.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { readJson } from '../../support/read-json.ts';
import type { Killer } from '../../../src/sim/ship/hull.ts';
import { scoreAt } from '../../../src/pages/shared/score-line.ts';
import type { ShipConfig } from '../../../src/config/types.ts';
import { OURS, THEIRS } from '../../../src/sim/world/sides.ts';

const simulate = (...args: string[]) =>
  spawnSync(process.execPath, [fileURLToPath(new URL('../../../tools/fights/simulate.ts', import.meta.url)), ...args], {
    encoding: 'utf8',
  });

test('simulate names a ship it does not know and lists the ones there are', () => {
  const r = simulate('1', 'talon_interceptor', 'lancer');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /No such ship: lancer\n/);
  assert.match(r.stderr, /talon_interceptor, /);
  assert.equal(r.stdout, '');
});

test('the bench flies its fights and prints their hash', () => {
  const r = spawnSync(
    process.execPath,
    [fileURLToPath(new URL('../../../tools/fights/bench.ts', import.meta.url)), '1', '1'],
    {
      encoding: 'utf8',
    },
  );
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^hash +[0-9a-f]+/m);
});

test('simulate notices an unknown ship when the number of fights is left out', () => {
  const r = simulate('lancer', 'talon_interceptor');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /No such ship: lancer\n/);
});

for (const [name, count, played] of [
  ['with', ['1'], 1],
  ['without', [], 20],
] as const)
  test(`simulate plays the ships it is given, ${name} a number of fights`, () => {
    const r = simulate(...count, 'talon_interceptor', 'iron_swarm');
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, new RegExp(`^${played} fights per pairing`));
    assert.match(r.stdout, /iron_swarm\s+vs talon_interceptor|talon_interceptor\s+vs iron_swarm/);
  });

test('simulate given one ship flies it against every other, the same fights on any number of threads', () => {
  const [one, three] = ['1', '3'].map((threads) => simulate('1', 'fold_navigator', '--threads', threads));
  assert.equal(one.status, 0, one.stderr);
  assert.equal(one.stdout, three.stdout);
  assert.equal(one.stdout.match(/^fold_navigator vs /gm)?.length, ships.length - 1);
  assert.equal(one.stdout.match(/^fold_navigator  /gm)?.length, 1, 'one row in the table');
});

/** What simulate's table says of the first pairing. */
function pairingRow(table: string) {
  const [a, b, wins, losses, draws, seconds] = table
    .match(/^(\w+) vs (\w+) +(\d+) +(\d+) +(\d+) +([\d.]+)$/m)!
    .slice(1);
  return { a, b, wins, losses, draws, seconds };
}

test('simulate flies every fight once, however they are dealt out to threads', () => {
  // 25 is not a whole number of batches.
  const { stdout } = simulate('25', 'talon_interceptor', 'concord_explorer', '--threads', '3');
  const { a, b, wins, losses, draws, seconds } = pairingRow(stdout);
  const { game } = loadConfig(readJson),
    all = flyPairing(game, byId(a), byId(b), 1000, 0, 25);
  const winsOf = (id: string) => all.filter((f) => f.sides.some((s) => s.ship === id && s.won)).length;
  assert.deepEqual([wins, losses].map(Number), [winsOf(a), winsOf(b)]);
  assert.equal(seconds, (all.reduce((t, f) => t + f.seconds, 0) / 25).toFixed(1)); // (a fight left out would count as a draw)
  assert.equal(Number(draws), 25 - Number(wins) - Number(losses));
});

test('simulate --against-all flies each ship against every other', () => {
  const r = simulate('1', '--against-all', 'iron_swarm', 'chrome_raider');
  assert.equal(r.status, 0, r.stderr);
  // Each against the other 34, and each other once.
  assert.equal(r.stdout.match(/ vs /g)?.length, 2 * (ships.length - 2) + 1);
});

test('simulate flies other fights with another seed', () => {
  const [a, b] = ['1', '2'].map((seed) =>
    simulate('4', 'talon_interceptor', 'iron_swarm', '--seed', seed).stdout.split('\n').slice(1).join('\n'),
  );
  assert.notEqual(a, b);
});

for (const [args, complaint] of [
  [['0', 'iron_swarm'], /number of fights must be a whole number, 1 or more/],
  [['1', 'iron_swarm', '--threads', '0'], /--threads must be a whole number, 1 or more/],
  [['1', 'iron_swarm', '--seed', 'x'], /--seed must be a whole number, 0 or more/],
  [['1', 'iron_swarm', '--sead', '2'], /--sead/],
  [['1', 'iron_swarm', 'iron_swarm'], /Named twice: iron_swarm/],
] as const)
  test(`simulate turns down "${args.join(' ')}"`, () => {
    const r = simulate(...args);
    assert.equal(r.status, 1);
    assert.match(r.stderr, complaint);
  });

// ---------------------------------------------------------------- the sums

const side = (ship: string, killer: Killer | null, usedSpecial = true): Side => ({
  ship,
  won: false,
  killer,
  usedSpecial,
});
const won = (ship: string): Side => ({ ...side(ship, null), won: true });

test('a ship record counts wins, draws, what killed it, and where', () => {
  const r = recordOf('a', [
    { sides: [won('a'), side('b', 'combat')], body: 'planet', seconds: 10 },
    { sides: [won('b'), side('a', 'centralBody', false)], body: 'planet', seconds: 20 },
    { sides: [side('a', 'asteroid'), won('c')], body: 'star', seconds: 30 },
    { sides: [side('a', null), side('c', null)], body: 'star', seconds: 180 },
    { sides: [won('b'), side('c', 'combat')], body: 'blackHole', seconds: 1000 },
  ]);
  assert.deepEqual(r, {
    ship: 'a',
    fights: 4,
    winRate: 0.25,
    error: r.error,
    draws: 0.25,
    killedBy: { centralBody: 0.25, singularity: 0, asteroid: 0.25, combat: 0 },
    winRateAt: { planet: 0.5, star: 0, blackHole: null },
    specialUnused: 0.25,
    seconds: 60,
  });
});

test('the error of a win rate counts luck within a pairing, not that some opponents are easier', () => {
  const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < b * 0.02, `${a} is not near ${b}`);
  near(
    standardError([
      { wins: 500, fights: 1000 },
      { wins: 500, fights: 1000 },
    ]),
    Math.sqrt(0.25 / 2000),
  );
  assert.ok(
    standardError([
      { wins: 1000, fights: 1000 },
      { wins: 0, fights: 1000 },
    ]) < 0.001,
  );
  assert.ok(standardError([{ wins: 3, fights: 3 }]) > 0.2, 'three wins in three are not certain');
});

test('the score line goes through ships whose scores follow their win rates', () => {
  const line = fitScores([0.2, 0.5, 0.9].map((winRate) => ({ winRate, score: 12 + 20 * winRate })))!;
  assert.ok(Math.abs(line.base - 12) < 1e-9 && Math.abs(line.perWin - 20) < 1e-9);
  assert.ok(Math.abs(scoreAt(line, 0.4) - 20) < 1e-9);
  assert.equal(
    fitScores([
      { winRate: 0.5, score: 20 },
      { winRate: 0.5, score: 30 },
    ]),
    null,
  );
});

test('each pairing, and each --seed, has fights of its own', () => {
  const seeds = [1000, 1001, 1002].flatMap((base) =>
    [
      ['a', 'b'],
      ['a', 'c'],
      ['b', 'c'],
    ].flatMap(([a, b]) => Array.from({ length: 100 }, (_, k) => fightSeed(base, a, b, k))),
  );
  assert.equal(new Set(seeds).size, seeds.length);
  assert.equal(fightSeed(1000, 'a', 'b', 3), fightSeed(1000, 'b', 'a', 3));
});

// ---------------------------------------------------------------- the fights

const ship = (id: string, changes: Partial<ShipConfig>): ShipConfig => ({ ...byId(id), ...changes });

test('a flown fight reports who won, from either side, and that the loser died fighting', () => {
  const strong = ship('dawnstar_battleship', { crew: 500 }),
    weak = ship('iron_swarm', { crew: 1 });
  const [first, second] = [fly(calm, strong, weak, 1), fly(calm, weak, strong, 1)];
  for (const [f, winner] of [
    [first, OURS],
    [second, THEIRS],
  ] as const) {
    assert.deepEqual(
      f.sides.map((s) => s.won),
      [winner === OURS, winner === THEIRS],
    );
    assert.deepEqual(
      f.sides.map((s) => s.killer),
      winner === OURS ? [null, 'combat'] : ['combat', null],
    );
  }
  assert.equal(first.body, 'planet');
});

test('a flown fight reports a ship that fell into the central body', () => {
  const adrift = ship('iron_swarm', { thrust: 0, turnRate: degrees(0), crew: 1, secondary: undefined });
  const f = fly(still, adrift, ship('mire_leech', { crew: 500, primary: undefined, secondary: undefined }), 1);
  assert.equal(f.sides[0].killer, 'centralBody');
});

test('a flown fight reports whether each ship used its special, held or pressed', () => {
  for (const id of ['zealot_lantern', 'fold_navigator']) {
    const broke = ship(id, { energy: { max: 0, regenPerSecond: 0 } });
    const foe = ship('mire_leech', { crew: 500, primary: undefined, secondary: undefined });
    const used = (cfg: ShipConfig) => fly(calm, cfg, foe, 2).sides.map((s) => s.usedSpecial);
    assert.deepEqual(used(byId(id)), [true, false], id);
    assert.deepEqual(used(broke), [false, false], `${id} without energy`);
  }
});

test('the fights of a pairing alternate sides, take their seeds from it, and come out the same in parts', () => {
  const [a, b] = [byId('iron_swarm'), byId('talon_interceptor')];
  const all = flyPairing(calm, a, b, 7, 0, 3);
  assert.deepEqual(
    all.map((f) => f.sides[0].ship),
    [a.id, b.id, a.id],
  );
  assert.deepEqual(all, [...flyPairing(calm, a, b, 7, 0, 2), ...flyPairing(calm, a, b, 7, 2, 3)]);
  assert.deepEqual(all[1], fly(calm, b, a, fightSeed(7, a.id, b.id, 1)));
  assert.notDeepEqual(all[0], all[2]);
});
