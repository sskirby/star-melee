// The migrations of saved tweaks to the places of the campaign.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { migrateTweaks } from '../../../src/config/migrations.ts';
import type { CampaignPlace, CampaignQuest, Json } from '../../../src/config/types.ts';
import { CAMPAIGN, entry, migrateCampaign, migratedPlaces, shippedCampaign, updated } from './tweaks.set-up.ts';

/** The shipped places of the campaign, without those with these ids. */
const placesWithout = (...ids: string[]) => shippedCampaign().places.filter((p) => !ids.includes(p.id));
/** These places with one of each on a map at most. */
const atMostOne = (places: CampaignPlace[]) => places.map((p) => ({ ...p, count: Math.min(p.count, 1) }));

test('migration 14: tweaked places of the campaign get patrols that move and raiders', () => {
  const old = placesWithout('raiders', 'kraken').map(({ moves, ...p }) => ({
    ...p,
    count: p.gate || p.insteadOf ? p.count : 2,
  }));
  const { campaign, problems, files, twice } = updated({ places: old }, 13);
  assert.deepEqual(
    campaign.places.filter((p) => p.moves).map((p) => [p.id, p.count]),
    [
      ['patrol', 2],
      ['raiders', 0],
      ['kraken', 0],
    ],
  );
  assert.deepEqual(problems, []);
  assert.deepEqual(twice, files, 'and those that have them keep their own');
});

/** A place or quest of today without what came after the migration that adds it: ambushes, and more power-ups. */
function asFirst<T>(of: T): T {
  return JSON.parse(JSON.stringify(of).replace(' Crates drift out of its stores all the time.', ''), (key, v) => {
    if (key === 'powerUps' || key === 'ambush') return undefined;
    return key === 'setting' && !Object.keys(v).length ? undefined : v;
  });
}

{
  const flying = ['patrol', 'raiders'];
  /** Places as they were saved before migration 15, those they are today, and what becomes of the saved ones. */
  function savedBeforeStations() {
    const { places } = shippedCampaign();
    const old = places
      .filter((p) => p.id !== 'station')
      .map((p) => ({
        ...p,
        count: p.gate || p.insteadOf ? p.count : 2,
        ...(flying.includes(p.id)
          ? {
              description: p.description.replace('for scans of their ships', 'the plans of one of their ships'),
              options: p.options.map((o) => ({ ...o, gives: { ...o.gives, blueprints: 1 } })),
            }
          : {}),
      }));
    const { campaign, problems, files } = updated({ places: old }, 14);
    return {
      places,
      files,
      problems,
      now: (id: string) => entry(campaign.places, id),
      today: (id: string) => entry(places, id),
    };
  }

  test('migration 15: tweaked places of the campaign get research stations', () => {
    const { now, today, problems } = savedBeforeStations();
    assert.deepEqual(now('station'), asFirst(today('station')));
    assert.deepEqual(problems, []);
  });

  test('migration 15: patrols and raiders give scans alone, and keep what else was tweaked', () => {
    const { now, today } = savedBeforeStations();
    for (const id of flying) assert.deepEqual(now(id), { ...today(id), count: 2 });
  });

  test('migration 15: a derelict still gives its blueprints', () => {
    const { now, today } = savedBeforeStations();
    assert.equal(now('derelict').options[0].gives?.blueprints, today('derelict').options[0].gives?.blueprints);
  });

  test("migration 15: a number of blueprints of the player's own stays", () => {
    const own = [{ id: 'patrol', options: [{ gives: { blueprints: 2 } }] }, null] as object[];
    assert.deepEqual(migratedPlaces(own, 14).slice(0, 2), own);
  });

  test('migration 15: places that have research stations keep their own', () => {
    const { files } = savedBeforeStations();
    assert.deepEqual(migrateTweaks(files, 14).files, files);
  });
}

test('migration 16: tweaked places of the campaign get calls for help', () => {
  const call = entry(shippedCampaign().places, 'call');
  const old = atMostOne(placesWithout('call'));
  const { campaign, problems, files, twice } = updated({ places: old }, 15);
  assert.deepEqual(campaign.places, [...old, call]);
  assert.deepEqual(problems, []);
  assert.deepEqual(twice, files, 'and those that have them keep their own');
});

test('migration 18: tweaked places of the campaign get the two gates', () => {
  const { places } = shippedCampaign(),
    gates = places.filter((p) => p.gate),
    old = atMostOne(places.filter((p) => !p.gate));
  const { campaign, problems, files, twice } = updated({ places: old }, 17);
  assert.deepEqual([gates.length, campaign.places], [2, [...old, ...gates]]);
  assert.deepEqual(problems, []);
  assert.deepEqual(twice, files, 'and those that have them keep their own');
});

