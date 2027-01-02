// The mods of the campaign's ark (arkMods in config/campaign.json): its slots, what there is to pick from, raising them, what goes
// with what, and what each of them does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  canPickMod,
  canRaise,
  earnedOf,
  freeSlots,
  levelOf,
  modChoices,
  modsAboard,
  offerMods,
  pairsOf,
  pickMod,
  raiseMod,
  raisingCost,
  refundOf,
  skipMods,
  slotsOf,
  switchedOffBy,
  takeOutMod,
} from '../../../src/campaign/ark-mods.ts';
import { Campaign, type Outcome } from '../../../src/campaign/campaign.ts';
import { parseCampaign } from '../../../src/campaign/parse-campaign.ts';
import { campaignRules, type CampaignRules } from '../../../src/config/campaign-rules.ts';
import {
  modHints,
  modsNews,
  modText,
  ONE_PLAYER,
  optionText,
  slotsText,
} from '../../../src/campaign/campaign-words.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { worldOf } from './campaign-player.ts';
import { readJson } from '../../support/helpers.ts';
import { arkAt } from './ark.set-up.ts';
import { endFight } from './fight-result.set-up.ts';
import { hexIndex, reload, withRules, placeOf } from './state.set-up.ts';
import { equip, fullCrews, peopleOf } from './equipped.ts';
import { destroy, unhurt, until } from '../sim/arena.ts';
import type { ArkModLevel } from '../../../src/config/campaign-types.ts';
import type { FittedShip } from '../../../src/config/types.ts';
import { fromParts } from '../../../src/config/old-ark-parts.ts';
import { told, infoAt } from './words.set-up.ts';
import { quiet, quietGuarded, wellSupplied, modOf } from './campaign.set-up.ts';
import { OURS, THEIRS } from '../../../src/sim/world/sides.ts';
import { winsForAce } from '../../../src/campaign/aces.ts';
import { goThrough, moveArk, movesLeft } from '../../../src/campaign/ark-moves.ts';
import { buildShip, builtAs, builtOf, costOf, shortOf } from '../../../src/campaign/fleet.ts';
import { probeWay, probesAboard, sendProbe } from '../../../src/campaign/probes.ts';
import { whyNot } from '../../../src/campaign/map-actions.ts';

const loaded = loadConfig(readJson),
  {
    ships,
    game,
    gauntlet: { upgrades },
  } = loaded,
  shipped = campaignRules(loaded),
  { arkMods } = shipped;
const FOR_FIGHTS = ['bays', 'guns', 'crates', 'scramble'];

const patrolling = shipped.places.find((p) => p.id === 'patrol')!;
/** A new campaign with nothing aboard and nothing to pick from, plenty of metal, and the ark at its only place. */
function bare(places = [quiet()], over: Partial<CampaignRules> = {}, seed = 1): Campaign {
  const c = wellSupplied(places, over, seed);
  c.state.places[0].visited = true;
  delete c.state.modOffers;
  return c;
}
/** The same with these mods to pick from. */
function offered(...ids: string[]): Campaign {
  const c = bare();
  c.state.modOffers = [ids];
  return c;
}
/** The same, with mods aboard, on a place that `guards` ships guard, and with four ships. */
function guarded(mods: Record<string, number> = {}, guards = 3): Campaign {
  const c = equip(bare([quietGuarded()]), mods),
    [first] = c.state.fleet;
  c.state.fleet = Array.from({ length: 4 }, () => ({ ...first }));
  Object.assign(c.state.places[0], { guards: [Array(guards).fill('iron_swarm')] });
  return c;
}
/** The first fight of a guarded campaign, with this much crew left on both sides. */
function fought(c: Campaign, ours: number[], theirs: number[]): Outcome {
  c.act(0);
  return endFight(c, { ours, theirs });
}
/** Fail unless this campaign is as it was after a reload. */
const kept = (c: Campaign) => assert.deepEqual(reload(c)!.state, c.state);

// ---------------------------------------------------------------- picking

const fresh = (seed = 1) => Campaign.start(shipped, ships, seed, upgrades);
const SEEDS = Array.from({ length: 30 }, (_, i) => i);

test('a new campaign has three mods to pick from before its first turn', () => {
  assert.deepEqual([modChoices(fresh()).length, new Set(modChoices(fresh())).size, modsAboard(fresh())], [3, 3, []]);
});

test('as long as the ark has nothing for fights, one of the three is, and not only the cradle', () => {
  for (const seed of SEEDS)
    assert.ok(
      modChoices(fresh(seed)).some((m) => FOR_FIGHTS.includes(m.id)),
      `${seed}`,
    );
});

test('two players with a cradle, which does nothing for them, are still offered a mod for fights', () => {
  for (const seed of SEEDS) {
    const c = equip(bare(undefined, undefined, seed), { cradle: 1 });
    c.pilots = 2;
    offerMods(c);
    assert.ok(
      modChoices(c).some((m) => FOR_FIGHTS.includes(m.id)),
      `${seed}`,
    );
  }
});

test('no mod is in an offer twice', () => {
  for (const seed of SEEDS) {
    const [offer] = fresh(seed).state.modOffers!;
    assert.equal(new Set(offer).size, offer.length, `seed ${seed}: ${offer}`);
  }
});

test('there is one more mod in an offer than are shown, for when one is of no use any more', () => {
  assert.equal(fresh().state.modOffers![0].length, 4);
});

/** What two picks in one turn offer, in the campaign with this seed. */
function twoOffers(seed: number): string[] {
  const c = bare(undefined, undefined, seed);
  offerMods(c);
  const [first] = c.state.modOffers!;
  skipMods(c);
  offerMods(c);
  return [first, c.state.modOffers![0]].map((ids) => ids.join());
}

