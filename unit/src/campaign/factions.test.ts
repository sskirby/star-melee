// The factions of the campaign's galaxy (src/campaign/factions.ts): whose space is whose, what earns trust, and the ships they share.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Campaign, parseCampaign, type Outcome } from '../../../src/campaign/campaign.ts';
import { campaignRules, type CampaignRules } from '../../../src/config/campaign-rules.ts';
import { hexInfo, nextShipText, outcomeText, shipCard } from '../../../src/campaign/campaign-words.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { factionCard, factionsOf, type FactionState, helped, holdsHome, knownFactions, localShips, lostHome, ownerOf, pickShip, shipPick, sized, sizeOf, SIZES, sizeText } from '../../../src/campaign/factions.ts';
import { hexDistance, sameHex, type Hex } from '../../../src/maths/hex.ts';
import { advance, both, cardOf, fail, questsOf, takeOn } from '../../../src/campaign/quests.ts';
import { linesOver } from '../../../src/campaign/ui/campaign-map.ts';
import { setOut } from '../../../integration/support/campaign-game.ts';
import { openGame } from '../../../integration/support/bare-game.ts';
import { readJson } from '../../support/helpers.ts';
import { equip, wellEquipped } from './equipped.ts';
import { upgraded } from '../../../src/fight-setup/upgrades.ts';
import type { CampaignFaction } from '../../../src/config/types.ts';
import { clamp } from '../../../src/maths/util.ts';

const loaded = loadConfig(readJson), { ships, gauntlet: { upgrades } } = loaded, shipped = campaignRules(loaded);
const { trust, steps, reach, apart, list } = shipped.factions;
const ship = (id: string) => ships.find((s) => s.id === id);
const say = (came: unknown) => outcomeText(came as Outcome, ship, shipped.quests.list);

/** A campaign without terrain or anything that goes about, whose three homeworlds are these factions', in the map's order. */
function galaxy(ids = ['captains', 'courts', 'brood'], over: Partial<CampaignRules> = {}): Campaign {
  const rules = { ...structuredClone(shipped), terrain: [], places: shipped.places.filter((p) => ['colony', 'mine', 'derelict'].includes(p.id)), ...over };
  const c = wellEquipped(Campaign.start(rules, ships, 3));
  c.state.factions = factionsOf(c).map((f, i) => ({ ...f, id: ids[i] }));
  return c;
}
/** Fight for a place there and win, with the ark put on it. */
function win(c: Campaign, at: Hex): Outcome {
  const place = c.placeAt(at)!;
  Object.assign(c.state, { ark: { row: place.row, col: place.col }, moved: 0, acted: false });
  place.visited = true;
  if (!place.guards[0].length) place.guards[0] = ['iron_swarm'];
  assert.equal(c.act(0), 'battle');
  return c.settle([c.state.fleet.slice(0, c.launches).map((s) => s.crew), place.guards[0].map(() => 0)]);
}
/** A mine in a faction's space, whoever's it was. */
function mineOf(c: Campaign, f: FactionState): Hex {
  const at = c.hexes.find((h) => ownerOf(c, h) === f && !c.placeAt(h) && !sameHex(h, c.state.flagship))!;
  c.state.places.push({ ...at, kind: 'mine', name: 'Pit', held: false, guards: [['iron_swarm']] });
  return at;
}
const known = (c: Campaign, id: string) => c.state.blueprints.includes(id);

const seeds = Array.from({ length: 150 }, (_, seed) => seed);
/** Many galaxies, each with its factions. (Dealt out once, as it takes about a second. Nothing here changes them.) */
const galaxies = seeds.map((seed) => Campaign.start(shipped, ships, seed)).map((c, seed) => ({ seed, c, all: factionsOf(c) }));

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
      assert.ok(c.kindOf(home).homeworld && factionCard(c, f.id).homes.includes(home.name), `seed ${seed}: ${home.name}`);
      assert.deepEqual([f.trust, f.step], [0, 0]);
    }
  }
});

test('the homeworlds of a galaxy are apart from each other', () => {
  for (const { seed, all } of galaxies) {
    all.forEach((f, i) => all.slice(0, i).forEach((o) => assert.ok(hexDistance(f.home, o.home) >= apart, `seed ${seed}`)));
  }
});

