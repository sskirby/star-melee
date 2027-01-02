// What the campaign's config means by itself (src/config/campaign-rules.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../../../src/config/config.ts';
import {
  campaignRules,
  captainsOption,
  FIRST_START,
  isSolid,
  isTrial,
  sizeOf,
  speaksOfShip,
  startsOf,
  wreckOf,
} from '../../../src/config/campaign-rules.ts';
import type {
  CampaignGuards,
  CampaignOption,
  CampaignPlace,
  CampaignQuest,
  CampaignStart,
  CampaignTerrain,
} from '../../../src/config/campaign-types.ts';
import { readJson } from '../../support/helpers.ts';

const loaded = loadConfig(readJson),
  rules = campaignRules(loaded);
/** An option of a place with these guards. */
const guarded = (guards: object): CampaignOption =>
  ({ guards: { ships: [1, 1, 1], ...guards } as unknown as CampaignGuards }) as CampaignOption;
const PLAIN = {} as CampaignOption;

test('a campaign goes by its own config', () => assert.equal(rules.places, loaded.campaign.places));
test("a campaign shares its convoys, tugs and ships to protect with the melee's missions", () => {
  const { convoys, tugs, wards } = loaded.missions;
  assert.deepEqual([rules.convoys, rules.tugs, rules.wards], [convoys, tugs, wards]);
});

test('nobody can stay in a hex that is a body', () =>
  assert.ok(isSolid({ blocks: true } as unknown as CampaignTerrain)));
test('nobody can stay in a hex that leads away', () =>
  assert.ok(isSolid({ leads: true } as unknown as CampaignTerrain)));
test('an ark can stay in any other hex', () => assert.ok(!isSolid({} as CampaignTerrain)));

test('the wreck comes in the place of one that every map has', () => {
  const wreck = wreckOf(rules)!;
  assert.ok(rules.places.find((p) => p.id === wreck.insteadOf)!.count > 0);
});
const INSTEAD = rules.places.find((p) => p.id === wreckOf(rules)!.insteadOf)!;
/** The rules with this change to the place that the wreck comes in the place of. */
const withInstead = (change: Partial<CampaignPlace>) => ({
  ...rules,
  places: rules.places.map((p) => (p === INSTEAD ? { ...p, ...change } : p)),
});
for (const [what, change] of Object.entries({
  "some maps don't have": { rare: true },
  'no map has': { count: 0 },
  'a faction calls home': { homeworld: true },
})) {
  test(`no wreck comes in the place of one that ${what}`, () => {
    assert.equal(wreckOf(withInstead(change as Partial<CampaignPlace>)), undefined);
  });
}

test('no wreck comes in the place of one that itself comes in the place of another', () => {
  const standIn = withInstead({ insteadOf: 'x' });
  assert.equal(wreckOf({ ...standIn, places: standIn.places.reverse() }), undefined);
});
test('a galaxy may have no wreck', () =>
  assert.equal(wreckOf({ ...rules, places: rules.places.filter((p) => p.insteadOf === undefined) }), undefined));

const DUEL = { joins: true, duel: true };
test('the captain is met in the first option that is a duel with one who joins', () =>
  assert.equal(captainsOption({ options: [PLAIN, guarded(DUEL), guarded(DUEL)] }), 1));
for (const [what, change] of Object.entries({
  "who doesn't join": { joins: false },
  'without a duel': { duel: false },
  'with two ships': { ships: [1, 2, 1] },
  'who may not be there': { chance: 0.5 },
  'who guards a convoy': { mission: { id: 'convoy' } },
  'who guards a tug': { mission: { id: 'tug' } },
  'to hold out against': { mission: { id: 'hold-out' } },
  'met in the option before': { same: true },
})) {
  test(`a captain ${what} is not one to be met`, () =>
    assert.equal(captainsOption({ options: [guarded({ ...DUEL, ...change })] }), -1));
}
test('a captain who flies about is not one to be met', () =>
  assert.equal(captainsOption({ options: [guarded(DUEL)], moves: 1 } as unknown as CampaignPlace), -1));
test('a captain who is met again in the next option is not one to be met', () =>
  assert.equal(captainsOption({ options: [guarded(DUEL), guarded({ same: true })] }), -1));

