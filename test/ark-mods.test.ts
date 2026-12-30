// The mods of the campaign's ark (arkMods in config/campaign.json): its slots, what there is to pick from, raising them, what goes
// with what, and what each of them does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canPickMod, canRaise, earnedOf, freeSlots, fromParts, levelOf, modChoices, modsAboard, pairsOf, pickMod, raiseMod, raisingCost, refundOf, skipMods, slotsOf, switchedOffBy, takeOutMod } from '../src/ark-mods.ts';
import { Campaign, campaignRules, type CampaignRules, type Outcome, parseCampaign } from '../src/campaign.ts';
import { modHints, modsNews, modText, optionText, outcomeText, slotsText } from '../src/campaign-words.ts';
import { loadConfig } from '../src/config.ts';
import { worldOf } from './campaign-player.ts';
import { equip, readJson, shipById } from './helpers.ts';
import type { ArkMod, CampaignGift, CampaignPlace } from '../src/types.ts';

const loaded = loadConfig(readJson), { ships, game, gauntlet: { upgrades } } = loaded, shipped = campaignRules(loaded), { arkMods } = shipped;
const say = (came: unknown) => outcomeText(came as Outcome, (id) => shipById(ships, id), []);
const modOf = (id: string): ArkMod => arkMods.list.find((m) => m.id === id)!;
const FOR_BATTLES = ['bays', 'cradle', 'guns', 'crates', 'scramble'];

const spot = (gives: CampaignGift & { mods?: number } = {}, guarded = false): CampaignPlace => ({
  id: 'spot', look: 'wrecks', names: ['Spot'], description: '', count: 1, where: [0, 1], alarm: 0,
  options: [{ name: 'Go', gives, ...(guarded ? { guards: { ships: [1, 1], score: [14, 14], skill: 'easy', hazards: 'low' } } : {}) }],
});
/** A new campaign with nothing aboard and nothing to pick from, plenty of metal, and the ark at its only place. */
function bare(places = [spot()], over: Partial<CampaignRules> = {}, seed = 1): Campaign {
  const c = Campaign.start({ ...shipped, enemyWing: { two: 0, three: 0 }, dominion: ['iron_swarm'], terrain: [], places, ...over }, ships, seed, upgrades), { row, col } = c.state.places[0];
  Object.assign(c.state, { ark: { row, col }, metal: 500, crew: 100 });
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
  const c = equip(bare([spot({}, true)]), mods), [first] = c.state.fleet;
  c.state.fleet = Array.from({ length: 4 }, () => ({ ...first }));
  Object.assign(c.state.places[0], { guards: [Array(guards).fill('iron_swarm')] });
  return c;
}
/** The first battle of a guarded campaign, with this much crew left on both sides. */
function fought(c: Campaign, ours: number[], theirs: number[]): Outcome {
  c.act(0);
  return c.settle([ours, theirs]) as Outcome;
}
const reload = (c: Campaign) => parseCampaign(JSON.stringify(c.state), c.rules, ships, upgrades);
/** The state of every campaign's start, to see that something was kept as it was. */
const kept = (c: Campaign) => assert.deepEqual(reload(c)!.state, c.state);

// ---------------------------------------------------------------- picking

const fresh = (seed = 1) => Campaign.start(shipped, ships, seed, upgrades);
const SEEDS = Array.from({ length: 30 }, (_, i) => i);

test('a new campaign has three mods to pick from before its first turn', () => {
  assert.deepEqual([modChoices(fresh()).length, new Set(modChoices(fresh())).size, modsAboard(fresh())], [3, 3, []]);
});

test('as long as the ark has nothing for battles, one of the three is', () => {
  for (const seed of SEEDS) assert.ok(modChoices(fresh(seed)).some((m) => FOR_BATTLES.includes(m.id)), `${seed}`);
});

test('what is offered differs from one campaign to the next', () => {
  assert.equal(new Set(SEEDS.flatMap((seed) => modChoices(fresh(seed)).map((m) => m.id))).size, arkMods.list.length);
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
  assert.deepEqual(modChoices(equip(offered('docks', 'bays'), { docks: 3 })).map((m) => m.id), ['bays']);
});

