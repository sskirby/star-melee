// The factions of the campaign's galaxy (src/campaign/factions.ts): whose space is whose, what earns trust, and the ships they share.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Campaign, type Outcome } from '../../../src/campaign/campaign.ts';
import { parseCampaign } from '../../../src/campaign/parse-campaign.ts';
import { campaignRules, type CampaignRules, sizeOf, SIZES } from '../../../src/config/campaign-rules.ts';
import { nextShipText } from '../../../src/campaign/campaign-words.ts';
import { loadConfig } from '../../../src/config/config.ts';
import {
  factionCard,
  factionsOf,
  type FactionState,
  helped,
  holdsHome,
  knownFactions,
  localShips,
  lostHome,
  ownerOf,
  pickShip,
  shipPick,
  sized,
  sizeText,
} from '../../../src/campaign/factions.ts';
import { hexDistance, sameHex, type Hex } from '../../../src/maths/hex.ts';
import { advance, cardOf, fail, takeOn } from '../../../src/campaign/quests.ts';
import { readJson, shipById } from '../../support/helpers.ts';
import { equip, wellEquipped } from './equipped.ts';
import { arkAt } from './ark.set-up.ts';
import { crews, endFight, noneLeft, convoyOver } from './fight-result.set-up.ts';
import { upgraded } from '../../../src/fight-setup/upgrades.ts';
import type { CampaignFaction } from '../../../src/config/campaign-types.ts';
import { told, infoAt } from './words.set-up.ts';
import { placeOf } from './state.set-up.ts';
import { learnBlueprint } from '../../../src/campaign/blueprints.ts';
import { builtOf, costOf, shortOf } from '../../../src/campaign/fleet.ts';
import { both } from '../../../src/campaign/outcome.ts';
import { questsOf } from '../../../src/campaign/quest-state.ts';

const loaded = loadConfig(readJson),
  {
    ships,
    gauntlet: { upgrades },
  } = loaded,
  shipped = campaignRules(loaded);
const { trust, steps, reach, apart, list } = shipped.factions;

/** A campaign without terrain or anything that goes about, whose three homeworlds are these factions', in the map's order. */
function galaxy(ids = ['captains', 'courts', 'brood'], over: Partial<CampaignRules> = {}): Campaign {
  const rules = {
    ...structuredClone(shipped),
    terrain: [],
    places: shipped.places.filter((p) => ['colony', 'mine', 'derelict'].includes(p.id)),
    ...over,
  };
  const c = wellEquipped(Campaign.start(rules, ships, 3));
  c.state.factions = factionsOf(c).map((f, i) => ({ ...f, id: ids[i] }));
  return c;
}
/** Fight for a place there and win, with the ark put on it. */
function win(c: Campaign, at: Hex): Outcome {
  const place = c.placeAt(at)!;
  arkAt(c, place);
  Object.assign(c.state, { moved: 0, acted: false });
  place.visited = true;
  if (!place.guards[0].length) place.guards[0] = ['iron_swarm'];
  assert.equal(c.act(0), 'fight');
  return endFight(c, { ours: crews(c).slice(0, c.launches), theirs: place.guards[0].map(() => 0) });
}
/** The ark attacks the place there. */
function attack(c: Campaign, at: Hex): void {
  arkAt(c, at);
  c.state.acted = false;
  assert.equal(c.act(0), 'fight');
}
/** A mine of the Dominion's there, with one ship to guard it. */
function addMine(c: Campaign, at: Hex): void {
  c.state.places.push({ ...at, kind: 'mine', name: 'Pit', ours: false, guards: [['iron_swarm']] });
}
/** A mine in a faction's space, whoever's it was. */
function mineOf(c: Campaign, f: FactionState): Hex {
  const at = c.hexes.find((h) => ownerOf(c, h) === f && !c.placeAt(h) && !sameHex(h, c.state.flagship))!;
  addMine(c, at);
  return at;
}
const known = (c: Campaign, id: string) => c.state.blueprints.includes(id);

const seeds = Array.from({ length: 150 }, (_, seed) => seed);
/** Many galaxies, each with its factions. (Dealt out once, as it takes about a second. Nothing here changes them.) */
const galaxies = seeds
  .map((seed) => Campaign.start(shipped, ships, seed))
  .map((c, seed) => ({ seed, c, all: factionsOf(c) }));

