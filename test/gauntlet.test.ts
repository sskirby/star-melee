// The rules of a gauntlet run (src/gauntlet.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BEST_RUNS, GauntletRun, parseRuns, rulesHash, withRun, type RunRecord } from '../src/gauntlet.ts';
import { combined, suits, upgraded, withUpgrade } from '../src/upgrades.ts';
import { parseLocalChoices } from '../src/choices.ts';
import { loadConfig } from '../src/config.ts';
import { ABILITY_DEFAULTS } from '../src/config-defaults.ts';
import { byId } from './arena.ts';
import { ability, readJson, shipById } from './helpers.ts';
import type { ChannelAbility, FittedShip, GauntletConfig, GauntletUpgrade, ShipConfig, UpgradeStats } from '../src/types.ts';

const config = await loadConfig(readJson), { ships, gauntlet, campaign } = config;
const talon = shipById(ships, 'talon_interceptor');

const start = (ship: ShipConfig = talon, rules: Partial<GauntletConfig> = {}, seed = 5) => new GauntletRun(ship, { ...config, gauntlet: { ...gauntlet, ...rules } }, seed);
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

test('a run played the same way again offers the same, and the crew left and the upgrades picked change it', () => {
  const play = (picks: number[], crew = 3) => { const run = start(); return picks.map((pick) => { run.record(crew); const got = names(run); run.take(pick); return got; }); };
  assert.deepEqual(play([1, 2, 0]), play([1, 2, 0]));
  assert.notDeepEqual(play([0], 12), play([0]));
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
  assert.deepEqual(new GauntletRun(talon, { ...config, ships: [talon, a, b], gauntlet: rules }, 1).opponents.map((s) => s.id), ['b', 'a', 'a']);
  assert.deepEqual(new GauntletRun(talon, { ...config, ships: [talon], gauntlet: rules }, 1).opponents.map((s) => s.id), Array(3).fill(talon.id), 'your own, if it is the only one');
});