test('a hex belongs to the faction whose homeworld is nearest, if that is within reach', () => {
  for (const { seed, c, all } of galaxies) {
    for (const h of c.hexes) {
      const least = Math.min(...all.map((f) => hexDistance(f.home, h))), owner = ownerOf(c, h);
      assert.equal(owner ? hexDistance(owner.home, h) : null, least <= reach ? least : null, `seed ${seed}`);
    }
  }
});

test('every ship is a faction\'s or the Dominion\'s, once', () => {
  const all = [...list.flatMap(({ ships: theirs }) => SIZES.flatMap((size) => theirs[size])), ...shipped.dominion];
  assert.deepEqual(all.toSorted(), ships.map((s) => s.id).toSorted());
  for (const f of list) for (const size of SIZES) assert.ok(f.ships[size].length, `${f.id} has a ${size} ship`);
});

test('a battle won in their space earns trust', () => {
  const c = galaxy(), came = win(c, mineOf(c, factionsOf(c)[0]));
  assert.deepEqual([came.trust, came.toPick], [[{ name: 'The Free Captains', by: trust.battle, now: trust.battle }], ['The Free Captains']]);
  assert.ok(say(came).endsWith('The Free Captains: +1 trust, 1 now. The Free Captains will share a ship with you: choose which.'), say(came));
});

/** The Free Captains trust the ark enough for a small ship, and nothing is chosen yet. */
function choosing() {
  const c = galaxy(), [f] = factionsOf(c);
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
  const { c, f } = choosing(), n = c.state.fleet.length, got = pickShip(c, 'kharr_raptor')!;
  assert.deepEqual([got.blueprints, got.joined, f.step], [['kharr_raptor'], ['kharr_raptor'], 1]);
  assert.deepEqual(c.state.fleet.slice(n), [{ id: 'kharr_raptor', crew: c.builtOf('kharr_raptor').crew }]);
  assert.ok(known(c, 'kharr_raptor') && !known(c, 'variable_kestrel'));
  assert.equal(shipPick(c), null);
});

test('the ship that joins an ark with a cradle has crew for its larger bunks', () => {
  const { c } = choosing();
  equip(c, { cradle: 2 });
  pickShip(c, 'kharr_raptor');
  assert.equal(c.shortOf(c.state.fleet.at(-1)!), 0);
});

test('a battle lost earns nothing', () => {
  const c = galaxy(), [f] = factionsOf(c), at = mineOf(c, f);
  Object.assign(c.state, { ark: at, acted: false });
  c.act(0);
  assert.equal(c.settle([c.state.fleet.map(() => 0), [5]]).trust, undefined);
});

test('a battle won in nobody\'s space earns nothing', () => {
  const wild = galaxy(), nobodys = wild.hexes.find((h) => !ownerOf(wild, h) && !wild.placeAt(h))!;
  wild.state.places.push({ ...nobodys, kind: 'mine', name: 'Pit', held: false, guards: [['iron_swarm']] });
  assert.equal(win(wild, nobodys).trust, undefined);
  assert.ok(factionsOf(wild).every((one) => !one.trust));
});

test('where they have one ship of a size it is given at once, and later ones are for the ark to build', () => {
  const c = galaxy(), brood = factionsOf(c)[2], n = c.state.fleet.length;
  const came = win(c, mineOf(c, brood));
  assert.deepEqual([came.blueprints, came.joined, came.toPick], [['mire_leech'], ['mire_leech'], undefined]);
  brood.trust = steps.middle - trust.battle;
  assert.deepEqual(win(c, mineOf(c, brood)).toPick, ['The Brood']);
  const pick = pickShip(c, 'hex_bloom')!;
  assert.deepEqual([pick.blueprints, pick.joined, c.state.fleet.length], [['hex_bloom'], undefined, n + 1]);
});

test('freeing a homeworld earns more trust than another battle', () => {
  const c = galaxy(), [f] = factionsOf(c);
  assert.deepEqual(win(c, f.home).trust, [{ name: 'The Free Captains', by: trust.home, now: trust.home }]);
  assert.ok(trust.home > trust.battle);
  assert.ok(holdsHome(c, f) && f.freed);
});

