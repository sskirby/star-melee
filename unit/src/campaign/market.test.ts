// The smugglers' market (src/campaign/market.ts), on a small map.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Campaign } from '../../../src/campaign/campaign.ts';
import { campaignRules } from '../../../src/config/campaign-rules.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { modChoices } from '../../../src/campaign/ark-mods.ts';
import { buy, canBuy, marketOf, onTheTable, swapGoods, swapPlans, type Lot } from '../../../src/campaign/market.ts';
import { lotText } from '../../../src/campaign/campaign-words.ts';
import { tweakedReadJson } from '../../../src/config/tweaks.ts';
import { readJson } from '../../support/helpers.ts';
import { reload } from './state.set-up.ts';
import { equip } from './equipped.ts';
import type { CampaignMarket } from '../../../src/config/campaign-types.ts';
import { moveArk, movesLeft } from '../../../src/campaign/ark-moves.ts';
import { learnBlueprint } from '../../../src/campaign/blueprints.ts';
import { canBuild } from '../../../src/campaign/fleet.ts';
import { probesAboard, sendProbe } from '../../../src/campaign/probes.ts';

const loaded = loadConfig(readJson),
  { ships } = loaded,
  shipped = campaignRules(loaded);
/** Every mod at its highest level. */
const ALL_MODS = Object.fromEntries(shipped.arkMods.list.map((m) => [m.id, m.levels.length]));
const kind = shipped.places.find((p) => p.id === 'market')!,
  market = kind.options[0].market!;

/** The ark at a market, which is all there is on the map. */
function trading(over: Partial<CampaignMarket> = {}, seed = 1): Campaign {
  const rules = {
    ...structuredClone(shipped),
    terrain: [],
    places: [
      {
        ...structuredClone(kind),
        rare: false,
        options: [{ name: 'Trade', market: { ...structuredClone(market), ...over } }],
      },
    ],
  };
  const c = Campaign.start(rules, ships, seed),
    { row, col } = c.state.places[0],
    beside = c.freeHexes.find((h) => h.row === row && Math.abs(h.col - col) === 1)!;
  c.state.ark = beside;
  assert.ok(moveArk(c, { row, col }));
  Object.assign(c.state, { metal: 500, crew: 500 });
  return c;
}
const has = (c: Campaign) => [c.state.metal, c.state.crew];
const stalls = (c: Campaign) => marketOf(c)!.stalls;
const lotWith = (c: Campaign, what: keyof Lot['gives']) => stalls(c).shop.find((l) => l.gives[what] !== undefined)!;

/** A market, with metal aboard the ark and nobody to spare. */
function metalOnly() {
  const c = trading();
  Object.assign(c.state, { metal: 31, crew: 0 });
  return c;
}
/** Metal has gone for crew twice, which leaves 1 metal. */
function swappedTwice() {
  const c = metalOnly();
  assert.ok(swapGoods(c, 0));
  assert.ok(swapGoods(c, 0));
  return c;
}

test('a swap gives crew for metal', () => {
  const c = metalOnly();
  assert.deepEqual(swapGoods(c, 0), { metal: 0, crew: 10, blueprints: [], lost: [] });
});

test('metal and crew are swapped as often as the player likes', () => {
  const c = swappedTwice();
  assert.deepEqual(has(c), [1, 20]);
});

test('nothing is swapped with too little to give for it', () => {
  const c = swappedTwice();
  assert.deepEqual([swapGoods(c, 0), has(c)], [null, [1, 20]]);
});

test('crew are swapped back for metal', () => {
  const c = swappedTwice();
  assert.ok(swapGoods(c, 1));
  assert.deepEqual(has(c), [11, 5]);
});

test('there is no swap that the market does not offer', () => {
  const c = trading();
  assert.equal(swapGoods(c, 2), null);
});

test('swapping to and fro gains nothing', () => {
  const [a, b] = market.swaps;
  assert.ok((a.gives.crew! / a.takes.metal!) * (b.gives.metal! / b.takes.crew!) < 1);
});

