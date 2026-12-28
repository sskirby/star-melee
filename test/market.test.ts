// The smugglers' market (src/market.ts): its rules on a small map, and its list in the real game.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame, type BareGame } from './bare-game.ts';
import { Campaign, campaignRules, parseCampaign } from '../src/campaign.ts';
import { hexDistance } from '../src/hex.ts';
import { loadConfig } from '../src/config.ts';
import { buy, canBuy, marketOf, onTheTable, swapGoods, swapPlans, type Lot } from '../src/market.ts';
import { hasWorkLeft, lotText, marketNews } from '../src/campaign-words.ts';
import { tweakedReadJson } from '../src/tweaks.ts';
import { readJson } from './helpers.ts';
import type { CampaignMarket } from '../src/types.ts';

const loaded = await loadConfig(readJson), { ships } = loaded, shipped = campaignRules(loaded);
const kind = shipped.places.find((p) => p.id === 'market')!, market = kind.options[0].market!;

/** The ark at a market, which is all there is on the map. */
function trading(over: Partial<CampaignMarket> = {}, seed = 1): Campaign {
  const rules = { ...structuredClone(shipped), terrain: [], places: [{ ...structuredClone(kind), rare: false, options: [{ name: 'Trade', market: { ...structuredClone(market), ...over } }] }] };
  const c = Campaign.start(rules, ships, seed), { row, col } = c.state.places[0], beside = c.freeHexes.find((h) => h.row === row && Math.abs(h.col - col) === 1)!;
  c.state.ark = beside;
  assert.ok(c.move({ row, col }));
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
  const c = trading(), [wanted, other] = onTheTable(c), fleet = structuredClone(c.state.fleet), [mine, ...rest] = c.state.blueprints;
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
  assert.deepEqual([swapPlans(c, wanted, other), c.state.blueprints, onTheTable(c)], [null, [mine, ...rest], [wanted, other]]);
});

test('only a blueprint that is on the table can be had', () => {
  const { c, wanted, other, mine, rest } = blueprintsOnTheTable();
  assert.deepEqual([swapPlans(c, 'nothing', mine), c.state.blueprints, onTheTable(c)], [null, [mine, ...rest], [wanted, other]]);
});