/** The first faction's homeworld was freed, and raiders have taken it back. */
function homeTakenBack() {
  const c = galaxy(), [f] = factionsOf(c), home = c.placeAt(f.home)!;
  win(c, f.home);
  const beside = c.hexes.find((h) => hexDistance(h, home) === 1 && !c.placeAt(h))!;
  c.state.ark = { row: 0, col: 0 };
  c.state.places.push({ ...beside, kind: 'raiders', name: 'Raiders', held: false, raid: true, goal: f.home, guards: [['iron_swarm']] });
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
  assert.ok(say(news).includes('The Free Captains: −1 trust, 2 now.'), say(news));
});

test('nobody gains by losing a homeworld and freeing it again', () => {
  const { c, f } = homeTakenBack();
  assert.equal(win(c, f.home).trust![0].by, trust.battle);
  assert.ok(f.trust <= trust.home);
});

test('great ships take that their homeworld is free: the step waits until it is', () => {
  const c = galaxy(), brood = factionsOf(c)[2];
  Object.assign(brood, { trust: steps.great + 2, step: 2 });
  assert.equal(shipPick(c), null);
  assert.equal(nextShipText(c, brood), 'They share a great ship once their homeworld is free.');
  assert.deepEqual(win(c, brood.home).blueprints, ['hive_kraken']);
  assert.deepEqual([brood.step, nextShipText(c, brood)], [3, 'They have shared all they will.']);
});

test('several steps at once are gone through one by one', () => {
  const c = galaxy(), courts = factionsOf(c)[1];
  courts.trust = steps.middle;
  assert.deepEqual(shipPick(c)!.ships.map((s) => s.id), ['fold_navigator', 'ragnarok_ark']);
  assert.deepEqual(pickShip(c, 'fold_navigator')!.toPick, ['The Elder Courts']);
  assert.deepEqual(shipPick(c)!.ships.map((s) => s.id), ['psion_arbiter', 'shard_lattice']);
});

test('ships that the ark can build already are left out, and if that is all of them, one joins the fleet', () => {
  const c = galaxy(), [captains] = factionsOf(c), n = c.state.fleet.length;
  c.learnFrom('variable_kestrel');
  c.learnFrom('kharr_raptor');
  captains.trust = steps.small;
  const { ships: all, joins } = shipPick(c)!;
  assert.deepEqual([all.length, joins], [2, true]);
  const came = pickShip(c, 'variable_kestrel')!;
  assert.deepEqual([came.blueprints, came.joined, c.state.fleet.length], [[], ['variable_kestrel'], n + 1]);
  c.learnFrom('ravager_hulk');
  captains.trust = steps.middle;
  assert.deepEqual(shipPick(c)!.ships.map((s) => s.id), ['scrap_krusha', 'red_marlin']);
  c.learnFrom('scrap_krusha');
  c.learnFrom('red_marlin');
  assert.deepEqual([shipPick(c)!.ships.length, pickShip(c, 'red_marlin')!.joined], [3, ['red_marlin']], 'at a later step too');
});

test('a size that a tweak has left without ships is passed over, and never promised', () => {
  const factions = structuredClone(shipped.factions);
  for (const f of factions.list) f.ships.small = ['no_such_ship'];
  const c = galaxy(undefined, { factions }), [f] = factionsOf(c);
  assert.equal(nextShipText(c, f), `They share a middle ship at ${steps.middle} trust.`);
  f.trust = steps.middle;
  assert.deepEqual([shipPick(c)!.ships.map((s) => s.id).includes('red_marlin'), pickShip(c, 'red_marlin')!.joined, f.step], [true, ['red_marlin'], 2]);
  factionCard(c, f.id).ships.great = [];
  assert.equal(nextShipText(c, f), 'They have shared all they will.');
});

test('a convoy that got away earns no trust, and one that lost a transport does', () => {
  for (const stopped of [0, 1]) {
    const c = galaxy(undefined, { places: shipped.places.filter((p) => ['colony', 'convoy'].includes(p.id)) }), [f] = factionsOf(c), at = c.hexes.find((h) => ownerOf(c, h) === f && !c.placeAt(h))!;
    const convoy = c.state.places.find((p) => p.kind === 'convoy')!;
    Object.assign(convoy, at, { visited: true, guards: [['iron_swarm']] });
    Object.assign(c.state, { ark: at, from: at, acted: false });
    assert.equal(c.act(0), 'battle');
    assert.equal(c.settle([[5, 5, 5], [5]], 1, true, stopped).trust?.length, stopped || undefined);
    assert.equal(f.trust, stopped);
  }
});

