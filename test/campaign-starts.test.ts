// The ways to set off on a campaign and how they are unlocked (src/campaign-starts.ts): the rules, and the menu in the real game.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame } from './bare-game.ts';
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
const startBy = (by: CampaignFeat) => rules.starts.find((s) => s.unlock?.by === by)!;
/** What is unlocked by this campaign, for somebody who had nothing. */
const opened = (c: Campaign, record: StartsRecord = NO_RECORD) => withCampaign(record, c).unlocked;

test('a campaign from each start has its ships, metal, crew, parts and alarm, and is the same after it was kept', () => {
  for (const s of startsOf(rules)) {
    const c = begin(s.id), { state } = c;
    assert.deepEqual([state.fleet.map((f) => f.id), state.metal, state.crew, state.alarm, state.refits ?? []], [s.ships, s.metal, s.crew, s.alarm ?? 0, s.refits ?? []], s.name);
    assert.deepEqual(state.blueprints, [...new Set(s.ships)]);
    assert.equal(startOf(rules, state.start).id, s.id);
    assert.deepEqual(parseCampaign(JSON.stringify(state), rules, ships, upgrades)?.state, state, s.name);
    assert.equal(c.canAttackFlagship, false);
  }
  assert.equal(begin('wing-leaders').launches, 2);
  assert.ok(begin('survey-ship').state.seen.length > begin().state.seen.length, 'its sensors reach further from the first turn');
});

test('the ace of a start has a name and a perk to choose, and the others do not', () => {
  const c = begin(rules.starts.find((s) => s.ace)!.id), [first, ...others] = c.state.fleet;
  assert.equal(c.newAce?.ship, first);
  assert.ok(first.name && c.choosePerk(c.newAce!.perks[0].id));
  assert.ok(others.every((s) => !s.name));
});

test('nothing but the first start is open at first, and a new campaign from any of them unlocks nothing by itself', () => {
  assert.deepEqual(startsOf(rules).filter((s) => isOpen(NO_RECORD, s)).map((s) => s.id), [FIRST_START]);
  for (const s of startsOf(rules)) assert.deepEqual(opened(begin(s.id)), [], s.name);
});

test('each start is unlocked by its own feat, also in a campaign that is lost', () => {
  const feats: Record<Exclude<CampaignFeat, 'starts'>, (c: Campaign, n: number) => void> = {
    bays: (c, n) => { c.state.refits = ['bay-2', 'bay-3'].slice(0, n - 1); },
    parts: (c, n) => { c.state.refits = rules.refits.filter((r) => !r.adds?.wing).slice(0, n).map((r) => r.id); },
    wins: (c, n) => { c.state.fleet[1].wins = n; },
    aces: (c, n) => { c.state.fleet = Array.from({ length: n - 1 }, (_, i) => ({ id: 'iron_swarm', crew: 1, name: `Ace ${i}` })); c.state.waiting = [{ name: 'In a pod' }]; },
    quests: (c, n) => { c.state.questsDone = n; },
    worlds: (c, n) => { c.state.places.filter((p) => c.kindOf(p).weakens || c.kindOf(p).lastBattle).slice(0, n).forEach((p) => { p.held = true; }); },
  };
  for (const [by, reach] of Object.entries(feats) as [keyof typeof feats, (typeof feats)['bays']][]) {
    const s = startBy(by), at = (n: number) => { const c = begin(); reach(c, n); c.state.over = 'lost'; return opened(c); };
    assert.deepEqual([at(s.unlock!.count - 1).includes(s.id), at(s.unlock!.count)], [false, [s.id]], by);
  }
});

test('parts that the ark set off with don\'t count as fitted by the player', () => {
  const c = begin('survey-ship'), fitted = (record: StartsRecord) => record.best.parts;
  assert.equal(fitted(withCampaign(NO_RECORD, c)), 0);
  c.state.refits!.push('docks');
  assert.equal(fitted(withCampaign(NO_RECORD, c)), 1);
});

test('winning from enough different starts unlocks the last one: twice from the same is one', () => {
  const last = startBy('starts');
  const win = (record: StartsRecord, id?: string) => { const c = begin(id); c.state.over = 'won'; return withCampaign(record, c); };
  let record = win(win(win(NO_RECORD)), 'wing-leaders');
  assert.deepEqual([record.won, record.unlocked], [[FIRST_START, 'wing-leaders'], []]);
  assert.equal(progressText(rules, record, last), '2 of 3');
  record = win(record, 'deserters');
  assert.deepEqual(record.unlocked, [last.id]);
});

test('what is unlocked stays so, and the most ever done is kept', () => {
  const c = begin(), s = startBy('wins');
  c.state.fleet[0].wins = 4;
  const record = withCampaign(NO_RECORD, c);
  assert.equal(progressText(rules, record, s), 'Best so far: 4');
  assert.equal(withCampaign(record, begin()).best.wins, 4);
  assert.deepEqual(opened(begin(), { ...NO_RECORD, unlocked: [s.id] }), [s.id]);
});

test('finishing a quest counts, whichever it is, and losing one does not', () => {
  const c = begin(), card = rules.quests.list.find((q) => q.steps.length === 1) ?? rules.quests.list[0];
  c.state.quests = [{ id: card.id, step: card.steps.length - 1, until: 9, at: c.state.ark }];
  advance(c, c.state.quests[0], {});
  assert.deepEqual([c.state.questsDone, c.state.quests], [1, []]);
  assert.deepEqual(opened(c), [startBy('quests').id]);
});

