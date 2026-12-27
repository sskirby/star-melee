// The wreck of the player's last ark (src/last-ark.ts): what a lost campaign leaves, the wreck on the next map, and the real game.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { type BareGame, openGame } from './bare-game.ts';
import { Campaign, type CampaignState, parseCampaign, type Place } from '../src/campaign.ts';
import { actionsAt, hexInfo, outcomeText } from '../src/campaign-words.ts';
import { loadConfig } from '../src/config.ts';
import { type LastArk, leftBy } from '../src/last-ark.ts';
import type { CampaignConfig } from '../src/types.ts';
import { readJson } from './helpers.ts';

const { campaign: rules, ships, gauntlet: { upgrades } } = await loadConfig(readJson);
const begin = (last?: LastArk, changed: CampaignConfig = rules) => Campaign.start(changed, ships, 7, upgrades, undefined, last);
const shipById = (id: string) => ships.find((s) => s.id === id);
const PENNY = { name: 'Lucky Penny', perk: 'reactor' };
/** An ark that had something of everything. */
const RICH: LastArk = { ace: PENNY, blueprints: ['dawnstar_battleship', 'concord_explorer'], refits: ['smelter', 'school'] };
const [ACE, PLANS, PART, METAL] = [0, 1, 2, 3];

// ---------------------------------------------------------------- what a lost campaign leaves

/** What a campaign that ended this way leaves, with this in its state. */
function leaves(state: Partial<CampaignState>, over: CampaignState['over'] = 'lost'): LastArk | undefined {
  const c = begin();
  Object.assign(c.state, state, { over });
  return leftBy(c);
}

for (const over of ['won', null] as const) {
  test(`a campaign that is ${over ?? 'under way'} leaves no wreck`, () => assert.equal(leaves({}, over), undefined));
}

test('a lost ark leaves its blueprints, the best ship first', () => {
  assert.deepEqual(leaves({ blueprints: ['chrome_raider', 'dawnstar_battleship', 'concord_explorer'] })!.blueprints, ['dawnstar_battleship', 'concord_explorer', 'chrome_raider']);
});

test('a lost ark leaves its rare parts, but not those that every ark can buy', () => {
  assert.deepEqual(leaves({ refits: ['docks', 'school', 'smelter'] })!.refits, ['smelter', 'school']);
});

test('an ace who waited for a ship is left with their name and first perk only', () => {
  assert.deepEqual(leaves({ waiting: [{ ...PENNY, wins: 7, more: ['engine'] }] })!.ace, PENNY);
});

test('of two aces, the one with more wins is left', () => {
  assert.equal(leaves({ fallen: { name: 'Plan B', wins: 4 }, waiting: [{ name: 'Last Word', wins: 6 }] })!.ace!.name, 'Last Word');
  assert.equal(leaves({ fallen: { name: 'Plan B', wins: 6 }, waiting: [{ name: 'Last Word', wins: 4 }] })!.ace!.name, 'Plan B');
});

test('a lost ark that never had an ace leaves none', () => {
  assert.equal(leaves({})!.ace, undefined);
});

/** The last battle, with the fleet's first ship an ace, ends with this much crew in each of its ships. */
function lastBattle(crew: number[], refits: string[] = []): Campaign {
  const c = begin(), { state } = c;
  Object.assign(state, { hunt: { goal: state.ark }, ark: { ...state.flagship }, refits });
  state.fleet = crew.map((_, i) => ({ id: 'chrome_raider', crew: 5, ...(i ? {} : { ...PENNY, wins: 4 }) }));
  assert.ok(c.attackFlagship());
  c.settle([crew, [50]]);
  return c;
}

test('an ace who is lost in the last battle can be found in the wreck', () => {
  assert.deepEqual(leftBy(lastBattle([0]))!.ace, PENNY);
});

test('an ace who comes home from a battle is not among the lost', () => {
  assert.equal(lastBattle([5, 0]).state.fallen, undefined);
});

// ---------------------------------------------------------------- the wreck on the map