test('a step that was reached stays so, though trust is lost before the ship is chosen', () => {
  const c = galaxy(), [f] = factionsOf(c);
  Object.assign(f, { trust: steps.middle, step: 1 });
  const offered = shipPick(c)!.ships;
  assert.equal(lostHome(c, c.placeAt(f.home)!)!.trust![0].now, steps.middle - 1);
  assert.deepEqual(shipPick(c)!.ships, offered);
  assert.equal(nextShipText(c, f), 'They will share a ship with you now.');
  assert.ok(parseCampaign(JSON.stringify(c.state), c.rules, ships));
  pickShip(c, 'red_marlin');
  assert.equal(shipPick(c), null);
});

test('what two things earn at once is told of both, and the choice it brings once', () => {
  const c = galaxy(), [f] = factionsOf(c), came = both(helped(c, f.id), helped(c, f.id))!;
  assert.equal(came.trust!.length, 2);
  assert.equal(say(came), 'The Free Captains: +2 trust, 2 now. The Free Captains: +2 trust, 4 now. The Free Captains will share a ship with you: choose which.');
});

test('a quest done that was called for in their space earns trust, wherever it ends, and one that failed none', () => {
  const c = galaxy(), f = factionsOf(c)[1], id = shipped.quests.list.find((q) => q.gives?.metal && !q.ship && !q.gives.ship)!.id;
  takeOn(c, { id }, f.home);
  const [q] = questsOf(c);
  assert.equal(q.from, f.id);
  c.state.ark = { row: 0, col: 0 };
  q.step = cardOf(c, id).steps.length - 1;
  assert.deepEqual(advance(c, q)!.trust, [{ name: 'The Elder Courts', by: trust.quest, now: trust.quest }]);
  takeOn(c, { id }, f.home);
  fail(c, questsOf(c)[0]);
  assert.equal(f.trust, trust.quest);
  assert.equal(helped(c, undefined), null);
});

test('plans found in their space are of a small or middle ship of theirs, and elsewhere of any', () => {
  const c = galaxy(), brood = factionsOf(c)[2];
  c.state.ark = brood.home;
  assert.deepEqual(localShips(c, c.state.ark), ['mire_leech', 'umbral_weaver', 'hex_bloom']);
  const got = c.give({ blueprints: 3 }, []).blueprints;
  assert.deepEqual(got.toSorted(), ['hex_bloom', 'mire_leech', 'umbral_weaver']);
  assert.equal(c.give({ blueprints: 1 }, []).blueprints.length, 1, 'and then of others');
});

test('the player learns of a faction by coming upon its space, and what a hex says goes by that', () => {
  const c = galaxy(), [f] = factionsOf(c);
  c.state.seen = [];
  const fact = (h: Hex) => hexInfo(c, h, ship).facts.find(([what]) => /^(Space|Homeworld) of$/.test(what));
  assert.deepEqual([knownFactions(c), fact(f.home)], [[], undefined]);
  const edge = c.hexes.find((h) => ownerOf(c, h) === f && !sameHex(h, f.home))!;
  c.state.seen = [edge.row * c.rules.map.width + edge.col, f.home.row * c.rules.map.width + f.home.col];
  assert.deepEqual([knownFactions(c), fact(edge), fact(f.home)], [[f], ['Space of', 'the Free Captains'], ['Homeworld of', 'the Free Captains']]);
});

test('there is nothing to choose while a battle is on', () => {
  const c = galaxy(), [f] = factionsOf(c);
  f.trust = 1;
  Object.assign(c.state, { ark: mineOf(c, f), acted: false });
  c.act(0);
  assert.deepEqual([shipPick(c), pickShip(c, 'kharr_raptor')], [null, null]);
});

const kept = (c: Campaign, state: object = c.state) => parseCampaign(JSON.stringify(state), c.rules, ships);

test('trust is kept with the campaign', () => {
  const c = galaxy();
  win(c, mineOf(c, factionsOf(c)[0]));
  assert.deepEqual(kept(c)!.state.factions, c.state.factions);
});

