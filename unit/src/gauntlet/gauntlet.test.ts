// The rules of a gauntlet run (src/gauntlet/gauntlet.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BEST_RUNS,
  GauntletRun,
  parseRuns,
  rulesHash,
  withRun,
  type RunRecord,
} from '../../../src/gauntlet/gauntlet.ts';
import { combined, suits, upgraded, withUpgrade } from '../../../src/fight-setup/upgrades.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { ABILITY_DEFAULTS } from '../../../src/config/config-defaults.ts';
import { byId } from '../sim/arena.ts';
import { ability, inALine, readJson, shipById, unsigned } from '../../support/helpers.ts';
import { assertStarts } from '../../support/says.ts';
import type {
  ChannelAbility,
  FittedShip,
  GauntletConfig,
  GauntletUpgrade,
  ShipConfig,
  UpgradeStats,
} from '../../../src/config/types.ts';

const config = inALine(loadConfig(readJson)),
  { ships, gauntlet, campaign } = config;
const talon = shipById(ships, 'talon_interceptor');

const start = (ship: ShipConfig = talon, rules: Partial<GauntletConfig> = {}, seed = 5) =>
  new GauntletRun(ship, { ...config, gauntlet: { ...gauntlet, ...rules } }, seed);
const upgrade = (id: string, multiply: UpgradeStats, limit = 1): GauntletUpgrade => ({
  id,
  name: id,
  icon: 'M0 0h24v24z',
  description: id,
  limit,
  multiply,
});
const names = (run: GauntletRun) => run.offers.map((o) => ('repair' in o ? 'repair' : o.upgrade.id));
/** Takes the offer of this name. False if there is none. */
const takeOffer = (run: GauntletRun, id: string) => run.take(names(run).indexOf(id));
const shippedUpgrade = (id: string) => gauntlet.upgrades.find((u) => u.id === id)!;

test('each fight brings another ship, with a score in its range, and never your own', () => {
  for (const ship of ships) {
    for (let seed = 0; seed < 20; seed++) {
      const { opponents } = start(ship, {}, seed);
      assert.equal(new Set(opponents).size, gauntlet.fights.length);
      assert.ok(!opponents.includes(ship));
      opponents.forEach((s, i) => {
        const [min, max] = gauntlet.fights[i].score;
        assert.ok(s.score >= min && s.score <= max, `fight ${i + 1}: ${s.id} scores ${s.score}`);
      });
    }
  }
});

/** The offers of the first fights of a run that wins each with this much crew left, and takes these picks. */
const offered = (picks: number[], crew = 3) => {
  const run = start();
  return picks.map((pick) => {
    run.finishFight(crew);
    const got = names(run);
    run.take(pick);
    return got;
  });
};

test('a run played the same way again offers the same', () => {
  assert.deepEqual(offered([1, 2, 0]), offered([1, 2, 0]));
});

test('the crew left changes what is offered', () => {
  assert.notDeepEqual(offered([0], 12), offered([0]));
});

test('the same seed brings the same opponents and fights, however the run is played', () => {
  const a = start(),
    b = start();
  for (const run of [a, b]) run.finishFight(3);
  a.take(0);
  b.take(1);
  assert.deepEqual(a.opponents, b.opponents);
  assert.equal(a.fight.seed, b.fight.seed);
});

test('another seed brings other opponents', () => {
  assert.notDeepEqual(start(talon, {}, 6).opponents, start().opponents);
});

/** The seeds of the fights of a run that wins them all. */
function fightSeeds(): number[] {
  const run = start(),
    seeds: number[] = [];
  while (!run.over) {
    seeds.push(run.fight.seed);
    run.finishFight(12);
    run.take(0);
  }
  return seeds;
}

test('every fight has a seed of its own', () => {
  assert.equal(new Set(fightSeeds()).size, gauntlet.fights.length);
});

