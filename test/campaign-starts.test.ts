// The ways to set off on a campaign and how they are unlocked (src/campaign-starts.ts): the rules, and the menu in the real game.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { type BareGame, openGame } from './bare-game.ts';
import { Campaign, parseCampaign } from '../src/campaign.ts';
import { FIRST_START, isOpen, NO_RECORD, parseRecord, startOf, startsOf, withCampaign, type StartsRecord } from '../src/campaign-starts.ts';
import { progressText, startText } from '../src/campaign-words.ts';
import { loadConfig } from '../src/config.ts';
import { advance } from '../src/quests.ts';
import type { CampaignFeat } from '../src/types.ts';
import { readJson } from './helpers.ts';

const { campaign: rules, ships, gauntlet: { upgrades } } = await loadConfig(readJson);
const RECORD = 'kirbyMelee.campaignStarts';
const begin = (id?: string) => Campaign.start(rules, ships, 7, upgrades, startOf(rules, id));
/** The start that this kind of feat unlocks. */
const startBy = (by: CampaignFeat) => rules.starts.find((s) => s.unlock?.by === by)!;
/** What this campaign unlocks for somebody who had nothing. */
const opened = (c: Campaign, record: StartsRecord = NO_RECORD) => withCampaign(record, c).unlocked;

// ---------------------------------------------------------------- how a campaign sets off

for (const s of startsOf(rules)) {
  test(`${s.name} begins with its ships, metal, crew, parts and alarm`, () => {
    const { state } = begin(s.id);
    assert.deepEqual(state.fleet.map((f) => f.id), s.ships);
    assert.deepEqual([state.metal, state.crew, state.alarm], [s.metal, s.crew, s.alarm ?? 0]);
    assert.deepEqual(state.refits ?? [], s.refits ?? []);
  });

  test(`${s.name} is the same campaign after it was kept`, () => {
    const { state } = begin(s.id);
    assert.deepEqual(parseCampaign(JSON.stringify(state), rules, ships, upgrades)?.state, state);
  });
}

test('the ships that a campaign begins with can be built again', () => {
  assert.deepEqual(begin('deserters').state.blueprints, startOf(rules, 'deserters').ships);
});

test('an ark that sets off with a second launch bay launches two ships', () => {
  assert.equal(begin('wing-leaders').launches, 2);
});

test('an ark that sets off with sensors sees further from the first turn', () => {
  assert.ok(begin('survey-ship').state.seen.length > begin().state.seen.length);
});

test('the ace of a start has a name, and a perk that the player chooses', () => {
  const c = begin('flight-academy'), [first] = c.state.fleet;
  assert.ok(first.name);
  assert.equal(c.newAce?.ship, first);
  assert.ok(c.choosePerk(c.newAce.perks[0].id));
});

test('only the first ship of a start with an ace is one', () => {
  assert.equal(begin('flight-academy').state.fleet[1].name, undefined);
});

// ---------------------------------------------------------------- what unlocks them

test('nothing but the first start is open at first', () => {
  assert.deepEqual(startsOf(rules).filter((s) => isOpen(NO_RECORD, s)).map((s) => s.id), [FIRST_START]);
});

for (const s of startsOf(rules)) test(`setting off as ${s.name} unlocks nothing by itself`, () => assert.deepEqual(opened(begin(s.id)), []));

/** Does each kind of thing so many times in a campaign. */
const DO: Record<Exclude<CampaignFeat, 'starts'>, (c: Campaign, n: number) => void> = {
  bays: (c, n) => { c.state.refits = ['bay-2', 'bay-3'].slice(0, n - 1); },
  parts: (c, n) => { c.state.refits = rules.refits.filter((r) => !r.adds?.wing).slice(0, n).map((r) => r.id); },
  wins: (c, n) => { c.state.fleet[1].wins = n; },
  aces: (c, n) => { c.state.fleet = Array.from({ length: n }, (_, i) => ({ id: 'iron_swarm', crew: 1, name: `Ace ${i}` })); },
  quests: (c, n) => { c.state.questsDone = n; },
  worlds: (c, n) => { c.state.places.filter((p) => c.kindOf(p).weakens || c.kindOf(p).lastBattle).slice(0, n).forEach((p) => { p.held = true; }); },
};
for (const by of Object.keys(DO) as (keyof typeof DO)[]) {
  const { id, name, unlock } = startBy(by);
  /** What a campaign unlocks in which this was done so many times. */
  const after = (n: number, over: 'lost' | null = null) => { const c = begin(); DO[by](c, n); c.state.over = over; return opened(c); };
  test(`${name} is unlocked by its feat: ${unlock!.text}`, () => assert.deepEqual(after(unlock!.count), [id]));
  test(`${name} stays locked just short of its feat`, () => assert.ok(!after(unlock!.count - 1).includes(id)));
  test(`${name} is unlocked in a campaign that is lost, too`, () => assert.deepEqual(after(unlock!.count, 'lost'), [id]));
}

