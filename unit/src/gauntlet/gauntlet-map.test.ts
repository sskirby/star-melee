// The map of a gauntlet run (src/gauntlet/gauntlet-map.ts), what a stop of each kind brings a run (src/gauntlet/gauntlet.ts), and what its
// fight has in it (src/gauntlet/gauntlet-fights.ts). (On the screen: integration/gauntlet/ways.test.ts.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fc from 'fast-check';
import { byId } from '../sim/arena.ts';
import { inALine, readJson } from '../../support/helpers.ts';
import { check } from '../../support/property.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { CoopRun } from '../../../src/gauntlet/coop.ts';
import { stopWorld } from '../../../src/gauntlet/gauntlet-fights.ts';
import { rollMap, reachable, type GauntletMap } from '../../../src/gauntlet/gauntlet-map.ts';
import { GauntletRun, type RunConfig } from '../../../src/gauntlet/gauntlet.ts';
import { resultOf } from '../../../src/fight-setup/teams.ts';
import type { GauntletConfig, GauntletMission, StopKind } from '../../../src/config/types.ts';

const config = loadConfig(readJson),
  { gauntlet } = config;
const talon = byId('talon_interceptor'),
  concord = byId('concord_explorer');

// ---------------------------------------------------------------- the map

const KINDS: StopKind[] = ['ship', 'ace', 'mission', 'dock', 'boss'];
/** Any map that a mod may ask for: up to eight columns of up to four stops. */
const anyMap = fc
  .record({
    columns: fc.array(fc.array(fc.constantFrom(...KINDS), { minLength: 1, maxLength: 4 }), {
      minLength: 1,
      maxLength: 8,
    }),
    seed: fc.nat(),
  })
  .map(({ columns, seed }) =>
    rollMap({ fights: columns.map((stops) => ({ ...gauntlet.fights[3], stops })), missions: gauntlet.missions }, seed),
  );

test('every stop of a map has a way to it, and one that leads on', () =>
  check(anyMap, (map) => {
    map.forEach((column, i) => {
      assert.deepEqual(
        reachable(map, 0, 0, i).sort(),
        column.map((_, k) => k),
        `column ${i + 1}`,
      );
      if (i < map.length - 1) for (const { to } of column) assert.ok(to.length, `from column ${i + 1}`);
    });
  }));

test('no two ways of a map cross', () =>
  check(anyMap, (map) => {
    for (const column of map)
      column.forEach(({ to }, i) =>
        column.slice(i + 1).forEach((below) => {
          for (const a of to) for (const b of below.to) assert.ok(a <= b);
        }),
      );
  }));

test('a map can be finished: its last stop is no dock', () =>
  check(anyMap, (map) => {
    assert.ok(map.at(-1)!.every((stop) => stop.kind !== 'dock'));
  }));

const mapOf = (seed: number, rules: Partial<GauntletConfig> = {}) => rollMap({ ...gauntlet, ...rules }, seed);

test('the same seed draws the same map', () => {
  assert.deepEqual(mapOf(5), mapOf(5));
});

test('another seed draws another map', () => {
  assert.notDeepEqual(mapOf(5), mapOf(6));
});

test('a run begins with a fight, whatever else its first column has', () => {
  const [first] = mapOf(5, { fights: [{ ...gauntlet.fights[0], stops: ['ship', 'ace'] }, gauntlet.fights[1]] });
  assert.deepEqual(
    first.map((s) => s.kind),
    ['ship'],
  );
});

test("a run doesn't begin at a dock", () => {
  const fights = gauntlet.fights.map((f) => ({ ...f, stops: ['dock' as const] }));
  assert.equal(rollMap({ ...gauntlet, fights }, 5)[0][0].kind, 'ship');
});

/** A run of three fights, each with a ship or a dock, on a day with two opponents only. */
function dayOfTwo(): GauntletRun {
  const fights = gauntlet.fights.slice(0, 3).map((f) => ({ ...f, stops: ['ship', 'dock'] as StopKind[] }));
  return new GauntletRun(talon, { ...config, gauntlet: { ...gauntlet, fights } }, 5, [concord, concord]);
}