/** Who comes to three fights of a talon's run among these others. Only the last fight's range of scores has a 5 in it. */
function opponentsAmong(others: ShipConfig[]): string[] {
  const fight = { skill: 'easy', hazards: 'low' } as const;
  const rules: GauntletConfig = {
    ...gauntlet,
    fights: [
      { ...fight, score: [10, 20] },
      { ...fight, score: [10, 20] },
      { ...fight, score: [0, 5] },
    ],
  };
  const run = new GauntletRun(talon, { ...config, ships: [talon, ...others], gauntlet: rules }, 1);
  return run.opponents.map((s) => s.id);
}

test('with no ship in the range the nearest score comes, and ships come again once all have', () => {
  const others = [
    { ...talon, id: 'a', score: 5 },
    { ...talon, id: 'b', score: 9 },
  ];
  assert.deepEqual(opponentsAmong(others), ['b', 'a', 'a']);
});

test('your own ship comes to fight if it is the only one there is', () => {
  assert.deepEqual(opponentsAmong([]), Array(3).fill(talon.id));
});

/** A run that gets a quarter of its crew back with every win and half with a repair, after a first fight that left 2 of 12. */
function hurt() {
  const run = start(talon, { crewBackPerWin: 0.25, repair: 0.5 });
  assert.equal(run.crew, 12);
  run.finishFight(2);
  return run;
}

test('crew carries over, and some comes back with every win', () => {
  const run = hurt();
  assert.equal(run.crew, 5);
  assert.equal(run.gained.crew, 3);
});

test('a repair brings more crew back', () => {
  const run = hurt();
  assert.equal(names(run)[0], 'repair');
  assert.ok(run.take(0));
  assert.equal(run.crew, 11);
});

test('a win brings one pick only', () => {
  const run = hurt();
  run.take(0);
  assert.deepEqual(run.offers, []);
  assert.equal(run.take(0), false);
});

/** ...repaired, and through a second fight that cost it one of 12. */
function wholeAgain() {
  const run = hurt();
  run.take(0);
  run.finishFight(11);
  return run;
}

test('a ship gets back no more than all its crew', () => {
  assert.equal(wholeAgain().crew, 12);
});

test('a ship with all its crew is offered no repair', () => {
  const run = wholeAgain();
  assert.ok(!names(run).includes('repair'));
  assert.equal(names(run).filter((id) => !id.startsWith('graft:')).length, gauntlet.choices);
});

test('crew stolen past the full number is kept', () => {
  const leech = shipById(ships, 'mire_leech');
  const run = start(leech);
  run.finishFight(leech.crewMax!);
  assert.equal(run.crew, leech.crewMax);
  assert.equal(run.gained.crew, 0);
});

test("less room for crew costs a ship with stolen crew no more than its new hull can't hold", () => {
  const run = start(shipById(ships, 'mire_leech'), { upgrades: [upgrade('less', { crew: 0.85 })] });
  run.finishFight(30);
  takeOffer(run, 'less');
  assert.deepEqual([run.ship.crew, run.ship.crewMax, run.crew], [17, 26, 26]);
});

test('losing the ship ends the run, and the points stay', () => {
  const run = start();
  run.finishFight(12);
  const { points } = run;
  assert.ok(points > 0);
  run.take(0);
  run.finishFight(0);
  assert.ok(run.over && run.lost && !run.cleared);
  assert.equal(run.points, points);
  assert.equal(run.won, 1);
  assert.equal(run.fight.number, 2);
});

/** A run that has won every fight. */
function allWon() {
  const run = start();
  for (let i = 0; i < gauntlet.fights.length; i++) {
    run.finishFight(5);
    run.take(0);
  }
  return run;
}

test('winning every fight clears the gauntlet', () => {
  const run = allWon();
  assert.ok(run.cleared && run.over && !run.lost);
  assert.deepEqual(run.offers, []);
  const { points } = run;
  run.finishFight(5);
  assert.equal(run.points, points, 'nothing after the end counts');
});