test('an ace who waits for a ship counts as one', () => {
  const c = begin();
  DO.aces(c, startBy('aces').unlock!.count - 1);
  c.state.waiting = [{ name: 'In a pod' }];
  assert.deepEqual(opened(c), [startBy('aces').id]);
});

test('places that are no Dominion worlds don\'t count as freed', () => {
  const c = begin();
  for (const p of c.state.places) p.held = !(c.kindOf(p).weakens || c.kindOf(p).lastBattle);
  assert.equal(withCampaign(NO_RECORD, c).best.worlds, 0);
});

test('parts that the ark set off with don\'t count as fitted by the player', () => {
  const c = begin('survey-ship');
  assert.equal(withCampaign(NO_RECORD, c).best.parts, 0);
  c.state.refits!.push('docks');
  assert.equal(withCampaign(NO_RECORD, c).best.parts, 1);
});

test('the last step of a quest counts it as done', () => {
  const c = begin(), card = rules.quests.list[0];
  c.state.quests = [{ id: card.id, step: card.steps.length - 1, until: 9, at: c.state.ark }];
  advance(c, c.state.quests[0], {});
  assert.deepEqual(c.state.quests, []);
  assert.equal(c.state.questsDone, 1);
});

test('a step before the last does not', () => {
  const c = begin(), card = rules.quests.list.find((q) => q.steps.length > 1)!;
  c.state.quests = [{ id: card.id, step: 0, until: 9, at: c.state.ark }];
  advance(c, c.state.quests[0]);
  assert.equal(c.state.questsDone, undefined);
});

/** The record after winning a campaign from each of these starts. */
const afterWins = (...from: string[]) => from.reduce((record, id) => { const c = begin(id); c.state.over = 'won'; return withCampaign(record, c); }, NO_RECORD);

test('winning from three different starts unlocks the last one', () => {
  assert.deepEqual(afterWins(FIRST_START, 'wing-leaders', 'deserters').unlocked, [startBy('starts').id]);
});

test('winning twice from the same start counts once', () => {
  const record = afterWins(FIRST_START, FIRST_START, 'wing-leaders');
  assert.deepEqual(record.won, [FIRST_START, 'wing-leaders']);
  assert.deepEqual(record.unlocked, []);
});

test('what is unlocked stays so in campaigns that do less', () => {
  const { id } = startBy('wins');
  assert.deepEqual(opened(begin(), { ...NO_RECORD, unlocked: [id] }), [id]);
});

test('the most that was ever done in one campaign is kept', () => {
  assert.equal(withCampaign({ ...NO_RECORD, best: { wins: 4 } }, begin()).best.wins, 4);
});

for (const text of [null, '', '{', 'null', '7', '[]', '{"unlocked":7,"won":{},"best":[]}']) {
  test(`a browser that kept ${text === null ? 'nothing' : `"${text}"`} has unlocked nothing`, () => assert.deepEqual(parseRecord(text), NO_RECORD));
}

test('of a record that is partly junk the rest is read', () => {
  assert.deepEqual(parseRecord('{"unlocked":["a",3,"a"],"won":["b"],"best":{"wins":4,"aces":"x","parts":-1}}'), { unlocked: ['a'], won: ['b'], best: { wins: 4 } });
});

// ---------------------------------------------------------------- in words

test('a start is told by its ships, metal, crew and parts', () => {
  assert.equal(startText(rules, ships, startOf(rules, 'wing-leaders')), 'Talon Interceptor and Red Marlin. No metal, 50 crew. The ark has: second launch bay.');
});

test('a start says that the alarm has begun to rise', () => {
  const said = startText(rules, ships, startOf(rules, 'deserters'));
  assert.ok(said.endsWith('The alarm starts at 4 of 20.'), said);
});

test('a start says that it has an ace', () => {
  const said = startText(rules, ships, startOf(rules, 'flight-academy'));
  assert.ok(said.includes('The first ship has an ace.'), said);
});

test('a locked start says how far the player has come', () => {
  assert.equal(progressText(rules, { ...NO_RECORD, best: { wins: 4 } }, startBy('wins')), 'Best so far: 4');
  assert.equal(progressText(rules, { ...NO_RECORD, best: { starts: 2 } }, startBy('starts')), '2 of 3');
});

test('a locked start says nothing of what every ark has: its first bay', () => {
  assert.equal(progressText(rules, { ...NO_RECORD, best: { bays: 1 } }, startBy('bays')), '');
});

// ---------------------------------------------------------------- in the game

