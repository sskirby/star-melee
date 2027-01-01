// The ark's rare mods (arkMods in config/campaign.json): when they turn up, and what those do that are used on the map.
// In a battle: unit/src/sim/phoenix.test.ts and unit/src/fight-setup/ark-help.turncoat.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { levelOf, modChoices, offerMods, raisingCost, takeOutMod } from '../../../src/campaign/ark-mods.ts';
import { Campaign, type Outcome } from '../../../src/campaign/campaign.ts';
import { campaignRules, type CampaignRules } from '../../../src/config/campaign-rules.ts';
import { actionsAt, modHints, modNow, modsNews, outcomeText, whyNot } from '../../../src/campaign/campaign-words.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { hexDistance, hexesOf, sameHex, type Hex } from '../../../src/maths/hex.ts';
import { readJson, shipById } from '../../support/helpers.ts';
import { arkAt } from './ark.set-up.ts';
import { endBattle, reload } from './battle-end.set-up.ts';
import { equip, fullCrews, peopleOf } from './equipped.ts';
import { coverUp, loadedWith } from './state.set-up.ts';
import type { ArkMod, CampaignPlace } from '../../../src/config/types.ts';

const loaded = loadConfig(readJson),
  {
    ships,
    gauntlet: { upgrades },
  } = loaded,
  shipped = campaignRules(loaded),
  { arkMods } = shipped;
const modOf = (id: string): ArkMod => arkMods.list.find((m) => m.id === id)!;
const isRare = (id: string) => !!modOf(id).rare;
const SEEDS = Array.from({ length: 60 }, (_, i) => i),
  MANY = Array.from({ length: 300 }, (_, i) => i);
const GUARD = 'iron_swarm';

const spot: CampaignPlace = {
  id: 'spot',
  look: 'wrecks',
  names: ['Spot'],
  description: '',
  count: 1,
  where: [0, 1],
  alarm: 0,
  options: [
    { name: 'Go', gives: { metal: 10 }, guards: { ships: [1, 1], score: [14, 14], skill: 'easy', hazards: 'low' } },
  ],
};
type Guards = NonNullable<CampaignPlace['options'][number]['guards']>;
/** That place, guarded like this. */
const guardedSo = (over: Partial<Guards>): CampaignPlace => ({
  ...spot,
  options: [{ ...spot.options[0], guards: { ...spot.options[0].guards!, ...over } }],
});
/** The ark is at the only place of its map, which one ship guards, with these mods, four ships and plenty of everything. All of the map is uncovered. */
function at(mods: Record<string, number> = {}, over: Partial<CampaignRules> = {}, seed = 1): Campaign {
  const c = equip(
      Campaign.start(
        { ...shipped, enemyWing: { two: 0, three: 0 }, dominion: [GUARD], terrain: [], places: [spot], ...over },
        ships,
        seed,
        upgrades,
      ),
      mods,
    ),
    { state } = c;
  const [place] = state.places,
    [first] = state.fleet;
  arkAt(c, place);
  Object.assign(state, {
    metal: 500,
    crew: 100,
    turn: 20,
    seen: hexesOf(c.rules.map).map((_, i) => i),
    fleet: Array.from({ length: 4 }, () => ({ ...first })),
  });
  Object.assign(place, { visited: true, guards: [[GUARD]] });
  delete state.modOffers;
  return c;
}
/** The battle that is on is lost, with every ship in it. */
const loseAll = (c: Campaign) => endBattle(c, { ours: [0, 0, 0, 0], theirs: [9], flew: 4 });
/** The battle at the ark's place was fought and lost, with every ship in it. */
function lost(c = at({ time: 1 })): Campaign {
  c.act(0);
  loseAll(c);
  return c;
}

// ---------------------------------------------------------------- when they turn up