test('migration 19: tweaked places of the campaign get the old shipyards', () => {
  const yard = entry(shippedCampaign().places, 'shipyard');
  const old = placesWithout('shipyard');
  const { campaign, problems, files, twice } = updated({ places: old }, 18);
  assert.deepEqual([campaign.places, problems], [[...old, asFirst(yard)], []]);
  assert.deepEqual(twice, files, 'and those that have them keep their own');
});

const LATER_PLACES = ['convoy', 'kraken', 'tug', 'relay', 'last-ark'],
  LATER_QUESTS = ['egg', 'improbable-cargo', 'tow-job', 'tournament', 'ghost-signal'];

/** The research station and the quests of the campaign, and the station as it was saved before migration 20. */
function stationBefore20() {
  const { places, quests } = shippedCampaign();
  const list = quests.list.filter((q) => !LATER_QUESTS.includes(q.id)),
    station = entry(places, 'station');
  const guards = { ships: [1, 3], score: [14, 22], skill: 'normal', hazards: 'low' };
  const old = {
    ...station,
    count: 2,
    description: station.description.replace('Hold its ships off while they pack', 'Get them out'),
    options: [{ ...station.options[0], guards }],
  };
  return { list, unshowered: list.filter((q) => q.id !== 'shower-season'), station, guards, old };
}

/** What the migrations from version 19 on make of this station and these quests, without what later ones add. */
function fromNineteen(station: object, quests: CampaignQuest[]) {
  const now = migrateCampaign({ places: [station], quests: { list: quests } }, 19).files[CAMPAIGN] as unknown as {
    places: CampaignPlace[];
    quests: { list: CampaignQuest[] };
  };
  return {
    ...now,
    places: now.places.filter((p) => !LATER_PLACES.includes(p.id) && !p.rare && !p.finalFight),
    quests: { list: now.quests.list.filter((q) => !LATER_QUESTS.includes(q.id)) },
  };
}

test('migration 20: tweaked places of the campaign get stations to hold, and tweaked quests the one in a shower', () => {
  const { list, unshowered, station, old } = stationBefore20();
  assert.deepEqual(fromNineteen(old, unshowered), {
    places: [{ ...asFirst(station), count: 2 }],
    quests: { list: [...unshowered, asFirst(entry(list, 'shower-season'))] },
  });
});

test("migration 20: a station with guards of the player's own stays", () => {
  const { unshowered, station, guards, old } = stationBefore20();
  const own = { ...old, options: [{ ...station.options[0], guards: { ...guards, ships: [1, 1] } }] };
  assert.deepEqual(fromNineteen(own, unshowered).places, [own]);
});

test('migration 20: a station and quests that are there as they are today are left alone', () => {
  const { list, station } = stationBefore20();
  assert.deepEqual(fromNineteen(station, list), { places: [station], quests: { list } });
});

test('migration 21: tweaked places of the campaign get the convoy', () => {
  const convoy = entry(shippedCampaign().places, 'convoy');
  const old = placesWithout('convoy');
  const { campaign, problems, files, twice } = updated({ places: old }, 20);
  assert.deepEqual([campaign.places, problems], [[...old, convoy], []]);
  assert.deepEqual(twice, files, 'and those that have one keep their own');
});

test('migration 23: tweaked places of the campaign get the rare ones', () => {
  const { places } = shippedCampaign(),
    rare = places.filter((p) => p.rare); // (with the market of migration 25)
  const old = places.filter((p) => !rare.includes(p));
  const { campaign, problems, files, twice } = updated({ places: old }, 22);
  assert.deepEqual([campaign.places, problems], [[...old, ...rare], []]);
  assert.deepEqual(twice, files, 'and those that have them keep their own');
});

test("migration 25: tweaked places of the campaign get the smugglers' market", () => {
  const { places } = shippedCampaign(),
    market = places.filter((p) => p.id === 'market');
  const old = places.filter((p) => !market.includes(p));
  const { campaign, problems, files, twice } = updated({ places: old }, 24);
  assert.deepEqual([campaign.places, problems], [[...old, ...market], []]);
  assert.deepEqual(twice, files, 'and those that have it keep their own');
});

test('migration 26: tweaked places of the campaign get the other worlds that weaken the flagship', () => {
  const { places } = shippedCampaign(),
    worlds = places.filter((p) => ['shipyard-world', 'shield-world', 'rebel-world'].includes(p.id));
  const old = places.filter((p) => !worlds.includes(p));
  const { campaign, problems, files, twice } = updated({ places: old }, 25);
  assert.deepEqual([worlds.length, campaign.places, problems], [3, [...old, ...worlds], []]);
  assert.deepEqual(twice, files, 'and those that have them keep their own');
});