test('a blueprint of the ark\'s goes for one on the table', () => {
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

test('a ship can\'t be built from a blueprint that was given away', () => {
  const { c, mine } = swappedOne();
  assert.equal(c.canBuild(mine), false);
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
  assert.ok(parseCampaign(JSON.stringify(c.state), c.rules, ships));
});

/** A market with all its goods for sale, and one of each sort of them. */
function fullShop() {
  const c = trading({ shop: { ...market.shop, stock: 9 } });
  return { c, ship: lotWith(c, 'blueprint'), part: lotWith(c, 'refit'), probe: lotWith(c, 'probes'), crew: lotWith(c, 'crew') };
}
/** One of each has been bought. */
function boughtAll() {
  const s = fullShop();
  for (const lot of [s.ship, s.part, s.probe, s.crew]) assert.ok(buy(s.c, lot));
  return s;
}

test('the shop has one of each of its goods', () => {
  const { c } = fullShop();
  assert.equal(stalls(c).shop.length, market.shop.goods.length);
});

test('every blueprint that a market has is another, and new to the ark', () => {
  const { c } = fullShop(), plans = stalls(c).shop.filter((l) => l.gives.blueprint).map((l) => l.gives.blueprint!);
  assert.equal(new Set([...plans, ...stalls(c).table.map((t) => t.ship), ...c.state.blueprints]).size, plans.length + 2 + c.state.blueprints.length);
});

test('a blueprint that is bought is the ark\'s, for its price', () => {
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

test('a rare part that is bought is fitted to the ark', () => {
  const { c, part } = fullShop(), bought = c.rules.refits.find((r) => r.id === part.gives.refit)!;
  assert.deepEqual(buy(c, part)!.fitted!.map((p) => p.name), [bought.name]);
  assert.ok(c.refits.some((r) => r.id === part.gives.refit));
  assert.ok(bought.rare);
});

test('a probe that is bought is the ark\'s', () => {
  const { c, probe } = fullShop(), { left } = c.probes;
  assert.equal(buy(c, probe)!.probes, 1);
  assert.equal(c.probes.left, left + 1);
});

test('each thing in the shop is paid for, and bought crew come aboard', () => {
  const { c } = boughtAll();
  assert.deepEqual(has(c), [500 - 35 - 60 - 10 - 25, 520]);
});

test('a campaign that has been shopping is kept', () => {
  const { c } = boughtAll();
  assert.ok(parseCampaign(JSON.stringify(c.state), c.rules, ships));
});

test('nothing is sold that the ark can not pay for, has found elsewhere, or that is not this market\'s', () => {
  const c = trading({ shop: { ...market.shop, stock: 9 } }), ship = lotWith(c, 'blueprint'), part = lotWith(c, 'refit');
  c.state.metal = 34;
  assert.equal(buy(c, ship), null);
  c.state.metal = 500;
  assert.equal(buy(c, structuredClone(ship)), null);
  c.learnFrom(ship.gives.blueprint!);
  c.fitPart(part.gives.refit!);
  assert.deepEqual([canBuy(c, ship), canBuy(c, part), c.state.metal], [false, false, 500]);
});

test('new goods come after some turns, and until then what is sold is gone', () => {
  const c = trading(), first = structuredClone(stalls(c)), { every } = market.shop;
  buy(c, stalls(c).shop[0]);
  for (let i = 1; i < every; i++) {
    c.endTurn();
    assert.deepEqual([stalls(c).table, stalls(c).shop.map((l) => !!l.sold)], [first.table, first.shop.map((_, k) => !k)]);
  }
  c.endTurn();
  assert.ok(stalls(c).shop.every((l) => !l.sold));
  assert.notDeepEqual(stalls(c).table, first.table);
  assert.equal(stalls(c).next, first.next + every);
});

test('there is one deal a turn, another each time, and it can be taken once', () => {
  const c = trading({ deals: market.deals.filter((l) => l.gives.blueprint || l.gives.metal || l.gives.crew) }), seen = new Set<string>();
  for (let i = 0; i < 12; i++) {
    const { deal } = stalls(c);
    seen.add(JSON.stringify(deal!.takes));
    assert.ok(buy(c, deal!));
    assert.equal(buy(c, deal!), null);
    Object.assign(c.state, { metal: 500, crew: 500, alarm: 0 });
    c.endTurn();
  }
  assert.ok(seen.size > 3, `${seen.size} different ones`);
  assert.deepEqual(stalls(trading({}, 5)), stalls(trading({}, 5)), 'loading the page again gives no other');
});

test('with every blueprint and part there is, the market has other things left', () => {
  const c = trading();
  c.state.blueprints = ships.map((s) => s.id);
  c.state.refits = c.rules.refits.map((r) => r.id);
  for (let i = 0; i < 6; i++) { c.state.alarm = 0; c.endTurn(); }
  assert.deepEqual(stalls(c).table, []);
  for (const lot of [...stalls(c).shop, stalls(c).deal!]) assert.ok(!lot.gives.blueprint && !lot.gives.refit);
});

test('trading takes none of the ark\'s time and leaves the market open, but not in a battle', () => {
  const c = trading(), left = c.movesLeft;
  swapGoods(c, 0);
  buy(c, stalls(c).deal!);
  assert.deepEqual([c.movesLeft, c.state.acted, c.state.places.length, c.state.alarm], [left, false, 1, 0]);
  assert.equal(c.act(0), null, 'nothing else to do there');
  c.state.acted = true;
  assert.ok(marketOf(c), 'also after the work of the turn');
  c.state.battle = 'flagship';
  assert.equal(marketOf(c), null);
  assert.equal(swapGoods(c, 0), null);
});

test('a kept campaign with nonsense in its market is not gone on with', () => {
  const c = trading(), broken = (over: object) => parseCampaign(JSON.stringify({ ...c.state, places: [{ ...c.state.places[0], market: { ...stalls(c), ...over } }] }), c.rules, ships);
  assert.ok(broken({}));
  for (const over of [{ table: ['nobody'] }, { next: -1 }, { shop: [{ takes: { metal: -5 }, gives: {} }] }, { deal: { takes: {}, gives: { refit: 'nothing' } } }, { shop: null }]) assert.equal(broken(over), null, JSON.stringify(over));
});

test('the deal is never for a ship or a part that is for sale anyway', () => {
  const few = ships.slice(0, 7).map((s) => s.id);
  for (let seed = 0; seed < 60; seed++) {
    const c = trading({ deals: market.deals.filter((l) => l.gives.blueprint || l.gives.refit), shop: { ...market.shop, stock: 9 } }, seed);
    // (Hardly any are left to draw from.)
    c.state.blueprints = ships.map((s) => s.id).filter((id) => !few.includes(id));
    delete c.here!.market;
    c.fitPart('school');
    const { deal, shop, table } = stalls(c), has = [...table.map((t) => t.ship), ...shop.flatMap((l) => [l.gives.blueprint, l.gives.refit])];
    assert.ok(deal && !has.includes(deal.gives.blueprint ?? deal.gives.refit), `seed ${seed}`);
  }
});

test('which part a deal is for goes with nothing else that is drawn', () => {
  const count: Record<string, number> = {};
  for (let seed = 0; seed < 200; seed++) {
    const { refit } = stalls(trading({ shop: { ...market.shop, stock: 0 } }, seed * 7_654_321)).deal!.gives;
    if (refit) count[refit] = (count[refit] ?? 0) + 1;
  }
  const all = Object.values(count).reduce((a, b) => a + b);
  assert.equal(Object.keys(count).length, shipped.refits.filter((r) => r.rare).length);
  for (const [id, n] of Object.entries(count)) assert.ok(n < all / 2, `${id}: ${n} of ${all}`);
});

test('a part that the ark has the plans of is not for sale: it costs less to build', () => {
  const c = trading();
  c.state.plans = c.rules.refits.filter((r) => r.rare).map((r) => r.id);
  for (let i = 0; i < 12; i++) {
    c.state.alarm = 0;
    c.endTurn();
    if (c.state.turn >= 6) for (const lot of [...stalls(c).shop, stalls(c).deal!]) assert.ok(!lot.gives.refit);
  }
});

test('a deal that is taken stays taken when the ark gets a new part', () => {
  const c = trading();
  buy(c, stalls(c).deal!);
  c.fitPart('smelter');
  assert.ok(stalls(c).deal!.sold);
});

test('an ark that is caught at the market finds the next turn\'s deal there after the battle', () => {
  const c = trading(), { ark } = c.state;
  c.endTurn = c.endTurn.bind(c);
  buy(c, stalls(c).deal!);
  Object.assign(c, { dominionMoves: () => { c.state.battle = { caughtBy: ark }; return { taken: [], raids: [], caught: true }; } });
  c.endTurn();
  c.state.battle = null;
  assert.deepEqual([stalls(c).turn, !!stalls(c).deal!.sold], [2, false]);
});

/** The ark has sent one of its own probes, and a turn later bought one. `next` is the turn on which another is ready. */
function probeBought() {
  const c = trading({ shop: { ...market.shop, stock: 9 } }), { every } = c.rules.probes, own = c.ark.probes;
  assert.ok(c.sendProbe(0) ?? c.sendProbe(3));
  const { next } = c.probes;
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

test('bought probes come on top of the ark\'s own', () => {
  const { c, own, next } = probeBought();
  assert.deepEqual(c.probes, { left: own, next, extra: 1 });
});

test('a bought probe is sent first, and the one that is under way is as far as it was', () => {
  const { c, own, next } = probeBought();
  assert.ok(c.sendProbe(0) ?? c.sendProbe(3));
  assert.deepEqual(c.probes, { left: own - 1, next, extra: 0 });
});

test('a probe of the ark\'s own is ready in its time, on top of a bought one', () => {
  const { c, own, next, every } = probeReady();
  assert.deepEqual(c.probes, { left: own + 1, next: next + every, extra: 1 });
});

test('no more probes are ready before the next one is due', () => {
  const { c, own } = probeReady();
  c.endTurn();
  assert.equal(c.probes.left, own + 1);
});

test('a campaign with a bought probe is kept', () => {
  const { c } = probeReady();
  assert.ok(parseCampaign(JSON.stringify(c.state), c.rules, ships));
});

test('a kept campaign can\'t have more bought probes than probes', () => {
  const { c } = probeReady();
  assert.equal(parseCampaign(JSON.stringify({ ...c.state, probes: { left: 0, next: 1, extra: 1 } }), c.rules, ships), null);
});

test('something that brings more than one thing says so, and is for sale until the ark has it all', () => {
  const c = trading({ deals: [{ takes: { metal: 5 }, gives: { blueprint: true, refit: true, crew: 20 } }] }), deal = stalls(c).deal!, { blueprint, refit } = deal.gives;
  const { name, detail } = lotText(c, deal), called = (id: string) => ships.find((s) => s.id === id)!.name, part = c.rules.refits.find((r) => r.id === refit)!;
  assert.equal(name, `${called(blueprint!)}, ${part.name} and 20 crew`);
  assert.ok(detail.startsWith('its blueprint, a rare part: '), detail);
  c.learnFrom(blueprint!);
  assert.deepEqual(buy(c, deal)!.blueprints, []);
  assert.deepEqual([c.state.crew, c.lacksPart(refit!), c.state.blueprints.filter((id) => id === blueprint).length], [520, false, 1]);
});

test('with a market that sells them, rare parts are still out there to be found', () => {
  assert.ok(trading().hasRareParts);
  assert.ok(!trading({ deals: [], shop: { ...market.shop, goods: [] } }).hasRareParts || shipped.quests.list.some((q) => q.gives?.refits || q.gives?.plans));
});

test('what does nothing beside a market is pointed out', async () => {
  const at = shipped.places.indexOf(kind), option = kind.options[0], problems: string[] = [];
  const places = shipped.places.map((p, i) => (i === at ? { ...p, options: [{ ...option, gives: { metal: 5 }, quest: true }, option] } : p));
  await loadConfig(tweakedReadJson(readJson, { 'config/campaign.json': { places } } as never), (all) => problems.push(...all.map((p) => p.where)));
  assert.deepEqual(problems, ['options[0].gives', 'options[0].quest', 'options[1].market'].map((f) => `config/campaign.json: places[${at}].${f}`));
});

// ---------------------------------------------------------------- on the map

/** A new campaign as it is kept, once it has been dealt out: each test that follows goes on with it, which is quicker. */
let dealt: string | undefined;
async function atMarket(): Promise<{ p: BareGame; c: Campaign }> {
  const p = await openGame({ saved: dealt ? { 'kirbyMelee.campaign': dealt } : {} });
  p.game.config.campaign.map.rare = 99; // (as a tweak would, without the config being read all over again for each test)
  p.game.setMode('campaign');
  if (dealt) p.game.startMatch();
  else p.game.campaign.startNew(7);
  dealt ??= localStorage.getItem('kirbyMelee.campaign')!;
  const c = p.game.campaign.run!, place = c.state.places.find((x) => x.kind === 'market')!, beside = c.freeHexes.find((h) => hexDistance(h, place) === 1)!;
  c.state.ark = beside;
  c.state.terrain = [];
  c.state.metal = 40;
  p.game.campaign.onMap((x) => x.move({ row: place.row, col: place.col }));
  return { p, c };
}

/** At a market, with its list opened. */
async function marketOpen() {
  const { p, c } = await atMarket();
  p.press('Space');
  return { p, c };
}
/** The player has asked for the first blueprint on the table, `wanted`. `mine` is one that the ark could give for it. */
async function wanting() {
  const { p, c } = await marketOpen(), [wanted] = onTheTable(c), [mine] = c.state.blueprints;
  const name = (id: string) => p.game.shipById(id)!.name;
  p.game.campaign.wantPlans(wanted);
  return { p, c, wanted, mine, name };
}
/** And has given `mine` for it. */
async function blueprintSwapped() {
  const s = await wanting();
  s.p.game.campaign.onMap((x) => swapPlans(x, s.wanted, s.mine));
  return s;
}

test('a market takes no long press to end the turn, once the ark has moved', async () => {
  const { c } = await atMarket();
  c.state.moved = c.ark.moves;
  assert.equal(hasWorkLeft(c), false);
});

test('at a market the map offers to trade, with the key for it', async () => {
  const { p } = await atMarket();
  assert.equal(p.text('map-trade'), 'Trade (Space)');
});

test('the facts of a market say nothing of trading with nothing beside it', async () => {
  const { p } = await atMarket();
  assert.ok(!p.text('hex-info').endsWith('Trade'), p.text('hex-info'));
});

test('Space opens the market, with what the ark has, the deal, the swaps and the goods', async () => {
  const { p } = await marketOpen();
  p.assertSays('map-panel', 'Always open, and it takes none of your turn. You have 40 metal and 60 crew.', "Today's deal", 'Swap', 'Blueprints for one of yours, new in 5 turns', 'For sale, new in 5 turns');
});

test('a swap on the market\'s list is made, and the market says what you got', async () => {
  const { p, c } = await marketOpen();
  p.game.campaign.onMap((x) => swapGoods(x, 0));
  assert.deepEqual([c.state.metal, c.state.crew], [25, 70]);
  assert.equal(p.text('market-said'), 'You got 10 crew.');
});

test('a blueprint of yours is offered for one of theirs only once you ask for theirs', async () => {
  const { p, c } = await marketOpen(), [wanted] = onTheTable(c), [mine] = c.state.blueprints;
  assert.ok(!p.shows(`market-give-${mine}`));
  p.game.campaign.wantPlans(wanted);
  assert.equal(p.text(`market-give-${mine}`), p.game.shipById(mine)!.name);
});

test('after a swap of blueprints the market says which went, and which can be built now', async () => {
  const { p, wanted, mine, name } = await blueprintSwapped();
  assert.equal(p.text('market-said'), `The blueprint of the ${name(mine)} is theirs now. You can now build the ${name(wanted)}.`);
});

test('a blueprint that was swapped stays in its place on the list, marked as swapped', async () => {
  const { p, wanted } = await blueprintSwapped();
  assert.equal(p.text(`market-plans-${wanted}`), 'Swapped');
});

test('a deal that was taken shows as sold', async () => {
  const { p, c } = await marketOpen();
  c.state.metal = c.state.crew = 500;
  const { deal } = marketOf(c)!.stalls;
  p.game.campaign.onMap((x) => buy(x, deal!));
  assert.equal(p.text('market-deal'), 'Sold');
});

test('once the market\'s list is closed, Enter ends the turn', async () => {
  const { p, c } = await marketOpen();
  p.game.campaign.showList(null);
  c.state.moved = c.ark.moves;
  p.press('Enter');
  assert.equal(c.state.turn, 2);
});

/** At the open market. `label` is what a screen reader hears for a thing on its list. */
async function reading() {
  const { p, c } = await marketOpen(), { deal, shop } = marketOf(c)!.stalls, ship = shop.find((l) => l.gives.blueprint)!;
  const label = (id: string) => p.html(`id="market-${id}"`).match(/aria-label="([^"]*)"/)![1];
  return { p, c, deal, ship, label, name: p.game.shipById(ship.gives.blueprint!)!.name, i: shop.indexOf(ship) };
}
/** The player has asked for a blueprint on the table. `other` is the name of its ship. */
async function readingWanted() {
  const s = await reading(), [wanted] = onTheTable(s.c);
  s.p.game.campaign.wantPlans(wanted);
  return { ...s, wanted, other: s.p.game.shipById(wanted)!.name };
}

test('the market\'s news names a ship for sale, with its price', async () => {
  const { c, name } = await reading(), news = marketNews(c);
  assert.ok(news.includes(`${name}, its blueprint, for 35 metal`), news);
});

test('a screen reader hears that the market is open, today\'s deal and the swaps', async () => {
  const { p, deal } = await reading();
  p.assertSays('announcer', 'Always open, and it takes none of your turn', "Today's deal: ", 'Swaps: 10 crew for 15 metal and 10 metal for 15 crew.');
  assert.ok(deal);
});

test('a ship for sale is read out with its price', async () => {
  const { label, i, name } = await reading();
  assert.equal(label(`buy-${i}`), `${name}, for 35 metal`);
});

test('a ship that was bought is read out as sold', async () => {
  const { p, ship, label, i, name } = await reading();
  p.game.campaign.onMap((x) => buy(x, ship));
  assert.equal(label(`buy-${i}`), `${name}: Sold`);
});

test('a blueprint that was asked for is read out as the one to turn down', async () => {
  const { label, wanted, other } = await readingWanted();
  assert.equal(label(`plans-${wanted}`), `Keep mine, and not the ${other}`);
});

test('the next trade closes the question of which blueprint to give', async () => {
  const { p, wanted } = await readingWanted();
  assert.equal(p.game.campaign.wanted, wanted);
  p.game.campaign.onMap((x) => swapGoods(x, 1));
  assert.equal(p.game.campaign.wanted, null);
});

test('a blueprint that the ark has got since is read out as one you have', async () => {
  const { p, c, label, wanted, other } = await readingWanted();
  p.game.campaign.onMap((x) => swapGoods(x, 1));
  c.learnFrom(wanted);
  p.game.render();
  assert.equal(label(`plans-${wanted}`), `${other}: You have it`);
});

test('opening the market leaves what the map says, and without a deal nobody speaks of one', async () => {
  const { p, c } = await atMarket();
  p.game.campaign.news = { taken: [], raids: [{ place: 'Iron Shoal', turns: 2 }], caught: false };
  p.press('Space');
  p.game.campaign.showList(null);
  p.assertSays('map-news', 'Raiders are headed for Iron Shoal');
  p.game.campaign.news = null;
  p.game.campaign.showList('market');
  p.assertSays('market-said', "This is today's");
  c.here!.market!.deal = null;
  p.game.render();
  assert.equal(p.text('market-said'), '');
});

test('the probe panel tells bought probes from the ark\'s own', async () => {
  const { p, c } = await atMarket();
  c.state.probes = { left: 3, next: 1, extra: 1 };
  p.game.campaign.aimProbe(true);
  p.assertSays('hex-info', '2 of 2 left, and 1 more that you bought.');
});

test('what a market has is not told before the ark has been there', async () => {
  const { p, c } = await atMarket(), place = c.here!;
  place.visited = false;
  c.state.ark = c.freeHexes.find((h) => h.row !== place.row)!;
  p.game.campaign.pointAt(place);
  p.assertSays('hex-info', 'under lamps of every color');
  assert.doesNotMatch(p.text('map-panel'), /Smugglers|Trade/);
});