/** The ark is so far across the map: 0 is its left edge, 1 its right one, where rare mods turn up. */
function across(c: Campaign, share: number): Campaign {
  c.state.ark.col = Math.round(share * (c.rules.map.width - 1));
  return c;
}
/** The offers that an ark so far across the map gets, 0 to 1, one after the other. */
function offersAt(share: number, seed: number, count = 1): string[][] {
  const c = across(at({ bays: 1 }, {}, seed), share);
  return Array.from({ length: count }, () => {
    delete c.state.modOffers;
    offerMods(c);
    return modChoices(c).map((m) => m.id);
  });
}
/** The rare mods that are offered in the campaign with this seed, of many offers. */
const raresIn = (seed: number) => offersAt(1, seed, 6).flat().filter(isRare);

test('there are six rare mods', () => {
  assert.deepEqual(
    arkMods.list.filter((m) => m.rare).map((m) => m.name),
    ['Phoenix core', 'Turncoat codes', 'Hive mind', 'Time core', 'Wormhole drive', 'Graft lab'],
  );
});

test('no rare mod turns up on the left half of the map', () => {
  for (const seed of SEEDS) assert.deepEqual(offersAt(0.4, seed, 6).flat().filter(isRare), []);
});

test('about half of all campaigns have a rare mod', () => {
  const n = MANY.filter((seed) => raresIn(seed).length).length;
  assert.ok(n > MANY.length * 0.4 && n < MANY.length * 0.6, `${n} of ${MANY.length}`);
});

test('no campaign has two', () => {
  for (const seed of MANY) assert.ok(raresIn(seed).length <= 1, `seed ${seed}`);
});

test('it is there the first time that the ark finds a mod on the right half', () => {
  const having = SEEDS.filter((seed) => raresIn(seed).length);
  assert.ok(having.length);
  for (const seed of having) assert.ok(offersAt(0.6, seed)[0].some(isRare), `seed ${seed}`);
});

test('whether a campaign has one is settled as it starts, whatever the turn', () => {
  const has = (seed: number, turn: number) => {
    const c = across(at({ bays: 1 }, {}, seed), 1);
    Object.assign(c.state, { turn });
    offerMods(c);
    return !!c.state.rareOffered;
  };
  for (const seed of SEEDS) assert.equal(has(seed, 9), has(seed, 40), `seed ${seed}`);
});

test('a rare mod that there is no room for among those to pick from comes another time', () => {
  const c = across(at({}, { arkMods: { ...arkMods, choices: 1 } }, SEEDS.find((seed) => raresIn(seed).length)!), 1);
  offerMods(c); // (an ark with no mod for battles is offered one of those first)
  assert.ok(!modChoices(c)[0].rare);
  equip(c, { bays: 1 });
  delete c.state.modOffers;
  offerMods(c);
  assert.ok(modChoices(c)[0].rare);
});

test("a campaign that is loaded again doesn't offer it a second time", () => {
  const c = across(at({}, {}, SEEDS.find((seed) => raresIn(seed).length)!), 1);
  offerMods(c);
  const again = reload(c)!;
  delete again.state.modOffers;
  for (let i = 0; i < 6; i++) offerMods(again);
  assert.ok(!again.state.modOffers!.flat().some(isRare));
});

test('every rare mod turns up', () => {
  assert.equal(new Set(MANY.flatMap(raresIn)).size, 6);
});

test('an ark that could only get rare mods is offered none on the left half of the map', () => {
  const c = across(at({}, { arkMods: { ...arkMods, list: arkMods.list.filter((m) => m.rare) } }), 0);
  offerMods(c);
  assert.equal(c.state.modOffers, undefined);
});

test("an ark with a phoenix core has a mod for battles, and isn't sure to be offered one", () => {
  const forBattles = arkMods.list.filter(({ levels: [{ adds, help }] }) => adds?.wing || help).map((m) => m.id);
  const offers = SEEDS.map((seed) => {
    const c = across(at({ phoenix: 1 }, {}, seed), 0);
    offerMods(c);
    return modChoices(c).map((m) => m.id);
  });
  assert.ok(offers.some((ids) => !ids.some((id) => forBattles.includes(id))));
});

