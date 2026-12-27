// The rules of a gauntlet run (src/gauntlet.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BEST_RUNS, combined, GauntletRun, parseRuns, suits, upgraded, withRun, withUpgrade, type RunRecord } from '../src/gauntlet.ts';
import { parseLocalChoices } from '../src/choices.ts';
import { loadConfig } from '../src/config.ts';
import { ABILITY_DEFAULTS } from '../src/config-defaults.ts';
import { byId } from './arena.ts';
import { ability, readJson, shipById } from './helpers.ts';
import type { ChannelAbility, FittedShip, GauntletConfig, GauntletUpgrade, ShipConfig, UpgradeStats } from '../src/types.ts';

const { ships, gauntlet, campaign } = await loadConfig(readJson);
const talon = shipById(ships, 'talon_interceptor');

const start = (ship: ShipConfig = talon, rules: Partial<GauntletConfig> = {}, seed = 5) => new GauntletRun(ship, ships, { ...gauntlet, ...rules }, seed);
const upgrade = (id: string, multiply: UpgradeStats, limit = 1): GauntletUpgrade => ({ id, name: id, icon: 'M0 0h24v24z', description: id, limit, multiply });
const names = (run: GauntletRun) => run.offers.map((o) => ('repair' in o ? 'repair' : o.upgrade.id));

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
  return picks.map((pick) => { run.record(crew); const got = names(run); run.take(pick); return got; });
};

test('a run played the same way again offers the same', () => {
  assert.deepEqual(offered([1, 2, 0]), offered([1, 2, 0]));
});

test('the crew left changes what is offered', () => {
  assert.notDeepEqual(offered([0], 12), offered([0]));
});

test('the same seed brings the same opponents and fights, however the run is played', () => {
  const a = start(), b = start();
  for (const run of [a, b]) run.record(3);
  a.take(0);
  b.take(1);
  assert.deepEqual(a.opponents, b.opponents);
  assert.equal(a.fight.seed, b.fight.seed);
  assert.notDeepEqual(start(talon, {}, 6).opponents, a.opponents);
  const seeds = new Set<number>();
  const all = start();
  while (!all.over) { seeds.add(all.fight.seed); all.record(12); all.take(0); }
  assert.equal(seeds.size, gauntlet.fights.length, 'every fight has a seed of its own');
});

test('with no ship in the range the nearest score comes, and ships come again once all have', () => {
  const [a, b] = [{ ...talon, id: 'a', score: 5 }, { ...talon, id: 'b', score: 9 }];
  const fight = { skill: 'easy', hazards: 'low' } as const;
  const rules: GauntletConfig = { ...gauntlet, fights: [{ ...fight, score: [10, 20] }, { ...fight, score: [10, 20] }, { ...fight, score: [0, 5] }] };
  assert.deepEqual(new GauntletRun(talon, [talon, a, b], rules, 1).opponents.map((s) => s.id), ['b', 'a', 'a']);
  assert.deepEqual(new GauntletRun(talon, [talon], rules, 1).opponents.map((s) => s.id), Array(3).fill(talon.id), 'your own, if it is the only one');
});