test('crew carries over, some comes back with every win, and a repair brings more', () => {
  const run = start(talon, { crewBackPerWin: 0.25, repair: 0.5 });
  assert.equal(run.crew, 12);
  run.record(2);
  assert.equal(run.crew, 5);
  assert.equal(run.gained.crew, 3);
  assert.equal(names(run)[0], 'repair');
  assert.ok(run.take(0));
  assert.equal(run.crew, 11);
  assert.deepEqual(run.offers, []);
  assert.equal(run.take(0), false, 'one pick a win');
  run.record(11);
  assert.equal(run.crew, 12, 'never more than all of them');
  assert.ok(!names(run).includes('repair'), 'nothing to repair');
  assert.equal(names(run).filter((id) => !id.startsWith('graft:')).length, gauntlet.choices);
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

test('a win is worth more against a stronger ship or pilot, in a weaker ship, and with more crew left', () => {
  const foe = { ...talon, id: 'foe', score: 20 };
  const worth = ({ score = 20, crew = 12, skill = 'easy' as 'easy' | 'hard', foeScore = 20 } = {}) => {
    const rules: GauntletConfig = { ...gauntlet, fights: [{ score: [0, 99], skill, hazards: 'low' }], points: { win: 100, crewLeft: 0.5, skill: { easy: 1, normal: 2, hard: 3 } } };
    const run = new GauntletRun({ ...talon, score }, { ...config, ships: [{ ...foe, score: foeScore }], gauntlet: rules }, 1);
    run.record(crew);
    return run.points;
  };
  assert.equal(worth(), 150);
  assert.equal(worth({ crew: 6 }), 125);
  assert.equal(worth({ skill: 'hard' }), 450);
  assert.equal(worth({ foeScore: 30 }), 225);
  assert.equal(worth({ score: 10 }), 300);
  assert.equal(worth({ score: 0 }), 3000, 'a ship a mod scores 0');
});

test('an upgrade is offered at most as often as its limit, and a run goes on when none is left', () => {
  const run = start(talon, { signature: 0, graft: 0, upgrades: [upgrade('once', { regen: 2 }), upgrade('twice', { thrust: 2 }, 2)] });
  const taken: string[] = [];
  while (!run.over) {
    run.record(12);
    assert.equal(new Set(names(run)).size, run.offers.length, 'no choice twice');
    if (run.over) break;
    taken.push(names(run)[0]);
    assert.ok(run.take(0));
  }
  assert.deepEqual(taken.slice(0, 3).sort(), ['once', 'twice', 'twice']);
  assert.deepEqual(new Set(taken.slice(3)), new Set(['repair']), 'only to carry on');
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

test('an upgrade changes every stat it names, and leaves the ship it came from alone', () => {
  const before = structuredClone(ships);
  const wedge = shipById(ships, 'dominion_wedge'); // its special is held
  const built = upgraded(wedge, { crew: 2, energy: 2, regen: 2, thrust: 2, maxSpeed: 2, turnRate: 2, abilityCost: 0.5 });
  assert.deepEqual(
    [built.crew, built.energy.max, built.energy.regenPerSecond, built.thrust, built.maxSpeed, built.turnRate],
    [wedge.crew, wedge.energy.max, wedge.energy.regenPerSecond, wedge.thrust, wedge.maxSpeed, wedge.turnRate].map((v) => v * 2));
  assert.equal(built.primary!.energyCost, wedge.primary!.energyCost / 2);
  assert.equal(ability(built, 'secondary', 'channel').drainPerSecond, ability(wedge, 'secondary', 'channel').drainPerSecond / 2);
  const marlin = upgraded(shipById(ships, 'red_marlin'), { abilityCost: 0.5 }), disc = upgraded(shipById(ships, 'grid_lightjet'), { abilityCost: 0.5 });
  assert.deepEqual([ability(marlin, 'primary', 'projectile').holdCharge!.drainPerSecond, ability(disc, 'primary', 'projectile').returns!.refund], [3, 1.5], 'charging up, and a disc caught');
  assert.equal(ability(upgraded(shipById(ships, 'veiled_crescent'), { abilityCost: 0.5 }), 'primary', 'beam').glowCost, 1, 'what a glow stops');
  assert.equal(upgraded(shipById(ships, 'mire_leech'), { crew: 2 }).crewMax, 60);
  const { fit } = campaign.flagship, cheap = upgraded({ ...wedge, flagship: fit }, { abilityCost: 0.5 }).flagship!;
  assert.deepEqual([cheap.nose.energyCost, cheap.battery.energyCost], [fit.nose.energyCost / 2, fit.battery.energyCost / 2], 'the parts of the Dominion\'s flagship too');
  assert.deepEqual(ships, before);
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

test('every shipped upgrade suits every ship, but for a gun with no aim to swing or a beam that is held on, and none is offered that would do nothing', () => {
  const without: Record<string, string[]> = { swing: ['polite_disagreement', 'concord_explorer'] };
  for (const u of gauntlet.upgrades) for (const ship of ships) assert.equal(suits(ship, u), !without[u.id]?.includes(ship.id), `${u.id} on ${ship.id}`);
  const layer = ability(byId('mine_layer'), 'secondary', 'projectile');
  const bare: ShipConfig = { ...talon, primary: layer, secondary: undefined }; // its only weapon lays mines
  const useless = gauntlet.upgrades.filter((u) => !suits(bare, u)).map((u) => u.id);
  assert.deepEqual(useless, ['bank', 'mines']);
  assert.deepEqual(gauntlet.upgrades.filter((u) => !suits({ ...talon, primary: undefined }, u)).map((u) => u.id), ['swing']);
  const bank = gauntlet.upgrades.find((u) => u.id === 'bank')!;
  for (const held of [{ damagePerSecond: 0 }, { damagePerSecond: 4, trail: { duration: 1, damage: 1 } }]) {
    assert.ok(!suits({ ...bare, primary: { ...ABILITY_DEFAULTS.channel, ...held, type: 'channel' } as ChannelAbility }, bank));
  }
  const swing = { ...gauntlet.upgrades.find((u) => u.id === 'swing')!, multiply: undefined };
  assert.ok(suits(talon, swing));
  for (const primary of [{ ...ABILITY_DEFAULTS.channel, type: 'channel' as const }, shipById(ships, 'ragnarok_ark').secondary, undefined]) assert.ok(!suits({ ...talon, primary }, swing));
  const run = start(bare, { signature: 0, graft: 0, choices: 6, upgrades: gauntlet.upgrades.filter((u) => u.fit) }, 1);
  run.record(bare.crew);
  assert.deepEqual(names(run).sort(), ['exhaust', 'ram', 'swing']);
});

// ---------------------------------------------------------------- signatures, and the specials of beaten ships

/** A run of one ship after another, with a signature and a graft offered after every win and no other upgrades. The first is won. */
function beaten(ship: ShipConfig, foes: string[], rules: Partial<GauntletConfig> = {}): GauntletRun {
  const run = new GauntletRun(ship, { ...config, gauntlet: { ...gauntlet, signature: 1, graft: 1, upgrades: [], ...rules } }, 5, foes.map((id) => shipById(ships, id)));
  run.record(ship.crew);
  return run;
}
/** Take this upgrade, and win the next fight. */
function takeAndWin(run: GauntletRun, id: string): void {
  assert.ok(run.take(names(run).indexOf(id)), `${id} among ${names(run)}`);
  run.record(run.ship.crew);
}
const FOES = ['chrome_raider', 'red_marlin', 'kharr_raptor', 'umbral_weaver', 'hex_bloom'];
const swarm = shipById(ships, 'iron_swarm');

test('a win offers the special of the ship just beaten, beside the usual choices', () => {
  const run = beaten(talon, FOES, { signature: 0, upgrades: gauntlet.upgrades });
  assert.equal(run.offers.length, gauntlet.choices + 1);
  assert.equal(names(run).at(-1), 'graft:chrome_raider');
});

test('a graft puts that special in place of the ship\'s own', () => {
  const run = beaten(talon, FOES);
  run.take(names(run).indexOf('graft:chrome_raider'));
  assert.deepEqual(run.ship.secondary, shipById(ships, 'chrome_raider').secondary);
  assert.deepEqual(run.ship.primary, talon.primary);
});

test('upgrades from before a graft make the new special better too', () => {
  const run = beaten(talon, FOES, { upgrades: [upgrade('focus', { abilityCost: 0.5 })] });
  takeAndWin(run, 'focus');
  run.take(names(run).indexOf('graft:red_marlin'));
  assert.equal(run.ship.secondary!.energyCost, shipById(ships, 'red_marlin').secondary!.energyCost * 0.5);
});

test('a later graft takes the place of the one before, and says so', () => {
  const run = beaten(talon, FOES);
  takeAndWin(run, 'graft:chrome_raider');
  const last = run.offers.at(-1)!;
  assert.ok('upgrade' in last && last.upgrade.description.endsWith('In place of your Jump Drive'));
  run.take(names(run).indexOf('graft:red_marlin'));
  assert.deepEqual(run.ship.secondary, shipById(ships, 'red_marlin').secondary);
  assert.deepEqual(run.fitted.map((u) => u.id), ['graft:red_marlin']);
  assert.deepEqual(run.upgrades.map((u) => u.id), ['graft:chrome_raider', 'graft:red_marlin'], 'both picks are kept');
});

test('the special that the ship has already is not offered again', () => {
  const run = beaten(talon, ['chrome_raider', 'chrome_raider', 'red_marlin']);
  takeAndWin(run, 'graft:chrome_raider');
  assert.ok(!names(run).includes('graft:chrome_raider'));
});

test('a special that the battery can\'t hold the energy for is not offered', () => {
  const small = { ...talon, energy: { ...talon.energy, max: 1 } };
  assert.ok(!names(beaten(small, ['nova_ascendant', 'red_marlin'])).includes('graft:nova_ascendant'));
});

test('a bigger battery makes room for a special that takes more energy', () => {
  const bomb = shipById(ships, 'nova_ascendant').secondary!.energyCost!, small = { ...talon, energy: { ...talon.energy, max: bomb - 1 } };
  const run = beaten(small, ['nova_ascendant', 'nova_ascendant', 'red_marlin'], { upgrades: [upgrade('battery', { energy: 2 })] });
  assert.ok(!names(run).includes('graft:nova_ascendant'));
  takeAndWin(run, 'battery');
  assert.ok(names(run).includes('graft:nova_ascendant'));
});

test('a graft says what the special does', () => {
  const offer = beaten(talon, FOES).offers.at(-1)!;
  assert.ok('upgrade' in offer && offer.upgrade.description.startsWith(campaign.blueprints.grafts.does.chrome_raider), JSON.stringify(offer));
});

test('with nothing else left a graft can be left alone', () => {
  assert.deepEqual(names(beaten(talon, FOES, { signature: 0 })), ['repair', 'graft:chrome_raider']);
});

test('a ship\'s own signature is among the choices until it is taken', () => {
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
  run.take(names(run).indexOf('signature:iron_swarm'));
  assert.equal((run.ship.secondary as { kamikaze?: number }).kamikaze, 8);
});

test('a ship whose signature is for its special keeps that special', () => {
  const run = beaten(swarm, FOES);
  takeAndWin(run, 'signature:iron_swarm');
  assert.ok(!names(run).some((id) => id.startsWith('graft:')));
});

test('a signature of the main gun and a graft go together, whichever comes first', () => {
  const raider = shipById(ships, 'chrome_raider'), foes = ['red_marlin', 'red_marlin', 'red_marlin'], both = ['signature:chrome_raider', 'graft:red_marlin'];
  const built = [both, both.toReversed()].map((ids) => {
    const run = beaten(raider, foes);
    takeAndWin(run, ids[0]);
    run.take(names(run).indexOf(ids[1]));
    return run.ship;
  });
  assert.deepEqual(built[0], built[1]);
  assert.equal(built[0].secondary!.name, shipById(ships, 'red_marlin').secondary!.name);
  assert.notDeepEqual(built[0].primary, raider.primary);
});

test('whether a win offers a signature or a graft follows from the seed', () => {
  const offered = () => Array.from({ length: 40 }, (_, seed) => {
    const run = start(swarm, { signature: 0.5, graft: 0.5, upgrades: [] }, seed);
    run.record(swarm.crew);
    return names(run).join();
  });
  assert.deepEqual(offered(), offered());
  assert.ok(new Set(offered().map((ids) => `${ids.includes('signature:')} ${ids.includes('graft:')}`)).size === 4, 'each without the other, both and neither');
});

test('tweaked signatures or grafts make another gauntlet, and the rest of the campaign doesn\'t', () => {
  const { blueprints } = campaign;
  assert.notEqual(rulesHash({ ...config, campaign: { ...campaign, signatures: [] } }), rulesHash(config));
  assert.notEqual(rulesHash({ ...config, campaign: { ...campaign, blueprints: { ...blueprints, grafts: { ...blueprints.grafts, does: {} } } } }), rulesHash(config));
  assert.equal(rulesHash({ ...config, campaign: { ...campaign, places: [] } }), rulesHash(config));
});