test('a second pick in the same turn is of other mods', () => {
  const draws = SEEDS.map(twoOffers);
  assert.ok(draws.filter(([a, b]) => a === b).length < 3);
});

test('what is offered differs from one campaign to the next', () => {
  assert.equal(
    new Set(SEEDS.flatMap((seed) => modChoices(fresh(seed)).map((m) => m.id))).size,
    arkMods.list.filter((m) => !m.rare).length,
  );
});

test('a mod that is picked is aboard at its first level, for nothing', () => {
  const c = offered('bays', 'docks', 'drive');
  assert.ok(pickMod(c, 'docks'));
  assert.deepEqual([c.state.mods, c.state.metal, modChoices(c)], [[{ id: 'docks', level: 1 }], 500, []]);
});

test('only what is on offer can be picked', () => {
  const c = offered('bays', 'docks', 'drive');
  assert.equal(pickMod(c, 'guns'), false);
  assert.deepEqual(c.state.mods, []);
});

test('a mod that is aboard already goes up a level when it is picked', () => {
  const c = equip(offered('docks'), { docks: 1 });
  assert.ok(pickMod(c, 'docks'));
  assert.deepEqual([c.state.mods, c.state.metal], [[{ id: 'docks', level: 2 }], 500]);
});

test('a mod at its highest level is not offered any more', () => {
  assert.deepEqual(
    modChoices(equip(offered('docks', 'bays'), { docks: 3 })).map((m) => m.id),
    ['bays'],
  );
});

test('an offer with nothing of use in it is passed over', () => {
  const c = equip(offered('docks'), { docks: 3 });
  c.state.modOffers!.push(['guns']);
  assert.deepEqual(
    modChoices(c).map((m) => m.id),
    ['guns'],
  );
  assert.ok(pickMod(c, 'guns'));
  assert.equal(c.state.modOffers, undefined);
});

test('the player may take metal in place of a mod', () => {
  const c = offered('bays', 'docks', 'drive');
  assert.equal(skipMods(c)!.metal, arkMods.instead);
  assert.deepEqual([c.state.metal, c.state.mods, c.state.modOffers], [500 + arkMods.instead, [], undefined]);
});

test('there is no metal for nothing', () => {
  assert.equal(skipMods(bare()), null);
});

test('two offers are answered one after the other', () => {
  const c = offered('bays', 'docks');
  c.state.modOffers!.push(['guns', 'drive']);
  assert.ok(pickMod(c, 'bays'));
  assert.deepEqual(
    modChoices(c).map((m) => m.id),
    ['guns', 'drive'],
  );
});

test('no new mod fits when all slots are in use, but one that is aboard can still go up', () => {
  const c = equip(offered('bays', 'guns'), { docks: 1, drive: 1, guns: 1 });
  assert.deepEqual([canPickMod(c, 'bays'), canPickMod(c, 'guns')], [false, true]);
});

test('nothing is picked, raised or taken out during a fight', () => {
  const c = equip(offered('guns'), { docks: 1 });
  c.state.fight = 'flagship';
  assert.deepEqual(
    [pickMod(c, 'guns'), skipMods(c), raiseMod(c, 'docks'), takeOutMod(c, 'docks')],
    [false, null, false, false],
  );
});

test('a place that gives a mod lets the player pick', () => {
  const c = bare([quiet({ mods: 1 })]),
    came = c.act(0);
  assert.ok(told(came).includes('There is a mod to pick for the ark.'), told(came));
  assert.equal(modChoices(c).length, 3);
});

test('a place gives no mod once the ark has them all at their highest level', () => {
  const c = bare([quiet({ mods: 1 })]);
  equip(c, Object.fromEntries(arkMods.list.map((m) => [m.id, 3])));
  assert.equal((c.act(0) as Outcome).mods, undefined);
});

test('what the shipyard gives is told', () => {
  const yard = shipped.places.find((p) => p.id === 'shipyard')!,
    c = bare([{ ...yard, count: 1, where: [0, 1] }]),
    [place] = c.state.places;
  const says = yard.options.map((o, i) => optionText(c, place, o, i));
  assert.equal(says[0], 'a mod for the ark');
  assert.ok(says[1].startsWith('25 metal and a mod for the ark, '), says[1]);
});

// ---------------------------------------------------------------- slots

/** A campaign with a Dominion world. */
const worldly = () => {
  const c = fresh(),
    world = c.state.places.find((p) => c.weakens(p))!;
  return { c, world };
};

test('the ark starts with three slots', () => {
  assert.equal(slotsOf(fresh()), 3);
});

test('a Dominion world that is free opens another slot', () => {
  const { c, world } = worldly();
  world.ours = true;
  assert.equal(slotsOf(c), 4);
});

test('no more slots open than there may be', () => {
  const { c, world } = worldly();
  for (let i = 0; i < 4; i++) c.state.places.push({ ...world, ours: true });
  assert.equal(slotsOf(c), arkMods.slots.most);
});

test('an ark keeps its mods when the Dominion takes a world back, but has no room for more', () => {
  const c = equip(fresh(), { bays: 1, docks: 1, guns: 1, drive: 1 });
  assert.deepEqual([modsAboard(c).length, freeSlots(c)], [4, 0]);
});

test('the player reads how many slots are in use, and what opens another', () => {
  const c = equip(fresh(), { bays: 1 });
  c.state.metal = 25;
  assert.equal(slotsText(c), '1 of 3 slots in use. A Dominion world that you free opens another. You have 25 metal.');
});

// ---------------------------------------------------------------- levels