/** A market with `wanted` and `other` on the table, the ark with a scan of `wanted`, and `mine` the first of its blueprints. */
function blueprintsOnTheTable() {
  const c = trading(),
    [wanted, other] = onTheTable(c),
    fleet = structuredClone(c.state.fleet),
    [mine, ...rest] = c.state.blueprints;
  c.state.scans = { [wanted]: 1 };
  return { c, wanted, other, fleet, mine, rest };
}
/** `mine` has gone for `wanted`. */
function swappedOne() {
  const s = blueprintsOnTheTable();
  assert.ok(swapPlans(s.c, s.wanted, s.mine));
  return s;
}
/** And then `wanted` for `other`. */
function swappedBoth() {
  const s = swappedOne();
  assert.ok(swapPlans(s.c, s.other, s.wanted));
  return s;
}

test('a market has two blueprints on the table', () => {
  const c = trading();
  assert.equal(stalls(c).table.length, 2);
});

test('only a blueprint that the ark has can be given for one', () => {
  const { c, wanted, other, mine, rest } = blueprintsOnTheTable();
  assert.deepEqual(
    [swapPlans(c, wanted, other), c.state.blueprints, onTheTable(c)],
    [null, [mine, ...rest], [wanted, other]],
  );
});

test('only a blueprint that is on the table can be had', () => {
  const { c, wanted, other, mine, rest } = blueprintsOnTheTable();
  assert.deepEqual(
    [swapPlans(c, 'nothing', mine), c.state.blueprints, onTheTable(c)],
    [null, [mine, ...rest], [wanted, other]],
  );
});

test("a blueprint of the ark's goes for one on the table", () => {
  const { c, wanted, mine } = blueprintsOnTheTable();
  assert.deepEqual(swapPlans(c, wanted, mine), { metal: 0, crew: 0, blueprints: [wanted], lost: [], swapped: mine });
});

test('the new blueprint takes the place of the old one, and any scans of it are used up', () => {
  const { c, wanted, other, rest } = swappedOne();
  assert.deepEqual([c.state.blueprints, onTheTable(c), c.state.scans], [[...rest, wanted], [other], {}]);
});

test('the ships that were built from a blueprint stay when it is swapped', () => {
  const { c, fleet } = swappedOne();
  assert.deepEqual(c.state.fleet, fleet);
});

test("a ship can't be built from a blueprint that was given away", () => {
  const { c, mine } = swappedOne();
  assert.equal(canBuild(c, mine), false);
});

test('a blueprint can be had from the table only once', () => {
  const { c, wanted, rest } = swappedOne();
  assert.equal(swapPlans(c, wanted, rest[0]), null);
});

test('a blueprint that is given away again is not put on the table', () => {
  const { c } = swappedBoth();
  assert.deepEqual(onTheTable(c), []);
});

test('a swap of blueprints costs neither metal nor crew', () => {
  const { c } = swappedBoth();
  assert.deepEqual(has(c), [500, 500]);
});

test('a campaign with swapped blueprints is kept', () => {
  const { c } = swappedBoth();
  assert.ok(reload(c));
});

/** A market with all its goods for sale, and one of each sort of them. */
function fullShop() {
  const c = trading({ shop: { ...market.shop, stock: 9 } });
  return {
    c,
    ship: lotWith(c, 'blueprint'),
    pick: lotWith(c, 'mods'),
    probe: lotWith(c, 'probes'),
    crew: lotWith(c, 'crew'),
  };
}
/** One of each has been bought. */
function boughtAll() {
  const s = fullShop();
  for (const lot of [s.ship, s.pick, s.probe, s.crew]) assert.ok(buy(s.c, lot));
  return s;
}

test('the shop has one of each of its goods', () => {
  const { c } = fullShop();
  assert.equal(stalls(c).shop.length, market.shop.goods.length);
});

test('the shop has only a few of its goods at once', () => {
  assert.ok(market.shop.stock < market.shop.goods.length);
  assert.equal(stalls(trading()).shop.length, market.shop.stock);
});