/** The points for one win of a ship with a score of 20 against another of 20, on easy, with all 12 crew left, unless said. */
const worth = ({ score = 20, crew = 12, skill = 'easy' as 'easy' | 'hard', foeScore = 20 }) => {
  const foe = { ...talon, id: 'foe', score: foeScore };
  const rules: GauntletConfig = {
    ...gauntlet,
    fights: [{ score: [0, 99], skill, hazards: 'low' }],
    points: { win: 100, crewLeft: 0.5, skill: { easy: 1, normal: 2, hard: 3 } },
  };
  const run = new GauntletRun({ ...talon, score }, { ...config, ships: [foe], gauntlet: rules }, 1);
  run.finishFight(crew);
  return run.points;
};
for (const [name, of, points] of [
  ['with all crew left against an equal is worth half as much again as the win', {}, 150],
  ['with less crew left is worth less', { crew: 6 }, 125],
  ['against a stronger pilot is worth more', { skill: 'hard' }, 450],
  ['against a stronger ship is worth more', { foeScore: 30 }, 225],
  ['in a weaker ship is worth more', { score: 10 }, 300],
  ['in a ship that a mod scores 0 is still worth a number', { score: 0 }, 3000],
] as const) {
  test(`a win ${name}`, () => assert.equal(worth(of), points));
}

/** A run with two upgrades, one of them to be had twice, that took the first offer after every win up to the last. */
function cleared() {
  const run = start(talon, {
    signature: 0,
    graft: 0,
    upgrades: [upgrade('once', { regen: 2 }), upgrade('twice', { thrust: 2 }, 2)],
  });
  const taken: string[] = [],
    offers: string[][] = [];
  while (!run.over) {
    run.finishFight(12);
    offers.push(names(run));
    if (run.over) break;
    taken.push(names(run)[0]);
    assert.ok(run.take(0));
  }
  return { run, taken, offers };
}

test('no choice is offered twice at once', () => {
  const { offers } = cleared();
  assert.equal(offers.length, gauntlet.fights.length);
  for (const offer of offers) assert.equal(new Set(offer).size, offer.length, `${offer}`);
});

test('an upgrade is offered at most as often as its limit', () => {
  assert.deepEqual(cleared().taken.slice(0, 3).sort(), ['once', 'twice', 'twice']);
});

test('a run goes on with repairs when no upgrade is left', () => {
  assert.deepEqual(new Set(cleared().taken.slice(3)), new Set(['repair']));
});

test('the upgrades taken are built into the ship flown, not into the one picked', () => {
  const { run } = cleared();
  assert.equal(run.ship.thrust, talon.thrust * 4);
  assert.equal(run.ship.energy.regenPerSecond, talon.energy.regenPerSecond * 2);
  assert.equal(run.base, talon);
});

/** A run that won its first fight with this much crew left, and took an upgrade that gives it this many times the crew. */
function withCrewTimes(times: number, left: number): GauntletRun {
  const run = start(talon, { crewBackPerWin: 0, upgrades: [upgrade('crew', { crew: times })] });
  run.finishFight(left);
  takeOffer(run, 'crew');
  return run;
}

test('more crew comes aboard at once', () => {
  const run = withCrewTimes(1.5, 4);
  assert.deepEqual([run.ship.crew, run.crew], [18, 10]);
});

for (const [what, left, crew] of [
  ['all its crew', 12, 6],
  ['a few of them', 4, 4],
] as const) {
  test(`a ship with less room for crew, and ${what} left, keeps no more than fits`, () => {
    const run = withCrewTimes(0.5, left);
    assert.deepEqual([run.ship.crew, run.crew], [6, crew]);
  });
}

const wedge = shipById(ships, 'dominion_wedge'); // its special is held
const cheaper = (ship: ShipConfig) => upgraded(ship, { abilityCost: 0.5 });

