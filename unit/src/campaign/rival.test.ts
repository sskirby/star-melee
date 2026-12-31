// The rival captain on the campaign's map (src/campaign/rival.ts): the rules on a small map, and the panel in the real game.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setOut } from '../../../integration/support/campaign-game.ts';
import { openGame, type BareGame } from '../../../integration/support/bare-game.ts';
import { Campaign, type Outcome, parseCampaign } from '../../../src/campaign/campaign.ts';
import { campaignRules } from '../../../src/config/campaign-rules.ts';
import { foeName } from '../../../src/campaign/campaign-battle.ts';
import { actionsAt, factOf, hasWorkLeft, hexInfo, outcomeText } from '../../../src/campaign/campaign-words.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { hexDistance } from '../../../src/maths/hex.ts';
import { captainOf, placesToTell, shipTrade, tradeShip } from '../../../src/campaign/rival.ts';
import { tweakedReadJson } from '../../../src/config/tweaks.ts';
import { readJson } from '../../support/helpers.ts';
import { equip } from './equipped.ts';
import type { CampaignPlace } from '../../../src/config/types.ts';

const loaded = loadConfig(readJson), { ships, gauntlet: { upgrades } } = loaded, shipped = campaignRules(loaded);
const TALK = 0, TRADE = 1, DUEL = 2;
const shipById = (id: string) => ships.find((s) => s.id === id);

/** The ark beside a rival captain, with a few mines on the map. */
function beside(seed = 1): Campaign {
  const rules = { ...structuredClone(shipped), terrain: [], places: shipped.places.filter((p) => ['mine', 'rival'].includes(p.id)).map((p) => ({ ...structuredClone(p), rare: false, count: p.id === 'rival' ? 1 : 8 })) };
  const c = Campaign.start(rules, ships, seed, upgrades), { row, col } = rival(c);
  c.state.ark = c.state.from = c.freeHexes.find((h) => h.row === row && Math.abs(h.col - col) === 1)!;
  c.uncover(rival(c));
  return c;
}
const rival = (c: Campaign) => c.state.places.find((p) => p.kind === 'rival')!;
/** The same with the ark there. */
function met(seed = 1): Campaign {
  const c = beside(seed), { row, col } = rival(c);
  assert.ok(c.move({ row, col }));
  return c;
}
/** What the panel lists of the place under the ark, by its name in the list. */
const factsHere = (c: Campaign): Record<string, string> => Object.fromEntries(hexInfo(c, c.state.ark, shipById).facts);
const actionIds = (c: Campaign) => actionsAt(c, c.state.ark).map((a) => a.id);
const uncoverAll = (c: Campaign) => { for (const p of c.state.places) c.uncover(p); };
const text = (c: Campaign, came: Parameters<typeof outcomeText>[0]) => outcomeText(came, shipById, c.rules.quests.list);

// ---------------------------------------------------------------- who they are

test('a captain is an ace with a perk, in the ship that guards the place', () => {
  const c = met(), captain = captainOf(c, rival(c))!;
  assert.equal(captain.name, rival(c).name);
  assert.equal(captain.id, rival(c).guards[DUEL][0]);
  assert.ok(c.winsForAce);
  assert.equal(captain.wins, c.winsForAce);
  assert.equal(c.perksOf(captain).length, 1);
});

test('a captain is the same however often one looks, and after the campaign is loaded again', () => {
  const c = met(), captain = captainOf(c, rival(c));
  assert.deepEqual(captainOf(c, rival(c)), captain);
  const loaded = parseCampaign(JSON.stringify(c.state), c.rules, ships, upgrades)!;
  assert.deepEqual(captainOf(loaded, rival(c)), captain);
});

test('captains have different perks in different galaxies', () => {
  const perks = Array.from({ length: 30 }, (_, seed) => { const c = beside(seed); return captainOf(c, rival(c))!.perk; });
  assert.ok(new Set(perks).size > 2);
});

test('captains have different perks in different places of one galaxy', () => {
  const c = met(), at = rival(c), perks = c.freeHexes.map(({ row, col }) => captainOf(c, { ...at, row, col })!.perk);
  assert.ok(new Set(perks).size > 1);
});

