// What makes the campaign's ark better (rules.refits), and the aces of its fleet: names and perks for ships that win.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Campaign, campaignRules, type CampaignRules, parseCampaign, type FleetShip, type Outcome, type Place } from '../src/campaign.ts';
import { flewIn } from '../src/campaign-battle.ts';
import { actionsAt, atOnceText, hexInfo, optionText, outcomeText, partText } from '../src/campaign-words.ts';
import { loadConfig } from '../src/config.ts';
import { lend, nextTurn, questsOf } from '../src/quests.ts';
import { worldOf } from './campaign-player.ts';
import { readJson, shipById } from './helpers.ts';
import { hexesOf, type Hex } from '../src/hex.ts';
import type { CampaignGift, CampaignPlace } from '../src/types.ts';

const loaded = await loadConfig(readJson), { ships, game, gauntlet: { upgrades } } = loaded, shipped = campaignRules(loaded);
const say = (came: unknown) => outcomeText(came as Outcome, (id) => shipById(ships, id), []);
const spot = (gives: CampaignGift = {}, guarded = false): CampaignPlace => ({
  id: 'spot', look: 'wrecks', names: ['Spot'], description: '', count: 1, where: [0, 1], alarm: 0,
  options: [{ name: 'Go', gives, ...(guarded ? { guards: { ships: [1, 1], score: [14, 14], skill: 'easy', hazards: 'low' } } : {}) }],
});
/** A campaign with the ark at its only place, and plenty of metal. */
function at(places = [spot()], over: Partial<CampaignRules> = {}, seed = 1): Campaign {
  const c = Campaign.start({ ...shipped, wing: 3, enemyWing: { two: 0, three: 0 }, dominion: ['iron_swarm'], terrain: [], places, ...over }, ships, seed, upgrades), { row, col } = c.state.places[0];
  Object.assign(c.state, { ark: { row, col }, metal: 500, crew: 100 });
  return c;
}
const reload = (c: Campaign) => parseCampaign(JSON.stringify(c.state), c.rules, ships, upgrades);
/** Win a battle, with this much crew left. */
function win(c: Campaign, crew = c.state.fleet.map((s) => s.crew), flew?: number): Outcome {
  Object.assign(c.state, { battle: { option: 0 }, acted: true });
  c.state.places.splice(0, 1, { ...c.state.ark, kind: 'spot', name: 'Spot', held: false, visited: true, guards: [['iron_swarm']] });
  return c.settle([crew, [0]], flew);
}
const guarded = () => at([spot({}, true)]);

const commonParts = shipped.refits.filter((r) => !r.rare);
/** An ark with a wing of one, before any part is bought. */
const unfitted = () => at(undefined, { wing: 1 });
/** The same with every common part bought. */
function fitted(): Campaign {
  const c = unfitted();
  for (const { id } of commonParts) c.refit(id);
  return c;
}

test('rare parts, and those that need another part first, are not on offer', () => {
  assert.deepEqual(unfitted().knownRefits, commonParts.filter((r) => !r.after));
});

test('each part can be bought once', () => {
  const c = unfitted();
  for (const { id } of commonParts) {
    assert.ok(c.refit(id), id);
    assert.equal(c.refit(id), false, `${id} twice`);
  }
});

test('the ark\'s parts cost their metal', () => {
  assert.equal(fitted().state.metal, 500 - commonParts.reduce((sum, r) => sum + r.metal, 0));
});

test('the parts make the ark better', () => {
  const before = unfitted().ark, c = fitted();
  assert.deepEqual(c.ark, { ...before, moves: before.moves + 1, sight: before.sight + 1, signals: before.signals + 1, docks: before.docks + 2, probes: before.probes + 1, wing: before.wing + 2, calls: 2 });
  assert.equal(c.movesLeft, before.moves + 1);
});

test('a part that lets the ark see further does so at once', () => {
  const seen = unfitted().state.seen.length;
  assert.ok(fitted().state.seen.length > seen);
});

test('the ark\'s parts are kept with the campaign', () => {
  const c = fitted();
  assert.deepEqual(reload(c)!.state, c.state);
});

test('a kept campaign with an unknown part is refused', () => {
  const c = fitted();
  assert.equal(reload({ ...c, state: { ...c.state, refits: ['nothing'] } } as Campaign), null);
});

test('no part can be bought without the metal', () => {
  const poor = at();
  poor.state.metal = 0;
  assert.ok(!poor.canRefit('docks'));
});

test('no part can be bought in a battle', () => {
  const c = at();
  c.state.battle = 'flagship';
  assert.ok(!c.canRefit('docks'));
});

test('bigger docks have room for more ships, and one probe more is there at once', () => {
  const c = at();
  while (c.build('iron_swarm'));
  assert.equal(c.state.fleet.length, shipped.ark.docks);
  c.refit('docks');
  assert.ok(c.build('iron_swarm'));
  c.sendProbe(0) ?? c.sendProbe(3);
  c.refit('probe');
  assert.equal(c.probes.left, shipped.probes.carried);
  for (let i = 0; i < shipped.probes.every; i++) c.endTurn();
  assert.equal(c.probes.left, shipped.probes.carried + 1, 'it is built again too');
});

test('a sick bay saves half of the crew lost in a battle', () => {
  const c = guarded(), [a, b] = c.state.fleet.map((s) => s.crew);
  assert.equal(win(c, [a - 1, 0, 3]).saved, undefined);
  c.refit('sickbay');
  const crew = c.state.crew, lost = c.state.fleet[0].crew - 2 + c.state.fleet[1].crew, came = win(c, [2, 0]);
  assert.ok(b > 0);
  assert.deepEqual([came.saved, c.state.crew], [Math.floor(lost / 2), crew + Math.floor(lost / 2)]);
  assert.ok(say(came).includes(`The sick bay saved ${Math.floor(lost / 2)} of the crew.`), say(came));
});

/** The ark has searched a place that gives a rare part, whole. */
function foundPart() {
  const c = at([spot({ refits: 1 })]), came = c.act(0) as Outcome, [part] = c.refits;
  return { c, came, part };
}
/** The ark has searched a place that gives the plans of a rare part. */
function foundPlans() {
  const c = at([spot({ plans: 1 })]), came = c.act(0) as Outcome, [id] = c.state.plans!, one = shipped.refits.find((r) => r.id === id)!;
  return { c, came, id, one };
}

test('a rare part that is found is fitted at once, for nothing', () => {
  const { c, came, part } = foundPart();
  assert.ok(part.rare);
  assert.deepEqual([came.fitted!.map((r) => r.name), c.state.metal], [[part.name], 500]);
});

test('the player reads which rare part the ark has got', () => {
  const { c, came, part } = foundPart();
  assert.ok(say(came).includes(`The ark has a part that nobody builds any more. ${part.name}: `), say(came));
  assert.ok(c.knownRefits.includes(part));
});

test('plans that are found let the ark build a rare part', () => {
  const { c, came, one } = foundPlans();
  assert.ok(say(came).includes(`You can now build this into the ark. ${one.name}: `), say(came));
  assert.deepEqual([c.refits, c.knownRefits.includes(one)], [[], true]);
});

test('plans are kept with the campaign', () => {
  const { c } = foundPlans();
  assert.deepEqual(reload(c)!.state, c.state);
});