const TRIAL = { lends: true, duel: true };
test('a duel in a ship that is lent is a trial', () => assert.ok(isTrial({ options: [guarded(TRIAL)] }, 0)));
for (const [what, change] of Object.entries({
  'in a ship of your own': { lends: false },
  'without a duel': { duel: false },
  'against two ships': { ships: [1, 2, 1] },
  'with nobody there, now and then,': { chance: 0.5 },
  'against the ship of the option before': { same: true },
  'against one who joins': { joins: true },
  'for a convoy': { mission: { id: 'convoy' } },
  'for a tug': { mission: { id: 'tug' } },
  'to hold out in': { mission: { id: 'hold-out' } },
  'against stronger ships': { multiply: { crew: 2 } },
  'with platforms': { platforms: 2 },
  'that is an ambush': { ambush: true },
})) {
  test(`a fight ${what} is no trial`, () => assert.ok(!isTrial({ options: [guarded({ ...TRIAL, ...change })] }, 0)));
}
test('only the option that lends a ship is the trial', () =>
  assert.deepEqual(
    [0, 1].map((i) => isTrial({ options: [PLAIN, guarded(TRIAL)] }, i)),
    [false, true],
  ));
test('there is no trial at a place that flies about', () =>
  assert.ok(!isTrial({ options: [guarded(TRIAL)], moves: 1 } as unknown as CampaignPlace, 0)));
test('there is no trial at a place that stays', () =>
  assert.ok(!isTrial({ options: [{ ...guarded(TRIAL), holds: true } as CampaignOption] }, 0)));

for (const [what, card, speaks] of [
  ['that gives a ship', { steps: [], gives: { ship: true } }, true],
  ['with a step that can end with a blueprint', { steps: [{ choose: [{ gives: { blueprint: true } }] }] }, true],
  [
    'whose second step can end in a second way, with a ship',
    { steps: [{}, { choose: [{ gives: {} }, { gives: { ship: true } }] }] },
    true,
  ],
  ['with a fight against its ship', { steps: [{}, { fight: { ship: true } }] }, true],
  ['with a fight in its ship', { steps: [{}, { fight: { fly: 'ship' } }] }, true],
  ['with a fight in one of your own', { steps: [{ fight: { fly: 'own' } }] }, false],
  ['that gives metal', { steps: [{}], gives: { metal: 5 } }, false],
] as const)
  test(`a quest ${what} ${speaks ? 'needs a' : 'needs no'} ship to be about`, () =>
    assert.equal(speaksOfShip(card as unknown as CampaignQuest), speaks));

test('the start that is always open comes first', () => assert.equal(startsOf(rules)[0].id, FIRST_START));
test('of two starts with the same id, only the first counts', () => {
  const [one] = rules.starts;
  assert.deepEqual(startsOf({ ...rules, starts: [one, { ...one, name: 'Again' }] }).slice(1), [one]);
});
/** A start with this faction behind it. */
const behind = (patron: string): CampaignStart => ({ ...rules.starts[0], patron });
test('a faction of the galaxy can be behind a start', () =>
  assert.equal(startsOf({ ...rules, starts: [behind(rules.factions.list[0].id)] }).length, 2));
test('a faction that a mod did away with is behind no start', () =>
  assert.equal(startsOf({ ...rules, starts: [behind('nobody')] }).length, 1));
test('no faction is behind a start in a galaxy without homeworlds', () => {
  const places = rules.places.map((p) => (p.homeworld ? { ...p, count: 0 } : p));
  assert.equal(startsOf({ ...rules, places, starts: [behind(rules.factions.list[0].id)] }).length, 1);
});

for (const [size, theirs, dominion] of [
  ['small', 'starwing_brawler', 'iron_swarm'],
  ['middle', 'shard_lattice', 'tomb_scythe'],
  ['great', 'hive_kraken', 'basilica_dreadnought'],
] as const) {
  test(`the ${size} ships are those that a faction's list or the Dominion's says`, () => {
    assert.deepEqual([sizeOf(rules, theirs), sizeOf(rules, dominion)], [size, size]);
  });
}

test('a ship on the lists of two sizes is of the larger one', () => {
  const { sizes } = rules,
    twice = { ...rules, sizes: { ...sizes, great: { ...sizes.great, dominion: ['tomb_scythe'] } } };
  assert.equal(sizeOf(twice, 'tomb_scythe'), 'great');
});