test('every blueprint that a market has is another, and new to the ark', () => {
  const { c } = fullShop(),
    plans = stalls(c)
      .shop.filter((l) => l.gives.blueprint)
      .map((l) => l.gives.blueprint!);
  assert.equal(
    new Set([...plans, ...stalls(c).table.map((t) => t.ship), ...c.state.blueprints]).size,
    plans.length + 2 + c.state.blueprints.length,
  );
});

test("a blueprint that is bought is the ark's, for its price", () => {
  const { c, ship } = fullShop();
  assert.deepEqual(buy(c, ship), { metal: 0, crew: 0, blueprints: [ship.gives.blueprint], lost: [] });
  assert.ok(c.state.blueprints.includes(ship.gives.blueprint!));
  assert.equal(c.state.metal, 500 - 35);
});

test('there is only one of each thing to buy', () => {
  const { c, ship } = fullShop();
  buy(c, ship);
  assert.deepEqual([buy(c, ship), c.state.metal], [null, 500 - 35]);
});

test('whoever buys a mod may pick one of three', () => {
  const { c, pick } = fullShop();
  delete c.state.modOffers;
  assert.ok(buy(c, pick)!.mods);
  assert.equal(modChoices(c).length, 3);
});

test("a probe that is bought is the ark's", () => {
  const { c, probe } = fullShop(),
    { left } = probesAboard(c);
  assert.equal(buy(c, probe)!.probes, 1);
  assert.equal(probesAboard(c).left, left + 1);
});

test('each thing in the shop is paid for, and bought crew come aboard', () => {
  const { c } = boughtAll();
  assert.deepEqual(has(c), [500 - 35 - 40 - 10 - 25, 520]);
});

test('a campaign that has been shopping is kept', () => {
  const { c } = boughtAll();
  assert.ok(reload(c));
});

/** A market with all its goods for sale, a ship's blueprint and a mod among them. */
function shipAndModForSale() {
  const c = trading({ shop: { ...market.shop, stock: 9 } });
  return { c, ship: lotWith(c, 'blueprint'), pick: lotWith(c, 'mods') };
}

test('nothing is sold that the ark can not pay for', () => {
  const { c, ship } = shipAndModForSale();
  c.state.metal = 34;
  assert.equal(buy(c, ship), null);
});

test("nothing is sold that is not this market's", () => {
  const { c, ship } = shipAndModForSale();
  assert.equal(buy(c, structuredClone(ship)), null);
});

test('what the ark has found elsewhere is not sold to it', () => {
  const { c, ship, pick } = shipAndModForSale();
  learnBlueprint(c, ship.gives.blueprint!);
  equip(c, ALL_MODS);
  assert.deepEqual([canBuy(c, ship), canBuy(c, pick), c.state.metal], [false, false, 500]);
});

test('new goods come after some turns, and until then what is sold is gone', () => {
  const c = trading(),
    first = structuredClone(stalls(c)),
    { every } = market.shop;
  buy(c, stalls(c).shop[0]);
  for (let i = 1; i < every; i++) {
    c.endTurn();
    assert.deepEqual(
      [stalls(c).table, stalls(c).shop.map((l) => !!l.sold)],
      [first.table, first.shop.map((_, k) => !k)],
    );
  }
  c.endTurn();
  assert.ok(stalls(c).shop.every((l) => !l.sold));
  assert.notDeepEqual(stalls(c).table, first.table);
  assert.equal(stalls(c).next, first.next + every);
});

test('there is another deal each turn, which can be taken once', () => {
  const c = trading({ deals: market.deals.filter((l) => l.gives.blueprint || l.gives.metal || l.gives.crew) }),
    seen = new Set<string>();
  for (let i = 0; i < 12; i++) {
    const { deal } = stalls(c);
    seen.add(JSON.stringify(deal!.takes));
    assert.ok(buy(c, deal!));
    assert.equal(buy(c, deal!), null);
    Object.assign(c.state, { metal: 500, crew: 500, alarm: 0 });
    c.endTurn();
  }
  assert.ok(seen.size > 3, `${seen.size} different ones`);
});