test('a campaign from before there were factions goes on without', () => {
  const c = galaxy(), [f] = factionsOf(c), { factions: _, ...old } = c.state, before = kept(c, old)!;
  assert.deepEqual([factionsOf(before), knownFactions(before), shipPick(before), ownerOf(before, f.home)], [[], [], null, undefined]);
  assert.equal(win(before, before.state.places.find((p) => p.kind === 'colony')!).trust, undefined);
});

test('a campaign whose factions make no sense isn\'t gone on with', () => {
  const c = galaxy(), { factions } = c.state;
  for (const wrong of [{ id: 'nobody' }, { trust: -1 }, { trust: null }, { step: 4 }, { most: -1 }, { most: 'all' }, { home: { row: 99, col: 0 } }, { freed: 1 }]) assert.equal(kept(c, { ...c.state, factions: [{ ...factions![0], ...wrong }] }), null, JSON.stringify(wrong));
  assert.equal(kept(c, { ...c.state, factions: [factions![0], factions![0]] }), null);
});

test('without factions, or with fewer than there are homeworlds, the other worlds are places like any', () => {
  const start = (some: CampaignFaction[]) => Campaign.start({ ...shipped, factions: { ...shipped.factions, list: some } }, ships, 5);
  assert.equal(start([]).state.factions, undefined);
  const c = start(list.slice(0, 1)), { names } = shipped.places.find((p) => p.homeworld)!;
  assert.equal(factionsOf(c).length, 1);
  assert.equal(c.state.places.filter((p) => c.kindOf(p).homeworld && names.includes(p.name)).length, 2);
});

test('a tweak is told of factions with the same id, steps out of order and ships that aren\'t there', () => {
  const factions = structuredClone(shipped.factions);
  factions.list[1].id = factions.list[0].id;
  factions.list[2].ships.great = ['no_such_ship'];
  factions.steps.great = 2;
  const told: string[] = [];
  loadConfig((path) => (path === 'config/campaign.json' ? { ...readJson(path) as object, factions, starts: [] } : readJson(path)), (problems) => told.push(...problems.map((p) => p.where)));
  assert.deepEqual(told.toSorted(), ['factions.list[1].id', 'factions.list[2].ships.great[0]', 'factions.steps.great'].map((w) => `config/campaign.json: ${w}`));
});

test('the odd rule of a battle is told before whose space it is in', () => {
  const c = galaxy(), [f] = factionsOf(c), at = mineOf(c, f);
  Object.assign(c.state, { ark: at, acted: false });
  c.uncover(at);
  c.act(0);
  c.state.odd = true;
  assert.deepEqual(hexInfo(c, at, ship).facts.slice(0, 2).map(([what]) => what), ['Odd rule', 'Space of']);
});

test('on a map of any size, a faction\'s name stands clear above what is written over its homeworld', () => {
  for (const hex of [20, 28, 40, 64, 90]) { const { fact, faction } = linesOver(100, hex); assert.ok(fact - faction >= clamp(hex * 0.28, 10.5, 18), `hexes of ${hex}`); }
});

// ---------------------------------------------------------------- how large ships are

for (const [size, theirs, dominion] of [['small', 'starwing_brawler', 'iron_swarm'], ['middle', 'shard_lattice', 'tomb_scythe'], ['great', 'hive_kraken', 'basilica_dreadnought']] as const) {
  test(`the ${size} ships are those that a faction's list or the Dominion's says`, () => {
    assert.deepEqual([sizeOf(shipped, theirs), sizeOf(shipped, dominion)], [size, size]);
  });
}

test('a ship on the lists of two sizes is of the larger one', () => {
  const { sizes } = shipped, twice = { ...shipped, sizes: { ...sizes, great: { ...sizes.great, dominion: ['tomb_scythe'] } } };
  assert.equal(sizeOf(twice, 'tomb_scythe'), 'great');
});

test('a small ship is in the campaign as it is anywhere else', () => {
  assert.equal(sized(shipped, ship('iron_swarm')!), ship('iron_swarm'));
  assert.equal(sizeText(shipped, 'iron_swarm'), '');
});

for (const [size, id] of [['middle', 'shard_lattice'], ['great', 'hive_kraken']] as const) {
  test(`a ${size} ship is stronger in the campaign`, () => {
    const c = galaxy(), plain = ship(id)!;
    assert.deepEqual(c.builtOf(id), upgraded(plain, shipped.sizes[size].multiply));
    assert.ok(c.builtOf(id).crew > plain.crew);
  });

  test(`a ${size} ship takes more metal to build than its balance score`, () => {
    assert.equal(galaxy().costOf(id).metal, Math.ceil(ship(id)!.score * shipped.sizes[size].metal));
  });
}