test('an upgrade changes every stat it names', () => {
  const built = upgraded(wedge, { crew: 2, energy: 2, regen: 2, thrust: 2, maxSpeed: 2, turnRate: 2 });
  assert.deepEqual(
    [built.crew, built.energy.max, built.energy.regenPerSecond, built.thrust, built.maxSpeed, built.turnRate],
    [wedge.crew, wedge.energy.max, wedge.energy.regenPerSecond, wedge.thrust, wedge.maxSpeed, wedge.turnRate].map(
      (v) => v * 2,
    ),
  );
});

test('cheaper abilities cost less to use and to hold', () => {
  const built = cheaper(wedge);
  assert.equal(built.primary!.energyCost, wedge.primary!.energyCost / 2);
  assert.equal(
    ability(built, 'secondary', 'channel').drainPerSecond,
    ability(wedge, 'secondary', 'channel').drainPerSecond / 2,
  );
});

test('cheaper abilities count for charging up, and for a disc caught', () => {
  const marlin = cheaper(shipById(ships, 'red_marlin')),
    disc = cheaper(shipById(ships, 'grid_racer'));
  assert.deepEqual(
    [
      ability(marlin, 'primary', 'projectile').holdCharge!.drainPerSecond,
      ability(disc, 'primary', 'projectile').returns!.refund,
    ],
    [3, 1.5],
  );
});

test('cheaper abilities count for what a glow stops', () => {
  assert.equal(ability(cheaper(shipById(ships, 'veiled_crescent')), 'primary', 'beam').glowCost, 1);
});

test('more crew gives a ship that steals crew more room for it too', () => {
  assert.equal(upgraded(shipById(ships, 'mire_leech'), { crew: 2 }).crewMax, 60);
});

test("cheaper abilities count for the parts of the Dominion's flagship too", () => {
  const { fit } = campaign.flagship,
    cheap = cheaper({ ...wedge, flagship: fit } as ShipConfig).flagship!;
  assert.deepEqual(
    [cheap.nose.energyCost, cheap.battery.energyCost],
    [fit.nose.energyCost / 2, fit.battery.energyCost / 2],
  );
});

test('an upgrade leaves the ship it came from alone', () => {
  const before = structuredClone(ships);
  upgraded(wedge, { crew: 2, energy: 2, regen: 2, thrust: 2, maxSpeed: 2, turnRate: 2, abilityCost: 0.5 });
  for (const id of ['red_marlin', 'grid_racer', 'veiled_crescent']) cheaper(shipById(ships, id));
  upgraded(shipById(ships, 'mire_leech'), { crew: 2 });
  cheaper({ ...wedge, flagship: campaign.flagship.fit } as ShipConfig);
  assert.deepEqual(ships, before);
});

test('an upgrade that names no stat changes nothing', () => {
  assert.deepEqual(upgraded(wedge, {}), wedge);
});

test('no two shipped upgrades have the same id', () => {
  assert.equal(new Set(gauntlet.upgrades.map((u) => u.id)).size, gauntlet.upgrades.length);
});

/** The percentages that an upgrade's description names, and those by which it changes stats: each once, in order. */
const percentagesSaid = ({ description }: GauntletUpgrade) => [...new Set(description.match(/\d+%/g) ?? [])].sort();
const percentagesDone = ({ multiply }: GauntletUpgrade) =>
  [...new Set(Object.values(multiply ?? {}).map((factor) => `${Math.round(Math.abs(factor - 1) * 100)}%`))].sort();

for (const u of gauntlet.upgrades) {
  test(`the shipped upgrade ${u.id} says by how much it changes stats`, () => {
    assert.deepEqual(percentagesSaid(u), percentagesDone(u), u.name);
  });
}

for (const { id, description, fit } of gauntlet.upgrades) {
  if (fit?.swing) {
    test(`the shipped upgrade ${id} says the angle of its swing`, () => {
      assert.ok(description.includes(`${fit.swing!.angle}°`), description);
    });
  }
  if (fit?.bankShot) {
    test(`the shipped upgrade ${id} says "twice as strong" only if its bank shot is`, () => {
      assert.equal(description.includes('twice as strong'), fit.bankShot!.damageMultiplier === 2);
    });
  }
}