test('loading the page again gives no other deal', () => {
  assert.deepEqual(stalls(trading({}, 5)), stalls(trading({}, 5)));
});

test('with every blueprint and mod there is, the market has other things left', () => {
  const c = trading();
  c.state.blueprints = ships.map((s) => s.id);
  equip(c, ALL_MODS);
  for (let i = 0; i < 6; i++) {
    c.state.alarm = 0;
    c.endTurn();
  }
  assert.deepEqual(stalls(c).table, []);
  for (const lot of [...stalls(c).shop, stalls(c).deal!]) {
    assert.ok(!lot.gives.blueprint && !lot.gives.mods);
    assert.notDeepEqual(lot.gives, {});
  }
});

/** The ark has swapped metal for crew, and taken the deal. */
function hasTraded() {
  const c = trading(),
    movesBefore = movesLeft(c);
  swapGoods(c, 0);
  buy(c, stalls(c).deal!);
  return { c, movesBefore };
}

test("trading takes none of the ark's time", () => {
  const { c, movesBefore } = hasTraded();
  assert.deepEqual([movesLeft(c), c.state.acted, c.state.places.length, c.state.alarm], [movesBefore, false, 1, 0]);
});

test('the market stays open after a trade, also once the work of the turn is done', () => {
  const { c } = hasTraded();
  assert.equal(c.act(0), null, 'nothing else to do there');
  c.state.acted = true;
  assert.ok(marketOf(c), 'also after the work of the turn');
});

test('there is no trading during a fight', () => {
  const c = trading();
  c.state.fight = 'flagship';
  assert.equal(marketOf(c), null);
  assert.equal(swapGoods(c, 0), null);
});

/** The market with this changed in what it has on offer, as it loads: null if it is refused. */
const loadedWithStalls = (c: Campaign, over: object) =>
  reload(c, { places: [{ ...c.state.places[0], market: { ...stalls(c), ...over } }] });

test('a kept campaign with nonsense in its market is not gone on with', () => {
  const c = trading();
  assert.ok(loadedWithStalls(c, {}));
  for (const over of [
    { table: ['nobody'] },
    { next: -1 },
    { shop: [{ takes: { metal: -5 }, gives: {} }] },
    { deal: { takes: {}, gives: { mods: -1 } } },
    { shop: null },
  ])
    assert.equal(loadedWithStalls(c, over), null, JSON.stringify(over));
});

/** The goods of the market the ark is at are laid out anew. */
function layOutAnew(c: Campaign): void {
  delete c.here!.market;
  c.look();
}

test('the deal is never for a ship that is for sale anyway', () => {
  const few = ships.slice(0, 7).map((s) => s.id);
  for (let seed = 0; seed < 60; seed++) {
    const c = trading(
      { deals: market.deals.filter((l) => l.gives.blueprint), shop: { ...market.shop, stock: 9 } },
      seed,
    );
    // (Hardly any are left to draw from.)
    c.state.blueprints = ships.map((s) => s.id).filter((id) => !few.includes(id));
    layOutAnew(c);
    const { deal, shop, table } = stalls(c),
      has = [...table.map((t) => t.ship), ...shop.map((l) => l.gives.blueprint)];
    assert.ok(deal && !has.includes(deal.gives.blueprint), `seed ${seed}`);
  }
});

test('a deal that is taken stays taken when the ark gets a new mod', () => {
  const c = trading();
  buy(c, stalls(c).deal!);
  equip(c, { salvage: 1 });
  assert.ok(stalls(c).deal!.sold);
});

/** The turn ends with the ark caught by ships of the Dominion, wherever they are. */
function endTurnCaught(c: Campaign): void {
  const { ark } = c.state;
  Object.assign(c, {
    dominionMoves: () => {
      c.state.fight = { caughtBy: ark };
      return { taken: [], raids: [], caught: true };
    },
  });
  c.endTurn();
}

