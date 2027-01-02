// A market of the campaign, on the screen: trading there.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dealtGame, labelOf } from '../support/campaign-game.ts';
import { arkAt } from '../../unit/src/campaign/ark.set-up.ts';
import type { BareGame } from '../support/bare-game.ts';
import { Campaign } from '../../src/campaign/campaign.ts';
import { hexDistance } from '../../src/maths/hex.ts';
import { buy, marketOf, onTheTable, swapGoods, swapPlans } from '../../src/campaign/market.ts';
import { marketNews } from '../../src/campaign/campaign-words.ts';
import { placeOf } from '../../unit/src/campaign/state.set-up.ts';
import { moveArk } from '../../src/campaign/ark-moves.ts';
import { learnBlueprint } from '../../src/campaign/blueprints.ts';
import { hasWorkLeft } from '../../src/campaign/map-actions.ts';

// ---------------------------------------------------------------- on the map

/** The ark has just come to a market, with 40 metal. */
async function atMarket(): Promise<{ p: BareGame; c: Campaign }> {
  const p = await dealtGame(undefined, 99), // (with every rare place, so that there is a market)
    c = p.game.campaign.run!,
    place = placeOf(c, 'market');
  arkAt(c, c.freeHexes.find((h) => hexDistance(h, place) === 1)!);
  c.state.terrain = [];
  c.state.metal = 40;
  p.game.campaign.onMap((x) => moveArk(x, { row: place.row, col: place.col }));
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
  const { p, c } = await marketOpen(),
    [wanted] = onTheTable(c),
    [mine] = c.state.blueprints;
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
  p.assertSays(
    'map-panel',
    'Always open, and it takes none of your turn. You have 40 metal and 60 crew.',
    "Today's deal",
    'Swap',
    'Blueprints for one of yours, new in 5 turns',
    'For sale, new in 5 turns',
  );
});

test("a swap on the market's list is made, and the market says what you got", async () => {
  const { p, c } = await marketOpen();
  p.game.campaign.onMap((x) => swapGoods(x, 0));
  assert.deepEqual([c.state.metal, c.state.crew], [25, 70]);
  assert.equal(p.text('market-said'), 'You got 10 crew.');
});

test('a blueprint of yours is offered for one of theirs only once you ask for theirs', async () => {
  const { p, c } = await marketOpen(),
    [wanted] = onTheTable(c),
    [mine] = c.state.blueprints;
  assert.ok(!p.shows(`market-give-${mine}`));
  p.game.campaign.wantPlans(wanted);
  assert.equal(p.text(`market-give-${mine}`), p.game.shipById(mine)!.name);
});

test('after a swap of blueprints the market says which went, and which can be built now', async () => {
  const { p, wanted, mine, name } = await blueprintSwapped();
  assert.equal(
    p.text('market-said'),
    `The blueprint of the ${name(mine)} is theirs now. You can now build the ${name(wanted)}.`,
  );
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

test("once the market's list is closed, Enter ends the turn", async () => {
  const { p, c } = await marketOpen();
  p.game.campaign.showList(null);
  c.state.moved = c.ark.moves;
  p.press('Enter');
  assert.equal(c.state.turn, 2);
});

/** At the open market. `label` is what a screen reader hears for a thing on its list. */
async function reading() {
  const { p, c } = await marketOpen(),
    { deal, shop } = marketOf(c)!.stalls,
    ship = shop.find((l) => l.gives.blueprint)!;
  const label = (id: string) => labelOf(p, `market-${id}`);
  return { p, c, deal, ship, label, name: p.game.shipById(ship.gives.blueprint!)!.name, i: shop.indexOf(ship) };
}
/** The player has asked for a blueprint on the table. `other` is the name of its ship. */
async function readingWanted() {
  const s = await reading(),
    [wanted] = onTheTable(s.c);
  s.p.game.campaign.wantPlans(wanted);
  return { ...s, wanted, other: s.p.game.shipById(wanted)!.name };
}

test("the market's news names a ship for sale, with its price", async () => {
  const { c, name } = await reading(),
    news = marketNews(c);
  assert.ok(news.includes(`${name}, its blueprint, for 35 metal`), news);
});

test("a screen reader hears that the market is open, today's deal and the swaps", async () => {
  const { p, deal } = await reading();
  p.assertSays(
    'announcer',
    'Always open, and it takes none of your turn',
    "Today's deal: ",
    'Swaps: 10 crew for 15 metal and 10 metal for 15 crew.',
  );
  assert.ok(deal);
});

test('a ship for sale is read out with its price', async () => {
  const { label, i, name } = await reading();
  assert.equal(label(`buy-${i}`), `${name}, for 35 metal`);
});

test('a ship for sale is shown with its picture', async () => {
  const { p, ship, i } = await reading(),
    id = ship.gives.blueprint!;
  p.game.portraits.ship = (s) => ({ url: `${s.id}.png` }) as never; // (none is drawn here)
  p.game.render();
  const card = p.all(`data-tip-ship="${id}"`).find((c) => c.includes(`id="market-buy-${i}"`))!;
  assert.ok(card.includes(`src="${id}.png"`), card);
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
  learnBlueprint(c, wanted);
  p.game.render();
  assert.equal(label(`plans-${wanted}`), `${other}: You have it`);
});

/** At a market whose list was opened and closed, with news of raiders on the map. */
async function openedOverNews() {
  const { p, c } = await atMarket();
  p.game.campaign.news = { taken: [], raids: [{ place: 'Iron Shoal', turns: 2 }], caught: false };
  p.press('Space');
  p.game.campaign.showList(null);
  return { p, c };
}
/** And opened again once there is no news. */
async function openedAgain() {
  const s = await openedOverNews();
  s.p.game.campaign.news = null;
  s.p.game.campaign.showList('market');
  return s;
}

test('opening the market leaves what the map says', async () => {
  const { p } = await openedOverNews();
  p.assertSays('map-news', 'Raiders are headed for Iron Shoal');
});

test("with no news, the market speaks of today's deal", async () => {
  const { p } = await openedAgain();
  p.assertSays('market-said', "This is today's");
});

test('without a deal nobody speaks of one', async () => {
  const { p, c } = await openedAgain();
  c.here!.market!.deal = null;
  p.game.render();
  assert.equal(p.text('market-said'), '');
});

test("the probe panel tells bought probes from the ark's own", async () => {
  const { p, c } = await atMarket();
  c.state.probes = { left: 3, next: 1, extra: 1 };
  p.game.campaign.aimProbe(true);
  p.assertSays('hex-info', '2 of 2 left, and 1 more that you bought.');
});

test('what a market has is not told before the ark has been there', async () => {
  const { p, c } = await atMarket(),
    place = c.here!;
  place.visited = false;
  arkAt(c, c.freeHexes.find((h) => h.row !== place.row)!);
  p.game.campaign.pointAt(place);
  p.assertSays('hex-info', 'under lamps of every color');
  assert.doesNotMatch(p.text('map-panel'), /Smugglers|Trade/);
});
