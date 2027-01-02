// The aces of a campaign (src/campaign/aces.ts): names and perks for ships that win. Also how many ships fight at a time. (The ark's mods: ark-mods.test.ts.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Campaign, type FleetShip, type Outcome, type Place } from '../../../src/campaign/campaign.ts';
import { campaignRules, type CampaignRules } from '../../../src/config/campaign-rules.ts';
import { pickMod } from '../../../src/campaign/ark-mods.ts';
import { flewIn } from '../../../src/campaign/fight-result.ts';
import { atOnceText, optionText } from '../../../src/campaign/campaign-words.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { lend, nextTurn } from '../../../src/campaign/quests.ts';
import { destroy, run } from '../sim/arena.ts';
import { arkAt } from './ark.set-up.ts';
import { endFight, foesWith } from './fight-result.set-up.ts';
import { reload, cameOfTurn } from './state.set-up.ts';
import { worldOf } from './campaign-player.ts';
import { readJson } from '../../support/helpers.ts';
import { equip } from './equipped.ts';
import { hexesOf, type Hex } from '../../../src/maths/hex.ts';
import { told, infoAt } from './words.set-up.ts';
import { quiet, quietGuarded, wellSupplied } from './campaign.set-up.ts';
import { OURS, type Side, THEIRS } from '../../../src/sim/world/sides.ts';
import { boardWaitingAces, choosePerk, newAce, nextRank, perksOfAce } from '../../../src/campaign/aces.ts';
import { improveBlueprint } from '../../../src/campaign/blueprints.ts';
import { buildShip, builtAs, builtOf, shipsOfWing, shortOf } from '../../../src/campaign/fleet.ts';
import { actionsAt } from '../../../src/campaign/map-actions.ts';
import { questsOf } from '../../../src/campaign/quest-state.ts';

const loaded = loadConfig(readJson),
  {
    ships,
    game,
    gauntlet: { upgrades },
  } = loaded,
  shipped = campaignRules(loaded);
/** A campaign with the ark at its only place, and plenty of metal. */
function at(places = [quiet()], over: Partial<CampaignRules> = {}, seed = 1): Campaign {
  return wellSupplied(places, { wing: 3, ...over }, seed);
}
/** The place of these tests at this hex, visited, and guarded by these ships. */
const spotAt = ({ row, col }: Hex, guards = ['iron_swarm']): Place => ({
  row,
  col,
  kind: 'spot',
  name: 'Spot',
  ours: false,
  visited: true,
  guards: [guards],
});
/** The ark is in a fight against one ship, at the place that it is on. */
function inFight(c: Campaign): Campaign {
  Object.assign(c.state, { fight: { option: 0 }, acted: true });
  c.state.places.splice(0, 1, spotAt(c.state.ark));
  return c;
}
/** Win a fight, with this much crew left. */
const win = (c: Campaign, crew?: number[], flew?: number): Outcome =>
  endFight(inFight(c), { ours: crew, theirs: [0], flew });
const guarded = () => at([quietGuarded()]);

/** A campaign as it ships, with the ark on a place that so many ships guard, and a fleet of four. */
function begun(col = 1, guards = 3, over: Partial<CampaignRules> = {}): Campaign {
  const c = Campaign.start({ ...shipped, terrain: [], places: [quietGuarded()], ...over }, ships, 1, upgrades),
    [first] = c.state.fleet,
    [place] = c.state.places;
  Object.assign(place, { row: 4, col, visited: true, guards: [Array(guards).fill('iron_swarm')] });
  arkAt(c, place);
  Object.assign(c.state, { metal: 500, fleet: Array.from({ length: 4 }, () => ({ ...first })) });
  return c;
}
const sides = (c: Campaign): Side[] => c.fight!.seats.filter((s) => !s.empty).map((s) => s.side);

for (const [level, ours] of [
  [0, 1],
  [1, 2],
  [2, 3],
  [3, 3],
] as const) {
  test(`with launch bays of level ${level}, ${ours} of the fleet fight at a time`, () => {
    const c = begun();
    if (level) equip(c, { bays: level });
    c.act(0);
    assert.deepEqual(
      [c.launches, shipsOfWing(c).length, sides(c).filter((s) => s === OURS).length, c.fight!.teamFleets[0].length],
      [ours, ours, ours, 4],
    );
  });
}

test('two players have a ship each without launch bays too, and no more than others have with them', () => {
  const c = begun();
  c.pilots = 2;
  c.act(0);
  assert.deepEqual(sides(c), [OURS, OURS, THEIRS]);
  equip(c, { bays: 2 });
  assert.deepEqual(sides(c), [OURS, OURS, OURS, THEIRS]);
});

test('never a fourth ship is launched, whatever bays the ark has', () => {
  assert.equal(equip(begun(1, 3, { wing: 2 }), { bays: 2 }).launches, 3);
});