test("an ark that is caught at the market finds the next turn's deal there after the fight", () => {
  const c = trading();
  buy(c, stalls(c).deal!);
  endTurnCaught(c);
  c.state.fight = null; // (the fight is over)
  assert.deepEqual([stalls(c).turn, !!stalls(c).deal!.sold], [2, false]);
});

/** Sends a probe one way, or the other if the ark is at that edge of the map. */
const sendOne = (c: Campaign) => assert.ok(sendProbe(c, 0) ?? sendProbe(c, 3));

/** The ark has sent one of its own probes, and a turn later bought one. `next` is the turn on which another is ready. */
function probeBought() {
  const c = trading({ shop: { ...market.shop, stock: 9 } }),
    { every } = c.rules.probes,
    own = c.ark.probes;
  sendOne(c);
  const { next } = probesAboard(c);
  c.endTurn();
  assert.ok(buy(c, lotWith(c, 'probes')));
  return { c, own, next, every };
}
/** The turn has come on which the ark has another probe of its own. */
function probeReady() {
  const s = probeBought();
  while (s.c.state.turn < s.next) s.c.endTurn();
  return s;
}

test("bought probes come on top of the ark's own", () => {
  const { c, own, next } = probeBought();
  assert.deepEqual(probesAboard(c), { left: own, next, extra: 1 });
});

test('a bought probe is sent first, and the one that is under way is as far as it was', () => {
  const { c, own, next } = probeBought();
  sendOne(c);
  assert.deepEqual(probesAboard(c), { left: own - 1, next, extra: 0 });
});

test("a probe of the ark's own is ready in its time, on top of a bought one", () => {
  const { c, own, next, every } = probeReady();
  assert.deepEqual(probesAboard(c), { left: own + 1, next: next + every, extra: 1 });
});

test('no more probes are ready before the next one is due', () => {
  const { c, own } = probeReady();
  c.endTurn();
  assert.equal(probesAboard(c).left, own + 1);
});

test('a campaign with a bought probe is kept', () => {
  const { c } = probeReady();
  assert.ok(reload(c));
});

test("a kept campaign can't have more bought probes than probes", () => {
  const { c } = probeReady();
  assert.equal(reload(c, { probes: { left: 0, next: 1, extra: 1 } }), null);
});

/** A market whose deal brings a blueprint, crew and a mod at once. */
function bundle() {
  const c = trading({ deals: [{ takes: { metal: 5 }, gives: { blueprint: true, mods: 1, crew: 20 } }] }),
    deal = stalls(c).deal!;
  return { c, deal, blueprint: deal.gives.blueprint! };
}

test('something that brings more than one thing says so', () => {
  const { c, deal, blueprint } = bundle(),
    { name, detail } = lotText(c, deal),
    called = (id: string) => ships.find((s) => s.id === id)!.name;
  assert.equal(name, `${called(blueprint)}, 20 crew and a mod for the ark`);
  assert.equal(detail, 'its blueprint, one of a few, for you to pick');
});

test('something that brings more than one thing is for sale until the ark has it all', () => {
  const { c, deal, blueprint } = bundle();
  delete c.state.modOffers;
  learnBlueprint(c, blueprint);
  assert.deepEqual(buy(c, deal)!.blueprints, []);
  assert.deepEqual(
    [c.state.crew, modChoices(c).length, c.state.blueprints.filter((id) => id === blueprint).length],
    [520, 3, 1],
  );
});

test('what does nothing beside a market is pointed out', () => {
  const at = shipped.places.indexOf(kind),
    option = kind.options[0],
    problems: string[] = [];
  const places = shipped.places.map((p, i) =>
    i === at ? { ...p, options: [{ ...option, gives: { metal: 5 }, quest: true }, option] } : p,
  );
  loadConfig(tweakedReadJson(readJson, { 'config/campaign.json': { places } } as never), (all) =>
    problems.push(...all.map((p) => p.where)),
  );
  assert.deepEqual(
    problems,
    ['options[0].gives', 'options[0].quest', 'options[1].market'].map(
      (f) => `config/campaign.json: places[${at}].${f}`,
    ),
  );
});