test('what a browser kept is read whatever it is', () => {
  for (const text of [null, '', '{', 'null', '7', '[]', '{"unlocked":7,"won":{},"best":[]}']) assert.deepEqual(parseRecord(text), NO_RECORD, String(text));
  assert.deepEqual(parseRecord('{"unlocked":["a",3,"a"],"won":["b"],"best":{"wins":4,"aces":"x","parts":-1}}'), { unlocked: ['a'], won: ['b'], best: { wins: 4 } });
});

test('a start is told in words', () => {
  assert.equal(startText(rules, ships, startOf(rules, 'wing-leaders')), 'Talon Interceptor and Red Marlin. No metal, 50 crew. The ark has: second launch bay.');
  assert.match(startText(rules, ships, startOf(rules, 'deserters')), /The alarm starts at 5 of 20\.$/);
  assert.match(startText(rules, ships, startOf(rules, 'flight-academy')), /The first ship has an ace\./);
});

// ---------------------------------------------------------------- in the game

/** The menu of the campaign, for a player with this record. */
async function menu(record?: Partial<StartsRecord>) {
  const p = await openGame(record && { saved: { [RECORD]: JSON.stringify({ ...NO_RECORD, ...record }) } });
  p.game.setMode('campaign');
  return p;
}
const kept = () => parseRecord(localStorage.getItem(RECORD));

test('the menu shows every start, and what to do for those that are locked', async () => {
  const p = await menu(), all = p.html('id="campaign-starts"');
  assert.equal([...all.matchAll(/<button/g)].length, startsOf(rules).length);
  assert.equal([...all.matchAll(/disabled=""/g)].length, rules.starts.length);
  for (const s of rules.starts) assert.match(p.text(`start-${s.id}`), new RegExp(`^${s.name} ?Locked\\. ${s.unlock!.text}`));
  assert.match(p.text('campaign-start'), /^Refugees/);
});

test('a player sets off from the start they picked, and is offered the same one next time', async () => {
  const p = await menu({ unlocked: ['deserters'] }), { campaign } = p.game;
  campaign.pickStart('scrapyard');
  assert.match(p.text('campaign-start'), /^Refugees/, 'that one is locked');
  campaign.pickStart('deserters');
  assert.match(p.text('campaign-start'), /^Deserters/);
  p.tick(60);
  p.press('Enter');
  assert.deepEqual(campaign.run!.state.fleet.map((s) => s.id), startOf(rules, 'deserters').ships);
  p.game.showMenu();
  p.game.holdButton('newCampaign');
  p.tick(120);
  assert.match(p.text('campaign-start'), /^Deserters/);
});

test('unlocking a start is told on the map at once, kept, and marked on the menu until the player sets off again', async () => {
  const p = await menu(), { campaign } = p.game, s = startBy('bays');
  campaign.startNew(7);
  campaign.run!.state.metal = 200;
  campaign.onMap((c) => c.refit('bay-2'));
  assert.deepEqual(kept().unlocked, []);
  campaign.onMap((c) => c.refit('bay-3'));
  assert.deepEqual(kept().unlocked, [s.id]);
  assert.match(p.text('campaign'), new RegExp(`You unlocked a new start for your next campaigns: ${s.name}\\.`));
  campaign.onMap((c) => c.endTurn());
  assert.doesNotMatch(p.text('campaign'), /You unlocked/);
  p.game.showMenu();
  p.game.holdButton('newCampaign');
  p.tick(120);
  assert.match(p.text(`start-${s.id}`), new RegExp(`^${s.name} New`));
  campaign.startNew(7);
  p.game.showMenu();
  assert.deepEqual(campaign.freshStarts, []);
});

test('tweaked rules unlock nothing', async () => {
  const p = await menu(), { game } = p;
  game.campaign.startNew(7);
  game.tweaks = { ...game.tweaks, files: { 'config/campaign.json': { start: { metal: 200 } } } };
  Object.assign(game.campaign.run!.state, { refits: ['bay-2', 'bay-3'] });
  game.campaign.onMap((c) => c.endTurn());
  assert.deepEqual(kept().unlocked, []);
  game.tweaks = {};
  game.campaign.onMap((c) => c.endTurn());
  assert.deepEqual(kept().unlocked, [startBy('bays').id]);
});

test('another tab\'s unlocked starts are not lost, and a full storage keeps them until the page closes', async (t) => {
  const p = await menu(), { campaign } = p.game;
  campaign.startNew(7);
  localStorage.setItem(RECORD, JSON.stringify({ ...NO_RECORD, unlocked: ['deserters'] }));
  Object.assign(campaign.run!.state, { refits: ['bay-2', 'bay-3'] });
  t.mock.method(localStorage, 'setItem', () => { throw new Error('full'); });
  campaign.onMap((c) => c.endTurn());
  assert.deepEqual(campaign.record.unlocked, ['deserters', startBy('bays').id]);
  campaign.read();
  assert.deepEqual(campaign.record.unlocked, ['deserters', startBy('bays').id]);
});

test('after the end of a campaign its button leads to the menu, to pick how to set off', async () => {
  const p = await menu(), { game } = p;
  game.campaign.startNew(7);
  const c = game.campaign.run!;
  c.state.ark = { ...c.state.flagship };
  c.state.escorts.length = 0;
  p.game.render();
  p.press('Space');
  p.destroy(...game.world!.ships.flatMap((_, i) => (game.world!.sides[i] ? [i] : [])));
  assert.equal(c.state.over, 'won');
  assert.deepEqual(kept().won, [FIRST_START]);
  p.tick(60);
  p.press('Enter');
  assert.equal(game.overlay, 'menu');
  assert.match(p.text('campaign-panel'), /^A new campaign/);
});