test('a day with fewer opponents than there are fights has a map of as many stops', () => {
  const { map, length } = dayOfTwo();
  assert.deepEqual([length, map.length, map[1].map((s) => s.kind)], [2, 2, ['ship', 'ship']]);
});

test('the bosses come half way and at the end, with no way round them', () => {
  const map = mapOf(5);
  assert.deepEqual(
    [map[3], map[7]].map((column) => column.map((s) => s.mission?.id)),
    [['kraken'], ['flagship']],
  );
});

/** The mission of each stop of a map that has one, bosses aside. */
const missionIds = (map: GauntletMap) => map.flat().flatMap((s) => (s.kind === 'mission' ? [s.mission!.id] : []));

test('no mission comes twice on a map before each has come once', () => {
  for (let seed = 0; seed < 20; seed++) {
    const ids = missionIds(mapOf(seed));
    assert.equal(new Set(ids).size, Math.min(ids.length, gauntlet.missions.length), ids.join());
  }
});

for (const [what, stop] of [
  ['mission', 'mission'],
  ['boss', 'boss'],
] as const) {
  test(`without any ${what} in the config a ship comes in its place`, () => {
    const [, [one]] = mapOf(5, {
      missions: [],
      fights: [gauntlet.fights[0], { ...gauntlet.fights[1], stops: [stop] }],
    });
    assert.equal(one.kind, 'ship');
  });
}

// ---------------------------------------------------------------- a run over it

/** A run whose first fight is followed by just this, and then a plain fight. */
function runTo(
  stop: StopKind,
  {
    id = 'storm',
    boss,
    more = {},
    ways = [stop],
  }: { id?: string; boss?: GauntletMission; more?: Partial<GauntletConfig>; ways?: StopKind[] } = {},
): { run: GauntletRun; rules: RunConfig } {
  const [first, second, third] = gauntlet.fights,
    missions = gauntlet.missions.filter((m) => m.id === id);
  const rules = {
    ...config,
    gauntlet: {
      ...gauntlet,
      missions,
      signature: 0,
      graft: 0,
      fights: [
        { ...first, stops: ['ship' as const] },
        { ...second, stops: ways, boss },
        { ...third, stops: ['ship' as const] },
      ],
      ...more,
    },
  };
  return { rules, run: new GauntletRun(talon, rules, 5) };
}
/** ...at that stop, with this much crew left of 12. */
function at(stop: StopKind, options?: Parameters<typeof runTo>[1], crew = 5): GauntletRun {
  const { run } = runTo(stop, options);
  run.finishFight(crew);
  run.take(1); // (past the repair)
  if (run.ways.length) run.take(0);
  return run;
}
const KRAKEN = gauntlet.fights[3].boss!,
  FLAGSHIP = gauntlet.fights[7].boss!;

test('a win that leaves only one way goes that way by itself', () => {
  const { run } = runTo('ace');
  run.finishFight(5);
  assert.equal(run.next!.kind, 'ace', 'it is known before the pick');
  run.take(0);
  assert.ok(!run.choosing);
  assert.equal(run.stop.kind, 'ace');
});

test('where the ways part, the upgrade comes first and then the choice of the way', () => {
  const { run } = runTo('ship', { ways: ['ship', 'ship'] });
  run.finishFight(5);
  assert.deepEqual([run.offers.length > 0, run.ways, run.next], [true, [], null]);
  run.take(1);
  assert.deepEqual([run.offers, run.ways], [[], [0, 1]]);
  run.take(1);
  assert.deepEqual([run.choosing, run.path], [false, [0, 1]]);
});

test("no way can be picked that isn't there", () => {
  const { run } = runTo('ship', { ways: ['ship', 'ship'] });
  run.finishFight(5);
  run.take(1);
  assert.equal(run.take(2), false);
  assert.deepEqual([run.ways, run.picks], [[0, 1], [1]]);
});