test('from afar one sees the captain\'s ship and that it is short of crew', () => {
  const c = beside(), at = rival(c), { ships: there, facts, text: says } = hexInfo(c, at, shipById);
  assert.deepEqual(there.map((s) => s.id), [at.guards[DUEL][0]]);
  assert.deepEqual(facts, [['Its crew', 'fewer than usual']], 'and not that anything can be done there');
  assert.ok(says.includes('isn\'t the Dominion\'s'));
  assert.equal(factOf(c, at), null, 'no danger is written over it');
});

test('from beside the captain the crew is told with the duel, not by itself', () => {
  assert.ok(!('Its crew' in factsHere(met())));
});

// ---------------------------------------------------------------- talking

/** Talk with the captain. */
function talk(c: Campaign): Outcome {
  const came = c.act(TALK);
  assert.ok(came && came !== 'battle');
  return came;
}

test('a captain tells of the three nearest places that the player has not seen', () => {
  const c = met(), three = placesToTell(c, 3), far = hexDistance(three[2], c.state.ark);
  assert.equal(three.length, 3);
  const others = c.state.places.filter((p) => !c.isSeen(p) && !three.includes(p));
  assert.ok(others.every((p) => hexDistance(p, c.state.ark) >= far));
});

test('talking uncovers those places and no others', () => {
  const c = met(), three = placesToTell(c, 3), others = c.state.places.filter((p) => !c.isSeen(p) && !three.includes(p));
  talk(c);
  assert.ok(three.every((p) => c.isSeen(p) && c.isNoticed(p)));
  assert.ok(others.every((p) => !c.isSeen(p)));
});

test('after talking the captain is gone, and the ark has done its work of the turn', () => {
  const c = met(), { name } = rival(c);
  assert.equal(text(c, talk(c)), `${name} marked 3 places on your map, and flew on.`);
  assert.equal(rival(c), undefined);
  assert.equal(c.state.acted, true);
  assert.equal(c.state.fleet.length, 3);
});

test('one place that is left to tell of is one place', () => {
  const c = met(), [, ...rest] = placesToTell(c, 99);
  for (const p of rest) c.uncover(p);
  assert.ok(text(c, talk(c)).includes('marked a place on your map'));
});

test('the captain does not tell of those who move about', () => {
  const c = met(), [near] = placesToTell(c, 1);
  c.kindOf(near).moves = 1; // (every mine then does)
  assert.deepEqual(placesToTell(c, 3), []);
});

test('with nothing left to tell there is no talking', () => {
  const c = met();
  uncoverAll(c);
  assert.deepEqual(actionIds(c), ['trade-ships', 'option-2']);
  assert.ok(factsHere(c).Talk.includes('nothing that you don\'t'));
});

// ---------------------------------------------------------------- trading ships

test('any ship of the fleet goes for theirs, which takes its place with a full crew', () => {
  const c = met(), captain = captainOf(c, rival(c))!, { name } = rival(c), [first, second, third] = c.state.fleet;
  assert.ok(tradeShip(c, second));
  assert.deepEqual(c.state.fleet, [first, captain, third]);
  assert.equal(captain.crew, c.builtAs(captain).crew);
  assert.equal(c.builtAs(captain).name, name);
});

test('a trade is told of with both ships', () => {
  const c = met(), captain = captainOf(c, rival(c))!, { name } = rival(c), [, ours] = c.state.fleet;
  const came = tradeShip(c, ours)!;
  assert.equal(text(c, came), `${name} flies for you now, and the ${shipById(ours.id)!.name} is theirs. The ${shipById(captain.id)!.name} is yours.`);
});

test('the player has to say which ship goes', () => {
  assert.equal(met().act(TRADE), null);
});

test('a captain trades once, which is the ark\'s work of the turn', () => {
  const c = met(), [first, second] = c.state.fleet;
  tradeShip(c, second);
  assert.equal(rival(c), undefined);
  assert.equal(shipTrade(c), null);
  assert.equal(tradeShip(c, first), null);
  assert.equal(c.state.acted, true);
});