test('raising a mod costs its metal, whatever else is aboard', () => {
  const c = equip(bare(), { docks: 1, bays: 1 }),
    cost = modOf('bays').levels[1].metal!;
  assert.ok(raiseMod(c, 'bays'));
  assert.deepEqual([levelOf(c, 'bays'), c.state.metal], [2, 500 - cost]);
});

test("a mod can't be raised without the metal", () => {
  const c = equip(bare(), { bays: 1 });
  c.state.metal = raisingCost(c, 'bays')! - 1;
  assert.deepEqual([canRaise(c, 'bays'), raiseMod(c, 'bays')], [false, false]);
});

test("a mod at its highest level can't be raised", () => {
  const c = equip(bare(), { bays: 3 });
  assert.deepEqual([raisingCost(c, 'bays'), raiseMod(c, 'bays')], [null, false]);
});

test("a mod that isn't aboard can't be raised", () => {
  assert.equal(raiseMod(bare(), 'bays'), false);
});

test('a mod that is taken out leaves its slot, and brings back half of what its levels cost', () => {
  const c = equip(bare(), { docks: 1, bays: 3, drive: 1 }),
    back = Math.floor((modOf('bays').levels[1].metal! + modOf('bays').levels[2].metal!) / 2);
  assert.equal(refundOf(c, 'bays'), back);
  assert.ok(takeOutMod(c, 'bays'));
  assert.deepEqual(
    [c.state.mods, c.state.metal],
    [
      [
        { id: 'docks', level: 1 },
        { id: 'drive', level: 1 },
      ],
      500 + back,
    ],
  );
});

test('a mod that was never raised brings nothing back', () => {
  assert.equal(refundOf(equip(bare(), { bays: 1 }), 'bays'), 0);
});

// ---------------------------------------------------------------- what goes with what

test("launch bays switch off the champion's cradle", () => {
  const c = equip(guarded(), { cradle: 1 }),
    plain = guarded(),
    crew = () => builtAs(c, c.state.fleet[0]).crew;
  assert.ok(crew() > builtAs(plain, plain.state.fleet[0]).crew);
  equip(c, { cradle: 1, bays: 1 });
  assert.equal(crew(), builtAs(plain, plain.state.fleet[0]).crew);
  assert.deepEqual(
    switchedOffBy(c, modOf('cradle')).map((m) => m.id),
    ['bays'],
  );
});

test('the player reads that a mod on offer would do nothing with what is aboard', () => {
  assert.deepEqual(modHints(equip(bare(), { bays: 1 }), modOf('cradle')).bad, [
    'Does nothing as long as the ark has Launch bays.',
  ]);
});

test('the player reads that a mod on offer would switch off one that is aboard', () => {
  assert.deepEqual(modHints(equip(bare(), { cradle: 1 }), modOf('bays')).bad, ["Switches off Champion's cradle."]);
});

test('the player reads what a mod on offer is good with', () => {
  assert.deepEqual(modHints(equip(bare(), { bays: 1 }), modOf('docks')).good, [
    'With Launch bays: more ships at once, and more behind them when they fall.',
  ]);
});

test('two mods are only said to be good together from the levels on that it takes', () => {
  assert.deepEqual(pairsOf(equip(bare(), { bays: 1, sensors: 2 })), []);
  assert.deepEqual(
    pairsOf(equip(bare(), { bays: 1, sensors: 3 })).map((p) => p.mods.map((m) => m.id)),
    [['bays', 'sensors']],
  );
});

test('a mod that is switched off is not said to be good with any', () => {
  assert.equal(pairsOf(equip(bare(), { cradle: 1, school: 1 })).length, 1);
  assert.deepEqual(pairsOf(equip(bare(), { cradle: 1, school: 1, bays: 1 })), []);
  assert.deepEqual(modHints(equip(bare(), { school: 1, bays: 1 }), modOf('cradle')).good, []);
});

test('no two mods that switch each other off are said to be good together', () => {
  for (const { needs } of arkMods.pairs)
    for (const id of Object.keys(needs))
      assert.ok(!modOf(id).offWith?.some((o) => o in needs), Object.keys(needs).join());
});

test('for two players launch bays of the first level say that they have two ships already', () => {
  const c = bare(),
    bays = modOf('bays');
  assert.equal(modText(c, bays, 1), 'Two ships of the fleet fight at the same time.');
  c.pilots = 2;
  assert.deepEqual(
    [modText(c, bays, 1), modText(c, bays, 2)],
    [
      'Two ships of the fleet fight at the same time, which two players have already.',
      'Three ships of the fleet fight at the same time.',
    ],
  );
});

test('a screen reader hears what there is to pick, and what is aboard', () => {
  const c = equip(offered('guns', 'docks'), { bays: 1 }),
    says = modsNews(c);
  for (const part of ['1 of 3 slots', 'Pick one: Main guns:', 'Dry dock:', 'Aboard: Launch bays, level 1.'])
    assert.ok(says.includes(part), says);
});

// ---------------------------------------------------------------- what they do

test('a faster drive takes the ark further', () => {
  assert.deepEqual(
    [1, 2, 3].map((drive) => movesLeft(equip(bare(), { drive })) - movesLeft(bare())),
    [1, 2, 2],
  );
});

test('only with the best drive does the ark still move after it has done something', () => {
  const moves = (drive: number) => {
    const c = equip(bare([quiet({ metal: 1 })]), { drive });
    c.act(0);
    return movesLeft(c);
  };
  assert.deepEqual([moves(2), moves(3)], [0, shipped.ark.moves + 2]);
});