test('an ace has a ship of its own, and is a better pilot than the ship that would have come', () => {
  const run = at('ace');
  assert.equal(run.fight.ship, run.aces[1]);
  assert.ok(!run.opponents.includes(run.aces[1]));
  assert.deepEqual([run.rules.fights[1].skill, run.fight.skill], ['easy', 'normal']);
});

test("no ace is a ship that comes elsewhere on the map, or the player's own", () => {
  for (let seed = 0; seed < 20; seed++) {
    const { aces, opponents } = new GauntletRun(talon, config, seed),
      all = [talon, ...aces, ...opponents];
    assert.equal(new Set(all).size, all.length, `seed ${seed}`);
  }
});

for (const [kind, boss] of [['ace'], ['boss', KRAKEN]] as const) {
  test(`beating the ${kind} brings two upgrades, one after the other`, () => {
    const run = at(kind, { boss }),
      had = run.upgrades.length;
    run.finishFight(12);
    assert.equal(run.picksLeft, 2);
    run.take(0);
    assert.equal(run.picksLeft, 1);
    run.take(0);
    assert.deepEqual([run.upgrades.length - had, run.choosing], [2, false]);
  });
}

test('the second of two picks offers something else than the first', () => {
  const run = at('ace');
  run.finishFight(12);
  const first = run.offers;
  run.take(0);
  assert.notDeepEqual(run.offers, first);
});

test('beating the Kraken offers its special', () => {
  const run = at('boss', { boss: KRAKEN, more: { graft: 1 } });
  run.finishFight(5);
  assert.ok(
    run.offers.some((o) => 'upgrade' in o && o.upgrade.id === 'graft:hive_kraken'),
    JSON.stringify(run.offers),
  );
});

test("a mission offers the ship's signature, however rare that is elsewhere", () => {
  const run = at('mission');
  assert.ok(run.maySign);
  run.finishFight(5);
  assert.ok(run.offers.some((o) => 'upgrade' in o && o.upgrade.signature));
});

test('a mission is worth what the config says, whoever would have come', () => {
  const run = at('mission'),
    { points } = run,
    { worth } = gauntlet.missions.find((m) => m.id === 'storm')!;
  run.finishFight(12);
  assert.equal(
    run.points - points,
    Math.round(
      ((gauntlet.points.win * gauntlet.points.skill.easy * worth) / talon.score) * (1 + gauntlet.points.crewLeft),
    ),
  );
});

/** A mission failed with 3 crew left. `points` and `upgrades`: what the run had before it. */
function missionFailed() {
  const run = at('mission'),
    { points } = run,
    upgrades = run.upgrades.length;
  run.finishFight(3, { failed: true });
  return { run, points, upgrades };
}

test('a failed mission brings no points, no crew and no upgrade', () => {
  const { run, points, upgrades } = missionFailed();
  assert.deepEqual(
    [run.points, run.crew, run.offers, run.upgrades.length, run.failed, run.over],
    [points, 3, [], upgrades, true, false],
  );
});

test('the run goes on after a failed mission', () => {
  const { run } = missionFailed();
  assert.deepEqual(run.ways, [0], 'the way on is all there is to pick');
  run.take(0);
  assert.equal(run.fight.number, 3);
});

test('a mission in which the ship is lost ends the run', () => {
  const run = at('mission');
  run.finishFight(0, { failed: true });
  assert.ok(run.lost && run.over);
});

/** A run with 1 crew left that has just come to a dock, and the points that it had on its way there. */
function docked() {
  const { run } = runTo('dock', { more: { crewBackPerWin: 0 } });
  run.finishFight(1);
  const { points } = run;
  run.take(1);
  return { run, points };
}

test('a dock brings crew back', () => {
  const { run } = docked();
  assert.equal(run.stop.kind, 'dock');
  assert.equal(run.gained.crew, Math.ceil(run.ship.crew * gauntlet.dock));
  assert.ok(run.crew > run.gained.crew);
});

test('a dock brings no points', () => {
  const { run, points } = docked();
  assert.equal(run.points, points);
});