test('every galaxy has three different factions', () => {
  for (const { seed, all } of galaxies) assert.equal(new Set(all.map((f) => f.id)).size, 3, `seed ${seed}`);
});

test('every faction is in some galaxy', () => {
  assert.equal(new Set(galaxies.flatMap(({ all }) => all.map((f) => f.id))).size, list.length);
});

test('each faction begins at a homeworld with a name of theirs, and with no trust', () => {
  for (const { seed, c, all } of galaxies) {
    for (const f of all) {
      const home = c.placeAt(f.home)!;
      assert.ok(
        c.kindOf(home).homeworld && factionCard(c, f.id).homes.includes(home.name),
        `seed ${seed}: ${home.name}`,
      );
      assert.deepEqual([f.trust, f.step], [0, 0]);
    }
  }
});

test('the homeworlds of a galaxy are apart from each other', () => {
  for (const { seed, all } of galaxies) {
    all.forEach((f, i) =>
      all.slice(0, i).forEach((o) => assert.ok(hexDistance(f.home, o.home) >= apart, `seed ${seed}`)),
    );
  }
});

test('a hex belongs to the faction whose homeworld is nearest, if that is within reach', () => {
  for (const { seed, c, all } of galaxies) {
    for (const h of c.hexes) {
      const least = Math.min(...all.map((f) => hexDistance(f.home, h))),
        owner = ownerOf(c, h);
      assert.equal(owner ? hexDistance(owner.home, h) : null, least <= reach ? least : null, `seed ${seed}`);
    }
  }
});

test("every ship is a faction's or the Dominion's, once", () => {
  const all = [...list.flatMap(({ ships: theirs }) => SIZES.flatMap((size) => theirs[size])), ...shipped.dominion];
  assert.deepEqual(all.toSorted(), ships.map((s) => s.id).toSorted());
  for (const f of list) for (const size of SIZES) assert.ok(f.ships[size].length, `${f.id} has a ${size} ship`);
});

test('a fight won in their space earns trust', () => {
  const c = galaxy(),
    came = win(c, mineOf(c, factionsOf(c)[0]));
  assert.deepEqual(
    [came.trust, came.toPick],
    [[{ name: 'The Free Captains', by: trust.fight, now: trust.fight }], ['The Free Captains']],
  );
  assert.ok(
    told(came).endsWith(
      'The Free Captains: +1 trust, 1 now. The Free Captains will share a ship with you: choose which.',
    ),
    told(came),
  );
});

/** The Free Captains trust the ark enough for a small ship, and nothing is chosen yet. */
function choosing() {
  const c = galaxy(),
    [f] = factionsOf(c);
  f.trust = steps.small;
  return { c, f };
}

test('the first step brings a small ship to choose, which will join the fleet', () => {
  const pick = shipPick(choosing().c)!;
  assert.deepEqual([pick.ships.map((s) => s.id), pick.joins], [['variable_kestrel', 'kharr_raptor'], true]);
});

test('only a ship that they share can be chosen', () => {
  const { c, f } = choosing();
  assert.equal(pickShip(c, 'hive_kraken'), null);
  assert.equal(f.step, 0);
});

test('the ship that is chosen first joins the fleet with a full crew, and more can be built', () => {
  const { c, f } = choosing(),
    n = c.state.fleet.length,
    got = pickShip(c, 'kharr_raptor')!;
  assert.deepEqual([got.blueprints, got.joined, f.step], [['kharr_raptor'], ['kharr_raptor'], 1]);
  assert.deepEqual(c.state.fleet.slice(n), [{ id: 'kharr_raptor', crew: builtOf(c, 'kharr_raptor').crew }]);
  assert.ok(known(c, 'kharr_raptor') && !known(c, 'variable_kestrel'));
  assert.equal(shipPick(c), null);
});

test('the ship that joins an ark with a cradle has crew for its larger bunks', () => {
  const { c } = choosing();
  equip(c, { cradle: 2 });
  pickShip(c, 'kharr_raptor');
  assert.equal(shortOf(c, c.state.fleet.at(-1)!), 0);
});