test('a part built from plans costs its metal', () => {
  const { c, id, one } = foundPlans();
  assert.ok(c.refit(id));
  assert.equal(c.state.metal, 500 - one.metal);
});

test('a kept campaign with unknown plans is refused', () => {
  const { c, id } = foundPlans();
  assert.ok(c.refit(id));
  assert.equal(reload({ ...c, state: { ...c.state, plans: ['nothing'] } } as Campaign), null);
});

test('which rare part is found is not always the same', () => {
  const drawn = Array.from({ length: 12 }, (_, seed) => { const c = at([spot({ refits: 1 })], {}, seed); c.act(0); return c.refits[0].id; });
  assert.ok(new Set(drawn).size > 1);
});

test('a second find is of another part, and with nothing left to find there is none', () => {
  const rare = shipped.refits.filter((r) => r.rare), c = at();
  c.give({ plans: 1 }, []);
  c.give({ refits: 1 }, []);
  assert.ok(!c.state.plans!.includes(c.refits[0].id), 'first those without plans');
  c.give({ refits: 9 }, []);
  assert.deepEqual(new Set(c.refits), new Set(rare));
  const came = c.give({ refits: 1, plans: 1 }, []);
  assert.deepEqual([came.fitted, came.plans], [undefined, undefined]);
});

/** A campaign as it ships, with the ark on a place that so many ships guard, and a fleet of four. */
function begun(col = 1, guards = 3, over: Partial<CampaignRules> = {}): Campaign {
  const c = Campaign.start({ ...shipped, terrain: [], places: [spot({}, true)], ...over }, ships, 1, upgrades), [first] = c.state.fleet, [place] = c.state.places;
  Object.assign(place, { row: 4, col, visited: true, guards: [Array(guards).fill('iron_swarm')] });
  Object.assign(c.state, { ark: { row: 4, col }, metal: 500, fleet: Array.from({ length: 4 }, () => ({ ...first })) });
  return c;
}
const sides = (c: Campaign): number[] => c.battle!.seats.filter((s) => !s.empty).map((s) => s.side);

test('one ship of the fleet fights at a time, and another with each launch bay', () => {
  for (const [bays, ours] of [[[], 1], [['bay-2'], 2], [['bay-2', 'bay-3'], 3]] as const) {
    const c = begun();
    assert.equal(c.canRefit('bay-3'), false, 'not before the second');
    for (const id of bays) assert.ok(c.refit(id), id);
    c.act(0);
    assert.deepEqual([c.launches, c.wing.length, sides(c).filter((s) => !s).length, c.battle!.teamFleets[0].length], [ours, ours, ours, 4]);
  }
});

test('two players have a ship each with one launch bay too', () => {
  const c = begun();
  c.pilots = 2;
  c.act(0);
  assert.deepEqual(sides(c), [0, 0, 1]);
  c.state.refits = ['bay-2', 'bay-3'];
  assert.deepEqual(sides(c), [0, 0, 0, 1], 'and no more than others have after that');
});

const bayPart = (c: Campaign, id: string) => c.rules.refits.find((r) => r.id === id)!;
/** Two players, whose ark has the second bay. */
function twoWithBay(): Campaign {
  const c = begun();
  c.pilots = 2;
  assert.ok(c.refit('bay-2'));
  return c;
}

test('for one player a second bay is described as it is', () => {
  const c = begun(), bay = bayPart(c, 'bay-2');
  assert.equal(partText(c, bay), bay.description);
});

test('for two players a second bay says that it brings nothing by itself', () => {
  const c = begun();
  c.pilots = 2;
  const says = partText(c, bayPart(c, 'bay-2'));
  assert.ok(says.endsWith('two players have already. The next bay needs this one'), says);
});

test('a second bay that is aboard is described as it is, and a third as three ships', () => {
  const c = twoWithBay();
  assert.equal(partText(c, bayPart(c, 'bay-2')), bayPart(c, 'bay-2').description);
  assert.equal(partText(c, bayPart(c, 'bay-3')), 'Three ships of the fleet fight at the same time');
});

/** A wing of two with the second bay. */
function wideWithBay(): Campaign {
  const c = begun(1, 3, { wing: 2 });
  assert.ok(c.refit('bay-2'));
  return c;
}

test('no bay is sold that would be one too many', () => {
  const c = wideWithBay();
  assert.deepEqual([c.launches, c.canRefit('bay-3')], [3, false]);
});

test('never a fourth ship is launched, whatever bays the ark has', () => {
  const c = wideWithBay();
  c.state.refits!.push('bay-3');
  assert.equal(c.launches, 3);
});

/** What the fight at the campaign's only place is said to be. */
function fightAt(c: Campaign): string {
  const [place] = c.state.places;
  return optionText(c, place, c.kindOf(place).options[0], 0);
}
for (const [col, theirs, says] of [[1, 1, '3 ships to beat'], [6, 2, '3 ships to beat'], [11, 3, '3 ships to beat']] as const) {
  test(`in column ${col} of the map, ${theirs} of the enemies' ships fight at a time`, () => {
    const c = begun(col);
    assert.ok(fightAt(c).endsWith(says), fightAt(c));
    c.act(0);
    assert.deepEqual(sides(c), [0, ...Array(theirs).fill(1)]);
  });
}

test('an option tells how many ships there are, also when they are more than can fight at a time', () => {
  const says = fightAt(begun(11, 4));
  assert.ok(says.endsWith('4 ships to beat'), says);
});

test('a single enemy ship is said as one', () => {
  const says = fightAt(begun(1, 1));
  assert.ok(says.endsWith('1 ship to beat'), says);
});

/** What the panel says of how many fight at a time at a hex that is seen: '' if nothing. */
const saysAtOnce = (c: Campaign, h: Hex = c.state.ark): string => {
  c.state.seen = [...hexesOf(c.rules.map).keys()];
  const { ships: there, atOnce } = hexInfo(c, h, (id) => shipById(ships, id));
  return atOnce ? Object.values(atOnceText(atOnce, there.length)).filter(Boolean).join(', ') : '';
};
/** That it is what the battle at the ark is like, once it is on. */
function assertTrue(c: Campaign): void {
  const { atOnce } = hexInfo(c, c.state.ark, (id) => shipById(ships, id));
  assert.deepEqual([atOnce!.ours, atOnce!.theirs], [0, 1].map((side) => sides(c).filter((s) => s === side).length));
}

for (const [col, guards, bays, says] of [
  [1, 3, [], 'One of three fights at a time, against one of yours'],
  [6, 3, ['bay-2'], 'Two of three fight at a time, against two of yours'],
  [6, 2, [], 'Both fight at once, against one of yours'],
  [11, 3, ['bay-2', 'bay-3'], 'All three fight at once, against three of yours'],
  [11, 8, [], 'Three of 8 fight at a time, against one of yours'],
] as const) {
  test(`${guards} guards in column ${col}: "${says}", and so they do`, () => {
    const c = begun(col, guards);
    c.state.refits = [...bays];
    assert.equal(saysAtOnce(c), says);
    c.act(0);
    assertTrue(c);
  });
}

test('nothing is said of how many fight at a time where only one ship is in the way', () => {
  assert.equal(saysAtOnce(begun(11, 1)), '');
});

