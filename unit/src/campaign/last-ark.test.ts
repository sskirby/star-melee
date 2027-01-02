// The wreck of the player's last ark (src/campaign/last-ark.ts): what a lost campaign leaves, and the wreck on the next map.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { modChoices } from '../../../src/campaign/ark-mods.ts';
import { Campaign, type CampaignState } from '../../../src/campaign/campaign.ts';
import { campaignRules, type CampaignRules } from '../../../src/config/campaign-rules.ts';
import { outcomeText } from '../../../src/campaign/campaign-words.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { type LastArk, leftBy } from '../../../src/campaign/last-ark.ts';
import { hexDistance } from '../../../src/maths/hex.ts';
import { readJson } from '../../support/helpers.ts';
import { arkAt } from './ark.set-up.ts';
import { endFight } from './fight-result.set-up.ts';
import { reload } from './state.set-up.ts';
import { equip } from './equipped.ts';
import { begin, wreckOf } from './last-ark.set-up.ts';
import { factsAt } from './words.set-up.ts';
import { boardWaitingAces, newAce } from '../../../src/campaign/aces.ts';
import { learnBlueprint } from '../../../src/campaign/blueprints.ts';
import { actionsAt } from '../../../src/campaign/map-actions.ts';
import { foeName } from '../../../src/campaign/fight-cause.ts';
import type { QuestState } from '../../../src/campaign/quest-state.ts';

const loaded = loadConfig(readJson),
  {
    ships,
    gauntlet: { upgrades },
  } = loaded,
  rules = campaignRules(loaded);
const shipById = (id: string) => ships.find((s) => s.id === id);
const PENNY = { name: 'Lucky Penny', perk: 'reactor' };
/** An ark that had something of everything. */
const RICH: LastArk = {
  ace: PENNY,
  blueprints: ['dawnstar_battleship', 'concord_explorer'],
  mods: ['salvage', 'school', 'guns', 'docks'],
};
const [ACE, PLANS, MOD, METAL] = [0, 1, 2, 3];

// ---------------------------------------------------------------- what a lost campaign leaves

/** What a campaign that ended this way leaves, with this in its state. */
function leaves(
  state: Partial<CampaignState>,
  over: CampaignState['over'] = 'lost',
  changed: CampaignRules = rules,
): LastArk | undefined {
  const c = begin();
  Object.assign(c.state, state, { over });
  return leftBy(c.state, changed, ships);
}

for (const over of ['won', null] as const) {
  test(`a campaign that is ${over ?? 'under way'} leaves no wreck`, () => assert.equal(leaves({}, over), undefined));
}

test('a lost ark leaves no wreck if no map has a field of wrecks', () => {
  assert.equal(
    leaves({}, 'lost', { ...rules, places: rules.places.map((p) => (p.id === 'wrecks' ? { ...p, count: 0 } : p)) }),
    undefined,
  );
});

test("what the rules don't have any more is not left", () => {
  assert.deepEqual(leaves({ blueprints: ['gone', 'chrome_raider'] })!.blueprints, ['chrome_raider']);
});

test('a lost ark leaves its blueprints, the best ship first', () => {
  assert.deepEqual(leaves({ blueprints: ['chrome_raider', 'dawnstar_battleship', 'concord_explorer'] })!.blueprints, [
    'dawnstar_battleship',
    'concord_explorer',
    'chrome_raider',
  ]);
});

test('a lost ark leaves its mods, those of the highest level first', () => {
  assert.deepEqual(
    leaves({
      mods: [
        { id: 'docks', level: 1 },
        { id: 'bays', level: 3 },
        { id: 'guns', level: 2 },
      ],
    })!.mods,
    ['bays', 'guns', 'docks'],
  );
});

test('an ace who waited for a ship is left with their name and first perk only', () => {
  assert.deepEqual(leaves({ waiting: [{ ...PENNY, wins: 7, more: ['engine'] }] })!.ace, PENNY);
});

test('of two aces, the one with more wins is left', () => {
  assert.equal(
    leaves({ fallen: { name: 'Plan B', wins: 4 }, waiting: [{ name: 'Last Word', wins: 6 }] })!.ace!.name,
    'Last Word',
  );
  assert.equal(
    leaves({ fallen: { name: 'Plan B', wins: 6 }, waiting: [{ name: 'Last Word', wins: 4 }] })!.ace!.name,
    'Plan B',
  );
});