test('a fight lost earns nothing', () => {
  const c = galaxy(),
    [f] = factionsOf(c);
  attack(c, mineOf(c, f));
  assert.equal(endFight(c, { ours: noneLeft(c), theirs: [5] }).trust, undefined);
});

test("a fight won in nobody's space earns nothing", () => {
  const wild = galaxy(),
    nobodys = wild.hexes.find((h) => !ownerOf(wild, h) && !wild.placeAt(h))!;
  addMine(wild, nobodys);
  assert.equal(win(wild, nobodys).trust, undefined);
  assert.ok(factionsOf(wild).every((one) => !one.trust));
});

test('where they have one ship of a size it is given at once, and later ones are for the ark to build', () => {
  const c = galaxy(),
    brood = factionsOf(c)[2],
    n = c.state.fleet.length;
  const came = win(c, mineOf(c, brood));
  assert.deepEqual([came.blueprints, came.joined, came.toPick], [['mire_leech'], ['mire_leech'], undefined]);
  brood.trust = steps.middle - trust.fight;
  assert.deepEqual(win(c, mineOf(c, brood)).toPick, ['The Brood']);
  const pick = pickShip(c, 'hex_bloom')!;
  assert.deepEqual([pick.blueprints, pick.joined, c.state.fleet.length], [['hex_bloom'], undefined, n + 1]);
});

test('freeing a homeworld earns more trust than another fight', () => {
  const c = galaxy(),
    [f] = factionsOf(c);
  assert.deepEqual(win(c, f.home).trust, [{ name: 'The Free Captains', by: trust.home, now: trust.home }]);
  assert.ok(trust.home > trust.fight);
  assert.ok(holdsHome(c, f) && f.freed);
});

/** The first faction's homeworld was freed, and raiders have taken it back. */
function homeTakenBack() {
  const c = galaxy(),
    [f] = factionsOf(c),
    home = c.placeAt(f.home)!;
  win(c, f.home);
  const beside = c.hexes.find((h) => hexDistance(h, home) === 1 && !c.placeAt(h))!;
  arkAt(c, { row: 0, col: 0 });
  c.state.places.push({
    ...beside,
    kind: 'raiders',
    name: 'Raiders',
    ours: false,
    raid: true,
    goal: f.home,
    guards: [['iron_swarm']],
  });
  c.rules.places.push(shipped.places.find((p) => p.id === 'raiders')!);
  return { c, f, home, news: c.endTurn() || null };
}

test('a homeworld that is lost again costs some trust', () => {
  const { c, f } = homeTakenBack();
  assert.deepEqual([holdsHome(c, f), f.trust], [false, trust.home - trust.homeLost]);
});

test('the player is told of a lost homeworld, and of the trust that it cost', () => {
  const { home, news } = homeTakenBack();
  assert.ok(news?.taken.includes(home.name));
  assert.ok(told(news).includes('The Free Captains: −1 trust, 2 now.'), told(news));
});

test('nobody gains by losing a homeworld and freeing it again', () => {
  const { c, f } = homeTakenBack();
  assert.equal(win(c, f.home).trust![0].by, trust.fight);
  assert.ok(f.trust <= trust.home);
});

test('great ships take that their homeworld is free: the step waits until it is', () => {
  const c = galaxy(),
    brood = factionsOf(c)[2];
  Object.assign(brood, { trust: steps.great + 2, step: 2 });
  assert.equal(shipPick(c), null);
  assert.equal(nextShipText(c, brood), 'They share a great ship once their homeworld is free.');
  assert.deepEqual(win(c, brood.home).blueprints, ['hive_kraken']);
  assert.deepEqual([brood.step, nextShipText(c, brood)], [3, 'They have shared all they will.']);
});

test('several steps at once are gone through one by one', () => {
  const c = galaxy(),
    courts = factionsOf(c)[1];
  courts.trust = steps.middle;
  assert.deepEqual(offeredShips(c), ['fold_navigator', 'ragnarok_ark']);
  assert.deepEqual(pickShip(c, 'fold_navigator')!.toPick, ['The Elder Courts']);
  assert.deepEqual(offeredShips(c), ['storm_herald', 'shard_lattice']);
});

