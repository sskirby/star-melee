// The smugglers' market (src/market.ts): its rules on a small map, and its list in the real game.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame, type BareGame } from './bare-game.ts';
import { Campaign, parseCampaign } from '../src/campaign.ts';
import { hexDistance } from '../src/hex.ts';
import { loadConfig } from '../src/config.ts';
import { buy, canBuy, marketOf, onTheTable, swapGoods, swapPlans, type Lot } from '../src/market.ts';
import { hasWorkLeft, lotText, marketNews } from '../src/campaign-words.ts';
import { tweakedReadJson } from '../src/tweaks.ts';
import { readJson } from './helpers.ts';
import type { CampaignMarket } from '../src/types.ts';

const { ships, campaign: shipped } = await loadConfig(readJson);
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

test('metal and crew are swapped as often as the player likes, for as much as there is', () => {
  const c = trading();
  Object.assign(c.state, { metal: 31, crew: 0 });
  assert.deepEqual(swapGoods(c, 0), { metal: 0, crew: 10, blueprints: [], lost: [] });
  assert.ok(swapGoods(c, 0));
  assert.deepEqual(has(c), [1, 20]);
  assert.equal(swapGoods(c, 0), null, 'too little metal');
  assert.ok(swapGoods(c, 1));
  assert.deepEqual(has(c), [11, 5]);
  assert.equal(swapGoods(c, 2), null, 'there is no such swap');
});

test('swapping to and fro gains nothing', () => {
  const [a, b] = market.swaps;
  assert.ok((a.gives.crew! / a.takes.metal!) * (b.gives.metal! / b.takes.crew!) < 1);
});

test('a blueprint goes for one on the table, once, and the ships that were built from it stay', () => {
  const c = trading(), [wanted, other] = onTheTable(c), fleet = structuredClone(c.state.fleet), [mine, ...rest] = c.state.blueprints;
  assert.equal(stalls(c).table.length, 2);
  c.state.scans = { [wanted]: 1 };
  assert.equal(swapPlans(c, wanted, other), null, 'only one that the ark has');
  assert.equal(swapPlans(c, 'nothing', mine), null, 'only what is on the table');
  assert.deepEqual(swapPlans(c, wanted, mine), { metal: 0, crew: 0, blueprints: [wanted], lost: [], swapped: mine });
  assert.deepEqual([c.state.blueprints, c.state.fleet, onTheTable(c), c.state.scans], [[...rest, wanted], fleet, [other], {}]);
  assert.ok(swapPlans(c, other, wanted));
  assert.deepEqual(onTheTable(c), [], 'one that is given away again is not on the table');
  c.state.blueprints = [...rest, wanted];
  assert.equal(c.canBuild(mine), false);
  assert.equal(swapPlans(c, wanted, rest[0]), null);
  assert.deepEqual(has(c), [500, 500]);
  assert.ok(parseCampaign(JSON.stringify(c.state), c.rules, ships));
});