test('no more of the fleet fight at a time than there are', () => {
  const c = begun(11);
  c.state.refits = ['bay-2', 'bay-3'];
  c.state.fleet.length = 2;
  assert.equal(saysAtOnce(c), 'All three fight at once, against two of yours');
});

test('an ark with no ships is told only how many of the others fight', () => {
  const c = begun(11);
  c.state.fleet = [];
  assert.equal(saysAtOnce(c), 'All three fight at once');
});

test('three of the flagship\'s side fight at a time, wherever it is', () => {
  const c = begun();
  c.state.ark = { ...c.state.flagship = { row: 2, col: 3 } };
  assert.equal(saysAtOnce(c), 'Three of four fight at a time, against one of yours');
  c.attackFlagship();
  assertTrue(c);
});

test('ships that have caught the ark fight as many at a time as is usual where it is', () => {
  const c = begun(1), [place] = c.state.places;
  c.state.ark = { row: 4, col: 6 };
  place.goal = { ...c.state.ark };
  c.state.battle = { caughtBy: { row: place.row, col: place.col } };
  assert.equal(saysAtOnce(c), 'Two of three fight at a time, against one of yours');
  assertTrue(c);
});

test('guards of two battles at one place are not counted together', () => {
  const [{ guards }] = spot({}, true).options, c = begun(1, 2, { places: [{ ...spot(), options: [{ name: 'One', guards }, { name: 'Other', guards }] }] });
  c.state.places[0].guards = [['iron_swarm', 'iron_swarm'], ['iron_swarm']];
  assert.equal(saysAtOnce(c), '');
  c.state.places[0].guards[1] = [];
  assert.equal(saysAtOnce(c), 'One of two fights at a time, against one of yours', 'once one of them is won');
});

const PAIR = ['iron_swarm', 'iron_swarm'];

test('options with the same guards are one battle', () => {
  const [{ guards }] = spot({}, true).options, c = begun(1, 2, { places: [{ ...spot(), options: [{ name: 'One', guards }, { name: 'Other', guards: { ...guards!, same: true } }] }] });
  c.state.places[0].guards = [PAIR, PAIR];
  assert.equal(saysAtOnce(c), 'One of two fights at a time, against one of yours');
});

/** The ark is where somebody may lie in wait, and somebody does. */
function ambushed(): Campaign {
  const [{ guards }] = spot({}, true).options, c = begun(1, 2, { places: [{ ...spot(), options: [{ name: 'Look', guards: { ...guards!, chance: 0.5 } }] }] });
  c.state.places[0].guards = [PAIR];
  return c;
}

test('who may lie in wait stays a secret', () => {
  assert.equal(saysAtOnce(ambushed()), '');
});

test('who may lie in wait changes nothing about what is said of the guards in sight', () => {
  const [{ guards }] = spot({}, true).options, c = begun(1, 2, { places: [{ ...spot(), options: [{ name: 'One', guards }, { name: 'Other', guards: { ...guards!, chance: 0.5 } }] }] });
  c.state.places[0].guards = [PAIR, PAIR];
  assert.equal(saysAtOnce(c), 'One of two fights at a time, against one of yours');
});

test('once an ambush is on, the panel shows who it is', () => {
  const c = ambushed();
  c.act(0);
  assert.deepEqual(hexInfo(c, c.state.ark, (id) => shipById(ships, id)).ships.map((s) => s.id), PAIR);
  assertTrue(c);
});

test('raiders fight as many at a time as is usual at the place they are headed for', () => {
  const c = begun(6), [held] = c.state.places;
  held.held = true;
  held.guards = [[]];
  const raiders: Place = { ...held, kind: c.rules.raids.by, held: false, col: 1, goal: { row: held.row, col: held.col }, raid: true, guards: [Array(3).fill('iron_swarm')] };
  c.rules.places.push(shipped.places.find((p) => p.id === c.rules.raids.by)!);
  c.state.places.push(raiders);
  assert.equal(saysAtOnce(c, held), 'Two of three fight at a time, against one of yours');
});

/** A quest to win a ship back from one other, at the ark. */
const winBack = (c: Campaign) => { c.state.quests = [{ id: 'old-friends', ship: 'mire_leech', step: 1, at: { ...c.state.ark }, until: 9, guards: ['chrome_raider'] }]; };

test('the ship that a quest is about is one of those to fight', () => {
  const c = begun(1);
  c.state.places = [];
  winBack(c);
  assert.equal(saysAtOnce(c), 'One of two fights at a time, against one of yours');
});

test('a quest\'s fight and that for the place it is at are not counted together', () => {
  const c = begun(1);
  winBack(c);
  assert.equal(saysAtOnce(c), '');
});

test('the guards of a place are counted where a quest has nobody to fight', () => {
  const c = begun(1);
  c.state.quests = [{ id: 'lifeboat', ship: 'mire_leech', step: 0, at: { ...c.state.ark }, until: 9 }];
  assert.equal(saysAtOnce(c), 'One of three fights at a time, against one of yours');
});

test('once a battle at a quest\'s hex is on, only who is in it is shown', () => {
  const c = begun(1);
  winBack(c);
  c.act(0);
  assert.equal(saysAtOnce(c), 'One of three fights at a time, against one of yours');
  assert.deepEqual(hexInfo(c, c.state.ark, (id) => shipById(ships, id)).ships.map((s) => s.id), Array(3).fill('iron_swarm'));
});

test('nothing is said of the guards of a place while a battle with nobody in it is on there', () => {
  const c = begun(1);
  c.state.quests = [{ id: 'cold-start', ship: 'mire_leech', step: 1, at: { ...c.state.ark }, until: 9, guards: [] }];
  assert.equal(saysAtOnce(c), 'One of three fights at a time, against one of yours');
  c.state.battle = { quest: 'cold-start' };
  assert.equal(saysAtOnce(c), '');
});

test('a borrowed ship counts for a player who has none', () => {
  const c = begun(1);
  Object.assign(c.state, { places: [], fleet: [], quests: [{ id: 'borrowed-wings', ship: 'mire_leech', step: 0, at: { ...c.state.ark }, until: 9, guards: PAIR }] });
  assert.equal(saysAtOnce(c), 'One of two fights at a time, against one of yours');
});

test('in a quest with a borrowed ship only that one flies', () => {
  const c = begun(1);
  c.state.places = [];
  c.state.refits = ['bay-2'];
  c.state.quests = [{ id: 'borrowed-wings', ship: 'mire_leech', step: 0, at: { ...c.state.ark }, until: 9, guards: PAIR }];
  assert.equal(saysAtOnce(c), 'One of two fights at a time, against one of yours');
  c.state.battle = { quest: 'borrowed-wings' };
  assertTrue(c);
});

test('the flagship always has three ships fighting at a time', () => {
  const last = begun();
  last.state.ark = { ...last.state.flagship = { row: 2, col: 3 } };
  last.attackFlagship();
  assert.equal(sides(last).filter((s) => s).length, 3);
});