/** The best drive is aboard, the ark has done its work for the turn, and beside it are a patrol and the flagship. */
function doneBesidePatrol() {
  const c = equip(bare([quiet(), { ...patrolling, count: 1 }], { terrain: shipped.terrain }), { drive: 3 }),
    foes = placeOf(c, 'patrol');
  Object.assign(c.state, {
    ark: { row: 4, col: 4 },
    acted: true,
    terrain: [],
    seen: c.hexes.map((_, i) => i),
    flagship: { row: 4, col: 3 },
  });
  Object.assign(foes, { row: 4, col: 5, goal: undefined });
  return { c, foes };
}

test('with the best drive an ark that has done something fights a patrol that it runs into', () => {
  const { c, foes } = doneBesidePatrol();
  moveArk(c, foes);
  assert.ok(c.fight);
});

test('with the best drive an ark that has done something fights the flagship that it runs into', () => {
  const { c } = doneBesidePatrol();
  moveArk(c, c.state.flagship);
  assert.equal(c.state.fight, 'flagship');
});

test('with the best drive an ark that has done something fights whoever is on the other side of a black hole', () => {
  const { c, foes } = doneBesidePatrol(),
    hole = { row: 4, col: 4 };
  c.state.terrain = [{ kind: 'black-hole', hexes: [hole, { row: foes.row, col: foes.col }] }];
  goThrough(c);
  assert.ok(c.fight);
});

test('with the best drive the map says of a far hex that it is too far, not that the ark is done', () => {
  const { c } = doneBesidePatrol();
  assert.ok(!whyNot(c, { row: 4, col: 12 }).includes('done its work'), whyNot(c, { row: 4, col: 12 }));
});

test('sensors show more of the map at once', () => {
  const c = offered('sensors'),
    seen = c.state.seen.length;
  assert.ok(pickMod(c, 'sensors'));
  assert.ok(c.state.seen.length > seen);
});

/** A way on which a probe gets somewhere from where the ark is. */
const openWay = (c: Campaign) => [0, 1, 2, 3, 4, 5].find((w) => probeWay(c, w).length > 0)!;

test('sensors bring their extra probe at once, also after others were sent', () => {
  const c = offered('sensors');
  sendProbe(c, openWay(c));
  const { left } = probesAboard(c);
  assert.ok(pickMod(c, 'sensors'));
  assert.equal(probesAboard(c).left, left + 1);
});

test('without its sensors an ark has no more probes than it can carry', () => {
  const c = equip(bare(), { sensors: 2 }),
    way = openWay(c);
  for (let i = 0; i < shipped.probes.carried + 2; i++) sendProbe(c, way);
  assert.ok(takeOutMod(c, 'sensors'));
  assert.equal(probesAboard(c).left, 0);
});

test('probes that were bought stay when the sensors go', () => {
  const c = equip(bare(), { sensors: 2 });
  c.state.probes = { left: 1, next: 9, extra: 1 }; // (all others were sent)
  assert.ok(takeOutMod(c, 'sensors'));
  assert.equal(probesAboard(c).left, 1);
});

/** How many enemies fight at a time where the ark is, with sensors of this level. */
function foesAtOnce(sensors: number, probed: boolean): number {
  const c = guarded({ sensors });
  if (probed) c.state.probed = [hexIndex(c, c.state.ark)];
  c.act(0);
  return c.fight!.seats.filter((s) => s.side === THEIRS).length;
}

test('with the best sensors, one enemy fewer fights at a time where a probe has been', () => {
  assert.deepEqual([foesAtOnce(3, false), foesAtOnce(2, true), foesAtOnce(3, true)], [3, 3, 2]);
});

test('a probe is remembered where it has been', () => {
  const c = bare(),
    way = openWay(c),
    line = probeWay(c, way).map((h) => hexIndex(c, h));
  sendProbe(c, way);
  assert.deepEqual(c.state.probed, line);
  kept(c);
});

test('at least one enemy fights where a probe has been', () => {
  const c = withRules(guarded({ sensors: 3 }), { enemyWing: { two: 1, three: 1 } });
  c.state.probed = [hexIndex(c, c.state.ark)];
  assert.equal(c.enemyLaunches(c.state.ark), 1);
});

test('a dry dock has room for more ships', () => {
  assert.deepEqual(
    [1, 2, 3].map((docks) => equip(bare(), { docks }).ark.docks - shipped.ark.docks),
    [2, 4, 4],
  );
});

test('with the best dry dock ships cost a quarter less metal, and no less crew', () => {
  const plain = costOf(bare(), 'chrome_raider'),
    now = costOf(equip(bare(), { docks: 3 }), 'chrome_raider');
  assert.deepEqual([now.metal, now.crew], [Math.ceil(plain.metal * 0.75), plain.crew]);
});

/** What the ark can do in the fight of a guarded campaign with these mods. */
const helpWith = (mods: Record<string, number>) => {
  const c = guarded(mods);
  c.act(0);
  return c.fight!;
};

test('without mods for it the ark is no help in a fight', () => {
  assert.equal(helpWith({ docks: 1 }).help, undefined);
});

test("each mod for the ark's help has calls of its own", () => {
  assert.deepEqual(helpWith({ guns: 1, crates: 2, scramble: 1 }).help!.calls, { volley: 1, crate: 2, reserve: 1 });
});

test('main guns hit half again as hard from their second level on', () => {
  const damage = (guns: number) => helpWith({ guns }).help!.volley.damage;
  assert.deepEqual(
    [damage(1), damage(2), damage(3)],
    [1, 1.5, 1.5].map((n) => n * shipped.help.volley.damage),
  );
});

test('a seat is kept for each ship that a scramble may send', () => {
  const kept = (scramble: number) => helpWith({ scramble }).seats.filter((s) => s.empty && s.side === OURS).length;
  assert.deepEqual([kept(1), kept(2)], [1, 2]);
});