test('a rare mod has one level', () => {
  for (const mod of arkMods.list.filter((m) => m.rare))
    assert.equal(raisingCost(at({ [mod.id]: 1 }), mod.id), null, mod.name);
});

test('a screen reader hears that a mod is rare', () => {
  const c = at();
  c.state.modOffers = [['phoenix', 'bays']];
  assert.ok(modsNews(c).includes('Phoenix core, rare: '), modsNews(c));
});

test('the player reads what a rare mod is good with', () => {
  assert.deepEqual(modHints(at({ school: 1 }), modOf('hive')).good, [
    'With Flight school: you have an ace sooner, and so a perk for all.',
  ]);
});

// ---------------------------------------------------------------- the battles of an ark with a phoenix core or the codes

test('with a phoenix core the first ship that is lost comes back with half its crew', () => {
  const c = at({ phoenix: 1 });
  c.act(0);
  assert.deepEqual(c.battle!.phoenix, { side: 0, crewShare: 0.5 });
});

test('a duel has no phoenix', () => {
  const c = at({ phoenix: 1 }, { places: [guardedSo({ duel: true })] });
  c.act(0);
  assert.equal(c.battle!.phoenix, undefined);
});

test('the turncoat codes can be called once in a battle', () => {
  const c = at({ codes: 1 });
  c.act(0);
  assert.equal(c.battle!.help!.calls!.turncoat, 1);
});

test('one that comes over flies as well as before', () => {
  const c = at({ codes: 1 }, { places: [guardedSo({ skill: 'hard' })] });
  c.act(0);
  assert.equal(c.battle!.seats.find((s) => s.turncoat)!.skill, 'hard');
});

test('the codes have a seat of their own', () => {
  const c = at({ codes: 1 });
  c.act(0);
  assert.equal(c.battle!.seats.filter((s) => s.turncoat && s.empty && s.side === 0).length, 1);
});

/** The ark's mods as a tweak has them that lets the turncoat codes be called twice. */
const TWO_CALLS = {
  ...arkMods,
  list: arkMods.list.map((m) =>
    m.id === 'codes' ? { ...m, levels: [{ ...m.levels[0], help: { kind: 'turncoat' as const, calls: 2 } }] } : m,
  ),
};

test('codes that a tweak lets the ark call twice have two seats', () => {
  const c = at({ codes: 1 }, { arkMods: TWO_CALLS });
  c.act(0);
  assert.equal(c.battle!.seats.filter((s) => s.turncoat).length, 2);
});

test('where there is no enemy but the flagship, the codes are no help', () => {
  const c = at({ codes: 1 });
  Object.assign(c.state, { ark: { ...c.state.flagship }, escorts: [] });
  c.attackFlagship();
  assert.deepEqual([c.battle!.help, c.battle!.seats.filter((s) => s.turncoat)], [undefined, []]);
});

/** The battle of a quest against nobody is on, with rocks to keep off a ship. */
function againstRocks(c: Campaign): Campaign {
  c.state.quests = [{ id: 'cold-start', step: 1, at: { ...c.state.ark }, until: 99, guards: [] }];
  c.state.battle = { quest: 'cold-start' };
  return c;
}

test("a quest's battle against nobody can be flown with the codes aboard", () => {
  const c = againstRocks(at({ codes: 1 }));
  assert.deepEqual(c.battle!.teamFleets[1], []);
  assert.ok(c.battle!.seats.every((s) => s.ship));
});

test('without the codes there is no such seat', () => {
  const c = at({ crates: 1 });
  c.act(0);
  assert.ok(!c.battle!.seats.some((s) => s.turncoat));
});

// ---------------------------------------------------------------- hive mind