test('with a hive mind, nobody is lost when the ace whose bunks the fleet had is traded away', () => {
  const c = equip(met(2), { hive: 1 }), [ace, other] = c.state.fleet;
  Object.assign(ace, { name: 'Ann', perk: 'bunks', wins: 50 });
  for (const s of c.state.fleet) s.crew = c.builtAs(s).crew;
  const { crew } = other, before = c.state.crew;
  assert.notEqual(captainOf(c, rival(c))!.perk, 'bunks');
  tradeShip(c, ace);
  assert.ok(other.crew < crew);
  assert.equal(other.crew, c.builtAs(other).crew);
  assert.ok(c.state.crew >= before + crew - other.crew);
});

test('a trade brings the ship, not how to build it', () => {
  const c = met(), captain = captainOf(c, rival(c))!;
  tradeShip(c, c.state.fleet[1]);
  assert.ok(!c.state.blueprints.includes(captain.id));
});

test('a campaign with a captain in the fleet can be loaded again', () => {
  const c = met();
  tradeShip(c, c.state.fleet[1]);
  assert.ok(parseCampaign(JSON.stringify(c.state), c.rules, ships, upgrades));
});

test('without a ship there is neither a trade nor a duel', () => {
  const c = met();
  c.state.fleet = [];
  assert.equal(shipTrade(c), null);
  assert.deepEqual(actionIds(c), ['option-0']);
});

test('after its work of the turn the ark can not trade, and has to wait', () => {
  const c = met();
  c.state.moved = c.ark.moves; // (so that no move counts)
  assert.ok(hasWorkLeft(c));
  c.state.acted = true;
  assert.equal(shipTrade(c), null);
});

/** A duel with the captain, of an ark with a time core, was fought: `ours` and `theirs` have this much crew left. */
function duelled(ours: number, theirs: number): Campaign {
  const c = equip(met(), { time: 1 });
  c.act(DUEL);
  c.settle([[ours], [theirs]], 1);
  return c;
}

test('with a time core a duel that was lost can be taken back', () => {
  assert.ok(duelled(0, 9).canTakeBack);
});

test('one that was won can\'t', () => {
  assert.ok(!duelled(9, 0).canTakeBack);
});

// ---------------------------------------------------------------- the duel

test('the duel is the first ship against theirs, without the ark\'s help', () => {
  const c = met(), captain = captainOf(c, rival(c))!;
  assert.equal(c.act(DUEL), 'battle');
  const { teamFleets: [ours, theirs], help } = c.battle!;
  assert.equal(ours.length, 1);
  assert.deepEqual(theirs.map((s) => s.name), [shipById(captain.id)!.name]);
  assert.equal(help, undefined);
  assert.equal(foeName(c), rival(c).name, 'they are not the Dominion\'s');
});

test('nobody can leave the duel, as the loser goes over to the winner', () => {
  const c = met();
  c.act(DUEL);
  assert.equal(c.battle!.wayOut, undefined);
});

test('the captain fights with their perk and three quarters of a crew, but nothing that the ark has improved', () => {
  const c = met(), captain = captainOf(c, rival(c))!, asJoined = c.builtAs(captain);
  (c.state.improved ??= {})[captain.id] = ['reactor'];
  c.act(DUEL);
  const [, [theirs]] = c.battle!.teamFleets;
  assert.equal(theirs.crew, Math.round(asJoined.crew * 0.75));
  assert.deepEqual([theirs.energy, theirs.thrust], [asJoined.energy, asJoined.thrust]);
});

/** The end of a duel with this much crew left on each side, and what is said of it. `there`: the ark is still where the captain was. */
function duel(ours: number, theirs: number, fleet = 3) {
  const c = met(), captain = captainOf(c, rival(c))!, { name, row, col } = rival(c), [first] = c.state.fleet;
  c.state.fleet.length = fleet;
  c.act(DUEL);
  const came = c.settle([[ours], [theirs]], 1);
  return { c, said: text(c, came), captain, name, first, there: c.state.ark.row === row && c.state.ark.col === col };
}

test('a captain who loses the duel joins the fleet', () => {
  const { c, said, captain, name, there } = duel(4, 0);
  assert.equal(c.state.fleet.length, 4);
  assert.deepEqual(c.state.fleet.at(-1), captain);
  assert.equal(rival(c), undefined);
  assert.ok(there);
  assert.ok(said.startsWith(`${name} lost, and flies for you now. The ${shipById(captain.id)!.name} is yours.`), said);
});

test('a captain who wins has our ship, and is gone with it', () => {
  const { c, first } = duel(0, 5);
  assert.equal(c.state.fleet.length, 2);
  assert.ok(!c.state.fleet.includes(first));
  assert.equal(rival(c), undefined);
});

