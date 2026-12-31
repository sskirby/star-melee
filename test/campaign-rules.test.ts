// What the campaign's config means by itself (src/config/campaign-rules.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../src/config/config.ts';
import { campaignRules, captainsOption, FIRST_START, isSolid, isTrial, speaksOfShip, startsOf, wreckOf } from '../src/config/campaign-rules.ts';
import type { CampaignGuards, CampaignOption, CampaignPlace, CampaignQuest, CampaignStart, CampaignTerrain } from '../src/config/types.ts';
import { readJson } from './helpers.ts';

const loaded = loadConfig(readJson), rules = campaignRules(loaded);
/** An option of a place with these guards. */
const guarded = (guards: object): CampaignOption => ({ guards: { ships: [1, 1, 1], ...guards } as unknown as CampaignGuards } as CampaignOption);
const PLAIN = {} as CampaignOption;

test('a campaign goes by its own config', () => assert.equal(rules.places, loaded.campaign.places));
test('a campaign shares its convoys, tugs and ships to protect with the melee\'s missions', () => {
  const { convoys, tugs, wards } = loaded.missions;
  assert.deepEqual([rules.convoys, rules.tugs, rules.wards], [convoys, tugs, wards]);
});

test('nobody can stay in a hex that is a body', () => assert.ok(isSolid({ blocks: true } as unknown as CampaignTerrain)));
test('nobody can stay in a hex that leads away', () => assert.ok(isSolid({ leads: true } as unknown as CampaignTerrain)));
test('an ark can stay in any other hex', () => assert.ok(!isSolid({} as CampaignTerrain)));

test('the wreck comes in the place of one that every map has', () => {
  const wreck = wreckOf(rules)!;
  assert.ok(rules.places.find((p) => p.id === wreck.insteadOf)!.count > 0);
});
const INSTEAD = rules.places.find((p) => p.id === wreckOf(rules)!.insteadOf)!;
for (const [what, change] of Object.entries({ 'some maps don\'t have': { rare: true }, 'no map has': { count: 0 }, 'a faction calls home': { homeworld: true } })) {
  test(`no wreck comes in the place of one that ${what}`, () => {
    assert.equal(wreckOf({ ...rules, places: rules.places.map((p) => (p === INSTEAD ? { ...p, ...change } as CampaignPlace : p)) }), undefined);
  });
}

const DUEL = { joins: true, duel: true };
test('the captain is met in the first option that is a duel with one who joins', () => assert.equal(captainsOption({ options: [PLAIN, guarded(DUEL), guarded(DUEL)] }), 1));
for (const [what, change] of Object.entries({ 'without a duel': { duel: false }, 'with two ships': { ships: [1, 2, 1] }, 'who may not be there': { chance: 0.5 }, 'who guards a convoy': { convoy: 'a' } })) {
  test(`a captain ${what} never joins`, () => assert.equal(captainsOption({ options: [guarded({ ...DUEL, ...change })] }), -1));
}
test('a captain who flies about never joins', () => assert.equal(captainsOption({ options: [guarded(DUEL)], moves: 1 } as unknown as CampaignPlace), -1));
test('a captain who is met again in the next option never joins', () => assert.equal(captainsOption({ options: [guarded(DUEL), guarded({ same: true })] }), -1));

const TRIAL = { lends: true, duel: true };
test('a duel in a ship that is lent is a trial', () => assert.ok(isTrial({ options: [guarded(TRIAL)] }, 0)));
for (const [what, change] of Object.entries({ 'without a duel': { duel: false }, 'against two ships': { ships: [1, 2, 1] }, 'with platforms': { platforms: 2 }, 'against stronger ships': { multiply: { crew: 2 } } })) {
  test(`a fight ${what} is no trial`, () => assert.ok(!isTrial({ options: [guarded({ ...TRIAL, ...change })] }, 0)));
}
test('there is no trial at a place that stays', () => assert.ok(!isTrial({ options: [{ ...guarded(TRIAL), holds: true } as CampaignOption] }, 0)));

for (const [what, card, speaks] of [
  ['that gives a ship', { steps: [], gives: { ship: true } }, true],
  ['with a step that can end with a blueprint', { steps: [{ choose: [{ gives: { blueprint: true } }] }] }, true],
  ['with a fight against a ship of its own', { steps: [{ fight: { ship: true } }] }, true],
  ['that gives metal', { steps: [{}], gives: { metal: 5 } }, false],
] as const) test(`a quest ${what} ${speaks ? 'needs' : 'needs no'} ship to be about`, () => assert.equal(speaksOfShip(card as unknown as CampaignQuest), speaks));

test('the start that is always open comes first', () => assert.equal(startsOf(rules)[0].id, FIRST_START));
test('of two starts with the same id, only the first counts', () => {
  const [one] = rules.starts;
  assert.deepEqual(startsOf({ ...rules, starts: [one, { ...one, name: 'Again' }] }).slice(1), [one]);
});
test('no start has a patron that the galaxy can\'t have', () => {
  const start: CampaignStart = { ...rules.starts[0], patron: 'nobody' };
  assert.equal(startsOf({ ...rules, starts: [start] }).length, 1);
});
