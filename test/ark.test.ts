// What makes the campaign's ark better (rules.refits), and the aces of its fleet: names and perks for ships that win.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Campaign, flewIn, parseCampaign, type FleetShip, type Outcome, type Place } from '../src/campaign.ts';
import { actionsAt, atOnceText, hexInfo, optionText, outcomeText, partText } from '../src/campaign-words.ts';
import { loadConfig } from '../src/config.ts';
import { lend, nextTurn, questsOf } from '../src/quests.ts';
import { worldOf } from './campaign-player.ts';
import { readJson, shipById } from './helpers.ts';
import { hexesOf, type Hex } from '../src/hex.ts';
import type { CampaignConfig, CampaignGift, CampaignPlace } from '../src/types.ts';

const { ships, game, campaign: shipped, gauntlet: { upgrades } } = await loadConfig(readJson);
const say = (came: unknown) => outcomeText(came as Outcome, (id) => shipById(ships, id), []);
const spot = (gives: CampaignGift = {}, guarded = false): CampaignPlace => ({
  id: 'spot', look: 'wrecks', names: ['Spot'], description: '', count: 1, where: [0, 1], alarm: 0,
  options: [{ name: 'Go', gives, ...(guarded ? { guards: { ships: [1, 1], score: [14, 14], skill: 'easy', hazards: 'low' } } : {}) }],
});
/** A campaign with the ark at its only place, and plenty of metal. */
function at(places = [spot()], over: Partial<CampaignConfig> = {}, seed = 1): Campaign {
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

test('the ark can be made better for metal, each part once', () => {
  const c = at(undefined, { wing: 1 }), before = c.ark, common = shipped.refits.filter((r) => !r.rare);
  assert.deepEqual(c.knownRefits, common.filter((r) => !r.after), 'rare ones are not in the list, nor those that need another first');
  const cost = common.reduce((sum, r) => sum + r.metal, 0), seen = c.state.seen.length;
  for (const { id } of common) {
    assert.ok(c.refit(id), id);
    assert.equal(c.refit(id), false, `${id} twice`);
  }
  assert.equal(c.state.metal, 500 - cost);
  assert.deepEqual(c.ark, { ...before, moves: before.moves + 1, sight: before.sight + 1, signals: before.signals + 1, docks: before.docks + 2, probes: before.probes + 1, wing: before.wing + 2, calls: 2 });
  assert.equal(c.movesLeft, before.moves + 1);
  assert.ok(c.state.seen.length > seen, 'it sees more at once');
  assert.deepEqual(reload(c)!.state, c.state);
  assert.equal(reload({ ...c, state: { ...c.state, refits: ['nothing'] } } as Campaign), null);
  const poor = at();
  poor.state.metal = 0;
  assert.ok(!poor.canRefit('docks'));
  poor.state.metal = 500;
  poor.state.battle = 'flagship';
  assert.ok(!poor.canRefit('docks'), 'not in a battle');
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
  assert.match(say(came), /The sick bay saved \d+ of the crew\./);
});

test('rare parts are found: whole, and fitted for nothing, or as plans to build from', () => {
  const free = at([spot({ refits: 1 })]), came = free.act(0) as Outcome, [part] = free.refits;
  assert.ok(part.rare);
  assert.deepEqual([came.fitted!.map((r) => r.name), free.state.metal], [[part.name], 500]);
  assert.match(say(came), new RegExp(`The ark has a part that nobody builds any more\\. ${part.name}: `));
  assert.ok(free.knownRefits.includes(part));
  const copied = at([spot({ plans: 1 })]), plans = copied.act(0) as Outcome, [id] = copied.state.plans!, one = shipped.refits.find((r) => r.id === id)!;
  assert.match(say(plans), new RegExp(`You can now build this into the ark\\. ${one.name}: `));
  assert.deepEqual([copied.refits, copied.knownRefits.includes(one)], [[], true]);
  assert.deepEqual(reload(copied)!.state, copied.state);
  assert.ok(copied.refit(id));
  assert.equal(copied.state.metal, 500 - one.metal);
  assert.equal(reload({ ...copied, state: { ...copied.state, plans: ['nothing'] } } as Campaign), null);
  const drawn = Array.from({ length: 12 }, (_, seed) => { const c = at([spot({ refits: 1 })], {}, seed); c.act(0); return c.refits[0].id; });
  assert.ok(new Set(drawn).size > 1, 'not always the same');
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
function begun(col = 1, guards = 3, over: Partial<CampaignConfig> = {}): Campaign {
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

test('a bay that brings two players nothing by itself says so, and none is sold that is one too many', () => {
  const c = begun(), bay = c.rules.refits.find((r) => r.id === 'bay-2')!;
  assert.equal(partText(c, bay), bay.description);
  c.pilots = 2;
  assert.match(partText(c, bay), /two players have already\. The next bay needs this one$/);
  assert.ok(c.refit('bay-2'));
  assert.equal(partText(c, bay), bay.description, 'aboard');
  assert.equal(partText(c, c.rules.refits.find((r) => r.id === 'bay-3')!), 'Three ships of the fleet fight at the same time');
  const wide = begun(1, 3, { wing: 2 });
  assert.ok(wide.refit('bay-2'));
  assert.deepEqual([wide.launches, wide.canRefit('bay-3')], [3, false]);
  wide.state.refits!.push('bay-3');
  assert.equal(wide.launches, 3, 'never a fourth');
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

test('the further to the right, the more ships the enemies have in a battle at a time, and the flagship always has three', () => {
  for (const [col, theirs, says] of [[1, 1, /3 ships to beat$/], [6, 2, /3 ships to beat$/], [11, 3, /3 ships to beat$/]] as const) {
    const c = begun(col), [place] = c.state.places;
    assert.match(optionText(c, place, c.kindOf(place).options[0], 0), says);
    c.act(0);
    assert.deepEqual(sides(c), [0, ...Array(theirs).fill(1)]);
  }
  const crowd = begun(11, 4);
  assert.match(optionText(crowd, crowd.state.places[0], crowd.kindOf(crowd.state.places[0]).options[0], 0), /4 ships to beat$/);
  const few = begun(1, 1), [place] = few.state.places;
  assert.match(optionText(few, place, few.kindOf(place).options[0], 0), /1 ship to beat$/);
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

test('an ace gets another perk at six wins and at ten, of those it hasn\'t', () => {
  const c = begun(), [lead] = c.state.fleet, plain = c.builtAs(lead);
  const seen: number[] = [];
  for (let wins = 1; wins <= 12; wins++) {
    const place = { row: 4, col: 1, kind: 'spot', name: 'Spot', guards: [['iron_swarm']], held: false, visited: true };
    c.state.places = [place];
    c.state.acted = false;
    c.act(0);
    const came = c.settle([[c.state.fleet[0].crew], [0]]) as Outcome;
    if (!came.aces) continue;
    seen.push(wins);
    assert.deepEqual(came.aces, [{ id: lead.id, name: lead.name, ...(wins > 3 ? { wins } : {}) }]);
    if (wins > 3) assert.match(say(came), new RegExp(`${lead.name} has won ${wins} battles, and gets another perk\\.`));
    const { perks } = c.newAce!;
    assert.ok(perks.length === 3 && !perks.some((p) => c.perksOf(lead).includes(p)));
    c.choosePerk(perks[0].id);
  }
  assert.deepEqual([seen, c.perksOf(lead).length, new Set([lead.perk, ...lead.more!]).size, c.nextRank(lead)], [[3, 6, 10], 3, 3, undefined]);
  assert.notDeepEqual({ ...c.builtAs(lead), name: '' }, { ...plain, name: '' });
  assert.deepEqual(reload(c)!.state, c.state);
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

test('an ace who got home takes over the ship without one that has won least, and waits if there is none', () => {
  const rules = { refits: shipped.refits.map((r) => (r.pods ? { ...r, pods: 1 } : r)) }, c = begun(1, 3, rules), theirs = { name: 'Plan B', wins: 7, perk: shipped.aces.perks[0], more: [shipped.aces.perks[1]] };
  assert.ok(c.refit('pods'));
  Object.assign(c.state.fleet[0], theirs);
  Object.assign(c.state.fleet[1], { name: 'Last Word', wins: 3 });
  c.state.fleet[2].wins = 2;
  c.act(0);
  c.settle([[0], [1, 1, 1]]);
  const { crew: _, id: __, ...pilot } = c.state.fleet[2];
  assert.deepEqual([c.state.fleet.length, c.state.fleet[0].name, c.state.fleet[1].wins, pilot, c.state.waiting], [3, 'Last Word', 2, theirs, undefined]);
  c.state.fleet = [{ ...c.state.fleet[2] }];
  c.state.places = [{ row: 4, col: 1, kind: 'spot', name: 'Spot', guards: [['iron_swarm']], held: false, visited: true }];
  Object.assign(c.state, { ark: { row: 4, col: 1 }, acted: false });
  c.act(0);
  assert.match(say(c.settle([[0], [1]])), /Plan B got home in a pod\.$/);
  assert.deepEqual(c.state.waiting, [theirs]);
  const kept = reload(c)!;
  assert.deepEqual(kept.state, c.state);
  assert.equal(parseCampaign(JSON.stringify({ ...c.state, waiting: [{ wins: 7 }] }), c.rules, ships, upgrades), null, 'somebody without a name');
  assert.equal(parseCampaign(JSON.stringify({ ...c.state, waiting: [{ ...theirs, perk: 'nothing' }] }), c.rules, ships, upgrades), null);
  assert.equal(kept.board(), null);
  assert.ok(kept.build(kept.state.blueprints[0]));
  assert.match(say((kept.endTurn() as { came?: Outcome }).came), /^Plan B flies the .* now\.$/);
  assert.deepEqual([kept.state.fleet[0].name, kept.state.fleet[0].more, kept.state.waiting], ['Plan B', theirs.more, undefined]);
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

test('an ace brings no crew out of nowhere, and no perk that the new ship has no use for', () => {
  const [bare] = ships.filter((s) => s.id === 'concord_explorer'), c = begun(1, 1, { aces: { ...shipped.aces, perks: ['bunks', 'swing', 'engine'] } });
  c.state.fleet = [{ id: bare.id, crew: 5 }];
  c.state.waiting = [{ name: 'Plan B', wins: 6, perk: 'bunks', perks: ['swing'] }];
  c.board();
  assert.deepEqual([c.state.fleet[0].crew, c.state.fleet[0].perks], [5, ['engine']]);
  assert.ok(c.builtAs(c.state.fleet[0]).crew > bare.crew);
  const thin = upgrades.find((u) => u.id === 'stripped')!, small = begun(1, 1, { aces: { ...shipped.aces, perks: [thin.id] } }), before = small.state.crew;
  small.state.fleet = [small.state.fleet[0]];
  const had = small.state.fleet[0].crew;
  small.state.waiting = [{ name: 'Plan B', wins: 6, perk: thin.id, perks: [thin.id] }];
  small.board();
  const [now] = small.state.fleet;
  assert.ok(now.crew < had);
  assert.deepEqual([now.crew, now.crew + small.state.crew, now.perks], [small.builtAs(now).crew, had + before, undefined], 'those without a bunk go to the ark, and there is nothing left to pick');
  small.state.fleet.push({ id: bare.id, crew: 5 });
  Object.assign(small.state, { over: 'won', waiting: [{ name: 'Late', wins: 3 }] });
  assert.equal(small.board(), null, 'not once it is over');
  delete c.state.fleet[0].perks;
  c.state.fleet[0].more = ['swing'];
  assert.deepEqual(c.builtAs(c.state.fleet[0]).primary, c.builtOf(bare.id).primary);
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

test('a ship that wins often enough gets a name, and one perk of three', () => {
  const c = guarded(), [ship] = c.state.fleet, { wins } = shipped.aces;
  for (let i = 1; i < wins; i++) assert.equal(win(c).aces, undefined);
  assert.equal(ship.wins, wins - 1);
  const came = win(c), { name, perks } = ship;
  assert.equal(came.aces!.length, 3, 'all three of the wing');
  assert.equal(new Set(c.state.fleet.map((s) => s.name)).size, 3, 'each a name of its own');
  assert.ok(shipped.aces.names.includes(name!));
  assert.match(say(came), new RegExp(`The Iron Swarm is an ace now: ${name}\\.`));
  assert.equal(perks!.length, 3);
  assert.deepEqual(reload(c)!.state, c.state);
  assert.equal(c.newAce!.ship, ship);
  assert.equal(c.choosePerk('nothing'), false);
  assert.ok(c.choosePerk(perks![0]));
  assert.deepEqual([ship.perk, ship.perks, c.builtAs(ship).name], [perks![0], undefined, name]);
  assert.notDeepEqual(c.builtAs(ship), { ...c.builtOf(ship.id), name }, 'it is better');
  assert.notEqual(c.newAce!.ship, ship, 'on to the next one');
  assert.equal(win(c).aces, undefined, 'once');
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

test('an ace fights under its name with its perk, more bunks are full at once, and it is lost with the ship', () => {
  const c = guarded(), [ship] = c.state.fleet, full = c.builtOf(ship.id).crew;
  Object.assign(ship, { wins: 3, name: 'Lucky Penny', perks: ['bunks'], crew: full - 1 });
  c.choosePerk('bunks');
  const more = c.builtAs(ship).crew;
  assert.ok(more > full);
  assert.deepEqual([ship.crew, c.shortOf(ship)], [more - 1, 1]);
  assert.equal(reload(c)!.state.fleet[0].crew, more - 1, 'also after a reload');
  Object.assign(c.state, { battle: { option: 0 } });
  c.state.places[0].guards = [['iron_swarm']];
  const [flown, other] = c.battle!.teamFleets[0];
  assert.deepEqual([flown.name, flown.crew, flown.aboard, other.name], ['Lucky Penny', more, more - 1, 'Chrome Raider']);
  assert.match(say(c.settle([[0, 5, 5], [1]])), /You lost the Iron Swarm\. Lucky Penny won't come home\./);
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

test('rare parts are said to be out there only while a place on the map or a quest has some', () => {
  const yard = shipped.places.find((p) => p.id === 'shipyard')!;
  assert.equal(at([{ ...yard, count: 1, where: [0, 1] }]).hasRareParts, true);
  const none = { quests: { ...shipped.quests, list: shipped.quests.list.filter((q) => !q.gives?.refits) } }, calls = [{ ...shipped.places.find((p) => p.id === 'call')!, count: 1, where: [0, 1] as [number, number] }], c = at(calls);
  assert.deepEqual([at(calls, none).hasRareParts, at().hasRareParts], [false, false], 'nobody who could call for the tournament');
  assert.equal(c.hasRareParts, true, 'its prize');
  const [call] = c.state.places;
  call.quest = { id: 'lifeboat' };
  assert.equal(c.hasRareParts, false, 'this call is for something else');
  call.quest = { id: 'tournament' };
  assert.equal(c.hasRareParts, true);
  c.state.called = ['tournament'];
  assert.equal(c.hasRareParts, false, 'it is over');
  c.state.quests = [{ id: 'tournament', step: 0, at: call, until: 9 }];
  assert.equal(c.hasRareParts, true, 'or under way');
  const convoy = shipped.places.find((p) => p.id === 'convoy')!, guards = { ...convoy.options[0].guards!, convoy: { transports: 2, all: { refits: 1 } } };
  assert.equal(at([{ ...convoy, count: 1, options: [{ ...convoy.options[0], guards }] }], none).hasRareParts, true, 'for all the transports of a convoy');
  assert.equal(at([{ ...yard, count: 1, where: [0, 1] }], { refits: shipped.refits.filter((r) => !r.rare) }).hasRareParts, false);
  const [card] = shipped.quests.list, quest = (over: object) => at(calls, { quests: { ...shipped.quests, list: [{ ...card, ...over }] } }).hasRareParts;
  const ending = (gives: object) => quest({ steps: [{ text: '', choose: [{ name: 'No', text: '', gives: {} }, { name: 'Yes', text: '', gives }] }] });
  assert.deepEqual([quest({}), quest({ gives: { refits: 1 } }), quest({ gives: { plans: 1 } }), ending({ plans: 1 }), ending({ metal: 1 })], [false, true, true, true, false]);
});

test('the button to lend a ship says so when it is an ace that goes', () => {
  const card = shipped.quests.list.find((q) => q.steps.some((s) => s.lend))!, c = at(), labels = () => actionsAt(c, c.state.ark).map((a) => a.label).filter((l) => l.startsWith('Lend'));
  c.state.quests = [{ id: card.id, step: card.steps.findIndex((s) => s.lend), at: { ...c.state.ark }, until: 9 }];
  c.state.fleet = [{ id: 'chrome_raider', crew: 9 }, { id: 'iron_swarm', crew: 8, name: 'Old Grudge' }];
  assert.deepEqual(labels(), ['Lend Old Grudge, the Iron Swarm', 'Lend the Chrome Raider']);
  c.state.fleet.push({ id: 'iron_swarm', crew: 8 });
  assert.ok(labels().includes('Lend the Iron Swarm'));
});