/** With a hive mind, or without, an ace with the gyros perk leads the fleet, and another has fewer wins and another perk. */
function hive(mods: Record<string, number> = { hive: 1 }): Campaign {
  const c = at(mods),
    [ace, second] = c.state.fleet;
  Object.assign(ace, { name: 'Ann', perk: 'gyros', wins: 5 });
  Object.assign(second, { name: 'Bob', perk: 'reactor', wins: 3 });
  return c;
}
const turning = (c: Campaign, i: number) => c.builtAs(c.state.fleet[i]).turnRate;

test('with a hive mind the first perk of the best ace counts for the whole fleet', () => {
  const plain = hive({}),
    c = hive();
  for (const i of [1, 2, 3]) assert.ok(turning(c, i) > turning(plain, i), `ship ${i}`);
});

test('the best ace gets no more of its own perk', () => {
  assert.equal(turning(hive(), 0), turning(hive({}), 0));
});

test('the perk of another ace is not shared', () => {
  const energy = (c: Campaign) => c.builtAs(c.state.fleet[2]).energy;
  assert.deepEqual(energy(hive()), energy(hive({})));
});

test("the order of the fleet doesn't change whose perk is shared, also between aces with as many wins", () => {
  const c = hive();
  c.state.fleet[1].wins = 5;
  const before = c.sharedPerk;
  c.state.fleet.reverse();
  assert.deepEqual([before?.id, c.sharedPerk?.id], ['gyros', 'gyros']);
});

test('of aces with as many wins, the one with the most perks shares its first', () => {
  const c = hive(),
    [, second] = c.state.fleet;
  Object.assign(second, { wins: 5, more: ['gyros'] });
  assert.equal(c.sharedPerk!.id, 'reactor');
});

test("an ace who has yet to choose a perk doesn't keep another's from the fleet", () => {
  const c = hive(),
    [ace] = c.state.fleet;
  Object.assign(ace, { perk: undefined, perks: ['bunks'] });
  assert.equal(c.sharedPerk!.id, 'reactor');
});

test('when the best ace gets more bunks, those of the whole fleet are filled', () => {
  const c = at({ hive: 1 }),
    [ace, other] = c.state.fleet,
    before = other.crew;
  fullCrews(c);
  Object.assign(ace, { name: 'Ann', wins: 5, perks: ['bunks'] });
  assert.ok(c.choosePerk('bunks'));
  assert.ok(other.crew > before);
  assert.equal(other.crew, c.builtAs(other).crew);
});

test('nobody is lost when an ace who waited takes over a ship, and is the best one now', () => {
  const c = at({ hive: 1 }),
    [ann, bob] = c.state.fleet;
  Object.assign(ann, { name: 'Ann', perk: 'bunks', wins: 5 });
  Object.assign(bob, { name: 'Bob', perk: 'gyros', wins: 3 });
  fullCrews(c);
  const before = peopleOf(c);
  c.state.waiting = [{ name: 'Zed', perk: 'reactor', wins: 20 }];
  c.board();
  assert.equal(c.sharedPerk!.id, 'reactor');
  assert.ok(c.state.fleet.every((s) => s.crew <= c.builtAs(s).crew));
  assert.equal(peopleOf(c), before);
});

test('a mod that is always ready has nothing said of that', () => {
  const c = at();
  for (const mod of arkMods.list.filter(
    ({ levels: [{ takesBack, jumps, sharesPerk }] }) => !takesBack && !jumps && !sharesPerk,
  ))
    assert.equal(modNow(c, mod), '', mod.id);
});

test('the list says which perk is shared', () => {
  assert.ok(modNow(hive(), modOf('hive')).startsWith('Now: '));
  assert.equal(modNow(at({ hive: 1 }), modOf('hive')), 'You have no ace with a perk yet.');
});