/** How long after the first ship of a fight is lost the next is there, in seconds, and how long nothing hurts it. */
function comesIn(mods: Record<string, number>): { after: number; safe: number } {
  const w = worldOf(game, helpWith(mods));
  unhurt(w.ships.filter((s) => s.side === THEIRS));
  destroy(w, w.ships[0]);
  w.step();
  const from = w.time;
  until(w, () => w.ships[0].alive, 20);
  return { after: w.time - from, safe: w.ships[0].arriving };
}

test('with the best launch bays the next ship comes in as soon as its gate is open', () => {
  const { openSeconds, waitSeconds } = game.match.gate;
  assert.ok(Math.abs(comesIn({ bays: 2 }).after - waitSeconds) < 0.1);
  assert.ok(Math.abs(comesIn({ bays: 3 }).after - openSeconds) < 0.1);
});

test('that is so for a ship that is called, too', () => {
  const called = helpWith({ scramble: 3 }).seats.find((s) => s.empty && s.side === OURS)!;
  assert.equal(called.guardSeconds, 5);
});

test('with the best scramble nothing hurts a ship in its first five seconds', () => {
  assert.ok(comesIn({ scramble: 2 }).safe < 3);
  assert.ok(comesIn({ scramble: 3 }).safe > 4.9);
});

for (const [what, of] of [
  ['crew', (s: FittedShip) => s.crew],
  ['energy', (s: FittedShip) => s.energy.max],
  ['energy back each second', (s: FittedShip) => s.energy.regenPerSecond],
] as const) {
  test(`the champion's cradle gives ships more ${what}, and more still at its second level`, () => {
    const [plain, one, two] = [0, 1, 2].map((cradle) => {
      const c = guarded(cradle ? { cradle } : {});
      return of(builtAs(c, c.state.fleet[0]));
    });
    assert.ok(plain < one, `${plain} without, ${one} at level 1`);
    assert.ok(one < two, `${one} at level 1, ${two} at level 2`);
  });
}

test("a scramble switches off the champion's cradle", () => {
  assert.deepEqual(
    switchedOffBy(equip(bare(), { cradle: 1, scramble: 1 }), modOf('cradle')).map((m) => m.id),
    ['scramble'],
  );
});

test('a cradle does nothing where a tweak lets two ships fight from the start', () => {
  const c = equip(bare(undefined, { wing: 2 }), { cradle: 1 }),
    [ship] = c.state.fleet;
  assert.equal(builtAs(c, ship).crew, builtOf(c, ship.id).crew);
});

test('a ship that is built for an ark with a cradle has a full crew', () => {
  const c = equip(bare(), { cradle: 2 });
  assert.ok(buildShip(c, c.state.blueprints[0]));
  const ship = c.state.fleet.at(-1)!;
  assert.ok(ship.crew > builtOf(c, ship.id).crew);
  assert.equal(shortOf(c, ship), 0);
});

test("with the best cradle an ace's perk counts twice", () => {
  const turns = (cradle: number, perk?: string) => {
    const c = guarded({ cradle });
    Object.assign(c.state.fleet[0], { name: 'Plan B', perk });
    return builtAs(c, c.state.fleet[0]).turnRate;
  };
  assert.equal(turns(2), turns(3), 'no more without a perk');
  assert.ok(turns(3, 'gyros') > turns(2, 'gyros'));
});

test('for two players a cradle does nothing, and says so', () => {
  const c = guarded({ cradle: 1 });
  c.pilots = 2;
  assert.deepEqual(modHints(c, modOf('cradle')).bad, [ONE_PLAYER]);
});

test('two players are offered no cradle, but another mod in its place', () => {
  const c = offered('cradle', 'docks', 'drive', 'guns'),
    ids = () => modChoices(c).map((m) => m.id);
  assert.deepEqual(ids(), ['cradle', 'docks', 'drive']);
  c.pilots = 2;
  assert.deepEqual(ids(), ['docks', 'drive', 'guns']);
});

test("the crew of a cradle's extra bunks go to the ark when a second player joins", () => {
  const c = guarded({ cradle: 1 }),
    { crew } = c.state,
    small = builtAs(guarded(), c.state.fleet[0]).crew,
    extra = builtAs(c, c.state.fleet[0]).crew - small;
  fullCrews(c);
  assert.ok(extra > 0);
  c.pilots = 2;
  assert.deepEqual([c.state.fleet.map((s) => s.crew), c.state.crew], [Array(4).fill(small), crew + 4 * extra]);
});

/** The last ship of the fleet is lent out for a quest. */
function lendOne(c: Campaign): void {
  const ship = c.state.fleet.pop()!,
    card = shipped.quests.list.find((q) => q.steps.some((x) => x.lend))!;
  c.state.quests = [
    {
      id: card.id,
      step: card.steps.findIndex((x) => x.lend),
      at: { row: 0, col: 0 },
      until: 20,
      lent: { ...ship, back: 9 },
    },
  ];
}

test('a ship that is lent out has the crew for its new bunks when it is back, too', () => {
  const c = guarded();
  lendOne(c);
  c.state.modOffers = [['cradle']];
  pickMod(c, 'cradle');
  assert.equal(shortOf(c, c.state.quests![0].lent!), 0);
});

test('a full ship is full again once the second player has left', () => {
  const c = guarded({ cradle: 2 });
  fullCrews(c);
  const { crew } = c.state;
  c.act(0);
  for (const n of [2, 1]) c.pilots = n;
  assert.deepEqual([c.state.fleet.map((s) => shortOf(c, s)), c.state.crew], [[0, 0, 0, 0], crew]);
});