const wreckOf = (c: Campaign): Place => c.state.places.find((p) => p.kind === 'last-ark')!;
/** The ark is at the wreck of this one, with one ship and no guards left. */
function atWreck(last: LastArk = RICH, { guarded = false } = {}): Campaign {
  const c = begin(last), wreck = wreckOf(c);
  c.state.terrain = [];
  delete c.state.factions;
  c.state.places = [wreck];
  c.state.noticed = [];
  c.state.ark = { row: wreck.row, col: wreck.col };
  wreck.visited = true;
  c.uncover(wreck);
  if (!guarded) wreck.guards = wreck.guards.map(() => []);
  return c;
}
const labels = (c: Campaign) => actionsAt(c, c.state.ark).map((a) => a.label);
const facts = (c: Campaign) => Object.fromEntries(hexInfo(c, c.state.ark, shipById).facts);
/** What the player reads once they have saved this. */
function saved(c: Campaign, option: number): string {
  const came = c.act(option);
  assert.ok(came && came !== 'battle');
  const boarded = c.board();
  return outcomeText({ ...came, ...(boarded ? { boarded: boarded.boarded } : {}) }, shipById, rules.quests.list);
}

test('a campaign that follows no loss has no wreck of an ark', () => {
  assert.equal(wreckOf(begin()), undefined);
});