/** The menu of the campaign, for a player with this record. */
async function menu(record?: Partial<StartsRecord>): Promise<BareGame> {
  const p = await openGame(record && { saved: { [RECORD]: JSON.stringify({ ...NO_RECORD, ...record }) } });
  p.game.setMode('campaign');
  return p;
}
/** On the map of a new campaign, always the same one. */
async function onMap(record?: Partial<StartsRecord>): Promise<BareGame> {
  const p = await menu(record);
  p.game.campaign.startNew(7);
  return p;
}
const kept = () => parseRecord(localStorage.getItem(RECORD));
/** The player buys both launch bays, which unlocks a start. */
function buyBays({ game: { campaign } }: BareGame): void {
  campaign.run!.state.metal = 200;
  campaign.onMap((c) => c.refit('bay-2'));
  campaign.onMap((c) => c.refit('bay-3'));
}
const BAYS = startBy('bays'), TOLD = `You unlocked a new start for your next campaigns: ${BAYS.name}.`;
/** Back to the menu, to hold "Give it up" there. */
function giveUp(p: BareGame): void {
  p.game.showMenu();
  assert.ok(p.game.holdButton('newCampaign'));
  p.tick(120);
}
/** The player presses the big button of the menu. */
function setOff(p: BareGame): void {
  p.tick(60);
  p.press('Enter');
}
/** The campaign's last battle is won, and its result is on the screen. */
async function won(): Promise<BareGame> {
  const p = await onMap(), { game } = p, { state } = game.campaign.run!;
  state.ark = { ...state.flagship };
  state.escorts.length = 0;
  game.render();
  p.press('Space');
  p.destroy(...game.world!.ships.flatMap((_, i) => (game.world!.sides[i] ? [i] : [])));
  assert.equal(state.over, 'won');
  return p;
}

for (const s of rules.starts) {
  test(`the menu shows ${s.name} as locked, with what to do for it`, async () => {
    const p = await menu();
    p.assertSays(`start-${s.id}`, s.name, 'Locked.', s.unlock!.text);
    assert.ok(p.html(`id="start-${s.id}"`).includes('disabled=""'));
  });
}

test('the menu offers the first start until the player picks another', async () => {
  (await menu()).assertSays('campaign-start', 'Refugees');
});

test('a player sets off from the start they picked', async () => {
  const p = await menu({ unlocked: ['deserters'] });
  p.game.campaign.pickStart('deserters');
  p.assertSays('campaign-start', 'Deserters');
  setOff(p);
  assert.deepEqual(p.game.campaign.run!.state.fleet.map((s) => s.id), startOf(rules, 'deserters').ships);
});

test('a start that is locked can\'t be picked', async () => {
  const p = await menu();
  p.game.campaign.pickStart('scrapyard');
  p.assertSays('campaign-start', 'Refugees');
});

test('after giving up, the menu offers the start of that campaign again', async () => {
  const p = await menu({ unlocked: ['deserters'] });
  p.game.campaign.pickStart('deserters');
  setOff(p);
  giveUp(p);
  p.assertSays('campaign-start', 'Deserters');
});

test('unlocking a start is told on the map and kept in the browser at once', async () => {
  const p = await onMap();
  buyBays(p);
  p.assertSays('campaign', TOLD);
  assert.deepEqual(kept().unlocked, [BAYS.id]);
});

test('the news of a start goes with the next thing the player does', async () => {
  const p = await onMap();
  buyBays(p);
  p.game.campaign.onMap((c) => c.endTurn());
  p.assertNeverSays('campaign', 'You unlocked');
});

test('a start that was just unlocked is marked as new on the menu', async () => {
  const p = await onMap();
  buyBays(p);
  giveUp(p);
  p.assertSays(`start-${BAYS.id}`, BAYS.name, 'New');
});

test('it is no longer new once the player has set off again', async () => {
  const p = await onMap();
  buyBays(p);
  giveUp(p);
  setOff(p);
  giveUp(p);
  p.assertNeverSays(`start-${BAYS.id}`, 'New');
});

test('tweaked rules unlock nothing', async () => {
  const p = await onMap();
  p.game.tweaks = { ...p.game.tweaks, files: { 'config/campaign.json': { start: { metal: 200 } } } };
  buyBays(p);
  assert.equal(p.game.campaign.run!.launches, 3);
  assert.deepEqual(kept().unlocked, []);
});

test('what another tab has unlocked meanwhile is not lost', async () => {
  const p = await onMap();
  localStorage.setItem(RECORD, JSON.stringify({ ...NO_RECORD, unlocked: ['deserters'] }));
  buyBays(p);
  assert.deepEqual(kept().unlocked, ['deserters', BAYS.id]);
});

test('with a storage that takes nothing, a start stays unlocked until the page closes', async (t: TestContext) => {
  const p = await onMap();
  t.mock.method(localStorage, 'setItem', () => { throw new Error('full'); });
  buyBays(p);
  p.game.campaign.read();
  assert.deepEqual(p.game.campaign.record.unlocked, [BAYS.id]);
});

test('a campaign that is won counts for its start', async () => {
  await won();
  assert.deepEqual(kept().won, [FIRST_START]);
});

test('the button of a campaign\'s result leads to the menu, to pick how to set off', async () => {
  const p = await won();
  setOff(p);
  assert.equal(p.game.overlay, 'menu');
  assert.equal(p.title('campaign-panel'), 'A new campaign');
});