test('the ships that the Dominion flies are as strong for their size as the player\'s', () => {
  const c = galaxy(), at = mineOf(c, factionsOf(c)[0]);
  c.placeAt(at)!.guards[0] = ['basilica_dreadnought'];
  Object.assign(c.state, { ark: at, acted: false });
  assert.equal(c.act(0), 'battle');
  assert.deepEqual(c.battle!.teamFleets[1].map((s) => s.crew), [c.builtOf('basilica_dreadnought').crew]);
});

test('a campaign that sets off with a great ship has the whole of its larger crew aboard', () => {
  const c = Campaign.start(shipped, ships, 3, [], { ...shipped.starts[0], ships: ['dawnstar_battleship'] });
  assert.equal(c.state.fleet[0].crew, c.builtOf('dawnstar_battleship').crew);
});

test('great ships of the Dominion can fly beside the flagship', () => {
  const beside = new Set(Array.from({ length: 30 }, (_, seed) => Campaign.start(shipped, ships, seed).state.escorts.map((id) => sizeOf(shipped, id))).flat());
  assert.deepEqual([...beside].sort(), ['great', 'middle', 'small']);
});

test('a price that comes out even isn\'t rounded up', () => {
  const dear = ships.map((s) => (s.id === 'concord_explorer' ? { ...s, score: 50 } : s));
  assert.equal(Campaign.start(shipped, dear, 3).costOf('concord_explorer').metal, 55);
});

/** A campaign as it was kept before the larger ships were stronger: every middle and great ship in its fleet, with this share of the crew it had then. */
function before(share: number): Campaign {
  const c = galaxy(), { sized: _, ...old } = c.state, large = ships.filter((s) => sizeOf(shipped, s.id) !== 'small');
  return kept(c, { ...old, fleet: large.map((s) => ({ id: s.id, crew: s.crew * share })) })!;
}

test('the larger ships of a campaign from before they were stronger still have a full crew', () => {
  const c = before(1);
  assert.deepEqual(c.state.fleet.filter((s) => c.shortOf(s)), []);
});

test('a damaged ship in such a campaign is still damaged, about as much as it was', () => {
  const c = before(0.5);
  for (const s of c.state.fleet) assert.ok(Math.abs(s.crew - c.builtOf(s.id).crew / 2) <= 2, `${s.id}: ${s.crew}`);
});

test('a borrowed ship of a quest in such a campaign still has a full crew', () => {
  const c = galaxy(), { sized: _, ...old } = c.state, about = ship('hive_kraken')!, wings = shipped.quests.list.find((q) => q.id === 'borrowed-wings')!, step = wings.steps.findIndex((s) => s.fight?.fly === 'ship');
  const again = kept(c, { ...old, quests: [{ id: wings.id, ship: about.id, step, at: c.state.ark, until: 9, guards: ['iron_swarm'], crew: about.crew }] })!;
  assert.equal(questsOf(again)[0].crew, c.builtOf(about.id).crew);
});

test('crews are made larger only once', () => {
  const c = before(0.5), crews = c.state.fleet.map((s) => s.crew);
  assert.deepEqual(kept(c)!.state.fleet.map((s) => s.crew), crews);
});

test('larger ships whose blueprints were improved for more crew still have a full one too', () => {
  const large = ships.filter((s) => sizeOf(shipped, s.id) !== 'small'), sizes = { middle: { ...shipped.sizes.middle, multiply: {} }, great: { ...shipped.sizes.great, multiply: {} } };
  const { sized: _, ...old } = Campaign.start(shipped, ships, 3, upgrades).state, improvedAll = { ...old, improved: Object.fromEntries(large.map((s) => [s.id, ['armor', 'bunks', 'bunks']])) };
  const then = new Campaign({ ...shipped, sizes }, ships, improvedAll, upgrades), fleet = large.map((s) => ({ id: s.id, crew: then.builtOf(s.id).crew }));
  const c = parseCampaign(JSON.stringify({ ...improvedAll, fleet }), shipped, ships, upgrades)!;
  assert.deepEqual(c.state.fleet.filter((s) => c.shortOf(s)), []);
});