test('migration 27: tweaked places of the campaign get the rival captain', () => {
  const { places } = shippedCampaign(),
    rival = places.filter((p) => p.id === 'rival');
  const old = places.filter((p) => !rival.includes(p));
  const { campaign, problems, files, twice } = updated({ places: old }, 26);
  assert.deepEqual([campaign.places, problems], [[...old, ...rival], []]);
  assert.deepEqual(twice, files, 'and those that have it keep their own');
});

test('migration 29: tweaked places of the campaign get the vault', () => {
  const { places } = shippedCampaign(),
    vault = places.filter((p) => p.id === 'vault');
  const old = places.filter((p) => !vault.includes(p));
  const { campaign, problems, files, twice } = updated({ places: old }, 28);
  assert.deepEqual([campaign.places, problems], [[...old, ...vault], []]);
  assert.deepEqual(twice, files, 'and those that have it keep their own');
});

const WORLDS = ['barracks', 'reactor', 'shipyard-world', 'shield-world', 'rebel-world'];
/** A place as it paid before migration 37. */
function paidBefore37(p: CampaignPlace) {
  if (WORLDS.includes(p.id)) return { ...p, eachTurn: { crew: 8 } };
  if (p.id === 'colony') return { ...p, eachTurn: { crew: 10 } };
  if (['patrol', 'raiders'].includes(p.id))
    return { ...p, options: p.options.map((o) => ({ ...o, gives: { metal: 20 } })) };
  return p;
}

test('migration 37: tweaked places of the campaign pay what they do now', () => {
  const { places } = shippedCampaign();
  assert.deepEqual(migrateCampaign({ places: places.map(paidBefore37) }, 36).files, { [CAMPAIGN]: { places } });
});

// (The first campaign had half as many people, which were doubled without a migration.)
test('migration 37: places of the first campaign, with half as many people, pay what they do now', () => {
  const { places } = shippedCampaign();
  const first = places
    .map(paidBefore37)
    .map((p) => (p.eachTurn?.crew ? { ...p, eachTurn: { crew: p.eachTurn.crew / 2 } } : p));
  assert.deepEqual(migrateCampaign({ places: first }, 36).files, { [CAMPAIGN]: { places } });
});

test('migration 37: what a player had changed of the pay of a place stays', () => {
  const own = shippedCampaign().places.map((p) => {
    if (p.id === 'colony') return { ...p, eachTurn: { crew: 12 } };
    if (p.id === 'reactor') return { ...p, eachTurn: { crew: 8, metal: 1 } };
    if (p.id === 'patrol') return { ...p, options: p.options.map((o) => ({ ...o, gives: { metal: 25 } })) };
    return p;
  });
  assert.deepEqual(migrateCampaign({ places: own }, 36).files, { [CAMPAIGN]: { places: own } });
});

/** The places of the campaign before migration 44, with no relay stations and more of what they took the place of. */
function beforeRelays() {
  const { places } = shippedCampaign(),
    relay = entry(places, 'relay'),
    wreck = entry(places, 'last-ark'); // (of a later migration)
  const before = places
    .filter((p) => p !== relay)
    .map((p) => (['derelict', 'wrecks'].includes(p.id) ? { ...p, count: 2 } : p));
  return { places, relay, wreck, before };
}

test('migration 44: tweaked places of the campaign get the relay stations, which take the place of a derelict and some wrecks', () => {
  const { places, before } = beforeRelays();
  const byId = (list: CampaignPlace[]) => [...list].sort((a, b) => a.id.localeCompare(b.id));
  assert.deepEqual(byId(migratedPlaces(before, 43)), byId(places));
});

test("migration 44: a number of wrecks of the player's own stays", () => {
  const { places, relay, wreck } = beforeRelays();
  const own = places.filter((p) => p.id === 'wrecks').map((p) => ({ ...p, count: 5 }));
  assert.deepEqual(migratedPlaces(own, 43), [...own, relay, wreck]);
});

test('migration 44: tweaked places that have relay stations are left as they are', () => {
  const { relay, before } = beforeRelays();
  const own = [{ ...relay, count: 1 }, ...before];
  assert.deepEqual(migratedPlaces(own, 43), own);
});

/** The rebels' world of the campaign, and what migration 45 makes of it with this description. */
function rebelWorld() {
  const world = shippedCampaign().places.find((p) => p.finalFight?.rebels)!;
  const migrated = (description: string) => migrateCampaign({ places: [{ ...world, description }] }, 44).files;
  return { world, migrated };
}