test('the ark falls back from a captain who wins', () => {
  assert.equal(duel(0, 5).there, false);
});

test('a duel that is lost is told of with the ship it cost', () => {
  const { said, name, first } = duel(0, 5);
  assert.ok(said.startsWith(`${name} won, and flew on with what is left of your ship.`), said);
  assert.ok(said.includes(`You lost the ${shipById(first.id)!.name}`), said);
});

test('if neither ship comes home nobody joins, and the captain is not there for another', () => {
  const { c, said, name, there } = duel(0, 0);
  assert.equal(c.state.fleet.length, 2);
  assert.equal(rival(c), undefined);
  assert.ok(there);
  assert.ok(said.includes(`That was the last of ${name}.`), said);
});

test('if neither comes home and the ark has no other ship, it falls back', () => {
  assert.equal(duel(0, 0, 1).there, false);
});

test('a ship lost in the duel is a wreck, unless the captain won it', () => {
  const lost = duel(0, 0), taken = duel(0, 5);
  assert.deepEqual(lost.c.state.wrecked, [lost.first.id]);
  assert.deepEqual(taken.c.state.wrecked, [], 'nobody else can have found it');
});

const WAYS: Record<string, (c: Campaign) => void> = {
  talking: (c) => { c.act(TALK); },
  trading: (c) => { tradeShip(c, c.state.fleet[0]); },
  'a duel': (c) => { c.act(DUEL); c.settle([[4], [0]], 1); },
};
for (const [way, act] of Object.entries(WAYS)) {
  test(`${way} raises the alarm if captains do, and the Dominion knows where`, () => {
    const c = metWith((k) => { k.alarm = 3; }), { alarm, ark } = c.state;
    act(c);
    assert.equal(c.state.alarm, alarm + 3);
    assert.deepEqual(c.state.trail, ark);
  });
}

// ---------------------------------------------------------------- captains that a mod has changed

/** The same as `met`, with the place changed first. */
function metWith(change: (kind: CampaignPlace) => void): Campaign {
  const c = met();
  change(c.kindOf(rival(c)));
  return c;
}

/** Enemies for an option that is shipped without any, but for how many (`ships`). */
const GUARDS = { score: [10, 20], skill: 'normal', hazards: 'low' };
const CORVETTE = 'torch_corvette';

test('a place whose duel is to hold out has no captain, but a battle like any other', () => {
  const c = metWith((k) => { k.options[DUEL].guards!.holdOut = { seconds: 30, first: 5, every: 5 }; });
  assert.equal(captainOf(c, rival(c)), null);
  assert.equal(c.act(DUEL), 'battle');
  assert.equal(foeName(c), true, 'against the Dominion');
  assert.equal(c.settle([[9], [5]], 1, true).rival, undefined);
});

test('two ships in the duel are no captain', () => {
  const c = met();
  rival(c).guards[DUEL].push('kharr_raptor');
  assert.equal(captainOf(c, rival(c)), null);
});

test('another option with `joins` is fought against its own guards', () => {
  const c = metWith((k) => { k.options.push({ ...structuredClone(k.options[DUEL]), name: 'Raid' }); }), three = [CORVETTE, CORVETTE, CORVETTE];
  rival(c).guards.push(three);
  assert.ok(factsHere(c).Raid.startsWith('3 ships to beat'));
  assert.equal(c.act(3), 'battle');
  assert.deepEqual(c.battle!.teamFleets[1].map((s) => s.id), three);
  assert.equal(foeName(c), true, 'they are the Dominion\'s');
});

test('talking can bring metal too, which is all there is once every place is known', () => {
  const c = metWith((k) => { Object.assign(k.options[TALK], { gives: { metal: 20 } }); });
  assert.equal(factsHere(c).Talk, '20 metal and 3 places marked on your map');
  uncoverAll(c);
  assert.equal(factsHere(c).Talk, '20 metal');
  assert.equal(actionIds(c)[0], 'option-0');
});