test('a dock has no fight and no offers, only the way on', () => {
  const { run } = docked();
  assert.deepEqual([run.offers, run.ways], [[], [0]]);
  run.take(0);
  assert.equal(run.fight.number, 3);
});

test('a dock counts as a stop that is behind the ship', () => {
  const { run } = runTo('dock');
  run.finishFight(2);
  run.take(1);
  assert.equal(run.won, 2);
});

// ---------------------------------------------------------------- what a fight has in it

test('a ship or an ace comes alone, in a plain fight', () => {
  for (const kind of ['ship', 'ace'] as const)
    assert.deepEqual(Object.keys(at(kind).start).sort(), ['hazards', 'seats', 'seed']);
});

/** The world of the run's second stop. */
const worldAt = (...args: Parameters<typeof at>) => stopWorld(config.game, at(...args).start);
/** The ship of this boss as it comes to one player. */
const bossShip = (boss: GauntletMission) => worldAt('boss', { boss }).ships[1].cfg;
/** The other side has won a fight of this world. */
const theyWin = (world: ReturnType<typeof worldAt>) => {
  world.winner = 1;
};

for (const { id } of gauntlet.missions) {
  test(`a fight of ${id} begins with the crew that the ship has left`, () => {
    const run = at('mission', { id }),
      [me] = stopWorld(config.game, run.start).ships;
    assert.deepEqual([me.crew, me.cfg.id, me.side], [run.crew, talon.id, 0]);
  });
}

test('in a convoy raid the player is the one who attacks', () => {
  const [convoy] = worldAt('mission', { id: 'convoy' }).convoys;
  assert.equal(convoy.side, 1);
  assert.deepEqual([convoy.count, convoy.wins], [gauntlet.convoy.transports, gauntlet.convoy.stop]);
});

test('the transports of a convoy raid have more crew against two players than against one', () => {
  const { one, more } = gauntlet.convoy.hp,
    alone = at('mission', { id: 'convoy' }).start,
    together = atForTwo('mission', { id: 'convoy' }).start;
  assert.deepEqual([alone.convoy?.spec.hp, together.convoy?.spec.hp], [one, one + more]);
});

test('a tug of war has a wreck between the two', () => {
  const world = worldAt('mission', { id: 'tug' });
  assert.deepEqual([world.wrecks.length, world.ships.length], [1, 2]);
});

for (const [name, boss] of [
  ['Kraken', KRAKEN],
  ['flagship', FLAGSHIP],
] as const) {
  test(`the ${name} has less energy for one player than in a melee, for it meets a hurt ship`, () => {
    const cfg = bossShip(boss),
      usual = bossShip({ ...boss, power: undefined });
    assert.ok(cfg.energy.max < usual.energy.max && cfg.energy.regenPerSecond < usual.energy.regenPerSecond);
  });
}

test('a mission that is no longer in the config is a plain fight', () => {
  const { rules } = runTo('mission'),
    gone = { ...rules, missions: { ...rules.missions, list: [] } },
    run = new GauntletRun(talon, gone, 5);
  run.finishFight(5);
  run.take(1);
  assert.deepEqual(
    run.start.seats.map((s) => s.ship.id),
    [talon.id, run.opponents[1].id],
  );
});

test("a ship that the wreck's fall has sent off keeps its crew, and the mission has failed", () => {
  const world = worldAt('mission', { id: 'tug' }),
    [me] = world.ships,
    { crew } = me;
  Object.assign(me, { alive: false, flewOff: true });
  theyWin(world);
  assert.deepEqual([resultOf(world).crew[0], resultOf(world).failed], [crew, true]);
});

test('a lost ship is no failed mission', () => {
  const world = worldAt('mission', { id: 'tug' });
  world.ships[0].alive = false;
  theyWin(world);
  assert.deepEqual([resultOf(world).crew[0], resultOf(world).failed], [0, undefined]);
});

test("the gauntlet's hold out ends at a gate to reach", () => {
  const { holdOut, wayOut } = at('mission', { id: 'hold-out' }).start;
  assert.deepEqual([holdOut!.exit, !!wayOut], [true, true]);
});