test('an offer with nothing of use in it is passed over', () => {
  const c = equip(offered('docks'), { docks: 3 });
  c.state.modOffers!.push(['guns']);
  assert.deepEqual(modChoices(c).map((m) => m.id), ['guns']);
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
  assert.deepEqual(modChoices(c).map((m) => m.id), ['guns', 'drive']);
});

test('no new mod fits when all slots are in use, but one that is aboard can still go up', () => {
  const c = equip(offered('bays', 'guns'), { docks: 1, drive: 1, guns: 1 });
  assert.deepEqual([canPickMod(c, 'bays'), canPickMod(c, 'guns')], [false, true]);
});

test('nothing is picked, raised or taken out during a battle', () => {
  const c = equip(offered('guns'), { docks: 1 });
  c.state.battle = 'flagship';
  assert.deepEqual([pickMod(c, 'guns'), skipMods(c), raiseMod(c, 'docks'), takeOutMod(c, 'docks')], [false, null, false, false]);
});

test('a place that gives a mod lets the player pick', () => {
  const c = bare([spot({ mods: 1 })]), came = c.act(0);
  assert.ok(say(came).includes('There is a mod to pick for the ark.'), say(came));
  assert.equal(modChoices(c).length, 3);
});

test('a place gives no mod once the ark has them all at their highest level', () => {
  const c = bare([spot({ mods: 1 })]);
  equip(c, Object.fromEntries(arkMods.list.map((m) => [m.id, 3])));
  assert.equal((c.act(0) as Outcome).mods, undefined);
});

test('what the shipyard gives is told', () => {
  const yard = shipped.places.find((p) => p.id === 'shipyard')!, c = bare([{ ...yard, count: 1, where: [0, 1] }]), [place] = c.state.places;
  const says = yard.options.map((o, i) => optionText(c, place, o, i));
  assert.equal(says[0], 'a mod for the ark');
  assert.ok(says[1].startsWith('25 metal and a mod for the ark, '), says[1]);
});

// ---------------------------------------------------------------- slots

/** A campaign with a Dominion world. */
const worldly = () => { const c = fresh(), world = c.state.places.find((p) => c.weakens(p))!; return { c, world }; };

test('the ark starts with three slots', () => {
  assert.equal(slotsOf(fresh()), 3);
});

test('a Dominion world that is free opens another slot', () => {
  const { c, world } = worldly();
  world.held = true;
  assert.equal(slotsOf(c), 4);
});

