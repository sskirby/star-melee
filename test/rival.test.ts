// The rival captain on the campaign's map (src/rival.ts): the rules on a small map, and the panel in the real game.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame } from './bare-game.ts';
import { Campaign, type Outcome, parseCampaign } from '../src/campaign.ts';
import { actionsAt, factOf, hasWorkLeft, hexInfo, outcomeText } from '../src/campaign-words.ts';
import { loadConfig } from '../src/config.ts';
import { hexDistance } from '../src/hex.ts';
import { captainOf, placesToTell, shipTrade, tradeShip } from '../src/rival.ts';
import { tweakedReadJson } from '../src/tweaks.ts';
import { readJson } from './helpers.ts';
import type { CampaignPlace } from '../src/types.ts';

const { ships, campaign: shipped, gauntlet: { upgrades } } = await loadConfig(readJson);
const TALK = 0, DUEL = 2;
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
const text = (c: Campaign, came: Parameters<typeof outcomeText>[0]) => outcomeText(came, shipById, c.rules.quests.list);

test('a captain is an ace with a ship of their own, the same however often one looks', () => {
  const c = met(), captain = captainOf(c, rival(c))!;
  assert.deepEqual([captain.name, captain.id, captain.wins], [rival(c).name, rival(c).guards[DUEL][0], c.winsForAce]);
  assert.ok(captain.wins);
  assert.ok(!hexInfo(c, c.state.ark, shipById).facts.some(([what]) => what === 'Its crew'), 'the duel says how much crew they have');
  assert.equal(c.perksOf(captain).length, 1);
  assert.deepEqual(captainOf(c, rival(c)), captain);
  assert.deepEqual(captainOf(parseCampaign(JSON.stringify(c.state), c.rules, ships, upgrades)!, rival(c)), captain);
  assert.equal(new Set(Array.from({ length: 30 }, (_, i) => captainOf(beside(i), rival(beside(i)))!.perk)).size > 2, true, 'and not the same in every galaxy');
});

test('talking uncovers the three nearest places that the player has not seen, and then they are gone', () => {
  const c = met(), three = placesToTell(c, 3), far = hexDistance(three[2], c.state.ark), name = rival(c).name;
  assert.equal(three.length, 3);
  const others = c.state.places.filter((p) => !c.isSeen(p) && !three.includes(p));
  assert.ok(others.every((p) => hexDistance(p, c.state.ark) >= far));
  const came = c.act(TALK);
  assert.ok(came && came !== 'battle');
  assert.equal(text(c, came), `${name} marked 3 places on your map, and flew on.`);
  assert.ok(three.every((p) => c.isSeen(p) && c.isNoticed(p)) && others.every((p) => !c.isSeen(p)));
  assert.deepEqual([rival(c), c.state.acted, c.state.fleet.length], [undefined, true, 3]);
});