test('the shop sells one each of its goods for the price, and does with each what it says', () => {
  const c = trading({ shop: { ...market.shop, stock: 9 } }), goods = stalls(c).shop, plans = goods.filter((l) => l.gives.blueprint).map((l) => l.gives.blueprint!);
  assert.equal(goods.length, market.shop.goods.length);
  assert.equal(new Set([...plans, ...stalls(c).table.map((t) => t.ship), ...c.state.blueprints]).size, plans.length + 2 + c.state.blueprints.length, 'every blueprint is another, and new');
  const ship = lotWith(c, 'blueprint'), part = lotWith(c, 'refit'), probe = lotWith(c, 'probes'), crew = lotWith(c, 'crew'), { left } = c.probes;
  assert.deepEqual(buy(c, ship), { metal: 0, crew: 0, blueprints: [ship.gives.blueprint], lost: [] });
  assert.ok(c.state.blueprints.includes(ship.gives.blueprint!));
  assert.equal(c.state.metal, 500 - 35);
  assert.equal(buy(c, ship), null, 'there was only one');
  assert.deepEqual(buy(c, part)!.fitted!.map((p) => p.name), [c.rules.refits.find((r) => r.id === part.gives.refit)!.name]);
  assert.ok(c.refits.some((r) => r.id === part.gives.refit));
  assert.ok(c.rules.refits.find((r) => r.id === part.gives.refit)!.rare);
  assert.equal(buy(c, probe)!.probes, 1);
  assert.equal(c.probes.left, left + 1);
  buy(c, crew);
  assert.deepEqual(has(c), [500 - 35 - 60 - 10 - 25, 520]);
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

test('bought probes come on top of the ark\'s own, and are sent first', () => {
  const c = trading({ shop: { ...market.shop, stock: 9 } }), { every } = c.rules.probes, own = c.ark.probes;
  assert.ok(c.sendProbe(0) ?? c.sendProbe(3));
  const { next } = c.probes;
  c.endTurn();
  buy(c, lotWith(c, 'probes'));
  assert.deepEqual(c.probes, { left: own, next, extra: 1 });
  assert.ok(c.sendProbe(0) ?? c.sendProbe(3));
  assert.deepEqual(c.probes, { left: own - 1, next, extra: 0 }, 'the one that is under way is as far as it was');
  c.state.probes = { left: own, next, extra: 1 };
  while (c.state.turn < next) c.endTurn();
  assert.deepEqual(c.probes, { left: own + 1, next: next + every, extra: 1 });
  c.endTurn();
  assert.equal(c.probes.left, own + 1);
  assert.ok(parseCampaign(JSON.stringify(c.state), c.rules, ships));
  assert.equal(parseCampaign(JSON.stringify({ ...c.state, probes: { left: 0, next: 1, extra: 1 } }), c.rules, ships), null);
});

test('something that brings more than one thing says so, and is for sale until the ark has it all', () => {
  const c = trading({ deals: [{ takes: { metal: 5 }, gives: { blueprint: true, refit: true, crew: 20 } }] }), deal = stalls(c).deal!, { blueprint, refit } = deal.gives;
  const { name, detail } = lotText(c, deal), called = (id: string) => ships.find((s) => s.id === id)!.name, part = c.rules.refits.find((r) => r.id === refit)!;
  assert.equal(name, `${called(blueprint!)}, ${part.name} and 20 crew`);
  assert.match(detail, /^its blueprint, a rare part: /);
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

async function atMarket(): Promise<{ p: BareGame; c: Campaign }> {
  const p = await openGame({ tweaks: { 'config/campaign.json': { map: { rare: 99 } } } });
  p.game.setMode('campaign');
  p.game.campaign.startNew(7);
  const c = p.game.campaign.run!, place = c.state.places.find((x) => x.kind === 'market')!, beside = c.freeHexes.find((h) => hexDistance(h, place) === 1)!;
  c.state.ark = beside;
  c.state.terrain = [];
  c.state.metal = 40;
  p.game.campaign.onMap((x) => x.move({ row: place.row, col: place.col }));
  return { p, c };
}

test('Space opens the market, and its list sells, swaps and says what came of it', async () => {
  const { p, c } = await atMarket();
  assert.equal(hasWorkLeft(c), false, 'ending the turn takes no long press for it');
  assert.equal(p.text('map-trade'), 'Trade (Space)');
  assert.doesNotMatch(p.text('hex-info'), /Trade$/, 'no fact with nothing beside it');
  p.press('Space');
  assert.match(p.text('map-panel'), /Always open, and it takes none of your turn\. You have 40 metal and 60 crew\..*Today's deal.*Swap.*Blueprints for one of yours, new in 5 turns.*For sale, new in 5 turns/);
  p.game.campaign.onMap((x) => swapGoods(x, 0));
  assert.deepEqual([c.state.metal, c.state.crew], [25, 70]);
  assert.equal(p.text('market-said'), 'You got 10 crew.');
  const [wanted] = onTheTable(c), [mine] = c.state.blueprints, name = (id: string) => p.game.shipById(id)!.name;
  assert.ok(!p.shows(`market-give-${mine}`));
  p.game.campaign.wantPlans(wanted);
  assert.equal(p.text(`market-give-${mine}`), name(mine));
  p.game.campaign.onMap((x) => swapPlans(x, wanted, mine));
  assert.equal(p.text('market-said'), `The blueprint of the ${name(mine)} is theirs now. You can now build the ${name(wanted)}.`);
  assert.equal(p.text(`market-plans-${wanted}`), 'Swapped', 'it stays in its place');
  c.state.metal = c.state.crew = 500;
  const { deal } = marketOf(c)!.stalls;
  p.game.campaign.onMap((x) => buy(x, deal!));
  assert.equal(p.text('market-deal'), 'Sold');
  p.game.campaign.showList(null);
  p.press('Enter');
  assert.equal(c.state.turn, 2);
});

test('a screen reader hears what each thing is, and what has gone', async () => {
  const { p, c } = await atMarket(), { deal, shop } = marketOf(c)!.stalls, ship = shop.find((l) => l.gives.blueprint)!, label = (id: string) => p.html(`id="market-${id}"`).match(/aria-label="([^"]*)"/)![1];
  p.press('Space');
  const name = p.game.shipById(ship.gives.blueprint!)!.name, i = shop.indexOf(ship);
  assert.match(marketNews(c), new RegExp(`${name}, its blueprint, for 35 metal`));
  assert.match(p.text('announcer'), /Always open, and it takes none of your turn.*Today's deal: .*Swaps: 10 crew for 15 metal and 10 metal for 15 crew\./);
  assert.equal(label(`buy-${i}`), `${name}, for 35 metal`);
  p.game.campaign.onMap((x) => buy(x, ship));
  assert.equal(label(`buy-${i}`), `${name}: Sold`);
  const [wanted] = onTheTable(c), other = p.game.shipById(wanted)!.name;
  p.game.campaign.wantPlans(wanted);
  assert.equal(label(`plans-${wanted}`), `Keep mine, and not the ${other}`);
  p.game.campaign.onMap((x) => swapGoods(x, 1));
  assert.equal(p.game.campaign.wanted, null, 'it closes with the next trade');
  c.learnFrom(wanted);
  p.game.render();
  assert.equal(label(`plans-${wanted}`), `${other}: You have it`);
  assert.ok(deal);
});

test('opening the market leaves what the map says, and without a deal nobody speaks of one', async () => {
  const { p, c } = await atMarket();
  p.game.campaign.news = { taken: [], raids: [{ place: 'Iron Shoal', turns: 2 }], caught: false };
  p.press('Space');
  p.game.campaign.showList(null);
  assert.match(p.text('map-news'), /Raiders are headed for Iron Shoal/);
  p.game.campaign.news = null;
  p.game.campaign.showList('market');
  assert.match(p.text('market-said'), /This is today's/);
  c.here!.market!.deal = null;
  p.game.render();
  assert.equal(p.text('market-said'), '');
});

test('the probe panel tells bought probes from the ark\'s own', async () => {
  const { p, c } = await atMarket();
  c.state.probes = { left: 3, next: 1, extra: 1 };
  p.game.campaign.aimProbe(true);
  assert.match(p.text('hex-info'), /2 of 2 left, and 1 more that you bought\./);
});

test('what a market has is not told before the ark has been there', async () => {
  const { p, c } = await atMarket(), place = c.here!;
  place.visited = false;
  c.state.ark = c.freeHexes.find((h) => h.row !== place.row)!;
  p.game.campaign.pointAt(place);
  assert.match(p.text('hex-info'), /under lamps of every color/);
  assert.doesNotMatch(p.text('map-panel'), /Smugglers|Trade/);
});