const record = (at: number, points: number): RunRecord => ({
  at,
  ship: 'talon_interceptor',
  points,
  won: 1,
  of: 8,
  upgrades: ['gyros'],
  repairs: 1,
});

/** The list after three runs more than it holds, each better than the one before. */
function fullList(): RunRecord[] {
  let runs: RunRecord[] = [];
  for (let i = 1; i <= BEST_RUNS + 3; i++) runs = withRun(runs, record(i, i * 10));
  return runs;
}

test('the list of best runs keeps the best', () => {
  const runs = fullList();
  assert.equal(runs.length, BEST_RUNS);
  assert.equal(runs[0].points, 130);
  assert.equal(runs.at(-1)!.points, 40);
});

test('the list of best runs has one entry for a run that goes on', () => {
  const runs = withRun(fullList(), record(5, 500));
  assert.deepEqual([runs[0].at, runs.filter((r) => r.at === 5).length], [5, 1]);
});

const savedRuns = [record(1, 30), record(2, 20)];

test('a saved list is read back as it was', () => {
  assert.deepEqual(parseRuns(JSON.stringify(savedRuns)), savedRuns);
});

test('a saved run that makes no sense is left out of the list', () => {
  const [best, next] = savedRuns,
    bad = [null, 3, { ...best, points: '9' }, { ...best, won: -1 }];
  assert.deepEqual(parseRuns(JSON.stringify([...bad, next, best])), savedRuns);
});

test('a saved run whose upgrades or repairs make no sense has none', () => {
  const [best] = savedRuns;
  assert.deepEqual(parseRuns(JSON.stringify([{ ...best, upgrades: ['gyros', 5], repairs: 'all' }])), [
    { ...best, upgrades: [], repairs: 0 },
  ]);
});

test('a saved text that is no list of runs reads as an empty one', () => {
  for (const junk of [null, '', '{', '{}', '5']) assert.deepEqual(parseRuns(junk), []);
});

const assertGrownBy = (got: number, was: number, by: number) =>
  assert.ok(Math.abs(got / was - by) < 1e-9, `${got / was} for ${by}`);

test('upgrades add up as their multipliers do, and those of the ship with them', () => {
  const upgrades = ['stripped', 'armor', 'gyros', 'reactor', 'reactor'].map(shippedUpgrade);
  const all = combined(upgrades),
    ship = talon;
  assert.deepEqual(Object.keys(all).sort(), ['crew', 'regen', 'thrust', 'turnRate']);
  const flown = upgrades.reduce((s, u) => withUpgrade(s, u), ship);
  assertGrownBy(flown.thrust, ship.thrust, all.thrust!);
  assertGrownBy(flown.turnRate, ship.turnRate, all.turnRate!);
  assertGrownBy(flown.energy.regenPerSecond, ship.energy.regenPerSecond, all.regen!);
  assert.deepEqual(combined([]), {});
});

test('upgrades that change how a ship plays are built into it side by side, and stay when its stats change', () => {
  const flown = ['ram', 'reactor', 'mines', 'focus']
    .map(shippedUpgrade)
    .reduce((s, u) => withUpgrade(s, u), talon as FittedShip);
  assert.deepEqual(flown.gear, { ...shippedUpgrade('ram').fit, ...shippedUpgrade('mines').fit });
  assert.ok(
    flown.energy.regenPerSecond > talon.energy.regenPerSecond && flown.primary!.energyCost < talon.primary!.energyCost,
  );
  assert.ok(!('gear' in talon));
});

/** A ship whose only weapon lays mines. */
const layer = (): ShipConfig => ({
  ...talon,
  primary: ability(byId('mine_layer'), 'secondary', 'projectile'),
  secondary: undefined,
});
/** A beam that is held on, with these fields of its own. */
const heldBeam = (more: Partial<ChannelAbility> = {}) =>
  ({ ...ABILITY_DEFAULTS.channel, ...more, type: 'channel' }) as ChannelAbility;