test('an ace whose ship was lent for a quest as the ark was lost is left', () => {
  const lent = { id: 'chrome_raider', crew: 5, ...PENNY, wins: 4 };
  assert.deepEqual(
    leaves({
      quests: [{ id: 'borrowed-wings', step: 1, left: 1, at: { row: 0, col: 0 }, lent } as unknown as QuestState],
    })!.ace,
    PENNY,
  );
});

test('a lost ark that never had an ace leaves none', () => {
  assert.equal(leaves({})!.ace, undefined);
});

/** The final fight, with the fleet's first ship an ace, ends with this much crew in each of its ships. */
function finalFight(crew: number[], more: Partial<CampaignState> = {}): Campaign {
  const c = begin(),
    { state } = c;
  Object.assign(state, { ...more, hunt: { goal: state.ark }, ark: { ...state.flagship } });
  state.fleet = crew.map((_, i) => ({ id: 'chrome_raider', crew: 5, ...(i ? {} : { ...PENNY, wins: 4 }) }));
  assert.ok(c.attackFlagship());
  endFight(c, { ours: crew, theirs: [50] });
  return c;
}

test('an ace who is lost in the final fight can be found in the wreck', () => {
  assert.deepEqual(leftBy(finalFight([0]).state, rules, ships)!.ace, PENNY);
});

test('of two aces lost with their ships, the one with more wins is left', () => {
  const after = (best: string, wins: number) => finalFight([0, 5], { fallen: { name: best, wins } }).state.fallen!.name;
  assert.equal(after('Last Word', 6), 'Last Word');
  assert.equal(after('Last Word', 2), PENNY.name);
});

test('an ace who got out in a pod is not among the lost', () => {
  const { state } = finalFight([0, 5], { mods: [{ id: 'school', level: 3 }] });
  assert.equal(state.fleet[0].name, PENNY.name); // (who took over the ship that is left)
  assert.equal(state.fallen, undefined);
});

/** A rival captain is where the ark is. Returns the choice of a duel in which the one who wins takes the ace of the other. */
function meetRival(c: Campaign): number {
  const rival = rules.places.find((p) => p.id === 'rival')!,
    duel = rival.options.findIndex((o) => o.guards?.joins),
    [at] = c.state.places;
  Object.assign(at, {
    ...c.state.ark,
    kind: 'rival',
    name: 'Magpie',
    guards: rival.options.map((_, i) => (i === duel ? ['chrome_raider'] : [])),
  });
  return duel;
}

test('an ace who lost a duel went with the captain who won it, and is not in the wreck', () => {
  const c = begin(),
    duel = meetRival(c);
  Object.assign(c.state.fleet[0], { ...PENNY, wins: 4 });
  assert.equal(c.act(duel), 'fight');
  endFight(c, { ours: [0], theirs: [5], flew: 1 });
  assert.equal(c.state.fleet.length, 2);
  assert.equal(c.state.fallen, undefined);
});

test('an ace who comes home from a fight is not among the lost', () => {
  assert.equal(finalFight([5, 0]).state.fallen, undefined);
});

// ---------------------------------------------------------------- the wreck on the map

/** The ark is at the wreck of this one, with one ship and no guards left. */
function atWreck(last: LastArk = RICH, { guarded = false } = {}): Campaign {
  const c = begin(last),
    wreck = wreckOf(c);
  c.state.terrain = [];
  delete c.state.factions;
  c.state.places = [wreck];
  c.state.noticed = [];
  arkAt(c, wreck);
  wreck.visited = true;
  c.uncover(wreck);
  if (!guarded) wreck.guards = wreck.guards.map(() => []);
  return c;
}
const labels = (c: Campaign) => actionsAt(c, c.state.ark).map((a) => a.label);
/** What the player reads once they have saved this. */
function saved(c: Campaign, option: number): string {
  const came = c.act(option);
  assert.ok(came && came !== 'fight');
  const boarded = boardWaitingAces(c);
  return outcomeText({ ...came, ...(boarded ? { boarded: boarded.boarded } : {}) }, shipById, rules.quests.list);
}

test('a campaign that follows no loss has no wreck of an ark', () => {
  assert.equal(wreckOf(begin()), undefined);
});

test('the wreck takes the place of a field of wrecks, and the rest of the map stays as it is', () => {
  const without = begin(),
    c = begin(RICH),
    field = without.state.places.findIndex((p) => p.kind === 'wrecks');
  const { row, col } = without.state.places[field];
  assert.deepEqual([wreckOf(c).row, wreckOf(c).col], [row, col]);
  assert.deepEqual(c.state.places.toSpliced(field, 1), without.state.places.toSpliced(field, 1));
  assert.deepEqual(c.state.terrain, without.state.terrain);
});