/** The ark can build both of the Free Captains' small ships, and they trust it enough to share one. */
function smallKnown() {
  const c = galaxy(),
    [captains] = factionsOf(c);
  learnBlueprint(c, 'variable_kestrel');
  learnBlueprint(c, 'kharr_raptor');
  captains.trust = steps.small;
  return { c, captains };
}
/** Then one of those was chosen, and they trust the ark enough for a middle ship. */
function middleNext() {
  const all = smallKnown();
  pickShip(all.c, 'variable_kestrel');
  all.captains.trust = steps.middle;
  return all;
}
const offeredShips = (c: Campaign) => shipPick(c)!.ships.map((s) => s.id);

test('if the ark can build all the ships that they share, one joins the fleet', () => {
  const { c } = smallKnown(),
    n = c.state.fleet.length;
  const { ships: all, joins } = shipPick(c)!;
  assert.deepEqual([all.length, joins], [2, true]);
  const came = pickShip(c, 'variable_kestrel')!;
  assert.deepEqual([came.blueprints, came.joined, c.state.fleet.length], [[], ['variable_kestrel'], n + 1]);
});

test('ships that the ark can build already are left out', () => {
  const { c } = middleNext();
  learnBlueprint(c, 'ravager_hulk');
  assert.deepEqual(offeredShips(c), ['scrap_crusher', 'red_marlin']);
});

test('at a later step too, one joins the fleet if the ark can build them all', () => {
  const { c } = middleNext();
  for (const id of ['ravager_hulk', 'scrap_crusher', 'red_marlin']) learnBlueprint(c, id);
  assert.deepEqual(
    [shipPick(c)!.ships.length, pickShip(c, 'red_marlin')!.joined],
    [3, ['red_marlin']],
    'at a later step too',
  );
});

test('a size that a tweak has left without ships is passed over, and never promised', () => {
  const factions = structuredClone(shipped.factions);
  for (const f of factions.list) f.ships.small = ['no_such_ship'];
  const c = galaxy(undefined, { factions }),
    [f] = factionsOf(c);
  assert.equal(nextShipText(c, f), `They share a middle ship at ${steps.middle} trust.`);
  f.trust = steps.middle;
  assert.deepEqual(
    [offeredShips(c).includes('red_marlin'), pickShip(c, 'red_marlin')!.joined, f.step],
    [true, ['red_marlin'], 2],
  );
  factionCard(c, f.id).ships.great = [];
  assert.equal(nextShipText(c, f), 'They have shared all they will.');
});

/** The ark fights a convoy in the space of the first faction, and this many of its transports are stopped. */
function convoyFight(stopped: number) {
  const c = galaxy(undefined, { places: shipped.places.filter((p) => ['colony', 'convoy'].includes(p.id)) }),
    [f] = factionsOf(c),
    at = c.hexes.find((h) => ownerOf(c, h) === f && !c.placeAt(h))!;
  const convoy = placeOf(c, 'convoy');
  Object.assign(convoy, at, { visited: true, guards: [['iron_swarm']] });
  c.state.from = at;
  attack(c, at);
  return { f, came: endFight(c, { ours: [5, 5, 5], theirs: [5], flew: 1, task: convoyOver(stopped) }) };
}

for (const [what, stopped] of [
  ['that got away earns no trust', 0],
  ['that lost a transport earns trust', 1],
] as const) {
  test(`a convoy ${what}`, () => {
    const { f, came } = convoyFight(stopped);
    assert.equal(came.trust?.length, stopped || undefined);
    assert.equal(f.trust, stopped);
  });
}

test('a step that was reached stays so, though trust is lost before the ship is chosen', () => {
  const c = galaxy(),
    [f] = factionsOf(c);
  Object.assign(f, { trust: steps.middle, step: 1 });
  const offered = shipPick(c)!.ships;
  assert.equal(lostHome(c, c.placeAt(f.home)!)!.trust![0].now, steps.middle - 1);
  assert.deepEqual(shipPick(c)!.ships, offered);
  assert.equal(nextShipText(c, f), 'They will share a ship with you now.');
  assert.ok(kept(c));
  pickShip(c, 'red_marlin');
  assert.equal(shipPick(c), null);
});

test('what two things earn at once is told of both, and the choice it brings once', () => {
  const c = galaxy(),
    [f] = factionsOf(c),
    came = both(helped(c, f.id), helped(c, f.id))!;
  assert.equal(came.trust!.length, 2);
  assert.equal(
    told(came),
    'The Free Captains: +2 trust, 2 now. The Free Captains: +2 trust, 4 now. The Free Captains will share a ship with you: choose which.',
  );
});