test('the ark helps in a battle with what it has the parts for, and twice with another', () => {
  const helpOf = (...parts: string[]) => { const c = begun(); for (const id of parts) assert.ok(c.refit(id), id); c.act(0); return c.battle!; };
  assert.equal(helpOf().help, undefined);
  assert.equal(begun().canRefit('standby'), false, 'nothing to call it for yet');
  const crates = helpOf('crates');
  assert.deepEqual([crates.help!.kinds, crates.help!.calls, crates.seats.some((s) => s.empty)], [['crate'], 1, false]);
  const more = helpOf('guns', 'standby', 'scramble');
  assert.deepEqual([new Set(more.help!.kinds), more.help!.calls, more.seats.some((s) => s.empty)], [new Set(['volley', 'reserve']), 2, true]);
});

test('a campaign from before launch bays were bought goes on with three ships and all the help', () => {
  const c = begun(), { grows, ...old } = c.state;
  assert.ok(grows);
  const kept = parseCampaign(JSON.stringify({ ...old, refits: ['docks'] }), c.rules, ships, upgrades)!;
  assert.deepEqual([kept.launches, kept.refits.map((r) => r.id).sort()], [3, ['bay-2', 'bay-3', 'crates', 'docks', 'guns', 'scramble']]);
  assert.deepEqual(reload(kept)!.state, kept.state);
  assert.equal(reload(c)!.launches, 1, 'but a new one doesn\'t');
  for (const wrong of [{ grows: 'x' }, { sized: 'x' }, { pilots: 3 }]) assert.equal(parseCampaign(JSON.stringify({ ...c.state, ...wrong }), c.rules, ships, upgrades), null);
});

/** The first ship of the fleet has won twelve battles, choosing the first perk at each rank. Returns what each rank brought. */
function twelveWins() {
  const c = begun(), [lead] = c.state.fleet, plain = c.builtAs(lead);
  const ranks: { wins: number; aces: unknown; said: string; offered: number; fresh: number }[] = [];
  for (let wins = 1; wins <= 12; wins++) {
    const place = { row: 4, col: 1, kind: 'spot', name: 'Spot', guards: [['iron_swarm']], held: false, visited: true };
    c.state.places = [place];
    c.state.acted = false;
    c.act(0);
    const came = c.settle([[c.state.fleet[0].crew], [0]]) as Outcome;
    if (!came.aces) continue;
    const { perks } = c.newAce!;
    ranks.push({ wins, aces: came.aces, said: say(came), offered: perks.length, fresh: perks.filter((p) => !c.perksOf(lead).includes(p)).length });
    c.choosePerk(perks[0].id);
  }
  return { c, lead, plain, ranks };
}

test('a ship becomes an ace at three wins, and gets another perk at six and at ten', () => {
  const { c, lead, ranks } = twelveWins();
  assert.deepEqual(ranks.map((r) => r.wins), [3, 6, 10]);
  assert.deepEqual([c.perksOf(lead).length, new Set([lead.perk, ...lead.more!]).size, c.nextRank(lead)], [3, 3, undefined]);
});

test('the news of a later rank says how many battles the ace has won', () => {
  const { lead, ranks } = twelveWins(), who = { id: lead.id, name: lead.name };
  assert.deepEqual(ranks.map((r) => r.aces), [[who], [{ ...who, wins: 6 }], [{ ...who, wins: 10 }]]);
});

test('the player reads that an ace has won enough for another perk', () => {
  const { lead, ranks: [, six, ten] } = twelveWins();
  assert.ok(six.said.includes(`${lead.name} has won 6 battles, and gets another perk.`), six.said);
  assert.ok(ten.said.includes(`${lead.name} has won 10 battles, and gets another perk.`), ten.said);
});

test('at each rank an ace is offered three perks that it doesn\'t have', () => {
  assert.deepEqual(twelveWins().ranks.map((r) => [r.offered, r.fresh]), [[3, 3], [3, 3], [3, 3]]);
});

test('an ace\'s perks change how its ship is built', () => {
  const { c, lead, plain } = twelveWins();
  assert.notDeepEqual({ ...c.builtAs(lead), name: '' }, { ...plain, name: '' });
});

test('all the perks of an ace are kept with the campaign', () => {
  const { c } = twelveWins();
  assert.deepEqual(reload(c)!.state, c.state);
});

test('a kept campaign with an ace of an unknown perk is refused', () => {
  const { c, lead } = twelveWins();
  assert.equal(parseCampaign(JSON.stringify({ ...c.state, fleet: [{ ...lead, more: ['nothing'] }] }), c.rules, ships, upgrades), null);
});

/** A battle that this many aces of the first launch bay, one a battle, were lost in. Returns how many got home. */
function lost(pods: boolean, times: number): Outcome[] {
  return Array.from({ length: times }, (_, i) => {
    const c = begun();
    c.state.seed = i;
    if (pods) assert.ok(c.refit('pods'));
    Object.assign(c.state.fleet[0], { name: 'Plan B', wins: 7, perk: shipped.aces.perks[0], more: [shipped.aces.perks[1]] });
    c.act(0);
    return c.settle([[0], [1, 1, 1]]) as Outcome;
  });
}