test('the wreck takes the place of a field of wrecks, and the rest of the map stays as it is', () => {
  const without = begin(), c = begin(RICH), field = without.state.places.findIndex((p) => p.kind === 'wrecks');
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

test('a campaign with a wreck is the same after it was kept', () => {
  const { state } = begin(RICH);
  assert.deepEqual(parseCampaign(JSON.stringify(state), rules, ships, upgrades)?.state, state);
});

test('the same scavengers guard all that is in the wreck', () => {
  const [first, ...others] = wreckOf(begin(RICH)).guards;
  assert.ok(first.length);
  for (const guards of others) assert.deepEqual(guards, first);
});

test('the player reads what there is to save once the ark is there', () => {
  const c = atWreck(RICH, { guarded: true });
  wreckOf(c).guards = wreckOf(c).guards.map(() => ['chrome_raider']);
  assert.deepEqual(facts(c), {
    'Wake the ace': 'Lucky Penny is alive in there: energy refills 25% faster, 1 ship to beat',
    'Save the plans': 'the blueprint of the Dawnstar Battleship, 1 ship to beat',
    'Take out the rare part': 'the smelter: three more metal every turn, 1 ship to beat',
  });
});

test('an ark that had nothing special can be stripped for metal', () => {
  const c = atWreck({ blueprints: [], refits: [] }), { metal } = c.state;
  assert.deepEqual(labels(c), ['Strip it for metal']);
  assert.deepEqual(facts(c), { 'Strip it for metal': '30 metal, its guards are gone' });
  saved(c, METAL);
  assert.equal(c.state.metal, metal + 30);
});

test('an ark that had something to save can\'t be stripped', () => {
  const c = atWreck();
  assert.deepEqual(labels(c), ['Wake the ace', 'Save the plans', 'Take out the rare part']);
  assert.equal(c.act(METAL), null);
});

test('what isn\'t in the wreck can\'t be saved', () => {
  const c = atWreck({ blueprints: [], refits: [] });
  assert.equal(c.act(ACE), null);
  assert.ok(wreckOf(c));
});

test('an ace from the wreck takes over a ship, with their perk', () => {
  const c = atWreck();
  assert.equal(saved(c, ACE), 'Lucky Penny was in the wreck, alive. Lucky Penny flies the Chrome Raider now.'.replace('Chrome Raider', shipById(c.state.fleet[0].id)!.name));
  assert.deepEqual([c.state.fleet[0].name, c.state.fleet[0].perk], [PENNY.name, PENNY.perk]);
});

test('an ace from the wreck waits if there is no ship for them', () => {
  const c = atWreck();
  c.state.fleet = [];
  assert.equal(saved(c, ACE), 'Lucky Penny was in the wreck, alive. The next ship without an ace is theirs.');
  assert.equal(c.state.waiting![0].name, PENNY.name);
});

test('an ace from the wreck who never chose a perk does so now', () => {
  const c = atWreck({ ...RICH, ace: { name: 'Plan B' } });
  saved(c, ACE);
  assert.equal(c.newAce!.ship.name, 'Plan B');
  assert.equal(c.newAce!.perks.length, rules.aces.choices);
});

test('the wins of an ace from the wreck don\'t count as won in this campaign', () => {
  const c = atWreck();
  saved(c, ACE);
  assert.equal(c.state.fleet[0].wins, c.state.fleet[0].winsElsewhere);
});

test('no new ace gets the name of the one in the wreck', () => {
  const c = atWreck({ ...RICH, ace: { name: rules.aces.names[0] } });
  Object.assign(c.rules, { aces: { ...rules.aces, names: rules.aces.names.slice(0, 2) } });
  c.give({ aces: 1 }, []);
  Object.assign(c.rules, { aces: rules.aces });
  assert.equal(c.state.fleet[0].name, rules.aces.names[1]);
});

test('the plans are of the best ship that the ark can\'t build yet', () => {
  const c = atWreck();
  c.learnFrom('dawnstar_battleship');
  assert.equal(saved(c, PLANS), 'You can now build the Concord Explorer.');
  assert.ok(c.state.blueprints.includes('concord_explorer'));
});

test('the rare part is the dearest that the ark hasn\'t, and works at once', () => {
  const c = atWreck();
  c.fitPart('smelter');
  assert.ok(saved(c, PART).includes('Flight school'));
  assert.ok(c.refits.some((r) => r.id === 'school'));
});

test('the wreck breaks up once one thing is saved', () => {
  for (const option of [ACE, PLANS, PART]) {
    const c = atWreck();
    saved(c, option);
    assert.equal(wreckOf(c), undefined);
  }
});

test('the scavengers have to be beaten first', () => {
  const c = atWreck(RICH, { guarded: true });
  assert.equal(c.act(PART), 'battle');
  const came = c.settle([[5], wreckOf(c).guards[PART].map(() => 0)], 1);
  assert.deepEqual(came.fitted?.map((r) => r.name), ['Smelter']);
});

test('if the guards\' scans already gave what the player fought for, the rest is still there', () => {
  const c = atWreck({ ...RICH, blueprints: ['scrap_krusha'] }, { guarded: true }), wreck = wreckOf(c);
  wreck.guards = wreck.guards.map(() => ['scrap_krusha']);
  c.state.scans = { scrap_krusha: rules.blueprints.scans - 1 };
  c.act(PLANS);
  c.settle([[5], [0]], 1);
  assert.ok(c.state.blueprints.includes('scrap_krusha'));
  c.endTurn();
  assert.deepEqual(labels(c), ['Wake the ace', 'Take out the rare part']);
  assert.ok(wreckOf(c).guards.every((g) => !g.length));
});

// ---------------------------------------------------------------- in the game

const CAMPAIGN = 'kirbyMelee.campaign', AHEAD = 'Your last ark is out there somewhere, broken.';
/** A new campaign, after one that is kept like this. */
async function after(state: Partial<CampaignState>, tweaks?: object): Promise<BareGame> {
  const p = await openGame({ saved: { [CAMPAIGN]: JSON.stringify({ ...begin().state, ...state }) }, ...(tweaks && { tweaks: { 'config/campaign.json': tweaks } }) });
  p.game.setMode('campaign');
  p.game.campaign.startNew(7);
  return p;
}
const hasWreck = ({ game }: BareGame) => !!wreckOf(game.campaign.run!);

test('after a lost campaign the next one says that the last ark is out there', async () => {
  const p = await after({ over: 'lost' });
  assert.ok(hasWreck(p));
  p.assertSays('campaign', AHEAD);
});

test('after a campaign that was won there is no wreck', async () => {
  const p = await after({ over: 'won' });
  assert.ok(!hasWreck(p));
  p.assertNeverSays('campaign', AHEAD);
});

test('a campaign that was given up leaves no wreck', async () => {
  const p = await after({});
  p.game.showMenu();
  assert.ok(p.game.holdButton('newCampaign'));
  p.tick(120);
  p.game.campaign.startNew(7);
  assert.ok(!hasWreck(p));
});

test('the wreck is there for one campaign only', async () => {
  const p = await after({ over: 'lost' });
  p.game.campaign.run!.state.over = 'won';
  p.game.campaign.startNew(7);
  assert.ok(!hasWreck(p));
});

test('a campaign with tweaked rules leaves nothing for one without', async () => {
  assert.ok(!hasWreck(await after({ over: 'lost', tweaked: true })));
});

test('a campaign with tweaked rules leaves a wreck for the next one with them', async () => {
  assert.ok(hasWreck(await after({ over: 'lost', tweaked: true }, { start: { metal: 200 } })));
});

test('the result of a lost campaign says that its ark can be found on the next map', async () => {
  const p = await after({}), { game } = p, { state } = game.campaign.run!;
  state.fleet.length = 1;
  Object.assign(state, { ark: { ...state.flagship }, hunt: { goal: { ...state.flagship } } });
  game.render();
  p.press('Space');
  p.destroy(0);
  assert.equal(state.over, 'lost');
  p.assertSays('battle-news', 'What is left of your ark will be on your next map.');
});