test('every shipped upgrade suits every ship, but for the swing of a gun with no aim to swing', () => {
  const without: Record<string, string[]> = { swing: ['polite_disagreement', 'concord_explorer'] };
  for (const u of gauntlet.upgrades)
    for (const ship of ships) assert.equal(suits(ship, u), !without[u.id]?.includes(ship.id), `${u.id} on ${ship.id}`);
});

test('a ship that only lays mines is offered nothing for a gun that would do nothing for it', () => {
  const useless = gauntlet.upgrades.filter((u) => !suits(layer(), u)).map((u) => u.id);
  assert.deepEqual(useless, ['barrel', 'bank', 'mines']);
});

test('a ship without a main gun is offered nothing that is only for one', () => {
  assert.deepEqual(
    gauntlet.upgrades.filter((u) => !suits({ ...talon, primary: undefined }, u)).map((u) => u.id),
    ['barrel', 'swing'],
  );
});

for (const [what, beam] of [
  ['does no harm', { damagePerSecond: 0 }],
  ['leaves a trail', { damagePerSecond: 4, trail: { duration: 1, damage: 1 } }],
] as const) {
  test(`a beam that is held on and ${what} is not offered banking`, () => {
    assert.ok(!suits({ ...layer(), primary: heldBeam(beam) }, shippedUpgrade('bank')));
  });
}

/** The swing, without what it does to a ship's stats. */
const swing = { ...shippedUpgrade('swing'), multiply: undefined };

test('the swing suits a gun', () => {
  assert.ok(suits(talon, swing));
});

for (const [what, primary] of [
  ['a beam that is held on', heldBeam()],
  ["the Ark's special", shipById(ships, 'ragnarok_ark').secondary],
  ['no weapon at all', undefined],
] as const) {
  test(`the swing does not suit ${what}`, () => {
    assert.ok(!suits({ ...talon, primary }, swing));
  });
}

test('a run offers none of the upgrades that would do nothing for its ship', () => {
  const bare = layer();
  const run = start(bare, { signature: 0, graft: 0, choices: 6, upgrades: gauntlet.upgrades.filter((u) => u.fit) }, 1);
  run.finishFight(bare.crew);
  assert.deepEqual(names(run).sort(), ['exhaust', 'ram', 'swing']);
});

// ---------------------------------------------------------------- signatures, and the specials of beaten ships

/** A run of one ship after another (`first`: some that the game doesn't have, before the others), with a signature and a graft offered after every win and no other upgrades. The first is won. */
function beaten(
  ship: ShipConfig,
  foes: string[],
  rules: Partial<GauntletConfig> = {},
  first: ShipConfig[] = [],
): GauntletRun {
  const run = new GauntletRun(
    ship,
    { ...config, gauntlet: { ...gauntlet, signature: 1, graft: 1, upgrades: [], ...rules } },
    5,
    [...first, ...foes.map((id) => shipById(ships, id))],
  );
  run.finishFight(ship.crew);
  return run;
}
/** Take this upgrade, and win the next fight. */
function takeAndWin(run: GauntletRun, id: string): void {
  assert.ok(takeOffer(run, id), `${id} among ${names(run)}`);
  run.finishFight(run.ship.crew);
}
const FOES = ['chrome_raider', 'red_marlin', 'kharr_raptor', 'umbral_weaver', 'hex_bloom'];
const swarm = shipById(ships, 'iron_swarm');

test('a win offers the special of the ship just beaten, beside the usual choices', () => {
  const run = beaten(talon, FOES, { signature: 0, upgrades: gauntlet.upgrades });
  assert.equal(run.offers.length, gauntlet.choices + 1);
  assert.equal(names(run).at(-1), 'graft:chrome_raider');
});