test('nobody is lost when a second player joins while a fight waits', () => {
  const c = guarded({ cradle: 2 });
  fullCrews(c);
  const had = peopleOf(c);
  c.act(0);
  c.pilots = 2;
  const ours = c.fight!.teamFleets[0].map((s) => Math.min(s.aboard!, s.crew)); // (nobody was hurt)
  endFight(c, { ours, theirs: [0, 0, 0] });
  assert.equal(peopleOf(c), had);
});

/** The ark, without ships and unnoticed, is at column 4 of row 4, and the patrol beyond column `col` is about to move there. */
function patrolClosingIn(c: Campaign, col: number): Campaign {
  Object.assign(c.state, { trail: null, fleet: [] });
  Object.assign(c.state.places[0], { row: 4, col: col + 1, goal: { row: 4, col } });
  return arkAt(c, { row: 4, col: 4 });
}

for (const [stealth, col, seen] of [
  [0, 7, true],
  [1, 7, false],
  [1, 5, true],
] as const) {
  test(`the Dominion's ships ${seen ? 'see' : "don't see"} an ark with stealth plating of level ${stealth} from ${col - 4} hexes away`, () => {
    const c = patrolClosingIn(equip(bare([{ ...patrolling, count: 1 }]), stealth ? { stealth } : {}), col);
    c.endTurn();
    assert.equal(!!c.state.trail, seen);
  });
}

test('with better stealth plating the alarm rises half as fast by itself', () => {
  const after = (stealth: number) => {
    const c = equip(bare(), { stealth });
    c.state.alarm = 0;
    c.endTurn();
    return c.state.alarm;
  };
  assert.deepEqual([after(1), after(2)], [shipped.alarm.eachTurn, shipped.alarm.eachTurn / 2]);
});

/** How much crew each of four guards starts with, and what it takes to be full. */
function guardsOf(c: Campaign): { aboard: (number | undefined)[]; full: number } {
  c.act(0);
  const [, theirs] = c.fight!.teamFleets;
  return { aboard: theirs.map((s) => s.aboard), full: theirs[0].crew };
}

test('with the best plating the first ships that the ark attacks have half their crew', () => {
  const { aboard, full } = guardsOf(guarded({ stealth: 3 }, 4)),
    half = Math.ceil(full / 2);
  assert.deepEqual(aboard, [half, half, half, undefined]);
});

test('ships that know where the ark is are not surprised', () => {
  const c = guarded({ stealth: 3 });
  c.state.trail = { ...c.state.ark };
  assert.deepEqual(guardsOf(c).aboard, [undefined, undefined, undefined]);
});

test('nobody is surprised once the flagship hunts the ark', () => {
  const c = guarded({ stealth: 3 });
  c.state.alarm = c.rules.alarm.max;
  assert.deepEqual(guardsOf(c).aboard, [undefined, undefined, undefined]);
});

test('a patrol is not surprised, as it is on watch', () => {
  const { c, foes } = doneBesidePatrol();
  equip(c, { stealth: 3 });
  Object.assign(c.state, { acted: false, trail: null });
  moveArk(c, foes);
  assert.ok(c.fight!.teamFleets[1].every((s) => s.aboard === undefined));
});

for (const [what, id] of [
  ['a rival captain', 'rival'],
  ['the other side of a trial', 'vault'],
] as const) {
  test(`${what} is not surprised`, () => {
    const place = shipped.places.find((p) => p.id === id)!,
      i = place.options.findIndex((o) => o.guards?.duel);
    const [with2, with3] = [2, 3].map((stealth) => {
      const c = equip(bare([{ ...place, count: 1, where: [0, 1] }]), { stealth });
      assert.equal(c.act(i), 'fight');
      return c.fight!.teamFleets[1].map((s) => s.aboard ?? s.crew);
    });
    assert.deepEqual(with3, with2);
  });
}

test("the player reads that the guards of a place don't know about the ark", () => {
  const facts = (stealth: number) => {
    const c = guarded({ stealth });
    c.look();
    return infoAt(c).facts!.flat().join(' ');
  };
  assert.ok(!facts(2).includes("They don't know that you are here"));
  assert.ok(facts(3).includes("They don't know that you are here"), facts(3));
});

test('without the best plating nobody is surprised', () => {
  assert.deepEqual(guardsOf(guarded({ stealth: 2 })).aboard, [undefined, undefined, undefined]);
});

test('with a flight school an ace needs one win less', () => {
  assert.equal(winsForAce(equip(bare(), { school: 1 })), shipped.aces.wins - 1);
});

test('a sick bay brings back half of the crew lost in a fight', () => {
  const c = guarded({ sickbay: 1 }),
    { crew } = c.state,
    each = c.state.fleet[0].crew,
    came = fought(c, [2], [0, 0, 0]);
  const saved = Math.floor((each - 2) / 2);
  assert.deepEqual([came.saved, c.state.crew], [saved, crew + saved]);
  assert.ok(told(came).includes(`The sick bay saved ${saved} of the crew.`), told(came));
});

test('a better sick bay brings back three quarters', () => {
  const c = guarded({ sickbay: 2 }),
    each = c.state.fleet[0].crew;
  assert.equal(fought(c, [2], [0, 0, 0]).saved, Math.floor((each - 2) * 0.75));
});

test('the best repair crates come twice in a fight, and fill the energy', () => {
  const { calls, energy } = helpWith({ crates: 3 }).help!;
  assert.deepEqual([calls!.crate, energy], [2, true]);
});