/** A quest that was called for in the space of the second faction is done, far from there. `came`: what that brought. */
function questDone() {
  const c = galaxy(),
    f = factionsOf(c)[1],
    id = shipped.quests.list.find((q) => q.gives?.metal && !q.ship && !q.gives.ship)!.id;
  takeOn(c, { id }, f.home);
  const [q] = questsOf(c);
  assert.equal(q.from, f.id);
  arkAt(c, { row: 0, col: 0 });
  q.step = cardOf(c, id).steps.length - 1;
  return { c, f, id, came: advance(c, q)! };
}

test('a quest done that was called for in their space earns trust, wherever it ends', () => {
  const { came } = questDone();
  assert.deepEqual(came.trust, [{ name: 'The Elder Courts', by: trust.quest, now: trust.quest }]);
});

test('a quest that failed earns none', () => {
  const { c, f, id } = questDone();
  takeOn(c, { id }, f.home);
  fail(c, questsOf(c)[0]);
  assert.equal(f.trust, trust.quest);
});

test("a quest that was called for in nobody's space earns no trust", () => {
  assert.equal(helped(galaxy(), undefined), null);
});

test('plans found in their space are of a small or middle ship of theirs, and elsewhere of any', () => {
  const c = galaxy(),
    brood = factionsOf(c)[2];
  arkAt(c, brood.home);
  assert.deepEqual(localShips(c, c.state.ark), ['mire_leech', 'umbral_weaver', 'hex_bloom']);
  const got = c.give({ blueprints: 3 }, []).blueprints;
  assert.deepEqual(got.toSorted(), ['hex_bloom', 'mire_leech', 'umbral_weaver']);
  assert.equal(c.give({ blueprints: 1 }, []).blueprints.length, 1, 'and then of others');
});

test('the player learns of a faction by coming upon its space, and what a hex says goes by that', () => {
  const c = galaxy(),
    [f] = factionsOf(c);
  c.state.seen = [];
  const fact = (h: Hex) => infoAt(c, h).facts.find(([what]) => /^(Space|Homeworld) of$/.test(what));
  assert.deepEqual([knownFactions(c), fact(f.home)], [[], undefined]);
  const edge = c.hexes.find((h) => ownerOf(c, h) === f && !sameHex(h, f.home))!;
  c.uncover(edge);
  c.uncover(f.home);
  assert.deepEqual(
    [knownFactions(c), fact(edge), fact(f.home)],
    [[f], ['Space of', 'the Free Captains'], ['Homeworld of', 'the Free Captains']],
  );
});

test('there is nothing to choose while a fight is on', () => {
  const c = galaxy(),
    [f] = factionsOf(c);
  f.trust = 1;
  attack(c, mineOf(c, f));
  assert.deepEqual([shipPick(c), pickShip(c, 'kharr_raptor')], [null, null]);
});

const kept = (c: Campaign, state: object = c.state) => parseCampaign(JSON.stringify(state), c.rules, ships);

test('trust is kept with the campaign', () => {
  const c = galaxy();
  win(c, mineOf(c, factionsOf(c)[0]));
  assert.deepEqual(kept(c)!.state.factions, c.state.factions);
});

test('a campaign from before there were factions goes on without', () => {
  const c = galaxy(),
    [f] = factionsOf(c),
    { factions: _, ...old } = c.state,
    before = kept(c, old)!;
  assert.deepEqual(
    [factionsOf(before), knownFactions(before), shipPick(before), ownerOf(before, f.home)],
    [[], [], null, undefined],
  );
  assert.equal(win(before, placeOf(before, 'colony')).trust, undefined);
});

for (const wrong of [
  { id: 'nobody' },
  { trust: -1 },
  { trust: null },
  { step: 4 },
  { most: -1 },
  { most: 'all' },
  { home: { row: 99, col: 0 } },
  { freed: 1 },
]) {
  test(`a campaign with a faction that has ${JSON.stringify(wrong)} isn't gone on with`, () => {
    const c = galaxy(),
      { factions } = c.state;
    assert.equal(kept(c, { ...c.state, factions: [{ ...factions![0], ...wrong }] }), null);
  });
}