test('nobody is lost when the ace whose bunks the fleet had is lost', () => {
  const c = at(),
    bunks = upgrades.find((u) => (u.multiply?.crew ?? 1) > 1)!;
  Object.assign(c.state.fleet[0], { name: 'Ann', perk: bunks.id, wins: 5 });
  equip(c, { hive: 1 });
  fullCrews(c);
  const crews = c.state.fleet.slice(1).map((s) => s.crew),
    before = c.state.crew;
  c.act(0);
  endBattle(c, { ours: [0, ...crews], theirs: [0], flew: 1 });
  const room = c.builtOf(c.state.fleet[0].id).crew;
  assert.ok(crews[0] > room, 'there were more bunks');
  assert.deepEqual(
    c.state.fleet.map((s) => s.crew),
    [room, room, room],
  );
  assert.equal(c.state.crew, before + crews.reduce((sum, n) => sum + n - room, 0));
});

// ---------------------------------------------------------------- time core

test('with a time core a lost battle can be taken back: it is on again, with the fleet as it was', () => {
  const c = at({ time: 1 });
  c.act(0);
  const { fleet, metal, crew } = structuredClone(c.state);
  loseAll(c);
  assert.equal(c.state.fleet.length, 0);
  assert.ok(c.takeBack());
  assert.deepEqual([c.state.fleet, c.state.metal, c.state.crew], [fleet, metal, crew]);
  assert.ok(c.battle);
});

test('without a time core there is nothing to take back', () => {
  const c = lost(at());
  assert.ok(!c.canTakeBack && !c.takeBack());
});

test('a battle that was won is not taken back', () => {
  const c = at({ time: 1 });
  c.act(0);
  endBattle(c, { ours: [1, 9, 9, 9], theirs: [0], flew: 1 });
  assert.ok(!c.canTakeBack);
});

test('a battle that is taken back goes another way', () => {
  const c = at({ time: 1 });
  c.act(0);
  const { seed } = c.battle!;
  loseAll(c);
  c.takeBack();
  assert.notEqual(c.battle!.seed, seed);
});

test('it works once every ten turns', () => {
  const c = lost();
  c.takeBack();
  loseAll(c);
  assert.deepEqual([c.canTakeBack, c.takeBackWait], [false, 10]);
  c.state.turn += 9;
  assert.equal(modNow(c, modOf('time')), 'Ready again in 1 turn.');
  c.state.turn++;
  assert.equal(modNow(c, modOf('time')), 'Ready.');
});

test('a time core that was taken out takes nothing back', () => {
  const c = lost();
  takeOutMod(c, 'time');
  assert.ok(!c.canTakeBack && !c.takeBack());
});

test('who flies stays as the player chose after the battle', () => {
  const c = at({ time: 1 });
  c.pilots = 2;
  lost(c).pilots = 1;
  c.takeBack();
  assert.equal(c.pilots, 1);
});

/** What each ship of the other side has left, if they all have the same. */
const eachOfTheirs = (c: Campaign, crew: number) => c.battle!.teamFleets[1].map(() => crew);

/** An ark with a time core has fought a convoy, lost nobody, and stopped so many of its transports. */
function foughtConvoy(stopped: number): Campaign {
  const convoy = shipped.places.find((p) => p.id === 'convoy')!,
    c = at({ time: 1 }, { places: [{ ...convoy, where: [0, 1] }] });
  c.act(0);
  endBattle(c, { theirs: eachOfTheirs(c, 5), flew: 1, held: true, stopped });
  return c;
}

test('a convoy that got away can be taken back', () => {
  assert.ok(foughtConvoy(0).canTakeBack);
});

test('a convoy of which a transport was stopped is not taken back', () => {
  assert.ok(!foughtConvoy(1).canTakeBack);
});

test('a lost battle of a quest can be taken back', () => {
  const c = againstRocks(at({ time: 1 }));
  endBattle(c, { ours: [0, 0, 0, 0], theirs: [], flew: 1 });
  assert.ok(c.canTakeBack);
});