test('the best salvage yard still brings back metal of a ship that is lost', () => {
  const c = guarded({ salvage: 3 });
  assert.equal(fought(c, [0], [1, 1, 1]).scrap, Math.floor(costOf(c, 'iron_swarm').metal / 2));
});

test('the best sick bay also takes on a fifth of the crew of each ship that is beaten', () => {
  const each = Math.floor(builtOf(guarded(), 'iron_swarm').crew * 0.2),
    came = fought(guarded({ sickbay: 3 }), [2], [0, 0, 3]);
  assert.equal(came.recruits, each * 2);
  assert.ok(told(came).includes(`${each * 2} of the crew you beat joined you.`), told(came));
});

test('those who join from the ships that are beaten are crew of the ark', () => {
  const crewAfter = (sickbay: number) => {
    const c = guarded({ sickbay }),
      { recruits = 0 } = fought(c, [2], [0, 0, 3]);
    return { crew: c.state.crew, recruits };
  };
  const best = crewAfter(3);
  assert.equal(best.crew, crewAfter(2).crew + best.recruits); // (both save as many of the ark's own)
});

test('a salvage yard makes metal every turn', () => {
  assert.equal(equip(bare(), { salvage: 1 }).income.metal, bare().income.metal + 3);
});

test('a better salvage yard brings back half the metal of a ship that is lost', () => {
  const c = guarded({ salvage: 2 }),
    half = Math.floor(costOf(c, c.state.fleet[0].id).metal / 2),
    came = fought(c, [0], [1, 1, 1]);
  assert.deepEqual([came.scrap, c.state.metal], [half, 500 + half]);
  assert.ok(told(came).includes(`The salvage yard got ${half} metal out of your lost ships.`), told(came));
});

/** The campaign with this seed, whose ark has the best salvage yard and these mods besides. */
function salvaging(seed: number, mods: Record<string, number> = {}): Campaign {
  const c = guarded({ salvage: 3, ...mods });
  c.state.seed = seed;
  return c;
}
/** What was towed home after a fight that was won, or lost, with the best salvage yard, in so many campaigns. */
const towed = (won: boolean) =>
  SEEDS.concat(SEEDS.map((s) => s + 30)).map(
    (seed) => fought(salvaging(seed, { docks: 1 }), [won ? 5 : 0], won ? [0, 0, 0] : [0, 0, 1]).joined,
  );
/** The first campaign in which a won fight brought a ship home, with the best salvage yard and these mods. */
const towedHome = (mods: Record<string, number>) =>
  SEEDS.map((seed) => {
    const c = salvaging(seed, mods);
    fought(c, [5], [0, 0, 0]);
    return c;
  }).find((c) => c.state.fleet.length > 4)!;

test('the best salvage yard tows home a beaten ship after about one win in four', () => {
  const got = towed(true).filter((j) => j);
  assert.ok(got.length > 6 && got.length < 25, `${got.length} of 60`);
  assert.deepEqual(got[0], ['iron_swarm']);
});

test('any of the beaten ships may be the one that is towed home', () => {
  const ships = ['iron_swarm', 'chrome_raider', 'kharr_raptor'];
  const got = SEEDS.flatMap((seed) => {
    const c = salvaging(seed, { docks: 1 });
    Object.assign(c.state.places[0], { guards: [ships] });
    return fought(c, [5], [0, 0, 0]).joined ?? [];
  });
  assert.deepEqual(new Set(got), new Set(ships));
});

test('a ship that is towed home has half a crew', () => {
  const c = towedHome({ docks: 1 });
  assert.equal(c.state.fleet.at(-1)!.crew, Math.ceil(builtOf(c, 'iron_swarm').crew / 2));
});

test('half a crew is more for a ship that is towed to an ark with a cradle', () => {
  const c = towedHome({ docks: 1, cradle: 2 }),
    ship = c.state.fleet.at(-1)!;
  assert.equal(ship.crew, Math.ceil(builtAs(c, ship).crew / 2));
});

test('nothing is towed home from a fight that was lost', () => {
  assert.ok(towed(false).every((j) => !j));
});

test('nothing is towed home without a free dock', () => {
  for (const seed of SEEDS) {
    const c = salvaging(seed);
    while (c.state.fleet.length < c.ark.docks) c.state.fleet.push({ ...c.state.fleet[0] });
    assert.equal(fought(c, [5], [0, 0, 0]).joined, undefined);
  }
});

// ---------------------------------------------------------------- what is kept

test('the mods and what there is to pick are kept with the campaign', () => {
  const c = offered('bays', 'docks');
  equip(c, { guns: 2, drive: 1 });
  kept(c);
});

for (const [what, wrong] of [
  ['of level 0', { mods: [{ id: 'bays', level: 0 }] }],
  ['of half a level', { mods: [{ id: 'bays', level: 1.5 }] }],
  [
    'twice',
    {
      mods: [
        { id: 'bays', level: 1 },
        { id: 'bays', level: 1 },
      ],
    },
  ],
  ['without a name', { mods: [{ level: 1 }] }],
  ['in an empty offer', { modOffers: [[]] }],
  ['in an offer that is no list', { modOffers: ['bays'] }],
] as const) {
  test(`a kept campaign with a mod ${what} is refused`, () => {
    assert.equal(reload(bare(), wrong), null);
  });
}

/** An ark with launch bays, as it loads where a tweak has taken that mod away. */
function withoutBays() {
  const c = equip(bare(), { bays: 2 }),
    without = { ...c.rules, arkMods: { ...arkMods, list: arkMods.list.filter((m) => m.id !== 'bays') } };
  return { c, tweaked: parseCampaign(JSON.stringify(c.state), without, ships, upgrades)! };
}