test('migration 45: the rebels keep the first of their tweaked colours', () => {
  const migrated = (render: { [key: string]: Json }) => migrateTweaks({ 'config/game.json': { render } }, 44).files;
  assert.deepEqual(migrated({ rebelColors: ['#112233', '#445566'], maxZoom: 2 }), {
    'config/game.json': { render: { rebelColor: '#112233', maxZoom: 2 } },
  });
  assert.deepEqual(migrated({ maxZoom: 2 }), { 'config/game.json': { render: { maxZoom: 2 } } });
});

test("migration 45: the rebels' world says that they come one at a time", () => {
  const { world, migrated } = rebelWorld();
  assert.deepEqual(
    migrated('This world never gave in. Free it, and three rebel ships fight on your side against the flagship.'),
    { 'config/campaign.json': { places: [world] } },
  );
});

test("migration 45: the player's own words for the rebels' world stay", () => {
  const { world, migrated } = rebelWorld();
  assert.deepEqual(migrated('Mine'), { 'config/campaign.json': { places: [{ ...world, description: 'Mine' }] } });
});

/** The places of the campaign, its colony as it was before migration 46, and what that makes of tweaked places. */
function colonyBefore() {
  const { places } = shippedCampaign(),
    colony = entry(places, 'colony'),
    { homeworld: _, ...plain } = colony;
  const migrated = (list: object[]) => migratedPlaces(list, 45);
  const before = { ...plain, count: 2, description: colony.description.replace('A world', 'A colony') };
  assert.notEqual(before.description, colony.description);
  return { places, colony, before, migrated };
}

test('migration 46: the colonies in tweaked places of the campaign are homeworlds, and there are three', () => {
  const { places, colony, before, migrated } = colonyBefore();
  assert.deepEqual(migrated(places.map((p) => (p === colony ? before : p))), places);
});

test('migration 46: the nest makes way for the faction of its name', () => {
  const { places, migrated } = colonyBefore(),
    nest = entry(places, 'nest');
  assert.deepEqual(migrated([{ ...nest, names: ['The Brood', 'Mother of Spores'] }]), [nest]);
});

test('migration 46: colonies keep the number and the words that the player gave them', () => {
  const { before, migrated } = colonyBefore(),
    own = { ...before, count: 5, description: 'Mine.' };
  assert.deepEqual(migrated([own]), [{ ...own, homeworld: true }]);
});

test('migration 46: a colony that the player made no homeworld stays none', () => {
  const { colony, migrated } = colonyBefore();
  assert.deepEqual(migrated([{ ...colony, homeworld: false }]), [{ ...colony, homeworld: false }]);
});

/** The places of the campaign, that of the last ark's wreck, and what migration 47 makes of tweaked places. */
function wreckPlaces() {
  const { places } = shippedCampaign(),
    wreck = places.find((p) => p.insteadOf)!;
  const migrated = (list: object[]) => migrateCampaign({ places: list }, 46).files;
  return { places, wreck, migrated };
}

test('migration 47: tweaked places of the campaign get the wreck of the last ark', () => {
  const { places, wreck, migrated } = wreckPlaces(),
    others = places.filter((p) => p !== wreck);
  assert.deepEqual(migrated(others), { 'config/campaign.json': { places: [...others, wreck] } });
});

test('migration 47: tweaked places that have the wreck keep their own', () => {
  const { wreck, migrated } = wreckPlaces(),
    own = [{ id: wreck.insteadOf }, { ...wreck, count: 2 }];
  assert.deepEqual(migrated(own), { 'config/campaign.json': { places: own } });
});

test('migration 47: tweaked places without the wrecks that it stands in for do not get it', () => {
  const { migrated } = wreckPlaces();
  assert.deepEqual(migrated([{ id: 'mine', count: 1 }]), {
    'config/campaign.json': { places: [{ id: 'mine', count: 1 }] },
  });
});

/** The nest of the campaign, the same with this much extra crew for its beast, and what migration 48 makes of a tweaked one. */
function nestBefore() {
  const nest = entry(shippedCampaign().places, 'nest');
  const crewed = (crew: number) => ({
    ...nest,
    options: nest.options.map((o) => ({ ...o, guards: { ...o.guards, multiply: { crew } } })),
  });
  const migrated = (place: object) => migratedPlaces([place], 47);
  return { nest, crewed, migrated };
}

test('migration 48: the beast of a tweaked nest has less extra crew', () => {
  const { nest, crewed, migrated } = nestBefore();
  assert.deepEqual(
    migrated({
      ...crewed(2),
      description: nest.description.replace('harder to kill than', 'twice as hard to kill as'),
    }),
    [nest],
  );
});

test('migration 48: a nest keeps the extra crew and the words that the player gave it', () => {
  const { crewed, migrated } = nestBefore(),
    own = { ...crewed(3), description: 'Mine.' };
  assert.deepEqual(migrated(own), [own]);
});