test('guards of the talk can be fought though there is nothing left to tell', () => {
  const c = metWith((k) => { Object.assign(k.options[TALK], { guards: { ...GUARDS, ships: [2, 2] } }); });
  rival(c).guards[TALK] = [CORVETTE, CORVETTE];
  uncoverAll(c);
  const [{ id, fights }] = actionsAt(c, c.state.ark);
  assert.equal(id, 'option-0');
  assert.equal(fights, true);
});

test('a captain who stays after talking is not said to fly on', () => {
  const c = metWith((k) => { k.options[TALK].holds = true; });
  assert.ok(text(c, talk(c)).endsWith('marked 3 places on your map.'));
});

test('of a convoy that got away nobody tells anything', () => {
  const c = metWith((k) => { Object.assign(k.options[TALK], { guards: { ...GUARDS, ships: [1, 1], convoy: { transports: 3 } } }); });
  rival(c).guards[TALK] = [CORVETTE];
  c.act(TALK);
  const seen = c.state.seen.length, came = c.settle([[9, 9, 9], [5]], 3, true, 0);
  assert.equal(came.told, undefined);
  assert.equal(c.state.seen.length, seen);
});

// ---------------------------------------------------------------- what the config's check says of a captain's options

const kind = shipped.places.find((p) => p.id === 'rival')!, [talks, trades, fights] = kind.options;
const MARKET = shipped.places.find((p) => p.id === 'market')!.options.find((o) => o.market)!.market;

/** What is said of a captain's place with these options: a line for each problem, from the number of the option on. */
async function saidOf(options: unknown[], place = {}): Promise<string[]> {
  const places = [...shipped.places.filter((p) => p.id !== 'rival'), { ...kind, options, ...place }], said: string[] = [];
  loadConfig(tweakedReadJson(readJson, { 'config/campaign.json': { places } } as never), (problems) => {
    said.push(...problems.map(({ where, message }) => `${where.replace(/.*options/, '')} ${message}`));
  });
  return said;
}
/** The duel, with its guards changed. */
const duelWith = (guards: object) => ({ ...fights, guards: { ...fights.guards!, ...guards } });

test('nothing is said of the captain as shipped', async () => {
  assert.deepEqual(await saidOf([talks, trades, fights]), []);
});

const JOINS_NEEDS = 'guards.joins needs a place without `moves`, `duel`';
const ODD: [what: string, says: string, options: unknown[], place?: object][] = [
  ['a trade without a captain', '[1].trades does nothing without a captain', [talks, trades]],
  ['a captain who isn\'t fought in a duel', `[0].${JOINS_NEEDS}`, [duelWith({ duel: false })]],
  ['a captain who isn\'t always there', `[0].${JOINS_NEEDS}`, [duelWith({ chance: 0.5 })]],
  ['perhaps no ship for the captain', `[0].${JOINS_NEEDS}`, [duelWith({ ships: [0, 1] })]],
  ['perhaps two ships for the captain', `[0].${JOINS_NEEDS}`, [duelWith({ ships: [1, 2] })]],
  ['a captain to hold out against', `[0].${JOINS_NEEDS}`, [duelWith({ holdOut: { seconds: 30, first: 5, every: 5 } })]],
  ['a captain with a convoy', `[0].${JOINS_NEEDS}`, [duelWith({ convoy: { transports: 2 } })]],
  ['a captain with the guards of another option', `[0].${JOINS_NEEDS}`, [duelWith({ same: true })]],
  ['a captain who moves about', `[2].${JOINS_NEEDS}`, [talks, trades, fights], { moves: 1 }],
  ['a captain whose guards another option shares', `[0].${JOINS_NEEDS}`, [fights, { ...duelWith({ joins: false, same: true }), name: 'Rob', gives: { metal: 9 } }]],
  ['a second captain', '[1].guards.joins does nothing, as the place has a captain already', [fights, fights]],
  ['a trade that uncovers something', '[0].trades leaves no room', [{ ...trades, uncovers: 2 }, fights]],
  ['a trade that calms the alarm', '[0].trades leaves no room', [{ ...trades, calms: 2 }, fights]],
  ['a trade for a quest', '[0].trades leaves no room', [{ ...trades, quest: true }, fights]],
  ['a duel that gives something', '[0].guards.joins leaves no room', [{ ...fights, gives: { metal: 9 } }]],
  ['a trade with guards', '[0].trades does nothing with guards', [{ ...trades, guards: duelWith({ joins: false }).guards }, fights]],
  ['a talk beside a quest', '[0].tells does nothing beside a quest', [{ ...talks, quest: true }]],
];
for (const [what, says, options, place] of ODD) {
  test(`${what} is pointed out`, async () => {
    const said = await saidOf(options, place);
    assert.ok(said.some((line) => line.startsWith(says)), said.join('\n'));
  });
}