test('with nothing left to tell there is no talking', () => {
  const c = met();
  for (const p of c.state.places) c.uncover(p);
  assert.deepEqual(actionsAt(c, c.state.ark).map((a) => a.id), ['trade-ships', 'option-2']);
  assert.match(hexInfo(c, c.state.ark, shipById).facts.find(([what]) => what === 'Talk')![1], /nothing that you don't/);
});

test('any ship of the fleet goes for theirs, which takes its place with a full crew, once', () => {
  const c = met(), captain = captainOf(c, rival(c))!, name = rival(c).name, [first, second, third] = c.state.fleet;
  assert.equal(c.act(1), null, 'the player has to say which');
  const came = tradeShip(c, second)!;
  assert.deepEqual(c.state.fleet, [first, captain, third]);
  assert.equal(captain.crew, c.builtAs(captain).crew);
  assert.equal(c.builtAs(captain).name, name);
  assert.equal(text(c, came), `${name} flies for you now, and the ${shipById(second.id)!.name} is theirs. The ${shipById(captain.id)!.name} is yours.`);
  assert.deepEqual([rival(c), shipTrade(c), tradeShip(c, first), c.state.acted], [undefined, null, null, true]);
  assert.ok(!c.state.blueprints.includes(captain.id), 'the ship, not how to build it');
  assert.ok(parseCampaign(JSON.stringify(c.state), c.rules, ships, upgrades));
});

test('without a ship there is neither a trade nor a duel', () => {
  const c = met();
  c.state.fleet = [];
  assert.deepEqual([shipTrade(c), actionsAt(c, c.state.ark).map((a) => a.id)], [null, ['option-0']]);
});

test('after its work of the turn the ark can not trade, and has to wait', () => {
  const c = met();
  assert.ok(hasWorkLeft(c));
  c.state.acted = true;
  assert.equal(shipTrade(c), null);
});

test('the duel is the first ship against theirs, which flies with its perk and short of crew, without the ark\'s help', () => {
  const c = met(), captain = captainOf(c, rival(c))!;
  (c.state.improved ??= {})[captain.id] = ['reactor'];
  assert.equal(c.act(DUEL), 'battle');
  const { teamFleets: [ours, [theirs, ...more]], help, wayOut } = c.battle!;
  assert.equal(wayOut, undefined, 'and nobody leaves it: the loser goes over to the winner');
  assert.equal(c.foeName, rival(c).name, 'they are not the Dominion\'s');
  assert.deepEqual([ours.length, more.length, help, theirs.name], [1, 0, undefined, shipById(captain.id)!.name]);
  c.state.improved = {};
  const asJoined = c.builtAs(captainOf(c, rival(c))!);
  assert.equal(theirs.crew, Math.round(asJoined.crew * 0.75));
  assert.deepEqual([theirs.energy, theirs.thrust], [asJoined.energy, asJoined.thrust], 'nothing of what the ark has improved');
});

/** The end of a duel with this much crew left on each side, and what is said of it. */
function duel(ours: number, theirs: number, fleet = 3) {
  const c = met(), captain = captainOf(c, rival(c))!, { name, row, col } = rival(c), [first] = c.state.fleet;
  c.state.fleet.length = fleet;
  c.act(DUEL);
  const came = c.settle([[ours], [theirs]], 1);
  return { c, came, captain, name, first, there: c.state.ark.row === row && c.state.ark.col === col };
}

test('a captain who loses the duel joins the fleet', () => {
  const { c, came, captain, name, there } = duel(4, 0);
  assert.deepEqual([c.state.fleet.length, c.state.fleet.at(-1), rival(c), there], [4, captain, undefined, true]);
  assert.match(text(c, came), new RegExp(`^${name} lost, and flies for you now\\. The .* is yours\\.`));
});

test('a captain who wins keeps the ship and flies on, and the ark falls back', () => {
  const { c, came, name, first, there } = duel(0, 5);
  assert.deepEqual([c.state.fleet.includes(first), c.state.fleet.length, rival(c), there], [false, 2, undefined, false]);
  assert.deepEqual(c.state.wrecked, [], 'it is theirs, so nobody else can have found it');
  assert.deepEqual(duel(0, 0).c.state.wrecked, [first.id]);
  assert.match(text(c, came), new RegExp(`^${name} won, and flew on with what is left of your ship\\..*You lost the `));
});

test('if neither ship comes home nobody joins, and the captain is not there for another', () => {
  const { c, came, name, there } = duel(0, 0);
  assert.deepEqual([c.state.fleet.length, rival(c), there], [2, undefined, true]);
  assert.match(text(c, came), new RegExp(`That was the last of ${name}\\.`));
  assert.equal(duel(0, 0, 1).there, false, 'without a ship left the ark falls back');
});

test('from afar one sees the ship, and not that anything can be done there', () => {
  const c = beside(), at = rival(c);
  const { ships: there, facts, text: says } = hexInfo(c, at, shipById);
  assert.deepEqual([there.map((s) => s.id), facts], [[at.guards[DUEL][0]], [['Its crew', 'fewer than usual']]]);
  assert.match(says, /isn't the Dominion's/);
  assert.equal(factOf(c, at), null, 'no danger is written over it');
});

test('what makes no sense for a captain is pointed out', async () => {
  const kind = structuredClone(shipped.places.find((p) => p.id === 'rival')!), said: string[] = [];
  const over = async (options: unknown[], more = {}) => { said.length = 0; await loadConfig(tweakedReadJson(readJson, { 'config/campaign.json': { places: [...shipped.places.filter((p) => p.id !== 'rival'), { ...kind, options, ...more }] } } as never), (ps) => said.push(...ps.map((p) => `${p.where.replace(/.*options/, '')} ${p.message}`))); return said.join('\n'); };
  const [talk, trade, fight] = kind.options;
  assert.equal(await over([talk, trade, fight]), '');
  assert.match(await over([talk, trade]), /\[1\]\.trades does nothing without a captain/);
  assert.match(await over([{ ...fight, guards: { ...fight.guards!, duel: false } }]), /\[0\]\.guards\.joins needs a place without `moves`, `duel`/);
  for (const odd of [{ chance: 0.5 }, { ships: [0, 1] }, { ships: [1, 2] }, { holdOut: { seconds: 30, first: 5, every: 5 } }, { convoy: { transports: 2 } }, { same: true }]) assert.match(await over([{ ...fight, guards: { ...fight.guards!, ...odd } }]), /\[0\]\.guards\.joins needs/, JSON.stringify(odd));
  assert.match(await over([talk, trade, fight], { moves: 1 }), /\[2\]\.guards\.joins needs/);
  assert.match(await over([fight, { name: 'Rob', gives: { metal: 9 }, guards: { ...fight.guards!, joins: false, same: true } }]), /\[0\]\.guards\.joins needs/);
  assert.match(await over([fight, fight]), /\[1\]\.guards\.joins does nothing, as the place has a captain already/);
  assert.match(await over([{ ...trade, uncovers: 2 }, fight]), /\[0\]\.trades leaves no room/);
  assert.match(await over([{ ...trade, calms: 2 }, fight]), /\[0\]\.trades leaves no room/);
  assert.match(await over([{ ...trade, quest: true }, fight]), /\[0\]\.trades leaves no room/);
  assert.match(await over([{ ...fight, gives: { metal: 9 } }]), /\[0\]\.guards\.joins leaves no room/);
  assert.match(await over([{ ...trade, guards: { ...fight.guards!, joins: false } }, fight]), /\[0\]\.trades does nothing with guards/);
  assert.match(await over([{ ...talk, quest: true }]), /\[0\]\.tells does nothing beside a quest/);
  const { market } = shipped.places.find((p) => p.id === 'market')!.options.find((o) => o.market)!;
  assert.equal(await over([{ name: 'Market', market, tells: 3, trades: true, calms: 2 }]).then((s) => s.split('\n').map((line) => /does nothing beside a market/.test(line)).join()), 'true,true,true');
});

/** The same as `met`, with the place changed first. */
function metWith(change: (kind: CampaignPlace) => void): Campaign {
  const c = met();
  change(c.kindOf(rival(c)));
  return c;
}

test('where the duel is not one with a captain, it is a battle like any other', () => {
  const odd = metWith((k) => { k.options[DUEL].guards!.holdOut = { seconds: 30, first: 5, every: 5 }; });
  assert.deepEqual([captainOf(odd, rival(odd)), odd.act(DUEL), odd.foeName], [null, 'battle', true]);
  assert.equal(odd.settle([[9], [5]], 1, true).rival, undefined);
  const two = met();
  rival(two).guards[DUEL].push('kharr_raptor');
  assert.equal(captainOf(two, rival(two)), null, 'two of them are no captain');
});

test('another option with `joins` is fought against its own guards', () => {
  const c = metWith((k) => { k.options.push({ ...structuredClone(k.options[DUEL]), name: 'Raid' }); }), three = ['torch_corvette', 'torch_corvette', 'torch_corvette'];
  rival(c).guards.push(three);
  assert.match(hexInfo(c, c.state.ark, shipById).facts.find(([what]) => what === 'Raid')![1], /^3 ships to beat/);
  assert.equal(c.act(3), 'battle');
  assert.deepEqual([c.battle!.teamFleets[1].map((s) => s.id), c.foeName], [three, true]);
});

test('an option that tells of places can bring more, and says so', () => {
  const c = metWith((k) => { Object.assign(k.options[TALK], { gives: { metal: 20 } }); }), fact = () => hexInfo(c, c.state.ark, shipById).facts.find(([what]) => what === 'Talk')![1];
  assert.equal(fact(), '20 metal and 3 places marked on your map');
  for (const p of c.state.places) c.uncover(p);
  assert.equal(fact(), '20 metal');
  assert.equal(actionsAt(c, c.state.ark)[0].id, 'option-0');
  const guarded = metWith((k) => { Object.assign(k.options[TALK], { guards: { ships: [2, 2], score: [10, 20], skill: 'normal', hazards: 'low' } }); });
  rival(guarded).guards[TALK] = ['torch_corvette', 'torch_corvette'];
  for (const p of guarded.state.places) guarded.uncover(p);
  const [{ id, fights }] = actionsAt(guarded, guarded.state.ark);
  assert.deepEqual([id, fights], ['option-0', true]);
  const held = metWith((k) => { k.options[TALK].holds = true; });
  assert.match(text(held, held.act(TALK) as Outcome), /marked 3 places on your map\.$/, 'and who stays there does not fly on');
});

test('of a convoy that got away nobody tells anything', () => {
  const c = metWith((k) => { Object.assign(k.options[TALK], { guards: { ships: [1, 1], score: [10, 20], skill: 'normal', hazards: 'low', convoy: { transports: 3 } } }); });
  rival(c).guards[TALK] = ['torch_corvette'];
  c.act(TALK);
  const seen = c.state.seen.length, came = c.settle([[9, 9, 9], [5]], 3, true, 0);
  assert.deepEqual([came.told, c.state.seen.length], [undefined, seen]);
});

test('whichever of the three it is, the alarm rises if they raise it, and the Dominion knows where', () => {
  for (const what of ['talk', 'trade', 'duel']) {
    const c = metWith((k) => { k.alarm = 3; }), { alarm, ark } = c.state;
    if (what === 'talk') c.act(TALK);
    else if (what === 'trade') tradeShip(c, c.state.fleet[0]);
    else { c.act(DUEL); c.settle([[4], [0]], 1); }
    assert.deepEqual([c.state.alarm, c.state.trail], [alarm + 3, ark], what);
  }
});

test('the captain does not tell of those who move about', () => {
  const c = met(), [near] = placesToTell(c, 1);
  c.kindOf(near).moves = 1; // (every mine then does)
  assert.deepEqual(placesToTell(c, 3), []);
});

test('the perk goes with where they are, too', () => {
  const c = met(), at = rival(c), perks = c.freeHexes.map(({ row, col }) => captainOf(c, { ...at, row, col })!.perk);
  assert.ok(new Set(perks).size > 1);
});

test('one place that is left to tell of is one place', () => {
  const c = met(), [, ...rest] = placesToTell(c, 99);
  for (const p of rest) c.uncover(p);
  assert.match(text(c, c.act(TALK) as Outcome), /marked a place on your map/);
});

/** The real game with the ark at a captain: any place will do, as not every map has one. */
async function atCaptain() {
  const p = await openGame(), { game } = p;
  game.setMode('campaign');
  game.campaign.startNew(7);
  const c = game.campaign.run!, at = c.state.places.find((x) => !c.kindOf(x).moves && !c.kindOf(x).options.some((o) => o.quest))!;
  Object.assign(at, { kind: 'rival', name: 'Magpie', guards: [[], [], ['kharr_raptor']], visited: true });
  c.state.ark = { row: at.row, col: at.col };
  c.uncover(at);
  game.campaign.pointAt(at);
  const press = (id: string) => game.campaign.doOnMap(actionsAt(c, c.state.ark).find((a) => a.id === id)!);
  return { p, game, c, press };
}

test('the panel: who it is and the three things to do, and the list to pick a ship from', async () => {
  const { p, game, c, press } = await atCaptain();
  assert.match(p.text('hex-info'), /^Magpie.*Fliesthe Kharr Raptor: .*Talk3 places marked on your map.*Trade shipsone of yours for theirs.*Duelyour first ship against theirs, short of crew\. The loser joins the winner/);
  assert.equal(p.text('map-option-0'), 'Talk (Space)');
  press('trade-ships');
  assert.match(p.text('map-panel'), /Which ship do you give Magpie\? It goes with its crew, and you get the Kharr Raptor, captain and all\./);
  assert.match(p.text('announcer'), /Which ship do you give Magpie\?.*Your ships: Iron Swarm/);
  assert.ok(p.shows('trade-ship-2') && !p.shows('trade-ship-3'));
  game.campaign.showList(null);
  assert.match(p.text('hex-info'), /^Magpie/, 'or keep them all');
  press('trade-ships');
  game.campaign.tradeShip(c.state.fleet[0]);
  assert.match(p.text('map-news'), /^Magpie flies for you now/);
  assert.equal(game.campaign.list, null);
  assert.match(p.text('fleet'), /Magpie/);
});

test('in the duel the captain goes by their own name, and not as the Dominion', async () => {
  const { game, press } = await atCaptain();
  press('option-2');
  assert.deepEqual([game.campaign.foes, game.fightNames[1]], ['Magpie', 'Magpie']);
});