// ---------------------------------------------------------------- in the real game

/** The map of a campaign, where the first faction shares a small ship and then a middle one, but has no free homeworld. */
async function trusted() {
  const p = await openGame(), { game } = p;
  game.setMode('campaign');
  setOut(game);
  const c = game.campaign.run!, [f] = factionsOf(c);
  c.uncover(f.home);
  f.trust = steps.great;
  game.render();
  return { p, c, f, mode: game.campaign, name: factionCard(c, f.id).name };
}

test('the panel says who trusts the ark, and has a button for the ship to choose', async () => {
  const { p, name } = await trusted();
  p.assertSays('trust', 'Who trusts you', name, '○○○', 'Trust 7', 'They will share a ship with you now.');
  assert.equal(p.text('map-pick'), `Choose a ship from ${name.replace('The', 'the')}`);
});

test('the list of ships to choose from says what comes of it, and is read out too', async () => {
  const { p, c, mode, name } = await trusted();
  mode.showList('pick');
  assert.equal(p.title('map-panel'), name);
  p.assertSays('map-panel', 'The one you choose joins your fleet');
  p.assertSays('announcer', `${name}: choose a ship. The one you choose joins your fleet`, ...shipPick(c)!.ships.map((s) => s.name));
});

test('the choice can wait: Escape closes the list', async () => {
  const { p, f, mode } = await trusted();
  mode.showList('pick');
  p.press('Escape');
  assert.deepEqual([mode.list, f.step, p.shows('map-pick')], [null, 0, true]);
});

test('a ship that isn\'t on the list can\'t be chosen', async () => {
  const { f, mode } = await trusted();
  mode.pickShip('no_such_ship');
  assert.equal(f.step, 0);
});

test('with one ship chosen, the list goes on to the next, and closes after the last', async () => {
  const { p, c, mode } = await trusted();
  mode.showList('pick');
  const first = shipPick(c)!.ships[0];
  mode.pickShip(first.id);
  assert.deepEqual([c.state.fleet.at(-1)!.id, mode.list], [first.id, 'pick']);
  const second = shipPick(c)!.ships[0];
  mode.pickShip(second.id);
  assert.equal(mode.list, null);
  p.assertSays('map-news', `You can now build the ${second.name}.`);
  p.assertSays('trust', 'They share a great ship once their homeworld is free.');
});

test('a choice that is made is saved at once', async () => {
  const { c, mode } = await trusted();
  mode.pickShip(shipPick(c)!.ships[0].id);
  assert.equal(JSON.parse(localStorage.getItem('starMelee.campaign')!).factions[0].step, 1);
});

test('ships to build are listed from the cheapest to the dearest', async () => {
  const { p, c, mode } = await trusted();
  c.state.blueprints = ['hex_bloom', 'wraithsong_corsair', 'iron_swarm']; // (the corsair has the lower score of the first two)
  mode.showList('ships');
  assert.deepEqual([...p.html('id="map-panel"').matchAll(/data-builds="(\w+)"/g)].map(([, id]) => id), ['iron_swarm', 'hex_bloom', 'wraithsong_corsair']);
});

for (const [id, size] of [['iron_swarm', []], ['tomb_scythe', ['Middle ship']], ['hive_kraken', ['Great ship']]] as const) {
  test(`on the campaign's map, the card of any ${id} has its size and its stats there`, async () => {
    const { p } = await trusted(), card = shipCard(p.game, id)!;
    assert.deepEqual(card, { ship: sized(shipped, ship(id)!), top: size });
  });
}

test('in a duel, a great ship\'s card is as plain as ever', async () => {
  const { p } = await trusted();
  p.game.setMode('duel');
  assert.deepEqual(shipCard(p.game, 'hive_kraken'), { ship: ship('hive_kraken'), top: [] });
});

test('the card of an ace of the fleet tells its size, its kind and its perk', async () => {
  const { p, c } = await trusted();
  c.state.fleet[0] = { id: 'hive_kraken', crew: 9, name: 'Old Grudge', perk: 'reactor' };
  const { ship: own, top } = shipCard(p.game, 'hive_kraken', '0')!;
  assert.deepEqual([own.name, top], ['Old Grudge', ['Great ship', 'Hive Kraken', 'Tuned reactor']]);
});