test('no more slots open than there may be', () => {
  const { c, world } = worldly();
  for (let i = 0; i < 4; i++) c.state.places.push({ ...world, held: true });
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

test('raising a mod costs its metal', () => {
  const c = equip(bare(), { bays: 1 }), cost = raisingCost(c, 'bays')!;
  assert.ok(raiseMod(c, 'bays'));
  assert.deepEqual([levelOf(c, 'bays'), c.state.metal], [2, 500 - cost]);
});

test('a mod can\'t be raised without the metal', () => {
  const c = equip(bare(), { bays: 1 });
  c.state.metal = raisingCost(c, 'bays')! - 1;
  assert.deepEqual([canRaise(c, 'bays'), raiseMod(c, 'bays')], [false, false]);
});

test('a mod at its highest level can\'t be raised', () => {
  const c = equip(bare(), { bays: 3 });
  assert.deepEqual([raisingCost(c, 'bays'), raiseMod(c, 'bays')], [null, false]);
});

test('a mod that isn\'t aboard can\'t be raised', () => {
  assert.equal(raiseMod(bare(), 'bays'), false);
});

test('a mod that is taken out leaves its slot, and brings back half the metal that raised it', () => {
  const c = equip(bare(), { bays: 3, docks: 1 }), back = Math.floor((modOf('bays').levels[1].metal! + modOf('bays').levels[2].metal!) / 2);
  assert.equal(refundOf(c, 'bays'), back);
  assert.ok(takeOutMod(c, 'bays'));
  assert.deepEqual([c.state.mods, c.state.metal], [[{ id: 'docks', level: 1 }], 500 + back]);
});

test('a mod that was never raised brings nothing back', () => {
  assert.equal(refundOf(equip(bare(), { bays: 1 }), 'bays'), 0);
});

// ---------------------------------------------------------------- what goes with what

test('launch bays switch off the champion\'s cradle', () => {
  const c = equip(guarded(), { cradle: 1 }), plain = guarded(), crew = () => c.builtAs(c.state.fleet[0]).crew;
  assert.ok(crew() > plain.builtAs(plain.state.fleet[0]).crew);
  equip(c, { cradle: 1, bays: 1 });
  assert.equal(crew(), plain.builtAs(plain.state.fleet[0]).crew);
  assert.deepEqual(switchedOffBy(c, modOf('cradle')).map((m) => m.id), ['bays']);
});

test('the player reads that a mod on offer would do nothing with what is aboard', () => {
  assert.deepEqual(modHints(equip(bare(), { bays: 1 }), modOf('cradle')).bad, ['Does nothing as long as the ark has Launch bays.']);
});

test('the player reads that a mod on offer would switch off one that is aboard', () => {
  assert.deepEqual(modHints(equip(bare(), { cradle: 1 }), modOf('bays')).bad, ['Switches off Champion\'s cradle.']);
});

test('the player reads what a mod on offer is good with', () => {
  assert.deepEqual(modHints(equip(bare(), { bays: 1 }), modOf('docks')).good, ['With Launch bays: more ships at once, and more behind them when they fall.']);
});

test('two mods are only said to be good together from the levels on that it takes', () => {
  assert.deepEqual(pairsOf(equip(bare(), { bays: 1, sensors: 2 })), []);
  assert.deepEqual(pairsOf(equip(bare(), { bays: 1, sensors: 3 })).map((p) => p.mods.map((m) => m.id)), [['bays', 'sensors']]);
});

test('a mod that is switched off is not said to be good with any', () => {
  assert.equal(pairsOf(equip(bare(), { cradle: 1, school: 1 })).length, 1);
  assert.deepEqual(pairsOf(equip(bare(), { cradle: 1, school: 1, bays: 1 })), []);
  assert.deepEqual(modHints(equip(bare(), { school: 1, bays: 1 }), modOf('cradle')).good, []);
});

test('no two mods that switch each other off are said to be good together', () => {
  for (const { needs } of arkMods.pairs) for (const id of Object.keys(needs)) assert.ok(!modOf(id).offWith?.some((o) => o in needs), Object.keys(needs).join());
});

test('for two players launch bays of the first level say that they have two ships already', () => {
  const c = bare(), bays = modOf('bays');
  assert.equal(modText(c, bays, 1), 'Two ships of the fleet fight at the same time.');
  c.pilots = 2;
  assert.deepEqual([modText(c, bays, 1), modText(c, bays, 2)], ['Two ships of the fleet fight at the same time, which two players have already.', 'Three ships of the fleet fight at the same time.']);
});

test('a screen reader hears what there is to pick, and what is aboard', () => {
  const c = equip(offered('guns', 'docks'), { bays: 1 }), says = modsNews(c);
  for (const part of ['1 of 3 slots', 'Pick one: Main guns:', 'Dry dock:', 'Aboard: Launch bays, level 1.']) assert.ok(says.includes(part), says);
});

// ---------------------------------------------------------------- what they do

test('a faster drive takes the ark further', () => {
  assert.deepEqual([1, 2, 3].map((drive) => equip(bare(), { drive }).movesLeft - bare().movesLeft), [1, 2, 2]);
});

test('only with the best drive does the ark still move after it has done something', () => {
  const moves = (drive: number) => { const c = equip(bare([spot({ metal: 1 })]), { drive }); c.act(0); return c.movesLeft; };
  assert.deepEqual([moves(2), moves(3)], [0, shipped.ark.moves + 2]);
});

test('sensors show more of the map at once', () => {
  const c = offered('sensors'), seen = c.state.seen.length;
  assert.ok(pickMod(c, 'sensors'));
  assert.ok(c.state.seen.length > seen);
});

test('sensors bring their extra probe at once, also after others were sent', () => {
  const c = offered('sensors'), way = [0, 1, 2, 3, 4, 5].find((w) => c.probeWay(w).length > 0)!;
  c.sendProbe(way);
  const { left } = c.probes;
  assert.ok(pickMod(c, 'sensors'));
  assert.equal(c.probes.left, left + 1);
});

test('without its sensors an ark has no more probes than it can carry', () => {
  const c = equip(bare(), { sensors: 2 }), way = [0, 1, 2, 3, 4, 5].find((w) => c.probeWay(w).length > 0)!;
  for (let i = 0; i < shipped.probes.carried + 2; i++) c.sendProbe(way);
  assert.ok(takeOutMod(c, 'sensors'));
  assert.equal(c.probes.left, 0);
});

test('with the best sensors, one enemy fewer fights at a time where a probe has been', () => {
  const at = (sensors: number, probed: boolean) => { const c = guarded({ sensors }); if (probed) c.state.probed = [c.state.ark.row * c.rules.map.width + c.state.ark.col]; c.act(0); return c.battle!.seats.filter((s) => s.side).length; };
  assert.deepEqual([at(3, false), at(2, true), at(3, true)], [3, 3, 2]);
});

test('a probe is remembered where it has been', () => {
  const c = bare(), way = [0, 1, 2, 3, 4, 5].find((w) => c.probeWay(w).length > 0)!, line = c.probeWay(way).map((h) => h.row * c.rules.map.width + h.col);
  c.sendProbe(way);
  assert.deepEqual(c.state.probed, line);
  kept(c);
});

test('at least one enemy fights where a probe has been', () => {
  const c = Object.assign(guarded({ sensors: 3 }), {}), one = { ...c.rules, enemyWing: { two: 1, three: 1 } };
  Object.assign(c, { rules: one });
  c.state.probed = [c.state.ark.row * one.map.width + c.state.ark.col];
  assert.equal(c.enemyLaunches(c.state.ark), 1);
});

test('a dry dock has room for more ships', () => {
  assert.deepEqual([1, 2, 3].map((docks) => equip(bare(), { docks }).ark.docks - shipped.ark.docks), [2, 4, 4]);
});

test('with the best dry dock ships cost a quarter less metal, and no less crew', () => {
  const plain = bare().costOf('chrome_raider'), now = equip(bare(), { docks: 3 }).costOf('chrome_raider');
  assert.deepEqual([now.metal, now.crew], [Math.ceil(plain.metal * 0.75), plain.crew]);
});

/** What the ark can do in the battle of a guarded campaign with these mods. */
const helpWith = (mods: Record<string, number>) => { const c = guarded(mods); c.act(0); return c.battle!; };

test('without mods for it the ark is no help in a battle', () => {
  assert.equal(helpWith({ docks: 1 }).help, undefined);
});

test('each mod for the ark\'s help has calls of its own', () => {
  assert.deepEqual(helpWith({ guns: 1, crates: 2, scramble: 1 }).help!.calls, { volley: 1, crate: 2, reserve: 1 });
});

test('main guns hit twice as hard from their second level on', () => {
  const damage = (guns: number) => helpWith({ guns }).help!.volley.damage;
  assert.deepEqual([damage(1), damage(2), damage(3)], [1, 2, 2].map((n) => n * shipped.help.volley.damage));
});

test('a seat is kept for each ship that a scramble may send', () => {
  const kept = (scramble: number) => helpWith({ scramble }).seats.filter((s) => s.empty && !s.side).length;
  assert.deepEqual([kept(1), kept(2)], [1, 2]);
});

/** How long after the first ship of a battle is lost the next is there, in seconds, and how long nothing hurts it. */
function comesIn(mods: Record<string, number>): { after: number; safe: number } {
  const w = worldOf(game, helpWith(mods)), [ship] = w.ships, still = w.ships.map(() => ({ thrust: false, left: false, right: false, primary: false, secondary: false }));
  for (const s of w.ships) if (s.side) s.invuln = 999;
  Object.assign(ship, { crew: 0, alive: false });
  w.step(still);
  const from = w.time;
  while (!w.ships[0].alive && w.time < from + 20) w.step(still);
  return { after: w.time - from, safe: w.ships[0].arriving };
}

test('with the best launch bays the next ship comes in as soon as its gate is open', () => {
  const { openSeconds, waitSeconds } = game.match.gate;
  assert.ok(Math.abs(comesIn({ bays: 2 }).after - waitSeconds) < 0.1);
  assert.ok(Math.abs(comesIn({ bays: 3 }).after - openSeconds) < 0.1);
});

test('with the best scramble nothing hurts a ship in its first five seconds', () => {
  assert.ok(comesIn({ scramble: 2 }).safe < 3);
  assert.ok(comesIn({ scramble: 3 }).safe > 4.9);
});

test('the champion\'s cradle makes every ship stronger, more so at its second level', () => {
  const [plain, one, two] = [{}, { cradle: 1 }, { cradle: 2 }].map((mods) => { const c = guarded(mods as Record<string, number>); return c.builtAs(c.state.fleet[0]); });
  assert.ok(plain.crew < one.crew && one.crew <= two.crew && plain.energy.regenPerSecond < one.energy.regenPerSecond && one.energy.regenPerSecond < two.energy.regenPerSecond);
});

test('with the best cradle an ace\'s perk counts twice', () => {
  const turns = (cradle: number, perk?: string) => { const c = guarded({ cradle }); Object.assign(c.state.fleet[0], { name: 'Plan B', perk }); return c.builtAs(c.state.fleet[0]).turnRate; };
  assert.equal(turns(2), turns(3), 'no more without a perk');
  assert.ok(turns(3, 'gyros') > turns(2, 'gyros'));
});

test('for two players a cradle does nothing, and says so', () => {
  const c = guarded({ cradle: 1 });
  c.pilots = 2;
  assert.deepEqual(modHints(c, modOf('cradle')).bad, ['Does nothing for two players, who fight side by side.']);
});

test('two players are offered no cradle, but another mod in its place', () => {
  const c = offered('cradle', 'docks', 'drive', 'guns'), ids = () => modChoices(c).map((m) => m.id);
  assert.deepEqual(ids(), ['cradle', 'docks', 'drive']);
  c.pilots = 2;
  assert.deepEqual(ids(), ['docks', 'drive', 'guns']);
});

test('the crew of a cradle\'s extra bunks go to the ark when a second player joins', () => {
  const c = guarded({ cradle: 1 }), { crew } = c.state, small = guarded().builtAs(c.state.fleet[0]).crew, extra = c.builtAs(c.state.fleet[0]).crew - small;
  for (const s of c.state.fleet) s.crew = small + extra;
  assert.ok(extra > 0);
  c.pilots = 2;
  assert.deepEqual([c.state.fleet.map((s) => s.crew), c.state.crew], [Array(4).fill(small), crew + 4 * extra]);
});

const patrolling = shipped.places.find((p) => p.id === 'patrol')!;
for (const [stealth, col, seen] of [[0, 7, true], [1, 7, false], [1, 5, true]] as const) {
  test(`the Dominion's ships ${seen ? 'see' : 'don\'t see'} an ark with stealth plating of level ${stealth} from ${col - 4} hexes away`, () => {
    const c = equip(bare([{ ...patrolling, count: 1 }]), stealth ? { stealth } : {});
    Object.assign(c.state, { ark: { row: 4, col: 4 }, trail: null, fleet: [] });
    Object.assign(c.state.places[0], { row: 4, col: col + 1, goal: { row: 4, col } });
    c.endTurn();
    assert.equal(!!c.state.trail, seen);
  });
}

test('with better stealth plating the alarm rises half as fast by itself', () => {
  const after = (stealth: number) => { const c = equip(bare(), { stealth }); c.state.alarm = 0; c.endTurn(); return c.state.alarm; };
  assert.deepEqual([after(1), after(2)], [shipped.alarm.eachTurn, shipped.alarm.eachTurn / 2]);
});

/** How much crew each of four guards starts with, and what it takes to be full. */
function guardsOf(c: Campaign): { aboard: (number | undefined)[]; full: number } {
  c.act(0);
  const [, theirs] = c.battle!.teamFleets;
  return { aboard: theirs.map((s) => s.aboard), full: theirs[0].crew };
}

test('with the best plating the first ships that the ark attacks have half their crew', () => {
  const { aboard, full } = guardsOf(guarded({ stealth: 3 }, 4)), half = Math.ceil(full / 2);
  assert.deepEqual(aboard, [half, half, half, undefined]);
});

test('ships that know where the ark is are not surprised', () => {
  const c = guarded({ stealth: 3 });
  c.state.trail = { ...c.state.ark };
  assert.deepEqual(guardsOf(c).aboard, [undefined, undefined, undefined]);
});

test('without the best plating nobody is surprised', () => {
  assert.deepEqual(guardsOf(guarded({ stealth: 2 })).aboard, [undefined, undefined, undefined]);
});

test('with a flight school an ace needs one win less', () => {
  assert.equal(equip(bare(), { school: 1 }).winsForAce, shipped.aces.wins - 1);
});

test('a sick bay brings back half of the crew lost in a battle', () => {
  const c = guarded({ sickbay: 1 }), { crew } = c.state, each = c.state.fleet[0].crew, came = fought(c, [2], [0, 0, 0]);
  const saved = Math.floor((each - 2) / 2);
  assert.deepEqual([came.saved, c.state.crew], [saved, crew + saved]);
  assert.ok(say(came).includes(`The sick bay saved ${saved} of the crew.`), say(came));
});

test('the best sick bay also takes on a fifth of the crew of each ship that is beaten', () => {
  const each = Math.floor(guarded().builtOf('iron_swarm').crew * 0.2), came = fought(guarded({ sickbay: 3 }), [2], [0, 0, 3]);
  assert.equal(came.recruits, each * 2);
  assert.ok(say(came).includes(`${each * 2} of the crew you beat joined you.`), say(came));
});

test('a salvage yard makes metal every turn', () => {
  assert.equal(equip(bare(), { salvage: 1 }).income.metal, bare().income.metal + 3);
});

test('a better salvage yard brings back half the metal of a ship that is lost', () => {
  const c = guarded({ salvage: 2 }), half = Math.floor(c.costOf(c.state.fleet[0].id).metal / 2), came = fought(c, [0], [1, 1, 1]);
  assert.deepEqual([came.scrap, c.state.metal], [half, 500 + half]);
  assert.ok(say(came).includes(`The salvage yard got ${half} metal out of your lost ships.`), say(came));
});

/** What was towed home after a battle that was won, or lost, with the best salvage yard, in so many campaigns. */
const towed = (won: boolean, docks = 1) => SEEDS.concat(SEEDS.map((s) => s + 30)).map((seed) => { const c = guarded({ salvage: 3, docks }); c.state.seed = seed; return fought(c, [won ? 5 : 0], won ? [0, 0, 0] : [0, 0, 1]).joined; });

test('the best salvage yard tows home a beaten ship after about one win in four', () => {
  const got = towed(true).filter((j) => j);
  assert.ok(got.length > 6 && got.length < 25, `${got.length} of 60`);
  assert.deepEqual(got[0], ['iron_swarm']);
});

test('nothing is towed home from a battle that was lost', () => {
  assert.ok(towed(false).every((j) => !j));
});

test('nothing is towed home without a free dock', () => {
  for (const seed of SEEDS) {
    const c = guarded({ salvage: 3 });
    c.state.seed = seed;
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
  ['of level 0', { mods: [{ id: 'bays', level: 0 }] }], ['of half a level', { mods: [{ id: 'bays', level: 1.5 }] }], ['twice', { mods: [{ id: 'bays', level: 1 }, { id: 'bays', level: 1 }] }],
  ['without a name', { mods: [{ level: 1 }] }], ['in an empty offer', { modOffers: [[]] }], ['in an offer that is no list', { modOffers: ['bays'] }],
] as const) {
  test(`a kept campaign with a mod ${what} is refused`, () => {
    const c = bare();
    assert.equal(reload({ ...c, state: { ...c.state, ...wrong } } as unknown as Campaign), null);
  });
}

test('a mod that a tweak has taken away does nothing and takes no slot, and is there again without the tweak', () => {
  const c = equip(bare(), { bays: 2 }), without = { ...c.rules, arkMods: { ...arkMods, list: arkMods.list.filter((m) => m.id !== 'bays') } };
  const tweaked = parseCampaign(JSON.stringify(c.state), without, ships, upgrades)!;
  assert.deepEqual([tweaked.launches, freeSlots(tweaked)], [1, 3]);
  assert.equal(parseCampaign(JSON.stringify(tweaked.state), c.rules, ships, upgrades)!.launches, 3);
});

test('of two mods with one id only the first is one', () => {
  const [one] = arkMods.list, c = equip(bare(undefined, { arkMods: { ...arkMods, list: [one, { ...one, name: 'Other' }] } }), { [one.id]: 1 });
  assert.deepEqual(modsAboard(c).map((m) => m.mod.name), [one.name]);
});

test('no mod does more than there is to do', () => {
  const list = arkMods.list.map((m) => ({ ...m, levels: m.levels.map((l) => ({ ...l, ...(l.saves ? { saves: 5 } : {}), ...(l.soonerAces ? { soonerAces: 9 } : {}), ...(l.unseen ? { unseen: 9 } : {}) })) }));
  const c = guarded({ sickbay: 1, school: 1 }), { crew } = c.state, had = c.state.fleet[0].crew;
  Object.assign(c, { rules: { ...c.rules, arkMods: { ...arkMods, list } } });
  assert.equal(c.winsForAce, 1);
  fought(c, [had - 3], [0, 0, 0]);
  assert.equal(c.state.crew, crew + 3, 'all of them, and no more');
});

test('however good its plating, the ark is seen from beside it', () => {
  const list = arkMods.list.map((m) => ({ ...m, levels: m.levels.map((l) => ({ ...l, unseen: 9 })) })), c = equip(bare([{ ...patrolling, count: 1 }], { arkMods: { ...arkMods, list } }), { stealth: 1 });
  Object.assign(c.state, { ark: { row: 4, col: 4 }, trail: null, fleet: [] });
  Object.assign(c.state.places[0], { row: 4, col: 6, goal: { row: 4, col: 5 } });
  c.endTurn();
  assert.ok(c.state.trail);
});

// ---------------------------------------------------------------- campaigns from before there were mods

for (const [parts, mods] of [
  [['bay-2'], { bays: 1 }], [['bay-2', 'bay-3'], { bays: 2 }], [['crates', 'guns'], { crates: 1, guns: 1 }], [['crates', 'standby'], { crates: 2 }], [['standby'], {}],
  [['sensors', 'probe'], { sensors: 1 }], [['jammer', 'plating'], { stealth: 2 }], [['pods', 'school'], { school: 2 }], [['smelter'], { salvage: 1 }], [['docks', 'docks', 'constructor'], { docks: 1 }],
] as const) {
  test(`the parts ${parts.join(', ')} of an old campaign are now ${JSON.stringify(mods)}`, () => {
    assert.deepEqual(Object.fromEntries(fromParts(parts).map((m) => [m.id, m.level])), mods);
  });
}

/** A campaign from before there were mods, with these parts and plans. */
function old(refits: string[], more: object = {}): Campaign {
  const { rules, state: { mods: _, modOffers: __, ...state } } = bare();
  return parseCampaign(JSON.stringify({ ...state, refits, ...more }), rules, ships, upgrades)!;
}

test('an old campaign goes on with its parts as mods', () => {
  assert.deepEqual(old(['bay-2', 'bay-3', 'docks']).state.mods, [{ id: 'bays', level: 2 }, { id: 'docks', level: 1 }]);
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
  assert.deepEqual(Object.fromEntries(c.state.mods!.map((m) => [m.id, m.level])), { docks: 1, bays: 2, crates: 1, guns: 1, scramble: 1 });
  assert.equal(c.launches, 3);
});

test('what an old campaign was given counts for nothing that is unlocked', () => {
  assert.deepEqual(earnedOf(old(['docks'], { grows: undefined })), { wing: 0, levels: 1 });
});

for (const wrong of [{ grows: 'x' }, { sized: 'x' }, { pilots: 3 }]) {
  test(`a kept campaign with ${JSON.stringify(wrong)} is refused`, () => {
    assert.equal(reload({ ...bare(), state: { ...bare().state, ...wrong } } as unknown as Campaign), null);
  });
}