test('talking, trading and calming the alarm at a market are all pointed out', async () => {
  const said = await saidOf([{ name: 'Market', market: MARKET, tells: 3, trades: true, calms: 2 }]);
  assert.equal(said.length, 3);
  assert.ok(said.every((line) => line.includes('does nothing beside a market')));
});

// ---------------------------------------------------------------- in the real game

/** The real game with the ark at a captain: any place will do, as not every map has one. */
async function atCaptain() {
  const p = await openGame(), { game } = p;
  game.setMode('campaign');
  setOut(game);
  const c = game.campaign.run!, at = c.state.places.find((x) => !c.kindOf(x).moves && !c.kindOf(x).options.some((o) => o.quest))!;
  Object.assign(at, { kind: 'rival', name: 'Magpie', guards: [[], [], ['kharr_raptor']], visited: true });
  c.state.factions = []; // (whose space it is in is another matter)
  c.state.ark = { row: at.row, col: at.col };
  c.uncover(at);
  game.campaign.pointAt(at);
  const press = (id: string) => game.campaign.doOnMap(actionsAt(c, c.state.ark).find((a) => a.id === id)!);
  return { p, game, c, press };
}

test('the panel says who the captain is and what there is to do', async () => {
  const { p } = await atCaptain(), facts = p.facts();
  assert.equal(p.title('hex-info'), 'Magpie');
  assert.deepEqual(Object.keys(facts), ['Flies', 'Talk', 'Trade ships', 'Duel']);
  assert.ok(facts.Flies.startsWith('the Kharr Raptor: '));
  assert.equal(facts.Talk, '3 places marked on your map');
  assert.equal(facts['Trade ships'], 'one of yours for theirs, captain and all');
  assert.ok(facts.Duel.startsWith('your first ship against theirs, short of crew. The loser joins the winner'));
});

test('talking is the first button, on Space', async () => {
  const { p } = await atCaptain();
  assert.equal(p.text('map-option-0'), 'Talk (Space)');
});

test('for a trade the panel asks which ship of the fleet goes', async () => {
  const { p, press } = await atCaptain();
  press('trade-ships');
  p.assertSays('map-panel', 'Which ship do you give Magpie? It goes with its crew, and you get the Kharr Raptor, captain and all.');
  p.assertSays('announcer', 'Which ship do you give Magpie?', 'Your ships: Iron Swarm');
  assert.ok(p.shows('trade-ship-2'));
  assert.ok(!p.shows('trade-ship-3'), 'one button for each of the three');
});

/** What a screen reader calls the button with this id. */
const labelOf = (p: BareGame, id: string) => /aria-label="([^"]*)"/.exec(p.html(`id="${id}"`))?.[1];

test('for a trade, two ships of one kind are told apart by their docks, for a screen reader', async () => {
  const { p, c, press } = await atCaptain();
  c.state.fleet.push({ ...c.state.fleet[0] });
  press('trade-ships');
  const { name } = c.builtAs(c.state.fleet[0]);
  assert.equal(labelOf(p, 'trade-ship-0'), `Give the ${name} in dock 1`);
});

test('the player can keep all ships after all', async () => {
  const { p, game, press } = await atCaptain();
  press('trade-ships');
  game.campaign.showList(null);
  assert.equal(p.title('hex-info'), 'Magpie');
});

test('after a trade the panel says so, and the captain is in the fleet', async () => {
  const { p, game, c, press } = await atCaptain();
  press('trade-ships');
  game.campaign.tradeShip(c.state.fleet[0]);
  assert.equal(game.campaign.list, null);
  p.assertSays('map-news', 'Magpie flies for you now');
  p.assertSays('fleet', 'Magpie');
});

test('in the duel the captain goes by their own name, and not as the Dominion', async () => {
  const { game, press } = await atCaptain();
  press('option-2');
  assert.deepEqual([game.campaign.foes, game.fightNames[1]], ['Magpie', 'Magpie']);
});