test('with escape pods about half of the aces whose ship is lost get home, and none without', () => {
  const out = (all: Outcome[]) => all.filter((o) => o.gotOut).length;
  assert.equal(out(lost(false, 40)), 0);
  const all = lost(true, 200);
  assert.ok(out(all) > 75 && out(all) < 125, `${out(all)} of 200`);
  for (const o of all) assert.ok(!o.gone !== !o.gotOut, 'home or gone');
  assert.match(say(all.find((o) => o.gotOut)), /You lost the .*Plan B got home in a pod, and flies the .* now\./);
  assert.match(say(all.find((o) => o.gone)), /Plan B won't come home\./);
});

const PLAN_B = { name: 'Plan B', wins: 7, perk: shipped.aces.perks[0], more: [shipped.aces.perks[1]] };
/** With escape pods that never fail, the ace of the first of three ships was lost with it. */
function podded(): Campaign {
  const rules = { refits: shipped.refits.map((r) => (r.pods ? { ...r, pods: 1 } : r)) }, c = begun(1, 3, rules);
  assert.ok(c.refit('pods'));
  Object.assign(c.state.fleet[0], PLAN_B);
  Object.assign(c.state.fleet[1], { name: 'Last Word', wins: 3 });
  c.state.fleet[2].wins = 2;
  c.act(0);
  c.settle([[0], [1, 1, 1]]);
  return c;
}
/** Then the only ship left, the one that the ace took over, was lost too. */
function noShipLeft() {
  const c = podded();
  c.state.fleet = [{ ...c.state.fleet[2] }];
  c.state.places = [{ row: 4, col: 1, kind: 'spot', name: 'Spot', guards: [['iron_swarm']], held: false, visited: true }];
  Object.assign(c.state, { ark: { row: 4, col: 1 }, acted: false });
  c.act(0);
  return { c, came: c.settle([[0], [1]]) };
}

test('an ace who got home takes over the ship without an ace that has won least', () => {
  const c = podded(), { crew: _, id: __, ...pilot } = c.state.fleet[2];
  assert.deepEqual([c.state.fleet.length, c.state.fleet[0].name, c.state.fleet[1].wins, pilot, c.state.waiting], [3, 'Last Word', 2, PLAN_B, undefined]);
});

test('an ace who got home waits if there is no ship without one', () => {
  const { c, came } = noShipLeft();
  assert.ok(say(came).endsWith('Plan B got home in a pod.'), say(came));
  assert.deepEqual(c.state.waiting, [PLAN_B]);
});

test('an ace who waits is kept with the campaign', () => {
  const { c } = noShipLeft();
  assert.deepEqual(reload(c)!.state, c.state);
});

for (const [what, waiting] of [['without a name', { wins: 7 }], ['with an unknown perk', { ...PLAN_B, perk: 'nothing' }]] as const) {
  test(`a kept campaign with an ace waiting ${what} is refused`, () => {
    const { c } = noShipLeft();
    assert.equal(parseCampaign(JSON.stringify({ ...c.state, waiting: [waiting] }), c.rules, ships, upgrades), null);
  });
}

test('an ace who waits boards nothing while there is no ship', () => {
  assert.equal(reload(noShipLeft().c)!.board(), null);
});

test('an ace who waits boards the next ship that is built', () => {
  const kept = reload(noShipLeft().c)!;
  assert.ok(kept.build(kept.state.blueprints[0]));
  assert.match(say((kept.endTurn() as { came?: Outcome }).came), /^Plan B flies the .* now\.$/);
  assert.deepEqual([kept.state.fleet[0].name, kept.state.fleet[0].more, kept.state.waiting], ['Plan B', PLAN_B.more, undefined]);
});

/** A fleet of these, in a battle against one ship, with pods that never fail. */
function flying(fleet: Partial<FleetShip>[], parts = ['pods', 'bay-2', 'bay-3']): Campaign {
  const c = begun(1, 1, { refits: shipped.refits.map((r) => (r.pods ? { ...r, pods: 1 } : r)) }), [first] = c.state.fleet;
  c.state.refits = parts;
  c.state.fleet = fleet.map((f) => ({ ...first, ...f }));
  c.act(0);
  return c;
}

test('who wins often enough in the battle that an ace is lost in is an ace too, and keeps the ship', () => {
  const c = flying([{ name: 'Plan B', wins: 4 }, { wins: 2 }, { wins: 1 }, { wins: 0 }]), full = c.state.fleet[0].crew;
  const came = c.settle([[0, full, full], [0]]);
  assert.equal(came.aces!.length, 1);
  assert.deepEqual(c.state.fleet.map((s) => [s.name, s.wins]), [[came.aces![0].name, 3], [undefined, 2], ['Plan B', 4]]);
});

test('two aces lost in one battle both get home, each with a name of their own, and nobody new gets the name of one who waits', () => {
  const [a, b] = shipped.aces.names, c = flying([{ name: a, wins: 3 }, { name: b, wins: 3 }]);
  c.state.waiting = [{ name: 'Before', wins: 5 }];
  assert.match(say(c.settle([[0, 0], [1]])), new RegExp(`${a} got home in a pod\\. ${b} got home in a pod\\.$`));
  assert.deepEqual(c.state.waiting!.map((p) => p.name), ['Before', a, b]);
  const few = flying([{ wins: 2 }]);
  few.rules.aces = { ...few.rules.aces, names: [a, b] };
  few.state.waiting = [{ name: b, wins: 3 }];
  few.settle([[1], [0]]);
  assert.equal(few.state.fleet[0].name, a);
});

const [concord] = ships.filter((s) => s.id === 'concord_explorer');
/** An ace who waited with perks that this ship can't use has boarded it. */
function boarded(): Campaign {
  const c = begun(1, 1, { aces: { ...shipped.aces, perks: ['bunks', 'swing', 'engine'] } });
  c.state.fleet = [{ id: concord.id, crew: 5 }];
  c.state.waiting = [{ name: 'Plan B', wins: 6, perk: 'bunks', perks: ['swing'] }];
  c.board();
  return c;
}
const thin = upgrades.find((u) => u.id === 'stripped')!;
/** An ace whose perk takes bunks away has boarded the only ship. `before`: crew aboard the ark, and on the ship. */
function thinned() {
  const c = begun(1, 1, { aces: { ...shipped.aces, perks: [thin.id] } }), before = c.state.crew;
  c.state.fleet = [c.state.fleet[0]];
  const had = c.state.fleet[0].crew;
  c.state.waiting = [{ name: 'Plan B', wins: 6, perk: thin.id, perks: [thin.id] }];
  c.board();
  return { c, before, had };
}

test('an ace brings no crew out of nowhere, and picks only perks that the new ship can use', () => {
  const c = boarded();
  assert.deepEqual([c.state.fleet[0].crew, c.state.fleet[0].perks], [5, ['engine']]);
  assert.ok(c.builtAs(c.state.fleet[0]).crew > concord.crew);
});

test('crew who have no bunk after an ace\'s perk go to the ark', () => {
  const { c, before, had } = thinned(), [now] = c.state.fleet;
  assert.ok(now.crew < had);
  assert.deepEqual([now.crew, now.crew + c.state.crew, now.perks], [c.builtAs(now).crew, had + before, undefined], 'and there is nothing left to pick');
});

test('nobody boards once the campaign is over', () => {
  const { c } = thinned();
  c.state.fleet.push({ id: concord.id, crew: 5 });
  Object.assign(c.state, { over: 'won', waiting: [{ name: 'Late', wins: 3 }] });
  assert.equal(c.board(), null);
});

test('a perk that the ship has no use for changes nothing about its gun', () => {
  const c = boarded();
  delete c.state.fleet[0].perks;
  c.state.fleet[0].more = ['swing'];
  assert.deepEqual(c.builtAs(c.state.fleet[0]).primary, c.builtOf(concord.id).primary);
});

test('an ace that has won enough for two more perks picks both, one after the other', () => {
  const c = flying([{ name: 'Plan B', wins: 9, perk: shipped.aces.perks[0] }]);
  c.settle([[1], [0]]);
  for (const n of [2, 3]) {
    assert.ok(c.choosePerk(c.newAce!.perks[0].id));
    assert.equal(c.perksOf(c.state.fleet[0]).length, n);
  }
  assert.equal(c.newAce, null);
  assert.equal(at([spot()], { aces: { ...shipped.aces, ranks: [10, 6] } }).nextRank({ id: 'iron_swarm', crew: 1, name: 'A', wins: 4 }), 6, 'in any order');
});

test('what the shipyard gives is told only as far as anybody can know', () => {
  const yard = shipped.places.find((p) => p.id === 'shipyard')!, c = at([{ ...yard, count: 1, where: [0, 1] }]), [place] = c.state.places;
  assert.deepEqual(yard.options.map((o, i) => optionText(c, place, o, i).replace(/\d+ ships/, 'N ships')), ['the plans of a rare part for the ark', 'a rare part for the ark, fitted for free, N ships to beat']);
});

test('each rare part does what it says', () => {
  const has = (id: string) => { const c = guarded(); c.state.refits = [id]; return c; };
  assert.equal(has('smelter').income.metal, guarded().income.metal + 3);
  const quiet = has('jammer');
  quiet.endTurn();
  assert.equal(quiet.state.alarm, shipped.alarm.eachTurn / 2);
  const school = has('school');
  assert.equal(school.winsForAce, shipped.aces.wins - 1);
  // The Dominion's ships see the ark from beside it, and no further.
  const patrol = shipped.places.find((p) => p.id === 'patrol')!;
  for (const [parts, col, seen] of [[[], 7, true], [['plating'], 7, false], [['plating'], 5, true]] as const) {
    const c = at([{ ...patrol, count: 1 }]);
    Object.assign(c.state, { ark: { row: 4, col: 4 }, refits: parts, trail: null, fleet: [] });
    Object.assign(c.state.places[0], { row: 4, col: col + 1, goal: { row: 4, col } });
    c.endTurn();
    assert.equal(!!c.state.trail, seen, `${parts} ${col}`);
  }
});

const WINS = shipped.aces.wins;
/** The first ship of a wing has won all but one of the battles that make an ace. */
function nearlyAce(): Campaign {
  const c = guarded();
  for (let i = 1; i < WINS; i++) win(c);
  return c;
}
/** The wing has won the battle that makes it aces. `perks`: what the first ship is offered. */
function aces() {
  const c = nearlyAce(), [ship] = c.state.fleet, came = win(c), { name, perks } = ship;
  return { c, ship, came, name, perks };
}
/** And the first ace has chosen a perk. */
function chosen() {
  const all = aces();
  assert.ok(all.c.choosePerk(all.perks![0]));
  return all;
}

test('a ship is no ace before it has won enough battles', () => {
  const c = guarded(), [ship] = c.state.fleet;
  for (let i = 1; i < WINS; i++) assert.equal(win(c).aces, undefined);
  assert.equal(ship.wins, WINS - 1);
});

test('every ship of the wing that wins often enough gets a name of its own', () => {
  const { c, came, name } = aces();
  assert.equal(came.aces!.length, 3);
  assert.equal(new Set(c.state.fleet.map((s) => s.name)).size, 3);
  assert.ok(shipped.aces.names.includes(name!));
});

test('the player reads the name of a new ace', () => {
  const { came, name } = aces();
  assert.ok(say(came).includes(`The Iron Swarm is an ace now: ${name}.`), say(came));
});

test('a new ace is offered one of three perks', () => {
  const { c, ship, perks } = aces();
  assert.equal(perks!.length, 3);
  assert.equal(c.newAce!.ship, ship);
});

test('the perks on offer are kept with the campaign', () => {
  const { c } = aces();
  assert.deepEqual(reload(c)!.state, c.state);
});

test('only a perk on offer can be chosen', () => {
  assert.equal(aces().c.choosePerk('nothing'), false);
});

test('the chosen perk makes the ace better, under its name', () => {
  const { c, ship, name, perks } = chosen();
  assert.deepEqual([ship.perk, ship.perks, c.builtAs(ship).name], [perks![0], undefined, name]);
  assert.notDeepEqual(c.builtAs(ship), { ...c.builtOf(ship.id), name });
});

test('once an ace has chosen, it is the next one\'s turn', () => {
  const { c, ship } = chosen();
  assert.notEqual(c.newAce!.ship, ship);
});

test('a ship becomes an ace only once', () => {
  assert.equal(win(chosen().c).aces, undefined);
});

test('only ships that fought count as winners, and only in a battle that is won', () => {
  const c = guarded();
  c.state.fleet = ['iron_swarm', 'iron_swarm', 'iron_swarm', 'iron_swarm', 'iron_swarm'].map((id) => ({ id, crew: 8 }));
  win(c, [8, 0, 8, 8, 8], 4);
  assert.deepEqual(c.state.fleet.map((s) => s.wins), [1, 1, 1, undefined], 'the one that came in for the one that was lost, but not the last');
  Object.assign(c.state, { battle: { option: 0 } });
  c.state.places.splice(0, 1, { ...c.state.ark, kind: 'spot', name: 'Spot', held: false, visited: true, guards: [['iron_swarm']] });
  c.settle([[8, 8, 8, 8], [5]]);
  assert.equal(c.state.fleet[0].wins, 1, 'no win');
});

/** An ace one short of its crew has chosen more bunks. `more`: how many it has bunks for now. */
function bunked() {
  const c = guarded(), [ship] = c.state.fleet, full = c.builtOf(ship.id).crew;
  Object.assign(ship, { wins: 3, name: 'Lucky Penny', perks: ['bunks'], crew: full - 1 });
  c.choosePerk('bunks');
  return { c, ship, full, more: c.builtAs(ship).crew };
}
/** The same ace in a battle. */
function bunkedInBattle() {
  const all = bunked(), { c } = all;
  Object.assign(c.state, { battle: { option: 0 } });
  c.state.places[0].guards = [['iron_swarm']];
  return all;
}

test('more bunks for an ace are full at once', () => {
  const { c, ship, full, more } = bunked();
  assert.ok(more > full);
  assert.deepEqual([ship.crew, c.shortOf(ship)], [more - 1, 1]);
});

test('an ace\'s crew in its new bunks is still there after a reload', () => {
  const { c, more } = bunked();
  assert.equal(reload(c)!.state.fleet[0].crew, more - 1);
});

test('an ace fights under its name, with its perk', () => {
  const { c, more } = bunkedInBattle(), [flown, other] = c.battle!.teamFleets[0];
  assert.deepEqual([flown.name, flown.crew, flown.aboard, other.name], ['Lucky Penny', more, more - 1, 'Chrome Raider']);
});

test('an ace is lost with its ship', () => {
  const { c } = bunkedInBattle(), says = say(c.settle([[0, 5, 5], [1]]));
  assert.ok(says.includes('You lost the Iron Swarm. Lucky Penny won\'t come home.'), says);
  assert.ok(c.state.fleet.every((s) => s.name !== 'Lucky Penny'));
});

test('an improved blueprint is good for the aces of its kind too', () => {
  const c = guarded(), [ship] = c.state.fleet;
  Object.assign(ship, { name: 'Plan B', perk: 'bunks' });
  ship.crew = c.builtAs(ship).crew;
  c.state.offers = [['bunks']];
  c.improve(ship.id, 'bunks');
  assert.equal(ship.crew, c.builtAs(ship).crew);
  assert.ok(ship.crew > c.builtOf(ship.id).crew);
});

test('an ace is lent last of its kind, and comes back as it was', () => {
  const card = shipped.quests.list.find((q) => q.steps.some((s) => s.lend))!, c = at(), step = card.steps.findIndex((s) => s.lend);
  const ace: FleetShip = { id: 'iron_swarm', crew: 5, wins: 4, name: 'Old Grudge', perk: 'gyros' };
  c.state.fleet = [{ id: 'chrome_raider', crew: 9 }, { id: 'iron_swarm', crew: 8 }, { ...ace }];
  c.state.quests = [{ id: card.id, step, at: { ...c.state.ark }, until: 9 }];
  lend(c, c.state.quests[0], 'iron_swarm');
  assert.deepEqual(c.state.fleet[1], ace, 'the other one went');
  c.state.quests = [{ id: card.id, step, at: { ...c.state.ark }, until: 9 }];
  lend(c, c.state.quests[0], 'iron_swarm');
  assert.equal(c.state.fleet.length, 1);
  assert.ok(reload(c));
  c.state.turn = questsOf(c)[0].lent!.back;
  nextTurn(c);
  assert.deepEqual(c.state.fleet[1], ace);
});

test('nonsense about aces is refused', () => {
  const c = at(), [ship] = c.state.fleet;
  for (const over of [{ wins: -1 }, { wins: 'x' }, { name: 5 }, { perk: 'nothing' }, { perks: [] }, { perks: ['nothing'] }]) {
    c.state.fleet[0] = { ...ship, ...over } as FleetShip;
    assert.equal(reload(c), null, JSON.stringify(over));
  }
});

test('a ship that never came in has not won: the next one of the fleet takes a while', () => {
  const c = guarded();
  c.state.fleet = [1, 2, 3, 4].map(() => ({ id: 'iron_swarm', crew: 8, wins: 2 }));
  c.state.battle = { option: 0 };
  c.state.acted = true;
  c.state.places.splice(0, 1, { ...c.state.ark, kind: 'spot', name: 'Spot', held: false, visited: true, guards: [['iron_swarm']] });
  const w = worldOf(game, c.battle!), still = w.ships.map(() => ({}));
  const kill = (i: number) => { w.ships[i].crew = 0; w.ships[i].alive = false; };
  assert.equal(flewIn(w, 0), 3);
  kill(2);
  for (let i = 0; i < 60; i++) w.step(still as never);
  assert.equal(flewIn(w, 0), 3, 'a second later it is still on its way');
  for (let i = 0; i < 400; i++) w.step(still as never);
  assert.equal(flewIn(w, 0), 4);
  win(c, [8, 8, 0, 8], 3);
  assert.deepEqual(c.state.fleet.map((s) => [s.wins, !!s.name]), [[3, true], [3, true], [2, false]]);
});

test('a flight school makes aces at once of those with enough wins, lent ones too, and all of them are told of', () => {
  const card = shipped.quests.list.find((q) => q.steps.some((s) => s.lend))!, c = guarded();
  c.state.refits = shipped.refits.filter((r) => r.rare && r.id !== 'school').map((r) => r.id);
  c.state.fleet = [{ id: 'iron_swarm', crew: 8, wins: 2 }, { id: 'chrome_raider', crew: 9, wins: 1 }];
  c.state.quests = [{ id: card.id, step: card.steps.findIndex((s) => s.lend), at: { row: 0, col: 0 }, until: 20, lent: { id: 'starwing_brawler', crew: 9, wins: 2, back: 9 } }];
  c.rules.places[0].options[0].gives = { refits: 1 };
  const came = win(c), [a, b] = c.state.fleet, lent = questsOf(c)[0].lent!;
  c.rules.places[0].options[0].gives = {};
  assert.deepEqual(came.fitted!.map((r) => r.name), ['Flight school']);
  assert.deepEqual(came.aces!.map((s) => s.name), [a.name, b.name, lent.name], 'the one that won enough, and those who now need less');
  assert.ok(a.name && b.name && lent.name && new Set([a.name, b.name, lent.name]).size === 3);
  assert.ok(reload(c), 'a lent ace is kept');
  for (const over of [{ wins: -1 }, { perk: 'nothing' }]) {
    questsOf(c)[0].lent = { ...lent, ...over };
    assert.equal(reload(c), null);
  }
});

test('ships that have enough wins since a tweak asks for fewer are aces after the next battle', () => {
  const c = guarded();
  c.state.fleet = [8, 8, 8, 8].map((crew) => ({ id: 'iron_swarm', crew }));
  c.state.fleet[3].wins = 5;
  assert.equal(win(c).aces!.length, 1);
  assert.ok(c.state.fleet[3].name);
});

test('a battle of a quest is a win too, with all that comes home from it', () => {
  const card = shipped.quests.list.find((q) => q.steps[0].fight && !q.steps[0].fight.fly) ?? shipped.quests.list.find((q) => q.steps.some((s) => s.fight && !s.fight.fly))!, step = card.steps.findIndex((s) => s.fight && !s.fight.fly);
  const c = at([spot()]);
  c.state.refits = ['sickbay'];
  c.state.fleet = [{ id: 'iron_swarm', crew: 8, wins: 2 }, { id: 'iron_swarm', crew: 8, wins: 2, name: 'Old Grudge' }, { id: 'iron_swarm', crew: 8 }];
  c.state.quests = [{ id: card.id, step, at: { ...c.state.ark }, until: 9, ...(card.ship ? { ship: 'chrome_raider' } : {}), guards: ['iron_swarm'] }];
  Object.assign(c.state, { battle: { quest: card.id }, acted: true });
  const came = c.settle([[6, 0, 8], c.battle!.teamFleets[1].map(() => 0)], 2);
  assert.deepEqual([came.aces!.length, came.gone, came.saved], [1, ['Old Grudge'], 5]);
  assert.deepEqual(c.state.fleet.slice(0, 2).map((s) => s.wins), [3, undefined], 'nothing for the one that never came in');
});

test('an ace with more bunks keeps its crew after a battle, and people it took aboard go to the ark', () => {
  const c = guarded(), [ship] = c.state.fleet;
  Object.assign(ship, { name: 'Plan B', perk: 'bunks' });
  const full = c.builtAs(ship).crew, { crew } = c.state;
  win(c, [full + 2, 5, 5]);
  assert.deepEqual([ship.crew, c.state.crew], [full, crew + 2]);
});

test('a perk with fewer bunks sends the rest of the crew to the ark', () => {
  const c = at(undefined, { aces: { ...shipped.aces, perks: ['stripped'] } }), [ship] = c.state.fleet, { crew } = c.state;
  Object.assign(ship, { name: 'Plan B', perks: ['stripped'] });
  const had = ship.crew;
  assert.ok(c.choosePerk('stripped'));
  assert.equal(ship.crew, c.builtAs(ship).crew);
  assert.equal(ship.crew + c.state.crew, had + crew);
  const { state } = reload(c)!;
  assert.deepEqual([state.fleet, state.crew], [c.state.fleet, c.state.crew]);
});

test('a perk is offered to a ship that it does something for, comes on top of its blueprint, and waits for the battle to be over', () => {
  const c = guarded(), [ship] = c.state.fleet, limit = upgrades.find((u) => u.id === 'gyros')!.limit;
  c.state.improved = { iron_swarm: Array(limit).fill('gyros') };
  Object.assign(ship, { name: 'Plan B', perks: ['gyros'] });
  const { turnRate } = c.builtAs(ship);
  c.state.battle = { option: 0 };
  assert.equal(c.newAce, null);
  assert.equal(c.choosePerk('gyros'), false);
  c.state.battle = null;
  assert.ok(c.choosePerk('gyros'));
  assert.ok(c.builtAs(ship).turnRate > turnRate);
  // Loose cannon does nothing for a ship whose knives go round it.
  const odd = at([spot({}, true)], { aces: { ...shipped.aces, wins: 1, perks: ['swing'] } });
  odd.state.fleet = [{ id: 'iron_swarm', crew: 8 }, { id: 'polite_disagreement', crew: 8 }];
  win(odd);
  assert.deepEqual(odd.state.fleet.map((s) => s.perks), [['swing'], undefined]);
});

test('names: again when all are taken, never an empty one, and the kind of ship with none at all', () => {
  const named = (names: string[]) => { const c = at([spot({}, true)], { aces: { ...shipped.aces, wins: 1, names } }); c.state.fleet = [1, 2].map(() => ({ id: 'iron_swarm', crew: 8 })); win(c); return c.state.fleet.map((s) => s.name); };
  assert.deepEqual(named(['A']), ['A', 'A']);
  assert.deepEqual(named(['', 'A']), ['A', 'A']);
  assert.deepEqual(named(['']), ['Iron Swarm', 'Iron Swarm']);
});

test('no part does more than there is to do', () => {
  const all = shipped.refits.map((r) => ({ ...r, ...(r.saves ? { saves: 5 } : {}), ...(r.soonerAces ? { soonerAces: 9 } : {}), ...(r.unseen ? { unseen: 9 } : {}) }));
  const c = at([spot({}, true)], { refits: all }), { crew } = c.state, had = c.state.fleet[0].crew;
  c.state.refits = all.map((r) => r.id);
  assert.equal(c.winsForAce, 1);
  c.state.fleet = [c.state.fleet[0]];
  win(c, [had - 3]);
  assert.equal(c.state.crew, crew + 3, 'all of them, and no more');
  const patrol = shipped.places.find((p) => p.id === 'patrol')!, d = at([{ ...patrol, count: 1 }], { refits: all });
  Object.assign(d.state, { ark: { row: 4, col: 4 }, refits: ['plating'], trail: null, fleet: [] });
  Object.assign(d.state.places[0], { row: 4, col: 6, goal: { row: 4, col: 5 } });
  d.endTurn();
  assert.ok(d.state.trail, 'from beside it they always see the ark');
});

test('longer sensors also notice places and patrols from further away, when found as well as when bought', () => {
  const patrol = shipped.places.find((p) => p.id === 'patrol')!, refits = shipped.refits.map((r) => (r.id === 'sensors' ? { ...r, rare: true } : r));
  const c = at([spot(), { ...spot(), id: 'far' }, { ...patrol, count: 1 }], { refits: refits.filter((r) => r.id === 'sensors' || !r.rare) }), [, far, ships] = c.state.places, reach = c.ark.signals + 1;
  Object.assign(c.state, { ark: { row: 4, col: 1 }, noticed: [], seen: [] });
  for (const p of [far, ships]) Object.assign(p, { row: 4, col: 1 + reach });
  assert.deepEqual([c.isNoticed(far), c.isNoticed(ships)], [false, false]);
  c.give({ refits: 1 }, []);
  assert.deepEqual(c.refits.map((r) => r.id), ['sensors']);
  assert.deepEqual([c.isNoticed(far), c.isNoticed(ships), c.state.seen.length > 0], [true, true, true]);
});

test('the next probe is under way from the first one sent, also with room for more', () => {
  const c = at(), { carried, every } = shipped.probes, way = [0, 1, 2, 3, 4, 5].find((w) => c.probeWay(w).length > 0)!;
  c.refit('probe');
  assert.equal(c.probes.left, carried + 1);
  c.sendProbe(way);
  assert.deepEqual(c.probes, { left: carried, next: c.state.turn + every });
  c.endTurn();
  const { next } = c.probes;
  c.sendProbe(way);
  assert.equal(c.probes.next, next);
});

test('two parts with one id: only the first is one', () => {
  const [one, other] = shipped.refits, twice = [{ ...one, rare: true, metal: 100 }, { ...other, id: one.id, metal: 10 }], c = at(undefined, { refits: twice });
  c.state.metal = 20;
  assert.deepEqual([c.knownRefits, c.canRefit(one.id)], [[], false]);
});

const yard = shipped.places.find((p) => p.id === 'shipyard')!;
const oneYard = [{ ...yard, count: 1, where: [0, 1] as [number, number] }];
const calls = [{ ...shipped.places.find((p) => p.id === 'call')!, count: 1, where: [0, 1] as [number, number] }];
/** No quest gives a rare part. */
const noPrizes = { quests: { ...shipped.quests, list: shipped.quests.list.filter((q) => !q.gives?.refits) } };

test('rare parts are out there while a place on the map has some', () => {
  assert.equal(at(oneYard).hasRareParts, true);
});

test('a place has no rare parts to give if there are none', () => {
  assert.equal(at(oneYard, { refits: shipped.refits.filter((r) => !r.rare) }).hasRareParts, false);
});

test('rare parts are out there while somebody can call with a quest that has some', () => {
  assert.equal(at(calls).hasRareParts, true);
  assert.deepEqual([at(calls, noPrizes).hasRareParts, at().hasRareParts], [false, false], 'nobody who could call for the tournament');
});

/** A campaign whose only call is for this quest. */
function calledFor(quest: string) {
  const c = at(calls), [call] = c.state.places;
  call.quest = { id: quest };
  return { c, call };
}

test('a call for a quest without rare parts has none', () => {
  assert.equal(calledFor('lifeboat').c.hasRareParts, false);
});

test('a call for the tournament has them', () => {
  assert.equal(calledFor('tournament').c.hasRareParts, true);
});

test('once the tournament is over, its rare parts are not out there', () => {
  const { c } = calledFor('tournament');
  c.state.called = ['tournament'];
  assert.equal(c.hasRareParts, false);
});

test('while the tournament is under way, its rare parts are out there', () => {
  const { c, call } = calledFor('tournament');
  c.state.called = ['tournament'];
  c.state.quests = [{ id: 'tournament', step: 0, at: call, until: 9 }];
  assert.equal(c.hasRareParts, true);
});

test('rare parts for all the transports of a convoy count', () => {
  const convoy = shipped.places.find((p) => p.id === 'convoy')!, guards = { ...convoy.options[0].guards!, convoy: { transports: 2, all: { refits: 1 } } };
  assert.equal(at([{ ...convoy, count: 1, options: [{ ...convoy.options[0], guards }] }], noPrizes).hasRareParts, true);
});

const [firstCard] = shipped.quests.list;
const ending = (gives: object) => ({ steps: [{ text: '', choose: [{ name: 'No', text: '', gives: {} }, { name: 'Yes', text: '', gives }] }] });
for (const [what, card, has] of [['nothing rare', {}, false], ['a rare part', { gives: { refits: 1 } }, true], ['the plans of one', { gives: { plans: 1 } }, true], ['plans at one of its endings', ending({ plans: 1 }), true], ['only metal at its ending', ending({ metal: 1 }), false]] as const) {
  test(`a quest that gives ${what} ${has ? 'has' : 'has no'} rare parts`, () => {
    assert.equal(at(calls, { quests: { ...shipped.quests, list: [{ ...firstCard, ...card }] } }).hasRareParts, has);
  });
}

test('the button to lend a ship says so when it is an ace that goes', () => {
  const card = shipped.quests.list.find((q) => q.steps.some((s) => s.lend))!, c = at(), labels = () => actionsAt(c, c.state.ark).map((a) => a.label).filter((l) => l.startsWith('Lend'));
  c.state.quests = [{ id: card.id, step: card.steps.findIndex((s) => s.lend), at: { ...c.state.ark }, until: 9 }];
  c.state.fleet = [{ id: 'chrome_raider', crew: 9 }, { id: 'iron_swarm', crew: 8, name: 'Old Grudge' }];
  assert.deepEqual(labels(), ['Lend Old Grudge, the Iron Swarm', 'Lend the Chrome Raider']);
  c.state.fleet.push({ id: 'iron_swarm', crew: 8 });
  assert.ok(labels().includes('Lend the Iron Swarm'));
});