test('a lost battle stays lost once the next one has begun', () => {
  const c = lost();
  c.begin('flagship');
  endBattle(c, { ours: [9], theirs: eachOfTheirs(c, 0), flew: 1 });
  assert.ok(!c.canTakeBack);
});

test('once the turn has ended, the battle stays lost', () => {
  const c = lost();
  c.endTurn();
  assert.ok(!c.canTakeBack);
});

test('a campaign that was lost with the battle can be taken back', () => {
  const c = at({ time: 1 });
  c.state.alarm = c.rules.alarm.max;
  arkAt(c, c.state.flagship);
  c.attackFlagship();
  endBattle(c, { ours: [0, 0, 0, 0], theirs: eachOfTheirs(c, 9), flew: 4 });
  assert.equal(c.state.over, 'lost');
  assert.ok(c.takeBack());
  assert.deepEqual([c.state.over, c.state.battle], [null, 'flagship']);
});

test('what there is to take back is kept with the campaign', () => {
  const c = reload(lost())!;
  assert.ok(c.takeBack());
  assert.deepEqual([c.state.fleet.length, !!c.battle], [4, true]);
});

test("what can't be gone back to is dropped, and the campaign goes on", () => {
  const c = lost();
  c.state.before!.fleet = 'none' as unknown as [];
  assert.equal(reload(c)!.canTakeBack, false);
});

test('the map offers to take the lost battle back', () => {
  const c = lost();
  assert.ok(actionsAt(c, c.state.ark).some((a) => a.label === 'Take back the lost battle'));
});

// ---------------------------------------------------------------- wormhole drive

/** A hex with nothing on it that is this far from the ark. */
const away = (c: Campaign, far: number): Hex =>
  hexesOf(c.rules.map).find((h) => hexDistance(h, c.state.ark) === far && !sameHex(h, c.state.flagship))!;

test('with a wormhole drive the ark jumps to a hex far away', () => {
  const c = at({ wormhole: 1 }),
    to = away(c, 6);
  const came = c.jump(to);
  assert.ok(came);
  assert.ok(sameHex(c.state.ark, to));
  assert.equal(
    outcomeText(came as Outcome, (id) => shipById(ships, id), []),
    'The ark has jumped.',
  );
});

test("a jump takes none of the ark's moves", () => {
  const c = at({ wormhole: 1 }),
    before = c.movesLeft;
  c.jump(away(c, 6));
  assert.equal(c.movesLeft, before);
});

test('without the drive there is no jump', () => {
  const c = at();
  assert.equal(c.jump(away(c, 6)), false);
});

test('the ark jumps only to hexes that are uncovered', () => {
  const c = at({ wormhole: 1 }),
    to = away(c, 6);
  coverUp(c, to);
  assert.equal(c.jump(to), false);
});

test('the drive works once every five turns', () => {
  const c = at({ wormhole: 1 });
  c.jump(away(c, 6));
  assert.equal(c.jump(away(c, 6)), false);
  assert.equal(modNow(c, modOf('wormhole')), 'Ready again in 5 turns.');
  c.state.turn += 5;
  assert.ok(c.jump(away(c, 6)));
});

test('an ark that has done its work for the turn jumps no more', () => {
  const c = at({ wormhole: 1 });
  c.state.acted = true;
  assert.equal(c.jump(away(c, 6)), false);
});

test('an ark that jumps to the flagship meets it in battle', () => {
  const c = at({ wormhole: 1 });
  assert.equal(c.jump(c.state.flagship), true);
  assert.equal(c.state.battle, 'flagship');
});

test('an ark that jumps is not lying low', () => {
  const c = at({ wormhole: 1 });
  c.jump(away(c, 6));
  assert.ok(c.state.busy);
});

test('a jump gets the ark out of what holds it', () => {
  const c = at({ wormhole: 1 });
  c.state.stuck = true;
  assert.equal(c.movesLeft, 0);
  c.jump(away(c, 6));
  assert.ok(c.movesLeft > 0);
});