// ---------------------------------------------------------------- for two

/** Both take the offers at these places. */
function pickBoth(run: CoopRun, a = 0, b = 0): void {
  run.pick(0, a);
  run.pick(1, b);
}
/** A run for two that has the choice of two ways after the first fight. */
function twoWays(seed = 5): CoopRun {
  const rules = {
    ...config,
    gauntlet: {
      ...gauntlet,
      fights: gauntlet.fights.map((f, i) => ({ ...f, stops: (i ? ['ship', 'ship'] : ['ship']) as StopKind[] })),
    },
  };
  const run = new CoopRun([concord, talon], rules, seed);
  run.finishFight([9, 9]);
  pickBoth(run);
  return run;
}
const paths = (run: CoopRun) => run.runs.map((r) => r.path.join());

test('two players see one map, and meet other ships and aces on it', () => {
  const {
      runs: [a, b],
    } = new CoopRun([concord, talon], config, 5),
    all = [a, b].flatMap((r) => [r.base, ...r.opponents, ...r.aces]);
  assert.equal(a.map, b.map);
  assert.equal(new Set(all).size, all.length);
});

test('two players pick one way together', () => {
  const run = twoWays();
  assert.deepEqual(run.ways, [0, 1]);
  run.pick(0, 1);
  assert.deepEqual(paths(run), ['0', '0'], 'not before both have picked');
  run.pick(1, 1);
  assert.deepEqual(paths(run), ['0,1', '0,1']);
});

test("players who can't agree on a way both go the same, and each has a chance", () => {
  const went = Array.from({ length: 20 }, (_, seed) => {
    const run = twoWays(seed);
    pickBoth(run, 0, 1);
    const [a, b] = paths(run);
    assert.equal(a, b);
    return a;
  });
  assert.deepEqual([...new Set(went)].sort(), ['0,0', '0,1']);
});

test("the two who can't agree go the same way whenever the run is played again", () => {
  const go = () => {
    const run = twoWays(3);
    pickBoth(run, 0, 1);
    return paths(run);
  };
  assert.deepEqual(go(), go());
});

/** A run for two at that stop, after a first fight that both came through and took the second offer. */
function atForTwo(...args: Parameters<typeof runTo>): CoopRun {
  const run = new CoopRun([concord, talon], runTo(...args).rules, 5);
  run.finishFight([9, 9]);
  pickBoth(run, 1, 1);
  return run;
}

test('a mission failed by two brings neither anything', () => {
  const run = atForTwo('mission'),
    { points } = run;
  run.finishFight([5, 0], { failed: true });
  assert.deepEqual([run.points, run.failed, run.towed, run.ways, run.over], [points, true, [false, true], [0], false]);
});

test('a ship that is towed home from a failed mission has as much crew as from one that was won', () => {
  const crew = [false, true].map((failed) => {
    const run = new CoopRun([concord, talon], config, 5);
    run.finishFight([9, 0], { failed });
    return run.runs[1].crew;
  });
  assert.deepEqual(crew, [4, 4]);
});

for (const [kind, id, boss] of [
  ...gauntlet.missions.map((m) => ['mission', m.id, undefined] as const),
  ['boss', '', KRAKEN] as const,
  ['boss', '', FLAGSHIP] as const,
]) {
  test(`${id || boss!.id} for two has both on one side`, () => {
    const run = atForTwo(kind, { id: id || 'storm', boss });
    const { ships } = stopWorld(config.game, run.start);
    assert.deepEqual(
      ships.filter((s) => s.side === 0).map((s) => s.cfg.id),
      [concord.id, talon.id],
    );
  });
}

test('in a config from before the map a run is a plain line of fights', () => {
  const run = new GauntletRun(talon, inALine(structuredClone(config)), 5);
  assert.deepEqual(
    (run.map as GauntletMap).map((column) => column.map((s) => s.kind)),
    gauntlet.fights.map(() => ['ship']),
  );
});