/** What the fight at the campaign's only place is said to be. */
function fightAt(c: Campaign): string {
  const [place] = c.state.places;
  return optionText(c, place, c.kindOf(place).options[0], 0);
}
for (const [col, theirs, says] of [
  [1, 1, '3 ships to beat'],
  [6, 2, '3 ships to beat'],
  [11, 3, '3 ships to beat'],
] as const) {
  test(`in column ${col} of the map, ${theirs} of the enemies' ships fight at a time`, () => {
    const c = begun(col);
    assert.ok(fightAt(c).endsWith(says), fightAt(c));
    c.act(0);
    assert.deepEqual(sides(c), [OURS, ...Array(theirs).fill(THEIRS)]);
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
  const { ships: there, atOnce } = infoAt(c, h);
  return atOnce ? Object.values(atOnceText(atOnce, there.length)).filter(Boolean).join(', ') : '';
};
/** The ships (ids) that the panel shows at the ark's hex. */
const shownThere = (c: Campaign) => infoAt(c).ships.map((s) => s.id);
/** That the fight at the ark, once it is on, is as the panel says. */
function assertFoughtAsSaid(c: Campaign): void {
  const { atOnce } = infoAt(c);
  assert.deepEqual(
    [atOnce!.ours, atOnce!.theirs],
    [0, 1].map((side) => sides(c).filter((s) => s === side).length),
  );
}

for (const [col, guards, bays, says] of [
  [1, 3, 0, 'One of three fights at a time, against one of yours'],
  [6, 3, 1, 'Two of three fight at a time, against two of yours'],
  [6, 2, 0, 'Both fight at once, against one of yours'],
  [11, 3, 2, 'All three fight at once, against three of yours'],
  [11, 8, 0, 'Three of 8 fight at a time, against one of yours'],
] as const) {
  test(`${guards} guards in column ${col}: "${says}", and so they do`, () => {
    const c = begun(col, guards);
    if (bays) equip(c, { bays });
    assert.equal(saysAtOnce(c), says);
    c.act(0);
    assertFoughtAsSaid(c);
  });
}

test('nothing is said of how many fight at a time where only one ship is in the way', () => {
  assert.equal(saysAtOnce(begun(11, 1)), '');
});

test('no more of the fleet fight at a time than there are', () => {
  const c = begun(11);
  equip(c, { bays: 2 });
  c.state.fleet.length = 2;
  assert.equal(saysAtOnce(c), 'All three fight at once, against two of yours');
});

test('an ark with no ships is told only how many of the others fight', () => {
  const c = begun(11);
  c.state.fleet = [];
  assert.equal(saysAtOnce(c), 'All three fight at once');
});

/** The flagship has come to a hex far from its own, and the ark is on it. */
function onTheFlagshipsHex(c: Campaign): Campaign {
  c.state.flagship = { row: 2, col: 3 };
  return arkAt(c, c.state.flagship);
}

test("three of the flagship's side fight at a time, wherever it is", () => {
  const c = onTheFlagshipsHex(begun());
  assert.equal(saysAtOnce(c), 'Three of four fight at a time, against one of yours');
  c.attackFlagship();
  assertFoughtAsSaid(c);
});

/** The ships at the campaign's only place have caught the ark at this hex. */
function caughtAt(c: Campaign, ark: Hex): Campaign {
  const [place] = c.state.places;
  arkAt(c, ark);
  place.goal = { ...c.state.ark };
  c.state.fight = { caughtBy: { row: place.row, col: place.col } };
  return c;
}

test('ships that have caught the ark fight as many at a time as is usual where it is', () => {
  const c = caughtAt(begun(1), { row: 4, col: 6 });
  assert.equal(saysAtOnce(c), 'Two of three fight at a time, against one of yours');
  assertFoughtAsSaid(c);
});

/** The guards of a thing to do at a place. */
const guardsThere = () => quietGuarded().options[0].guards!;
type Guards = ReturnType<typeof guardsThere>;
/** The ark is at a place with a thing to do for each of these guards, against them. */
const choosingBetween = (...guards: Guards[]) =>
  begun(1, 2, { places: [{ ...quiet(), options: guards.map((g, i) => ({ name: `Option ${i}`, guards: g })) }] });

test('guards of two fights at one place are not counted together', () => {
  const guards = guardsThere(),
    c = choosingBetween(guards, guards);
  c.state.places[0].guards = [['iron_swarm', 'iron_swarm'], ['iron_swarm']];
  assert.equal(saysAtOnce(c), '');
  c.state.places[0].guards[1] = [];
  assert.equal(saysAtOnce(c), 'One of two fights at a time, against one of yours', 'once one of them is won');
});

const PAIR = ['iron_swarm', 'iron_swarm'];

test('options with the same guards are one fight', () => {
  const guards = guardsThere(),
    c = choosingBetween(guards, { ...guards, same: true });
  c.state.places[0].guards = [PAIR, PAIR];
  assert.equal(saysAtOnce(c), 'One of two fights at a time, against one of yours');
});

/** The ark is where somebody may lie in wait, and somebody does. */
function ambushed(): Campaign {
  const c = choosingBetween({ ...guardsThere(), chance: 0.5 });
  c.state.places[0].guards = [PAIR];
  return c;
}

test('who may lie in wait stays a secret', () => {
  assert.equal(saysAtOnce(ambushed()), '');
});

test('who may lie in wait changes nothing about what is said of the guards in sight', () => {
  const guards = guardsThere(),
    c = choosingBetween(guards, { ...guards, chance: 0.5 });
  c.state.places[0].guards = [PAIR, PAIR];
  assert.equal(saysAtOnce(c), 'One of two fights at a time, against one of yours');
});

test('once an ambush is on, the panel shows who it is', () => {
  const c = ambushed();
  c.act(0);
  assert.deepEqual(shownThere(c), PAIR);
  assertFoughtAsSaid(c);
});

/** The ark holds the place that it is at, and raiders are on their way to it. */
function raidersHeadedFor(c: Campaign): Place {
  const [held] = c.state.places;
  held.ours = true;
  held.guards = [[]];
  c.rules.places.push(shipped.places.find((p) => p.id === c.rules.raids.by)!);
  c.state.places.push({
    ...held,
    kind: c.rules.raids.by,
    ours: false,
    col: 1,
    goal: { row: held.row, col: held.col },
    raid: true,
    guards: [Array(3).fill('iron_swarm')],
  });
  return held;
}

test('raiders fight as many at a time as is usual at the place they are headed for', () => {
  const c = begun(6),
    held = raidersHeadedFor(c);
  assert.equal(saysAtOnce(c, held), 'Two of three fight at a time, against one of yours');
});

/** The ark is where this quest goes on. */
function questHere(c: Campaign, quest: Omit<NonNullable<Campaign['state']['quests']>[number], 'at' | 'until'>): void {
  c.state.quests = [{ at: { ...c.state.ark }, until: 9, ...quest }];
}
/** A quest to win a ship back from one other, at the ark. */
const winBack = (c: Campaign) =>
  questHere(c, { id: 'old-friends', ship: 'mire_leech', step: 1, guards: ['chrome_raider'] });

test('the ship that a quest is about is one of those to fight', () => {
  const c = begun(1);
  c.state.places = [];
  winBack(c);
  assert.equal(saysAtOnce(c), 'One of two fights at a time, against one of yours');
});

test("a quest's fight and that for the place it is at are not counted together", () => {
  const c = begun(1);
  winBack(c);
  assert.equal(saysAtOnce(c), '');
});

test('the guards of a place are counted where a quest has nobody to fight', () => {
  const c = begun(1);
  questHere(c, { id: 'lifeboat', ship: 'mire_leech', step: 0 });
  assert.equal(saysAtOnce(c), 'One of three fights at a time, against one of yours');
});

test("once a fight at a quest's hex is on, only who is in it is shown", () => {
  const c = begun(1);
  winBack(c);
  c.act(0);
  assert.equal(saysAtOnce(c), 'One of three fights at a time, against one of yours');
  assert.deepEqual(shownThere(c), Array(3).fill('iron_swarm'));
});

test('nothing is said of the guards of a place while a fight with nobody in it is on there', () => {
  const c = begun(1);
  questHere(c, { id: 'cold-start', ship: 'mire_leech', step: 1, guards: [] });
  assert.equal(saysAtOnce(c), 'One of three fights at a time, against one of yours');
  c.state.fight = { quest: 'cold-start' };
  assert.equal(saysAtOnce(c), '');
});

/** The ark is where a quest lends a ship, to fight two. */
const borrowedWings = (c: Campaign) =>
  questHere(c, { id: 'borrowed-wings', ship: 'mire_leech', step: 0, guards: PAIR });

test('a borrowed ship counts for a player who has none', () => {
  const c = begun(1);
  Object.assign(c.state, { places: [], fleet: [] });
  borrowedWings(c);
  assert.equal(saysAtOnce(c), 'One of two fights at a time, against one of yours');
});

test('in a quest with a borrowed ship only that one flies', () => {
  const c = begun(1);
  c.state.places = [];
  equip(c, { bays: 1 });
  borrowedWings(c);
  assert.equal(saysAtOnce(c), 'One of two fights at a time, against one of yours');
  c.state.fight = { quest: 'borrowed-wings' };
  assertFoughtAsSaid(c);
});

test('the flagship always has three ships fighting at a time', () => {
  const last = onTheFlagshipsHex(begun());
  last.attackFlagship();
  assert.equal(sides(last).filter((s) => s).length, 3);
});

// ---------------------------------------------------------------- aces

/** The ark is on a place at 4/1 again, that one ship guards, and attacks it. */
function attackAgain(c: Campaign): void {
  c.state.places = [spotAt({ row: 4, col: 1 })];
  arkAt(c, c.state.places[0]);
  c.state.acted = false;
  c.act(0);
}

/** The first ship of the fleet has won twelve fights, choosing the first perk at each rank. Returns what each rank brought. */
function twelveWins() {
  const c = begun(),
    [lead] = c.state.fleet,
    plain = builtAs(c, lead);
  const ranks: { wins: number; aces: unknown; said: string; offered: number; fresh: number }[] = [];
  for (let wins = 1; wins <= 12; wins++) {
    attackAgain(c);
    const came = endFight(c, { ours: [c.state.fleet[0].crew], theirs: [0] });
    if (!came.aces) continue;
    const { perks } = newAce(c)!;
    ranks.push({
      wins,
      aces: came.aces,
      said: told(came),
      offered: perks.length,
      fresh: perks.filter((p) => !perksOfAce(c, lead).includes(p)).length,
    });
    choosePerk(c, perks[0].id);
  }
  return { c, lead, plain, ranks };
}

test('a ship becomes an ace at three wins, and gets another perk at six and at ten', () => {
  const { c, lead, ranks } = twelveWins();
  assert.deepEqual(
    ranks.map((r) => r.wins),
    [3, 6, 10],
  );
  assert.deepEqual(
    [perksOfAce(c, lead).length, new Set([lead.perk, ...lead.more!]).size, nextRank(c, lead)],
    [3, 3, undefined],
  );
});

test('the news of a later rank says how many fights the ace has won', () => {
  const { lead, ranks } = twelveWins(),
    who = { id: lead.id, name: lead.name };
  assert.deepEqual(
    ranks.map((r) => r.aces),
    [[who], [{ ...who, wins: 6 }], [{ ...who, wins: 10 }]],
  );
});

test('the player reads that an ace has won enough for another perk', () => {
  const {
    lead,
    ranks: [, six, ten],
  } = twelveWins();
  assert.ok(six.said.includes(`${lead.name} has won 6 fights, and gets another perk.`), six.said);
  assert.ok(ten.said.includes(`${lead.name} has won 10 fights, and gets another perk.`), ten.said);
});

test("at each rank an ace is offered three perks that it doesn't have", () => {
  assert.deepEqual(
    twelveWins().ranks.map((r) => [r.offered, r.fresh]),
    [
      [3, 3],
      [3, 3],
      [3, 3],
    ],
  );
});

test("an ace's perks change how its ship is built", () => {
  const { c, lead, plain } = twelveWins();
  assert.notDeepEqual({ ...builtAs(c, lead), name: '' }, { ...plain, name: '' });
});

test('all the perks of an ace are kept with the campaign', () => {
  const { c } = twelveWins();
  assert.deepEqual(reload(c)!.state, c.state);
});

test('a kept campaign with an ace of an unknown perk is refused', () => {
  const { c, lead } = twelveWins();
  c.state.fleet = [{ ...lead, more: ['nothing'] }];
  assert.equal(reload(c), null);
});

const PLAN_B = { name: 'Plan B', wins: 7, perk: shipped.aces.perks[0], more: [shipped.aces.perks[1]] };

/** The first ship of the fleet goes out against the guards, and is lost. */
function loseLead(c: Campaign): Outcome {
  c.act(0);
  return endFight(c, { ours: [0], theirs: [1, 1, 1] });
}
/** So many fights that an ace of the first launch bay, one a fight, was lost in. Returns what came of each. */
function lost(pods: boolean, times: number): Outcome[] {
  return Array.from({ length: times }, (_, i) => {
    const c = begun();
    c.state.seed = i;
    if (pods) equip(c, { school: 2 });
    Object.assign(c.state.fleet[0], PLAN_B);
    return loseLead(c);
  });
}
let lostWithPods: Outcome[] | undefined;
/** 200 such fights with a flight school of level 2. They take a while to set up, so the tests of them share them. */
const withPods = () => (lostWithPods ??= lost(true, 200));
const gotOut = (all: Outcome[]) => all.filter((o) => o.gotOut).length;

test('without a flight school no ace whose ship is lost gets home', () => {
  assert.equal(gotOut(lost(false, 40)), 0);
});

test('with a flight school of level 2 about half of the aces whose ship is lost get home', () => {
  const out = gotOut(withPods());
  assert.ok(out > 75 && out < 125, `${out} of 200`);
});

test('an ace whose ship is lost is either home or gone', () => {
  for (const o of withPods()) assert.ok(!o.gone !== !o.gotOut, 'home or gone');
});

test('the player reads that an ace got home in a pod, and what it flies now', () => {
  const home = withPods().find((o) => o.gotOut);
  assert.match(told(home), /You lost the .*Plan B got home in a pod, and flies the .* now\./);
});

test("the player reads that an ace won't come home", () => {
  assert.match(told(withPods().find((o) => o.gone)), /Plan B won't come home\./);
});

/** With a flight school whose pods never fail, the ace of the first of three ships was lost with it. */
function podded(): Campaign {
  const c = equip(begun(), { school: 3 });
  Object.assign(c.state.fleet[0], PLAN_B);
  Object.assign(c.state.fleet[1], { name: 'Last Word', wins: 3 });
  c.state.fleet[2].wins = 2;
  loseLead(c);
  return c;
}
/** Then the only ship left, the one that the ace took over, was lost too. */
function noShipLeft() {
  const c = podded();
  c.state.fleet = [{ ...c.state.fleet[2] }];
  attackAgain(c);
  return { c, came: endFight(c, { ours: [0], theirs: [1] }) };
}

test('an ace who got home takes over the ship without an ace that has won least', () => {
  const c = podded(),
    { crew: _, id: __, ...pilot } = c.state.fleet[2];
  assert.deepEqual(
    [c.state.fleet.length, c.state.fleet[0].name, c.state.fleet[1].wins, pilot, c.state.waiting],
    [3, 'Last Word', 2, PLAN_B, undefined],
  );
});

test('an ace who got home waits if there is no ship without one', () => {
  const { c, came } = noShipLeft();
  assert.ok(told(came).endsWith('Plan B got home in a pod.'), told(came));
  assert.deepEqual(c.state.waiting, [PLAN_B]);
});

test('an ace who waits is kept with the campaign', () => {
  const { c } = noShipLeft();
  assert.deepEqual(reload(c)!.state, c.state);
});

for (const [what, waiting] of [
  ['without a name', { wins: 7 }],
  ['with an unknown perk', { ...PLAN_B, perk: 'nothing' }],
] as const) {
  test(`a kept campaign with an ace waiting ${what} is refused`, () => {
    const { c } = noShipLeft();
    Object.assign(c.state, { waiting: [waiting] });
    assert.equal(reload(c), null);
  });
}

test('an ace who waits boards nothing while there is no ship', () => {
  assert.equal(boardWaitingAces(reload(noShipLeft().c)!), null);
});

test('an ace who waits boards the next ship that is built', () => {
  const kept = reload(noShipLeft().c)!;
  assert.ok(buildShip(kept, kept.state.blueprints[0]));
  assert.match(told(cameOfTurn(kept)), /^Plan B flies the .* now\.$/);
  assert.deepEqual(
    [kept.state.fleet[0].name, kept.state.fleet[0].more, kept.state.waiting],
    ['Plan B', PLAN_B.more, undefined],
  );
});

/** A fleet of these, in a fight against one ship, with pods that never fail. */
function flying(fleet: Partial<FleetShip>[], mods: Record<string, number> = { school: 3, bays: 2 }): Campaign {
  const c = begun(1, 1),
    [first] = c.state.fleet;
  equip(c, mods);
  c.state.fleet = fleet.map((f) => ({ ...first, ...f }));
  c.act(0);
  return c;
}

test('who wins often enough in the fight that an ace is lost in is an ace too, and keeps the ship', () => {
  const c = flying([{ name: 'Plan B', wins: 4 }, { wins: 1 }, { wins: 0 }, { wins: 0 }]),
    full = c.state.fleet[0].crew;
  const came = endFight(c, { ours: [0, full, full], theirs: [0] });
  assert.equal(came.aces!.length, 1);
  assert.deepEqual(
    c.state.fleet.map((s) => [s.name, s.wins]),
    [
      [came.aces![0].name, 2],
      [undefined, 1],
      ['Plan B', 4],
    ],
  );
});

test('two aces lost in one fight both get home, each with a name of their own', () => {
  const [a, b] = shipped.aces.names,
    c = flying([
      { name: a, wins: 3 },
      { name: b, wins: 3 },
    ]);
  c.state.waiting = [{ name: 'Before', wins: 5 }];
  const came = endFight(c, { ours: [0, 0], theirs: [1] });
  assert.match(told(came), new RegExp(`${a} got home in a pod\\. ${b} got home in a pod\\.$`));
  assert.deepEqual(
    c.state.waiting!.map((p) => p.name),
    ['Before', a, b],
  );
});

test('nobody new gets the name of an ace who waits', () => {
  const [a, b] = shipped.aces.names,
    few = flying([{ wins: 2 }]);
  few.rules.aces = { ...few.rules.aces, names: [a, b] };
  few.state.waiting = [{ name: b, wins: 3 }];
  endFight(few, { ours: [1], theirs: [0] });
  assert.equal(few.state.fleet[0].name, a);
});

const [concord] = ships.filter((s) => s.id === 'concord_explorer');
/** An ace who waited with perks that this ship can't use has boarded it. */
function boarded(): Campaign {
  const c = begun(1, 1, { aces: { ...shipped.aces, perks: ['bunks', 'swing', 'engine'] } });
  c.state.fleet = [{ id: concord.id, crew: 5 }];
  c.state.waiting = [{ name: 'Plan B', wins: 6, perk: 'bunks', perks: ['swing'] }];
  boardWaitingAces(c);
  return c;
}
const thin = upgrades.find((u) => u.id === 'stripped')!;
/** An ace whose perk takes bunks away has boarded the only ship. `before`: crew aboard the ark, and on the ship. */
function thinned() {
  const c = begun(1, 1, { aces: { ...shipped.aces, perks: [thin.id] } }),
    before = c.state.crew;
  c.state.fleet = [c.state.fleet[0]];
  const had = c.state.fleet[0].crew;
  c.state.waiting = [{ name: 'Plan B', wins: 6, perk: thin.id, perks: [thin.id] }];
  boardWaitingAces(c);
  return { c, before, had };
}

test('an ace brings no crew out of nowhere', () => {
  const c = boarded();
  assert.equal(c.state.fleet[0].crew, 5);
  assert.ok(builtAs(c, c.state.fleet[0]).crew > concord.crew);
});

test('an ace who boards picks only perks that the new ship can use', () => {
  assert.deepEqual(boarded().state.fleet[0].perks, ['engine']);
});

test("crew who have no bunk after an ace's perk go to the ark", () => {
  const { c, before, had } = thinned(),
    [now] = c.state.fleet;
  assert.ok(now.crew < had);
  assert.deepEqual(
    [now.crew, now.crew + c.state.crew, now.perks],
    [builtAs(c, now).crew, had + before, undefined],
    'and there is nothing left to pick',
  );
});

test('nobody boards once the campaign is over', () => {
  const { c } = thinned();
  c.state.fleet.push({ id: concord.id, crew: 5 });
  Object.assign(c.state, { over: 'won', waiting: [{ name: 'Late', wins: 3 }] });
  assert.equal(boardWaitingAces(c), null);
});

test('a perk that the ship has no use for changes nothing about its gun', () => {
  const c = boarded();
  delete c.state.fleet[0].perks;
  c.state.fleet[0].more = ['swing'];
  assert.deepEqual(builtAs(c, c.state.fleet[0]).primary, builtOf(c, concord.id).primary);
});

test('an ace that has won enough for two more perks picks both, one after the other', () => {
  const c = flying([{ name: 'Plan B', wins: 9, perk: shipped.aces.perks[0] }]);
  endFight(c, { ours: [1], theirs: [0] });
  for (const n of [2, 3]) {
    assert.ok(choosePerk(c, newAce(c)!.perks[0].id));
    assert.equal(perksOfAce(c, c.state.fleet[0]).length, n);
  }
  assert.equal(newAce(c), null);
});

test('the ranks that the config has for aces may be in any order', () => {
  const c = at([quiet()], { aces: { ...shipped.aces, ranks: [10, 6] } });
  assert.equal(nextRank(c, { id: 'iron_swarm', crew: 1, name: 'A', wins: 4 }), 6);
});

const WINS = shipped.aces.wins;
/** The first ship of a wing has won all but one of the fights that make an ace. */
function nearlyAce(): Campaign {
  const c = guarded();
  for (let i = 1; i < WINS; i++) win(c);
  return c;
}
/** The wing has won the fight that makes it aces. `perks`: what the first ship is offered. */
function aces() {
  const c = nearlyAce(),
    [ship] = c.state.fleet,
    came = win(c),
    { name, perks } = ship;
  return { c, ship, came, name, perks };
}
/** And the first ace has chosen a perk. */
function chosen() {
  const all = aces();
  assert.ok(choosePerk(all.c, all.perks![0]));
  return all;
}

test('a ship is no ace before it has won enough fights', () => {
  const c = guarded(),
    [ship] = c.state.fleet;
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
  assert.ok(told(came).includes(`The Iron Swarm is an ace now: ${name}.`), told(came));
});

test('a new ace is offered one of three perks', () => {
  const { c, ship, perks } = aces();
  assert.equal(perks!.length, 3);
  assert.equal(newAce(c)!.ship, ship);
});

test('the perks on offer are kept with the campaign', () => {
  const { c } = aces();
  assert.deepEqual(reload(c)!.state, c.state);
});

test('only a perk on offer can be chosen', () => {
  assert.equal(choosePerk(aces().c, 'nothing'), false);
});

test('the chosen perk makes the ace better, under its name', () => {
  const { c, ship, name, perks } = chosen();
  assert.deepEqual([ship.perk, ship.perks, builtAs(c, ship).name], [perks![0], undefined, name]);
  assert.notDeepEqual(builtAs(c, ship), { ...builtOf(c, ship.id), name });
});

test("once an ace has chosen, it is the next one's turn", () => {
  const { c, ship } = chosen();
  assert.notEqual(newAce(c)!.ship, ship);
});

test('a ship becomes an ace only once', () => {
  assert.equal(win(chosen().c).aces, undefined);
});

/** So many Iron Swarms with a full crew, each with this too. */
const swarms = (n: number, more: Partial<FleetShip> = {}): FleetShip[] =>
  Array.from({ length: n }, () => ({ id: 'iron_swarm', crew: 8, ...more }));
/** Five Iron Swarms have won a fight that the second was lost in, so that the fourth came in, but not the fifth. */
function fiveWonOnce(): Campaign {
  const c = guarded();
  c.state.fleet = swarms(5);
  win(c, [8, 0, 8, 8, 8], 4);
  return c;
}

test('only ships that fought count as winners', () => {
  assert.deepEqual(
    fiveWonOnce().state.fleet.map((s) => s.wins),
    [1, 1, 1, undefined],
    'the one that came in for the one that was lost, but not the last',
  );
});

test('a fight that is not won is no win', () => {
  const c = fiveWonOnce();
  endFight(inFight(c), { ours: [8, 8, 8, 8], theirs: [5] });
  assert.equal(c.state.fleet[0].wins, 1, 'no win');
});

/** An ace one short of its crew has chosen more bunks. `more`: how many it has bunks for now. */
function bunked() {
  const c = guarded(),
    [ship] = c.state.fleet,
    full = builtOf(c, ship.id).crew;
  Object.assign(ship, { wins: 3, name: 'Lucky Penny', perks: ['bunks'], crew: full - 1 });
  choosePerk(c, 'bunks');
  return { c, ship, full, more: builtAs(c, ship).crew };
}
/** The same ace in a fight. */
function bunkedInFight() {
  const all = bunked(),
    { c } = all;
  Object.assign(c.state, { fight: { option: 0 } });
  c.state.places[0].guards = [['iron_swarm']];
  return all;
}

test('more bunks for an ace are full at once', () => {
  const { c, ship, full, more } = bunked();
  assert.ok(more > full);
  assert.deepEqual([ship.crew, shortOf(c, ship)], [more - 1, 1]);
});

test("an ace's crew in its new bunks is still there after a reload", () => {
  const { c, more } = bunked();
  assert.equal(reload(c)!.state.fleet[0].crew, more - 1);
});

test('an ace fights under its name, with its perk', () => {
  const { c, more } = bunkedInFight(),
    [flown, other] = c.fight!.teamFleets[0];
  assert.deepEqual(
    [flown.name, flown.crew, flown.aboard, other.name],
    ['Lucky Penny', more, more - 1, 'Chrome Raider'],
  );
});

test('an ace is lost with its ship', () => {
  const { c } = bunkedInFight(),
    says = told(endFight(c, { ours: [0, 5, 5], theirs: [1] }));
  assert.ok(says.includes("You lost the Iron Swarm. Lucky Penny won't come home."), says);
  assert.ok(c.state.fleet.every((s) => s.name !== 'Lucky Penny'));
});

test('an improved blueprint is good for the aces of its kind too', () => {
  const c = guarded(),
    [ship] = c.state.fleet;
  Object.assign(ship, { name: 'Plan B', perk: 'bunks' });
  ship.crew = builtAs(c, ship).crew;
  c.state.offers = [['bunks']];
  improveBlueprint(c, ship.id, 'bunks');
  assert.equal(ship.crew, builtAs(c, ship).crew);
  assert.ok(ship.crew > builtOf(c, ship.id).crew);
});

/** A quest of the shipped campaign that asks for a ship, and which of its steps does. */
const LENDING = shipped.quests.list.find((q) => q.steps.some((s) => s.lend))!,
  LEND_STEP = LENDING.steps.findIndex((s) => s.lend);
const ACE: FleetShip = { id: 'iron_swarm', crew: 5, wins: 4, name: 'Old Grudge', perk: 'gyros' };

/** The ark has an Iron Swarm with an ace, and one without. */
function withAnAceSwarm(): Campaign {
  const c = at();
  c.state.fleet = [{ id: 'chrome_raider', crew: 9 }, { id: 'iron_swarm', crew: 8 }, { ...ACE }];
  return c;
}
/** Lends an Iron Swarm to the quest that asks for a ship. */
function lendSwarm(c: Campaign): void {
  questHere(c, { id: LENDING.id, step: LEND_STEP });
  lend(c, c.state.quests![0], 'iron_swarm');
}

test('an ace is lent last of its kind', () => {
  const c = withAnAceSwarm();
  lendSwarm(c);
  assert.deepEqual(c.state.fleet[1], ACE, 'the other one went');
  lendSwarm(c);
  assert.equal(c.state.fleet.length, 1);
});

test('a lent ace comes back as it was', () => {
  const c = withAnAceSwarm();
  lendSwarm(c);
  lendSwarm(c);
  assert.ok(reload(c));
  c.state.turn = questsOf(c)[0].lent!.back;
  nextTurn(c);
  assert.deepEqual(c.state.fleet[1], ACE);
});

test('nonsense about aces is refused', () => {
  const c = at(),
    [ship] = c.state.fleet;
  for (const over of [
    { wins: -1 },
    { wins: 'x' },
    { name: 5 },
    { perk: 'nothing' },
    { perks: [] },
    { perks: ['nothing'] },
  ]) {
    c.state.fleet[0] = { ...ship, ...over } as FleetShip;
    assert.equal(reload(c), null, JSON.stringify(over));
  }
});

test('a ship that never came in has not won: the next one of the fleet takes a while', () => {
  const c = guarded();
  c.state.fleet = swarms(4, { wins: 2 });
  const w = worldOf(game, inFight(c).fight!);
  assert.equal(flewIn(w, OURS), 3);
  destroy(w, w.ships[2]);
  run(w, 0.5);
  assert.equal(flewIn(w, OURS), 3, 'half a second later it is still on its way');
  run(w, 3.4);
  assert.equal(flewIn(w, OURS), 4);
  win(c, [8, 8, 0, 8], 3);
  assert.deepEqual(
    c.state.fleet.map((s) => [s.wins, !!s.name]),
    [
      [3, true],
      [3, true],
      [2, false],
    ],
  );
});

/** A flight school has just come aboard for two ships with two wins each, and a third that is lent out. */
function schooled() {
  const c = guarded();
  c.state.fleet = [
    { id: 'iron_swarm', crew: 8, wins: 2 },
    { id: 'chrome_raider', crew: 9, wins: 2 },
  ];
  c.state.quests = [
    {
      id: LENDING.id,
      step: LEND_STEP,
      at: { row: 0, col: 0 },
      until: 20,
      lent: { id: 'starwing_brawler', crew: 9, wins: 2, back: 9 },
    },
  ];
  c.state.modOffers = [['school']];
  const came = pickMod(c, 'school') as Outcome,
    [a, b] = c.state.fleet;
  return { c, came, a, b, lent: questsOf(c)[0].lent! };
}

test('a flight school makes aces at once of those with enough wins, lent ones too, and all of them are told of', () => {
  const { came, a, b, lent } = schooled();
  assert.deepEqual(
    came.aces!.map((s) => s.name),
    [a.name, b.name, lent.name],
  );
  assert.ok(a.name && b.name && lent.name && new Set([a.name, b.name, lent.name]).size === 3);
});

test('a lent ace is kept', () => {
  assert.ok(reload(schooled().c));
});

for (const over of [{ wins: -1 }, { perk: 'nothing' }]) {
  test(`a lent ace with ${JSON.stringify(over)} is refused`, () => {
    const { c, lent } = schooled();
    questsOf(c)[0].lent = { ...lent, ...over };
    assert.equal(reload(c), null);
  });
}

test('ships that have enough wins since a tweak asks for fewer are aces after the next fight', () => {
  const c = guarded();
  c.state.fleet = swarms(4);
  c.state.fleet[3].wins = 5;
  assert.equal(win(c).aces!.length, 1);
  assert.ok(c.state.fleet[3].name);
});

/** A quest of the shipped campaign with a fight that the player's own ships fly, and which of its steps has it. */
const FIGHTING =
    shipped.quests.list.find((q) => q.steps[0].fight && !q.steps[0].fight.fly) ??
    shipped.quests.list.find((q) => q.steps.some((s) => s.fight && !s.fight.fly))!,
  FIGHT_STEP = FIGHTING.steps.findIndex((s) => s.fight && !s.fight.fly);

/** The ark, with a sickbay, is in the fight of a quest with three Iron Swarms: two with two wins, one of them an ace. */
function inQuestFight(): Campaign {
  const c = at([quiet()]);
  equip(c, { sickbay: 1 });
  c.state.fleet = [
    { id: 'iron_swarm', crew: 8, wins: 2 },
    { id: 'iron_swarm', crew: 8, wins: 2, name: 'Old Grudge' },
    { id: 'iron_swarm', crew: 8 },
  ];
  questHere(c, {
    id: FIGHTING.id,
    step: FIGHT_STEP,
    ...(FIGHTING.ship ? { ship: 'chrome_raider' } : {}),
    guards: ['iron_swarm'],
  });
  Object.assign(c.state, { fight: { quest: FIGHTING.id }, acted: true });
  return c;
}

test('a fight of a quest is a win too, with all that comes home from it', () => {
  const c = inQuestFight(),
    came = endFight(c, { ours: [6, 0, 8], theirs: foesWith(c, 0), flew: 2 });
  assert.deepEqual([came.aces!.length, came.gone, came.saved], [1, ['Old Grudge'], 5]);
  assert.deepEqual(
    c.state.fleet.slice(0, 2).map((s) => s.wins),
    [3, undefined],
    'nothing for the one that never came in',
  );
});

test('an ace with more bunks keeps its crew after a fight, and people it took aboard go to the ark', () => {
  const c = guarded(),
    [ship] = c.state.fleet;
  Object.assign(ship, { name: 'Plan B', perk: 'bunks' });
  const full = builtAs(c, ship).crew,
    { crew } = c.state;
  win(c, [full + 2, 5, 5]);
  assert.deepEqual([ship.crew, c.state.crew], [full, crew + 2]);
});

test('a perk with fewer bunks sends the rest of the crew to the ark', () => {
  const c = at(undefined, { aces: { ...shipped.aces, perks: ['stripped'] } }),
    [ship] = c.state.fleet,
    { crew } = c.state;
  Object.assign(ship, { name: 'Plan B', perks: ['stripped'] });
  const had = ship.crew;
  assert.ok(choosePerk(c, 'stripped'));
  assert.equal(ship.crew, builtAs(c, ship).crew);
  assert.equal(ship.crew + c.state.crew, had + crew);
  const { state } = reload(c)!;
  assert.deepEqual([state.fleet, state.crew], [c.state.fleet, c.state.crew]);
});

/** An ace has gyros to choose, for a ship whose blueprint has as many as an upgrade may be taken. */
function gyrosToChoose() {
  const c = guarded(),
    [ship] = c.state.fleet,
    limit = upgrades.find((u) => u.id === 'gyros')!.limit;
  c.state.improved = { iron_swarm: Array(limit).fill('gyros') };
  Object.assign(ship, { name: 'Plan B', perks: ['gyros'] });
  return { c, ship };
}

test("an ace's perk comes on top of its blueprint", () => {
  const { c, ship } = gyrosToChoose(),
    { turnRate } = builtAs(c, ship);
  assert.ok(choosePerk(c, 'gyros'));
  assert.ok(builtAs(c, ship).turnRate > turnRate);
});

test("an ace's perk waits for the fight to be over", () => {
  const { c } = gyrosToChoose();
  c.state.fight = { option: 0 };
  assert.equal(newAce(c), null);
  assert.equal(choosePerk(c, 'gyros'), false);
  c.state.fight = null;
  assert.ok(choosePerk(c, 'gyros'));
});

test('a perk is offered only to a ship that it does something for', () => {
  // Loose cannon does nothing for a ship whose knives go round it.
  const c = at([quietGuarded()], { aces: { ...shipped.aces, wins: 1, perks: ['swing'] } });
  c.state.fleet = [
    { id: 'iron_swarm', crew: 8 },
    { id: 'polite_disagreement', crew: 8 },
  ];
  win(c);
  assert.deepEqual(
    c.state.fleet.map((s) => s.perks),
    [['swing'], undefined],
  );
});

for (const [what, names, given] of [
  ['names are used again when all are taken', ['A'], ['A', 'A']],
  ['an ace is never given an empty name', ['', 'A'], ['A', 'A']],
  ['with no name to give, an ace is called after its kind of ship', [''], ['Iron Swarm', 'Iron Swarm']],
] as const) {
  test(what, () => {
    const c = at([quietGuarded()], { aces: { ...shipped.aces, wins: 1, names: [...names] } });
    c.state.fleet = swarms(2);
    win(c);
    assert.deepEqual(
      c.state.fleet.map((s) => s.name),
      given,
    );
  });
}

test('the button to lend a ship says so when it is an ace that goes', () => {
  const c = at(),
    labels = () =>
      actionsAt(c, c.state.ark)
        .map((a) => a.label)
        .filter((l) => l.startsWith('Lend'));
  questHere(c, { id: LENDING.id, step: LEND_STEP });
  c.state.fleet = [
    { id: 'chrome_raider', crew: 9 },
    { id: 'iron_swarm', crew: 8, name: 'Old Grudge' },
  ];
  assert.deepEqual(labels(), ['Lend Old Grudge, the Iron Swarm', 'Lend the Chrome Raider']);
  c.state.fleet.push({ id: 'iron_swarm', crew: 8 });
  assert.ok(labels().includes('Lend the Iron Swarm'));
});