test('a mod that a tweak has taken away does nothing and takes no slot', () => {
  const { tweaked } = withoutBays();
  assert.deepEqual([tweaked.launches, freeSlots(tweaked)], [1, 3]);
});

test('a mod that a tweak has taken away is there again without the tweak', () => {
  const { c, tweaked } = withoutBays();
  assert.equal(parseCampaign(JSON.stringify(tweaked.state), c.rules, ships, upgrades)!.launches, 3);
});

test('of two mods with one id only the first is one', () => {
  const [one] = arkMods.list,
    c = equip(bare(undefined, { arkMods: { ...arkMods, list: [one, { ...one, name: 'Other' }] } }), { [one.id]: 1 });
  assert.deepEqual(
    modsAboard(c).map((m) => m.mod.name),
    [one.name],
  );
});

/** A guarded campaign with these mods, which a tweak has made much too good. */
function tooGood(mods: Record<string, number>, does: Partial<ArkModLevel>): Campaign {
  const list = arkMods.list.map((m) => ({ ...m, levels: m.levels.map((l) => ({ ...l, ...does })) }));
  return withRules(guarded(mods), { arkMods: { ...arkMods, list } });
}

test('however good a flight school, an ace has won a fight', () => {
  assert.equal(winsForAce(tooGood({ school: 1 }, { soonerAces: 9 })), 1);
});

test('however good a sick bay, it brings back no more than were lost', () => {
  const c = tooGood({ sickbay: 1 }, { saves: 5 }),
    { crew } = c.state;
  fought(c, [c.state.fleet[0].crew - 3], [0, 0, 0]);
  assert.equal(c.state.crew, crew + 3);
});

test('what a mod does is said in full at every level', () => {
  for (const { id, levels } of arkMods.list)
    for (const { description } of levels) assert.ok(!description.startsWith('The same'), `${id}: ${description}`);
});

test('however good its plating, the ark is seen from beside it', () => {
  const list = arkMods.list.map((m) => ({ ...m, levels: m.levels.map((l) => ({ ...l, unseen: 9 })) })),
    c = patrolClosingIn(
      equip(bare([{ ...patrolling, count: 1 }], { arkMods: { ...arkMods, list } }), { stealth: 1 }),
      5,
    );
  c.endTurn();
  assert.ok(c.state.trail);
});

// ---------------------------------------------------------------- campaigns from before there were mods

for (const [parts, mods] of [
  [['bay-2'], { bays: 1 }],
  [['bay-2', 'bay-3'], { bays: 2 }],
  [['crates', 'guns'], { crates: 1, guns: 1 }],
  [['crates', 'standby'], { crates: 2 }],
  [['standby'], {}],
  [['sensors', 'probe'], { sensors: 1 }],
  [['jammer', 'plating'], { stealth: 2 }],
  [['pods', 'school'], { school: 2 }],
  [['smelter'], { salvage: 1 }],
  [['pods'], { school: 2 }],
  [['jammer'], { stealth: 2 }],
  [['plating'], { stealth: 1 }],
  [['docks', 'docks', 'constructor'], { docks: 1 }],
] as const) {
  test(`the parts ${parts.join(', ')} of an old campaign are now ${JSON.stringify(mods)}`, () => {
    assert.deepEqual(Object.fromEntries(fromParts(parts).map((m) => [m.id, m.level])), mods);
  });
}

/** A campaign from before there were mods, with these parts and plans. */
function old(refits: string[], more: object = {}): Campaign {
  const {
    rules,
    state: { mods: _, modOffers: __, ...state },
  } = bare();
  return parseCampaign(JSON.stringify({ ...state, refits, ...more }), rules, ships, upgrades)!;
}

test('an old campaign goes on with its parts as mods', () => {
  assert.deepEqual(old(['bay-2', 'bay-3', 'docks']).state.mods, [
    { id: 'bays', level: 2 },
    { id: 'docks', level: 1 },
  ]);
});

test('an old campaign keeps all it had, also with more than fits in its slots', () => {
  const c = old(['bay-2', 'crates', 'guns', 'docks', 'drive']);
  assert.deepEqual([modsAboard(c).length, freeSlots(c), modChoices(c)], [5, 0, []]);
});

test('an old campaign gets a pick for each slot that is free', () => {
  assert.deepEqual([old(['bay-2']).state.modOffers!.length, old([]).state.modOffers!.length], [2, 3]);
});

test('plans of an old campaign are a mod to pick', () => {
  assert.deepEqual(old(['bay-2', 'crates', 'guns'], { plans: ['smelter'] }).state.modOffers, [['salvage']]);
});

test('an old campaign is changed once, and then kept as it is', () => {
  kept(old(['bay-2']));
});

test('a campaign from before launch bays were bought goes on with three ships and all the help', () => {
  const c = old(['docks'], { grows: undefined });
  assert.deepEqual(Object.fromEntries(c.state.mods!.map((m) => [m.id, m.level])), {
    docks: 1,
    bays: 2,
    crates: 1,
    guns: 1,
    scramble: 1,
  });
  assert.equal(c.launches, 3);
});

test('what an old campaign was given counts for nothing that is unlocked', () => {
  assert.deepEqual(earnedOf(old(['docks'], { grows: undefined })), { wing: 0, levels: 1 });
});

for (const wrong of [
  { grows: 'x' },
  { sized: 'x' },
  { pilots: 3 },
  { refits: 5 },
  { plans: {} },
  { modDraws: 'x' },
  { lastArk: { blueprints: [], refits: 5 } },
]) {
  test(`a kept campaign with ${JSON.stringify(wrong)} is refused`, () => {
    assert.equal(reload(bare(), wrong), null);
  });
}