test('a map without a field of wrecks has no room for it', () => {
  const c = begin(RICH, { ...rules, places: rules.places.filter((p) => p.id !== 'wrecks') });
  assert.equal(wreckOf(c), undefined);
  assert.equal(c.state.lastArk, undefined);
});

/** Forty campaigns, each the one that follows the loss of this ark, if there is one. */
const startsAfter = (last?: LastArk) =>
  Array.from({ length: 40 }, (_, seed) => Campaign.start(rules, ships, seed, upgrades, { last }));

test('a wreck far from the start has more guards than one near it', () => {
  const guards = startsAfter(RICH).map((c) => {
    const at = wreckOf(c),
      from = hexDistance(at, c.state.ark);
    return { along: from / (from + hexDistance(at, c.state.flagship)), n: at.guards[0].length };
  });
  for (const { along, n } of guards) assert.equal(n, along >= 0.5 ? 2 : 1, `${along} of the way`);
});

test('a rival captain has another name than the ace in the wreck', () => {
  const name = rules.places.find((p) => p.id === 'rival')!.names[0],
    withRival = (last?: LastArk) => startsAfter(last).flatMap((c) => c.state.places.filter((p) => p.kind === 'rival'));
  assert.ok(withRival().some((p) => p.name === name));
  assert.ok(!withRival({ ...RICH, ace: { name } }).some((p) => p.name === name));
});

test("a wreck that names what a tweak took away since doesn't spoil the campaign", () => {
  assert.ok(reload(begin({ ace: { name: 'Plan B', perk: 'gone' }, blueprints: ['gone'], mods: ['gone'] })));
});

test('junk in place of what is in the wreck is no campaign', () => {
  const c = begin(RICH);
  assert.equal(reload(c, { lastArk: { blueprints: [3] } }), null);
  for (const fallen of [{ name: 3 }, { name: 'Plan B', perk: 5 }]) assert.equal(reload(c, { fallen }), null);
});

test('a campaign with a wreck is the same after it was kept', () => {
  const c = begin(RICH);
  assert.deepEqual(reload(c)?.state, c.state);
});

test('the same scavengers guard all that is in the wreck', () => {
  const [first, ...others] = wreckOf(begin(RICH)).guards;
  assert.ok(first.length);
  for (const guards of others) assert.deepEqual(guards, first);
});

test('the player reads what there is to save once the ark is there', () => {
  const c = atWreck(RICH, { guarded: true });
  assert.deepEqual(factsAt(c), {
    'Wake the ace': 'Lucky Penny is alive in there: energy refills 25% faster',
    'Save the plans': 'the blueprint of the Dawnstar Battleship',
    'Take out one of its mods': 'salvage yard, flight school or main guns',
  });
});

test('an ark that had nothing special can be stripped for metal', () => {
  const c = atWreck({ blueprints: [] }),
    { metal } = c.state;
  assert.deepEqual(labels(c), ['Strip it for metal']);
  assert.deepEqual(factsAt(c), { 'Strip it for metal': '30 metal' });
  saved(c, METAL);
  assert.equal(c.state.metal, metal + 30);
});

test("an ark that had something to save can't be stripped", () => {
  const c = atWreck();
  assert.deepEqual(labels(c), ['Wake the ace', 'Save the plans', 'Take out one of its mods']);
  assert.equal(c.act(METAL), null);
});

test("what isn't in the wreck can't be saved", () => {
  const c = atWreck({ blueprints: [] });
  assert.equal(c.act(ACE), null);
  assert.ok(wreckOf(c));
});

test('an ace from the wreck takes over a ship, with their perk', () => {
  const c = atWreck();
  assert.equal(
    saved(c, ACE),
    'Lucky Penny was in the wreck, alive. Lucky Penny flies the Chrome Raider now.'.replace(
      'Chrome Raider',
      shipById(c.state.fleet[0].id)!.name,
    ),
  );
  assert.deepEqual([c.state.fleet[0].name, c.state.fleet[0].perk], [PENNY.name, PENNY.perk]);
});

test('an ace from the wreck waits if there is no ship for them', () => {
  const c = atWreck();
  c.state.fleet = [];
  assert.equal(saved(c, ACE), 'Lucky Penny was in the wreck, alive. They wait for a ship without an ace.');
  assert.equal(c.state.waiting![0].name, PENNY.name);
});