/** A run that gets a quarter of its crew back with every win and half with a repair, after a first fight that left 2 of 12. */
function hurt() {
  const run = start(talon, { crewBackPerWin: 0.25, repair: 0.5 });
  assert.equal(run.crew, 12);
  run.record(2);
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

test('a ship gets back no more than all its crew, and with all of it is offered no repair', () => {
  const run = hurt();
  run.take(0);
  run.record(11);
  assert.equal(run.crew, 12);
  assert.ok(!names(run).includes('repair'));
  assert.equal(run.offers.length, gauntlet.choices);
});

test('crew stolen past the full number is kept', () => {
  const leech = shipById(ships, 'mire_leech');
  const run = start(leech);
  run.record(leech.crewMax!);
  assert.equal(run.crew, leech.crewMax);
  assert.equal(run.gained.crew, 0);
});

test('less room for crew costs a ship with stolen crew no more than its new hull can\'t hold', () => {
  const run = start(shipById(ships, 'mire_leech'), { upgrades: [upgrade('less', { crew: 0.85 })] });
  run.record(30);
  run.take(names(run).indexOf('less'));
  assert.deepEqual([run.ship.crew, run.ship.crewMax, run.crew], [17, 26, 26]);
});

test('losing the ship ends the run, and the points stay', () => {
  const run = start();
  run.record(12);
  const { points } = run;
  assert.ok(points > 0);
  run.take(0);
  run.record(0);
  assert.ok(run.over && run.lost && !run.cleared);
  assert.equal(run.points, points);
  assert.equal(run.won, 1);
  assert.equal(run.fight.number, 2);
});

test('winning every fight clears the gauntlet', () => {
  const run = start();
  for (let i = 0; i < gauntlet.fights.length; i++) { run.record(5); run.take(0); }
  assert.ok(run.cleared && run.over && !run.lost);
  assert.deepEqual(run.offers, []);
  const { points } = run;
  run.record(5);
  assert.equal(run.points, points, 'nothing after the end counts');
});

/** The points for one win of a ship with a score of 20 against another of 20, on easy, with all 12 crew left, unless said. */
const worth = ({ score = 20, crew = 12, skill = 'easy' as 'easy' | 'hard', foeScore = 20 }) => {
  const foe = { ...talon, id: 'foe', score: foeScore };
  const rules: GauntletConfig = { ...gauntlet, fights: [{ score: [0, 99], skill, hazards: 'low' }], points: { win: 100, crewLeft: 0.5, skill: { easy: 1, normal: 2, hard: 3 } } };
  const run = new GauntletRun({ ...talon, score }, [foe], rules, 1);
  run.record(crew);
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
  const run = start(talon, { upgrades: [upgrade('once', { regen: 2 }), upgrade('twice', { thrust: 2 }, 2)] });
  const taken: string[] = [], offers: string[][] = [];
  while (!run.over) {
    run.record(12);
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

test('more crew comes aboard at once, and a ship with less room keeps no more than fits', () => {
  const more = start(talon, { crewBackPerWin: 0, upgrades: [upgrade('more', { crew: 1.5 })] });
  more.record(4);
  more.take(names(more).indexOf('more'));
  assert.deepEqual([more.ship.crew, more.crew], [18, 10]);
  for (const [left, crew] of [[12, 6], [4, 4]]) {
    const less = start(talon, { crewBackPerWin: 0, upgrades: [upgrade('less', { crew: 0.5 })] });
    less.record(left);
    less.take(names(less).indexOf('less'));
    assert.deepEqual([less.ship.crew, less.crew], [6, crew]);
  }
});

const wedge = shipById(ships, 'dominion_wedge'); // its special is held
const cheaper = (ship: ShipConfig) => upgraded(ship, { abilityCost: 0.5 });

test('an upgrade changes every stat it names', () => {
  const built = upgraded(wedge, { crew: 2, energy: 2, regen: 2, thrust: 2, maxSpeed: 2, turnRate: 2 });
  assert.deepEqual(
    [built.crew, built.energy.max, built.energy.regenPerSecond, built.thrust, built.maxSpeed, built.turnRate],
    [wedge.crew, wedge.energy.max, wedge.energy.regenPerSecond, wedge.thrust, wedge.maxSpeed, wedge.turnRate].map((v) => v * 2));
});

test('cheaper abilities cost less to use and to hold', () => {
  const built = cheaper(wedge);
  assert.equal(built.primary!.energyCost, wedge.primary!.energyCost / 2);
  assert.equal(ability(built, 'secondary', 'channel').drainPerSecond, ability(wedge, 'secondary', 'channel').drainPerSecond / 2);
});

test('cheaper abilities count for charging up, and for a disc caught', () => {
  const marlin = cheaper(shipById(ships, 'red_marlin')), disc = cheaper(shipById(ships, 'grid_lightjet'));
  assert.deepEqual([ability(marlin, 'primary', 'projectile').holdCharge!.drainPerSecond, ability(disc, 'primary', 'projectile').returns!.refund], [3, 1.5]);
});

test('cheaper abilities count for what a glow stops', () => {
  assert.equal(ability(cheaper(shipById(ships, 'veiled_crescent')), 'primary', 'beam').glowCost, 1);
});

test('more crew gives a ship that steals crew more room for it too', () => {
  assert.equal(upgraded(shipById(ships, 'mire_leech'), { crew: 2 }).crewMax, 60);
});

test('cheaper abilities count for the parts of the Dominion\'s flagship too', () => {
  const { fit } = campaign.flagship, cheap = cheaper({ ...wedge, flagship: fit } as ShipConfig).flagship!;
  assert.deepEqual([cheap.nose.energyCost, cheap.battery.energyCost], [fit.nose.energyCost / 2, fit.battery.energyCost / 2]);
});

test('an upgrade leaves the ship it came from alone', () => {
  const before = structuredClone(ships);
  upgraded(wedge, { crew: 2, energy: 2, regen: 2, thrust: 2, maxSpeed: 2, turnRate: 2, abilityCost: 0.5 });
  for (const id of ['red_marlin', 'grid_lightjet', 'veiled_crescent']) cheaper(shipById(ships, id));
  upgraded(shipById(ships, 'mire_leech'), { crew: 2 });
  cheaper({ ...wedge, flagship: campaign.flagship.fit } as ShipConfig);
  assert.deepEqual(ships, before);
});

test('an upgrade that names no stat changes nothing', () => {
  assert.deepEqual(upgraded(wedge, {}), wedge);
});

test('the shipped upgrades do what they say', () => {
  assert.equal(new Set(gauntlet.upgrades.map((u) => u.id)).size, gauntlet.upgrades.length);
  for (const { name, description, multiply, fit } of gauntlet.upgrades) {
    if (fit?.swing) assert.ok(description.includes(`${fit.swing.angle}°`), name);
    for (const factor of Object.values(multiply ?? {})) assert.ok(description.includes(`${Math.round(Math.abs(factor - 1) * 100)}%`), `${name}: ${factor}`);
  }
});

const record = (at: number, points: number): RunRecord => ({ at, ship: 'talon_interceptor', points, won: 1, of: 8, upgrades: ['gyros'], repairs: 1 });

test('the list of best runs keeps the best, and one entry for a run that goes on', () => {
  let runs: RunRecord[] = [];
  for (let i = 1; i <= BEST_RUNS + 3; i++) runs = withRun(runs, record(i, i * 10));
  assert.equal(runs.length, BEST_RUNS);
  assert.equal(runs[0].points, 130);
  assert.equal(runs.at(-1)!.points, 40);
  runs = withRun(runs, record(5, 500));
  assert.deepEqual([runs[0].at, runs.filter((r) => r.at === 5).length], [5, 1]);
});

test('a saved list is read back without what makes no sense in it', () => {
  const good = [record(1, 30), record(2, 20)];
  assert.deepEqual(parseRuns(JSON.stringify(good)), good);
  assert.deepEqual(parseRuns(JSON.stringify([null, 3, { ...good[0], points: '9' }, { ...good[0], won: -1 }, good[1], good[0]])), good);
  assert.deepEqual(parseRuns(JSON.stringify([{ ...good[0], upgrades: ['gyros', 5], repairs: 'all' }])), [{ ...good[0], upgrades: [], repairs: 0 }]);
  for (const junk of [null, '', '{', '{}', '5']) assert.deepEqual(parseRuns(junk), []);
});

test('the menu remembers the gauntlet', () => {
  assert.equal(parseLocalChoices('{"mode":"gauntlet"}').mode, 'gauntlet');
  assert.equal(parseLocalChoices('{"mode":"golf"}').mode, undefined);
});

test('upgrades add up as their multipliers do, and those of the ship with them', () => {
  const pick = (...ids: string[]) => ids.map((id) => gauntlet.upgrades.find((u) => u.id === id)!);
  const upgrades = pick('stripped', 'armor', 'gyros', 'reactor', 'reactor');
  const all = combined(upgrades), ship = talon;
  assert.deepEqual(Object.keys(all).sort(), ['crew', 'regen', 'thrust', 'turnRate']);
  const flown = upgrades.reduce((s, u) => withUpgrade(s, u), ship);
  for (const [got, was, by] of [[flown.thrust, ship.thrust, all.thrust!], [flown.turnRate, ship.turnRate, all.turnRate!], [flown.energy.regenPerSecond, ship.energy.regenPerSecond, all.regen!]]) {
    assert.ok(Math.abs(got / was - by) < 1e-9, `${got / was} for ${by}`);
  }
  assert.deepEqual(combined([]), {});
});

test('upgrades that change how a ship plays are built into it side by side, and stay when its stats change', () => {
  const pick = (id: string) => gauntlet.upgrades.find((u) => u.id === id)!;
  const flown = ['ram', 'reactor', 'mines', 'focus'].reduce((s, id) => withUpgrade(s, pick(id)), talon as FittedShip);
  assert.deepEqual(flown.gear, { ...pick('ram').fit, ...pick('mines').fit });
  assert.ok(flown.energy.regenPerSecond > talon.energy.regenPerSecond && flown.primary!.energyCost < talon.primary!.energyCost);
  assert.ok(!('gear' in talon));
});

/** A ship whose only weapon lays mines. */
const layer = (): ShipConfig => ({ ...talon, primary: ability(byId('mine_layer'), 'secondary', 'projectile'), secondary: undefined });
const fitted = (id: string) => gauntlet.upgrades.find((u) => u.id === id)!;

test('every shipped upgrade suits every ship, but for the swing of a gun with no aim to swing', () => {
  const without: Record<string, string[]> = { swing: ['polite_disagreement', 'concord_explorer'] };
  for (const u of gauntlet.upgrades) for (const ship of ships) assert.equal(suits(ship, u), !without[u.id]?.includes(ship.id), `${u.id} on ${ship.id}`);
});

test('a ship that only lays mines is offered nothing for a gun that would do nothing for it', () => {
  const useless = gauntlet.upgrades.filter((u) => !suits(layer(), u)).map((u) => u.id);
  assert.deepEqual(useless, ['bank', 'mines']);
});

test('a ship without a gun has nothing to swing', () => {
  assert.deepEqual(gauntlet.upgrades.filter((u) => !suits({ ...talon, primary: undefined }, u)).map((u) => u.id), ['swing']);
});

test('a beam that is held on and does no harm, or leaves a trail, is not offered banking', () => {
  for (const held of [{ damagePerSecond: 0 }, { damagePerSecond: 4, trail: { duration: 1, damage: 1 } }]) {
    assert.ok(!suits({ ...layer(), primary: { ...ABILITY_DEFAULTS.channel, ...held, type: 'channel' } as ChannelAbility }, fitted('bank')));
  }
});

test('the swing suits a gun, but not a beam that is held on, nor the Ark\'s special, nor no weapon at all', () => {
  const swing = { ...fitted('swing'), multiply: undefined };
  assert.ok(suits(talon, swing));
  for (const primary of [{ ...ABILITY_DEFAULTS.channel, type: 'channel' as const }, shipById(ships, 'ragnarok_ark').secondary, undefined]) assert.ok(!suits({ ...talon, primary }, swing));
});

test('a run offers none of the upgrades that would do nothing for its ship', () => {
  const bare = layer();
  const run = new GauntletRun(bare, ships, { ...gauntlet, choices: 6, upgrades: gauntlet.upgrades.filter((u) => u.fit) }, 1);
  run.record(bare.crew);
  assert.deepEqual(names(run).sort(), ['exhaust', 'ram', 'swing']);
});