test('the special of a beaten ship called "constructor", of which the config says nothing, says only what it replaces', () => {
  const odd = { ...shipById(ships, 'chrome_raider'), id: 'constructor' },
    run = beaten(talon, FOES, {}, [odd]),
    graft = run.offers.find((o) => 'upgrade' in o && o.upgrade.id === 'graft:constructor');
  assert.ok(graft && 'upgrade' in graft);
  assertStarts(graft.upgrade.description, 'In place of your');
});

test("a graft puts that special in place of the ship's own", () => {
  const run = beaten(talon, FOES);
  takeOffer(run, 'graft:chrome_raider');
  assert.deepEqual(run.ship.secondary, shipById(ships, 'chrome_raider').secondary);
  assert.deepEqual(run.ship.primary, talon.primary);
});

test('upgrades from before a graft make the new special better too', () => {
  const run = beaten(talon, FOES, { upgrades: [upgrade('focus', { abilityCost: 0.5 })] });
  takeAndWin(run, 'focus');
  takeOffer(run, 'graft:red_marlin');
  assert.equal(run.ship.secondary!.energyCost, shipById(ships, 'red_marlin').secondary!.energyCost * 0.5);
});

/** A talon that has grafted one beaten ship's special, and is offered the next. */
function grafted() {
  const run = beaten(talon, FOES);
  takeAndWin(run, 'graft:chrome_raider');
  return run;
}

test('a graft offered after another says which special it takes the place of', () => {
  const last = grafted().offers.at(-1)!;
  assert.ok('upgrade' in last && last.upgrade.description.endsWith('In place of your Jump Drive'));
});

test('a later graft takes the place of the one before', () => {
  const run = grafted();
  takeOffer(run, 'graft:red_marlin');
  assert.deepEqual(run.ship.secondary, shipById(ships, 'red_marlin').secondary);
  assert.deepEqual(
    run.fitted.map((u) => u.id),
    ['graft:red_marlin'],
  );
});

test('a graft that has been replaced is still among what was picked', () => {
  const run = grafted();
  takeOffer(run, 'graft:red_marlin');
  assert.deepEqual(
    run.upgrades.map((u) => u.id),
    ['graft:chrome_raider', 'graft:red_marlin'],
  );
});

test('the special that the ship has already is not offered again', () => {
  const run = beaten(talon, ['chrome_raider', 'chrome_raider', 'red_marlin']);
  takeAndWin(run, 'graft:chrome_raider');
  assert.ok(!names(run).includes('graft:chrome_raider'));
});

test("a special that the battery can't hold the energy for is not offered", () => {
  const small = { ...talon, energy: { ...talon.energy, max: 1 } };
  assert.ok(!names(beaten(small, ['nova_ascendant', 'red_marlin'])).includes('graft:nova_ascendant'));
});

test('a bigger battery makes room for a special that takes more energy', () => {
  const bomb = shipById(ships, 'nova_ascendant').secondary!.energyCost!,
    small = { ...talon, energy: { ...talon.energy, max: bomb - 1 } };
  const run = beaten(small, ['nova_ascendant', 'nova_ascendant', 'red_marlin'], {
    upgrades: [upgrade('battery', { energy: 2 })],
  });
  assert.ok(!names(run).includes('graft:nova_ascendant'));
  takeAndWin(run, 'battery');
  assert.ok(names(run).includes('graft:nova_ascendant'));
});

test('a graft says what the special does', () => {
  const offer = beaten(talon, FOES).offers.at(-1)!;
  assert.ok(
    'upgrade' in offer && offer.upgrade.description.startsWith(campaign.blueprints.grafts.does.chrome_raider),
    JSON.stringify(offer),
  );
});

test('with nothing else left a graft can be left alone', () => {
  assert.deepEqual(names(beaten(talon, FOES, { signature: 0 })), ['repair', 'graft:chrome_raider']);
});

test("a ship's own signature is among the choices until it is taken", () => {
  const run = beaten(swarm, FOES);
  assert.ok(names(run).includes('signature:iron_swarm'));
  takeAndWin(run, 'signature:iron_swarm');
  assert.ok(!names(run).includes('signature:iron_swarm'));
});