test('an ace from the wreck who never chose a perk does so now', () => {
  const c = atWreck({ ...RICH, ace: { name: 'Plan B' } });
  saved(c, ACE);
  assert.equal(newAce(c)!.ship.name, 'Plan B');
  assert.equal(newAce(c)!.perks.length, rules.aces.choices);
});

test("the wins of an ace from the wreck don't count as won in this campaign", () => {
  const c = atWreck();
  saved(c, ACE);
  assert.equal(c.state.fleet[0].wins, rules.aces.wins);
  assert.equal(c.state.fleet[0].winsElsewhere, rules.aces.wins);
});

test('no new ace gets the name of the one in the wreck', () => {
  const c = begin(
    { ...RICH, ace: { name: rules.aces.names[0] } },
    { ...rules, aces: { ...rules.aces, names: rules.aces.names.slice(0, 2) } },
  );
  c.give({ aces: 1 }, []);
  assert.equal(c.state.fleet[0].name, rules.aces.names[1]);
});

test("the plans are of the best ship that the ark can't build yet", () => {
  const c = atWreck();
  learnBlueprint(c, 'dawnstar_battleship');
  assert.equal(saved(c, PLANS), 'You can now build the Concord Explorer.');
  assert.ok(c.state.blueprints.includes('concord_explorer'));
});

test("the player may pick one of three mods of the wreck's that the ark hasn't", () => {
  const c = equip(atWreck(), { salvage: 1 });
  delete c.state.modOffers;
  assert.ok(saved(c, MOD).includes('There is a mod to pick for the ark.'));
  assert.deepEqual(
    modChoices(c).map((m) => m.id),
    ['school', 'guns', 'docks'],
  );
});

test("a rare mod can't be got out of the wreck", () => {
  const c = atWreck({ ...RICH, mods: ['bays', 'phoenix', 'salvage', 'guns'] });
  delete c.state.modOffers;
  saved(c, MOD);
  assert.deepEqual(
    modChoices(c).map((m) => m.id),
    ['bays', 'salvage', 'guns'],
  );
});

test('what is left of an ark from before there were mods is as many as its parts come to', () => {
  const c = begin(RICH),
    lastArk = { ...c.state.lastArk, mods: undefined, refits: ['smelter', 'plating', 'jammer'] };
  assert.deepEqual(reload(c, { lastArk })!.state.lastArk!.mods, ['salvage', 'stealth']);
});

for (const [what, option] of [
  ['the ace', ACE],
  ['the plans', PLANS],
  ['a mod', MOD],
] as const) {
  test(`the wreck breaks up with all else in it once ${what} is saved`, () => {
    const c = atWreck();
    saved(c, option);
    assert.equal(wreckOf(c), undefined);
    assert.equal(c.state.lastArk, undefined);
  });
}

test('an ace whose perk is no more chooses another', () => {
  const c = atWreck({ ...RICH, ace: { name: 'Plan B', perk: 'gone' } });
  saved(c, ACE);
  assert.equal(newAce(c)!.ship.name, 'Plan B');
});

test('the best ship that is left is one that there still is', () => {
  const c = atWreck({ ...RICH, blueprints: ['gone', 'concord_explorer'] });
  assert.equal(factsAt(c)['Save the plans'], 'the blueprint of the Concord Explorer');
});

test('those who guard the wreck are scavengers, not the Dominion', () => {
  const c = atWreck(RICH, { guarded: true });
  c.act(ACE);
  assert.equal(foeName(c), 'Scavengers');
});

test('the scavengers have to be beaten first', () => {
  const c = atWreck(RICH, { guarded: true });
  assert.equal(c.act(MOD), 'fight');
  const came = endFight(c, { ours: [5], theirs: wreckOf(c).guards[MOD].map(() => 0), flew: 1 });
  assert.ok(came.mods);
});

test("if the guards' scans already gave what the player fought for, the rest is still there", () => {
  const c = atWreck({ ...RICH, blueprints: ['scrap_crusher'] }, { guarded: true }),
    wreck = wreckOf(c);
  wreck.guards = wreck.guards.map(() => ['scrap_crusher']);
  c.state.scans = { scrap_crusher: rules.blueprints.scans - 1 };
  c.act(PLANS);
  endFight(c, { ours: [5], theirs: [0], flew: 1 });
  assert.ok(c.state.blueprints.includes('scrap_crusher'));
  c.endTurn();
  assert.deepEqual(labels(c), ['Wake the ace', 'Take out one of its mods']);
  assert.ok(wreckOf(c).guards.every((g) => !g.length));
});