test("a campaign with the same faction twice isn't gone on with", () => {
  const c = galaxy(),
    { factions } = c.state;
  assert.equal(kept(c, { ...c.state, factions: [factions![0], factions![0]] }), null);
});

test('without factions, or with fewer than there are homeworlds, the other worlds are places like any', () => {
  const start = (some: CampaignFaction[]) =>
    Campaign.start({ ...shipped, factions: { ...shipped.factions, list: some } }, ships, 5);
  assert.equal(start([]).state.factions, undefined);
  const c = start(list.slice(0, 1)),
    { names } = shipped.places.find((p) => p.homeworld)!;
  assert.equal(factionsOf(c).length, 1);
  assert.equal(c.state.places.filter((p) => c.kindOf(p).homeworld && names.includes(p.name)).length, 2);
});

/** Where problems are found in the campaign's config with these parts instead of the shipped ones, in order. */
function problemPlaces(parts: object): string[] {
  const found: string[] = [];
  loadConfig(
    (path) => (path === 'config/campaign.json' ? { ...(readJson(path) as object), ...parts } : readJson(path)),
    (problems) => found.push(...problems.map((p) => p.where)),
  );
  return found.toSorted();
}

test("a tweak is told of factions with the same id, steps out of order and ships that aren't there", () => {
  const factions = structuredClone(shipped.factions);
  factions.list[1].id = factions.list[0].id;
  factions.list[2].ships.great = ['no_such_ship'];
  factions.steps.great = 2;
  assert.deepEqual(
    problemPlaces({ factions, starts: [] }),
    ['factions.list[1].id', 'factions.list[2].ships.great[0]', 'factions.steps.great'].map(
      (w) => `config/campaign.json: ${w}`,
    ),
  );
});

test('the odd rule of a fight is told before whose space it is in', () => {
  const c = galaxy(),
    [f] = factionsOf(c),
    at = mineOf(c, f);
  c.uncover(at);
  attack(c, at);
  c.state.odd = true;
  assert.deepEqual(
    infoAt(c, at)
      .facts.slice(0, 2)
      .map(([what]) => what),
    ['Odd rule', 'Space of'],
  );
});

// ---------------------------------------------------------------- how large ships are

for (const [size, theirs, dominion] of [
  ['small', 'starwing_brawler', 'iron_swarm'],
  ['middle', 'shard_lattice', 'tomb_scythe'],
  ['great', 'hive_kraken', 'basilica_dreadnought'],
] as const) {
  test(`the ${size} ships are those that a faction's list or the Dominion's says`, () => {
    assert.deepEqual([sizeOf(shipped, theirs), sizeOf(shipped, dominion)], [size, size]);
  });
}

test('a ship on the lists of two sizes is of the larger one', () => {
  const { sizes } = shipped,
    twice = { ...shipped, sizes: { ...sizes, great: { ...sizes.great, dominion: ['tomb_scythe'] } } };
  assert.equal(sizeOf(twice, 'tomb_scythe'), 'great');
});

test('a small ship is in the campaign as it is anywhere else', () => {
  assert.equal(sized(shipped, shipById(ships, 'iron_swarm')), shipById(ships, 'iron_swarm'));
  assert.equal(sizeText(shipped, 'iron_swarm'), '');
});

for (const [size, id] of [
  ['middle', 'shard_lattice'],
  ['great', 'hive_kraken'],
] as const) {
  test(`a ${size} ship is stronger in the campaign`, () => {
    const c = galaxy(),
      plain = shipById(ships, id);
    assert.deepEqual(builtOf(c, id), upgraded(plain, shipped.sizes[size].multiply));
    assert.ok(builtOf(c, id).crew > plain.crew);
  });

  test(`a ${size} ship takes more metal to build than its balance score`, () => {
    assert.equal(costOf(galaxy(), id).metal, Math.ceil(shipById(ships, id).score * shipped.sizes[size].metal));
  });
}

test("the ships that the Dominion flies are as strong for their size as the player's", () => {
  const c = galaxy(),
    at = mineOf(c, factionsOf(c)[0]);
  c.placeAt(at)!.guards[0] = ['basilica_dreadnought'];
  attack(c, at);
  assert.deepEqual(
    c.fight!.teamFleets[1].map((s) => s.crew),
    [builtOf(c, 'basilica_dreadnought').crew],
  );
});