test('a signature of the special is not offered once a graft has replaced that', () => {
  const run = beaten(swarm, FOES);
  takeAndWin(run, 'graft:chrome_raider');
  assert.ok(!names(run).includes('signature:iron_swarm'));
});

test('a signature takes one of the usual places', () => {
  const run = beaten(swarm, FOES, { graft: 0, upgrades: gauntlet.upgrades });
  assert.equal(run.offers.length, gauntlet.choices);
  assert.ok(names(run).includes('signature:iron_swarm'));
});

test('a signature changes the ship as in the campaign', () => {
  const run = beaten(swarm, FOES);
  takeOffer(run, 'signature:iron_swarm');
  assert.equal((run.ship.secondary as { kamikaze?: number }).kamikaze, 8);
});

test('a ship whose signature is for its special keeps that special', () => {
  const run = beaten(swarm, FOES);
  takeAndWin(run, 'signature:iron_swarm');
  assert.ok(!names(run).some((id) => id.startsWith('graft:')));
});

/** A chrome raider that took these two of its signature and a graft, in this order. */
function raiderWith([first, second]: string[]): ShipConfig {
  const run = beaten(shipById(ships, 'chrome_raider'), ['red_marlin', 'red_marlin', 'red_marlin']);
  takeAndWin(run, first);
  takeOffer(run, second);
  return run.ship;
}

test('a signature of the main gun and a graft go together, whichever comes first', () => {
  const both = ['signature:chrome_raider', 'graft:red_marlin'],
    built = raiderWith(both);
  assert.deepEqual(built, raiderWith(both.toReversed()));
  assert.equal(built.secondary!.name, shipById(ships, 'red_marlin').secondary!.name);
  assert.notDeepEqual(built.primary, shipById(ships, 'chrome_raider').primary);
});

/** What the first win offers a swarm, with each of 40 seeds, when a signature and a graft come half the time. */
const offeredBySeed = () =>
  Array.from({ length: 40 }, (_, seed) => {
    const run = start(swarm, { signature: 0.5, graft: 0.5, upgrades: [] }, seed);
    run.finishFight(swarm.crew);
    return names(run).join();
  });

test('whether a win offers a signature or a graft follows from the seed', () => {
  assert.deepEqual(offeredBySeed(), offeredBySeed());
});

test('a win may offer a signature, a graft, both or neither', () => {
  assert.ok(
    new Set(offeredBySeed().map((ids) => `${ids.includes('signature:')} ${ids.includes('graft:')}`)).size === 4,
    'each without the other, both and neither',
  );
});

test('tweaked signatures make another gauntlet', () => {
  assert.notEqual(rulesHash({ ...config, ships: unsigned(config.ships, 'iron_swarm') }), rulesHash(config));
});

/** The config with grafts that say nothing of what they do. */
function withGraftsTweaked() {
  const { blueprints } = campaign,
    grafts = { ...blueprints.grafts, does: {} };
  return { ...config, campaign: { ...campaign, blueprints: { ...blueprints, grafts } } };
}

test('tweaked grafts make another gauntlet', () => {
  assert.notEqual(rulesHash(withGraftsTweaked()), rulesHash(config));
});

test('tweaks to the rest of the campaign make no other gauntlet', () => {
  assert.equal(rulesHash({ ...config, campaign: { ...campaign, places: [] } }), rulesHash(config));
});

test('a best run saved before its ship was renamed is one of that ship, with what it picked', () => {
  const run = {
    at: 1,
    ship: 'grid_lightjet',
    points: 5,
    won: 1,
    of: 8,
    upgrades: ['signature:grid_lightjet'],
    repairs: 0,
  };
  const [{ ship, upgrades }] = parseRuns(JSON.stringify([run]));
  assert.deepEqual([ship, upgrades], ['grid_racer', ['signature:grid_racer']]);
});