/** The ark could jump, but for this terrain (`has` it) on the hex six away or beside that. */
function withTerrain(has: 'leads' | 'swing', beside = false): { c: Campaign; to: Hex } {
  const kind = shipped.terrain.find((t) => t[has])!,
    c = at({ wormhole: 1 }, { terrain: [kind] }),
    to = away(c, 6);
  c.state.terrain = [{ kind: kind.id, hexes: [beside ? c.near(to)[0] : to] }];
  return { c, to };
}

test("the ark doesn't jump into a black hole", () => {
  const { c, to } = withTerrain('leads');
  assert.ok(!c.canJump(to));
});

test('an ark that jumps to beside a star swings round it', () => {
  const { c, to } = withTerrain('swing', true);
  c.jump(to);
  assert.ok(c.state.swung);
});

test('but not if it has a battle there', () => {
  const { c, to } = withTerrain('swing', true);
  Object.assign(c.state, { flagship: to, escorts: [] });
  c.jump(to);
  assert.deepEqual([c.state.battle, c.state.swung], ['flagship', undefined]);
});

test('an ark that can still move after its work can jump too', () => {
  const c = at({ wormhole: 1, drive: 3 });
  c.state.acted = true;
  assert.ok(c.canJump(away(c, 6)));
});

test("the map offers to jump where the ark can't go by itself", () => {
  const c = at({ wormhole: 1 });
  assert.deepEqual(
    actionsAt(c, away(c, 6)).map((a) => a.label),
    ['Jump here'],
  );
  assert.deepEqual(
    actionsAt(c, away(c, 1)).map((a) => a.label),
    ['Move here'],
  );
});

test('the map says that a jump to the flagship leads to a battle', () => {
  const c = at({ wormhole: 1 }),
    [jump] = actionsAt(c, c.state.flagship);
  assert.deepEqual([jump.label, jump.fights], ['Jump in and attack the flagship', true]);
});

test('the map says of a far hex when the ark can jump again', () => {
  const c = at({ wormhole: 1 });
  c.jump(away(c, 6));
  assert.ok(whyNot(c, away(c, 6)).endsWith('It can jump again in 5 turns.'), whyNot(c, away(c, 6)));
});

test('a campaign that says anything but yes to whether its rare mod was offered is not read', () => {
  const c = at();
  assert.equal(loadedWith(c, { rareOffered: 'x' }), null);
  assert.ok(loadedWith(c, { rareOffered: true }));
});

test('when the ark last jumped and took a battle back is kept', () => {
  const c = at({ wormhole: 1, time: 1 });
  c.jump(away(c, 6));
  c.state.tookBack = 12;
  assert.deepEqual([reload(c)!.jumpWait, reload(c)!.takeBackWait], [5, 2]);
});

for (const when of ['jumped', 'tookBack'] as const) {
  test(`a campaign whose ${when} is no turn is not read`, () => {
    assert.equal(loadedWith(at(), { [when]: 'x' }), null);
  });
}

// ---------------------------------------------------------------- graft lab

test('with a graft lab every blueprint has room for one improvement more', () => {
  const id = at().state.blueprints[0];
  assert.equal(at({ lab: 1 }).roomLeft(id), at().roomLeft(id) + 1);
});

test('a blueprint keeps its fourth improvement when the lab goes, but has no room', () => {
  const c = at({ lab: 1 }),
    id = c.state.blueprints[0];
  while (c.roomLeft(id)) {
    const one = c.improvements.find((i) => {
      c.state.offers = [[i.id]];
      return i.room === 1 && c.canImprove(id, i.id);
    })!;
    c.improve(id, one.id);
  }
  const { length } = c.improvementsOf(id);
  takeOutMod(c, 'lab');
  assert.equal(levelOf(c, 'lab'), 0);
  assert.deepEqual([c.improvementsOf(id).length, c.roomLeft(id)], [length, 0]);
});