test('a campaign that sets off with a great ship has the whole of its larger crew aboard', () => {
  const c = Campaign.start(shipped, ships, 3, [], { from: { ...shipped.starts[0], ships: ['dawnstar_battleship'] } });
  assert.equal(c.state.fleet[0].crew, builtOf(c, 'dawnstar_battleship').crew);
});

test('great ships of the Dominion can fly beside the flagship', () => {
  const beside = new Set(
    Array.from({ length: 30 }, (_, seed) =>
      Campaign.start(shipped, ships, seed).state.escorts.map((id) => sizeOf(shipped, id)),
    ).flat(),
  );
  assert.deepEqual([...beside].sort(), ['great', 'middle', 'small']);
});

test("a price that comes out even isn't rounded up", () => {
  const dear = ships.map((s) => (s.id === 'concord_explorer' ? { ...s, score: 50 } : s));
  assert.equal(costOf(Campaign.start(shipped, dear, 3), 'concord_explorer').metal, 55);
});

/** A campaign as it was kept before the larger ships were stronger: every middle and great ship in its fleet, with this share of the crew it had then. */
function before(share: number): Campaign {
  const c = galaxy(),
    { sized: _, ...old } = c.state,
    large = ships.filter((s) => sizeOf(shipped, s.id) !== 'small');
  return kept(c, { ...old, fleet: large.map((s) => ({ id: s.id, crew: s.crew * share })) })!;
}

test('the larger ships of a campaign from before they were stronger still have a full crew', () => {
  const c = before(1);
  assert.deepEqual(
    c.state.fleet.filter((s) => shortOf(c, s)),
    [],
  );
});

test('a damaged ship in such a campaign is still damaged, about as much as it was', () => {
  const c = before(0.5);
  for (const s of c.state.fleet) assert.ok(Math.abs(s.crew - builtOf(c, s.id).crew / 2) <= 2, `${s.id}: ${s.crew}`);
});

/** A campaign as it was kept before the larger ships were stronger, in the quest that lends it this ship. */
function borrowing(c: Campaign, id: string): Campaign {
  const { sized: _, ...old } = c.state,
    wings = shipped.quests.list.find((q) => q.id === 'borrowed-wings')!,
    step = wings.steps.findIndex((s) => s.fight?.fly === 'ship'),
    { crew } = shipById(ships, id);
  return kept(c, {
    ...old,
    quests: [{ id: wings.id, ship: id, step, at: c.state.ark, until: 9, guards: ['iron_swarm'], crew }],
  })!;
}

test('a borrowed ship of a quest in such a campaign still has a full crew', () => {
  const c = galaxy(),
    again = borrowing(c, 'hive_kraken');
  assert.equal(questsOf(again)[0].crew, builtOf(c, 'hive_kraken').crew);
});

test('crews are made larger only once', () => {
  const c = before(0.5);
  assert.deepEqual(crews(kept(c)!), crews(c));
});

/** A campaign as it was kept before the larger ships were stronger, with all of them at full crew and blueprints improved for more. */
function improvedBefore(): Campaign {
  const large = ships.filter((s) => sizeOf(shipped, s.id) !== 'small'),
    sizes = { middle: { ...shipped.sizes.middle, multiply: {} }, great: { ...shipped.sizes.great, multiply: {} } };
  const { sized: _, ...old } = Campaign.start(shipped, ships, 3, upgrades).state,
    improvedAll = { ...old, improved: Object.fromEntries(large.map((s) => [s.id, ['armor', 'bunks', 'bunks']])) };
  const then = new Campaign({ ...shipped, sizes }, ships, improvedAll, upgrades),
    fleet = large.map((s) => ({ id: s.id, crew: builtOf(then, s.id).crew }));
  return parseCampaign(JSON.stringify({ ...improvedAll, fleet }), shipped, ships, upgrades)!;
}

test('larger ships whose blueprints were improved for more crew still have a full one too', () => {
  const c = improvedBefore();
  assert.deepEqual(
    c.state.fleet.filter((s) => shortOf(c, s)),
    [],
  );
});
