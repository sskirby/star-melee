// The ways to set off on a campaign, on the menu: what is locked, what unlocks it, and picking one.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { setOut } from '../support/campaign-game.ts';
import { type BareGame, openGame } from '../support/bare-game.ts';
import { raiseMod } from '../../src/campaign/ark-mods.ts';
import { Campaign } from '../../src/campaign/campaign.ts';
import { NO_RECORD, parseRecord, startOf, type StartsRecord } from '../../src/campaign/campaign-starts.ts';
import { loadConfig } from '../../src/config/config.ts';
import type { CampaignFeat } from '../../src/config/types.ts';
import { readJson } from '../../unit/support/helpers.ts';
import { equip } from '../../unit/src/campaign/equipped.ts';
import { FIRST_START, campaignRules } from '../../src/config/campaign-rules.ts';

const loaded = loadConfig(readJson),
  {
    ships,
    gauntlet: { upgrades },
  } = loaded,
  rules = campaignRules(loaded);
const RECORD = 'starMelee.campaignStarts';
const begin = (id?: string) => Campaign.start(rules, ships, 7, upgrades, startOf(rules, id));
/** The start that this kind of feat unlocks. */
const startBy = (by: CampaignFeat) => rules.starts.find((s) => s.unlock?.by === by)!;

// ---------------------------------------------------------------- in the game

const CAMPAIGN = 'starMelee.campaign';
/** The menu of the campaign, for a player with this record and this campaign under way. */
async function menu(record: Partial<StartsRecord> = {}, campaign?: string): Promise<BareGame> {
  const p = await openGame({
    saved: { [RECORD]: JSON.stringify({ ...NO_RECORD, ...record }), ...(campaign && { [CAMPAIGN]: campaign }) },
  });
  p.game.setMode('campaign');
  return p;
}
/** On the map of a new campaign, always the same one. */
async function onMap(record?: Partial<StartsRecord>): Promise<BareGame> {
  const p = await menu(record);
  setOut(p.game);
  return p;
}
const kept = () => parseRecord(localStorage.getItem(RECORD));
/** The player raises the launch bays to three, which unlocks a start. */
function raiseBays({ game: { campaign } }: BareGame): void {
  equip(campaign.run!, { bays: 1, guns: 1 }).state.metal = 200;
  campaign.onMap((c) => raiseMod(c, 'bays'));
}
const BAYS = startBy('bays'),
  TOLD = `You unlocked a new start for your next campaigns: ${BAYS.name}.`;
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
async function won(record?: Partial<StartsRecord>): Promise<BareGame> {
  const p = await onMap(record),
    { game } = p,
    { state } = game.campaign.run!;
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

  test(`${s.name} still says what unlocked it once the player has it`, async () => {
    const p = await menu({ unlocked: [s.id] });
    p.assertSays(`start-${s.id}`, s.name, 'Unlocked.', s.unlock!.text);
  });
}

test('the starts with a patron are under a heading of their own', async () => {
  (await menu()).assertSays('campaign-panel', 'One small ship', 'With a faction behind you', 'The Old Alliance');
});

test('the menu offers the first start until the player picks another', async () => {
  (await menu()).assertSays('campaign-start', 'Refugees');
});

test('a player sets off from the start they picked', async () => {
  const p = await menu({ unlocked: ['deserters'] });
  p.game.campaign.pickStart('deserters');
  p.assertSays('campaign-start', 'Deserters');
  setOff(p);
  assert.deepEqual(
    p.game.campaign.run!.state.fleet.map((s) => s.id),
    startOf(rules, 'deserters').ships,
  );
});

test("a start that is locked can't be picked", async () => {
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

test('after a finished campaign, the menu offers its start again', async () => {
  const c = begin('deserters');
  c.state.over = 'lost';
  const p = await menu({ unlocked: ['deserters'] }, JSON.stringify(c.state));
  p.assertSays('campaign-start', 'Deserters');
});

test('a pick is for one campaign: the next offer is the start of the last', async () => {
  const p = await menu({ unlocked: ['deserters'] }),
    { campaign } = p.game;
  campaign.pickStart('deserters');
  setOff(p);
  p.game.showMenu();
  localStorage.setItem(CAMPAIGN, JSON.stringify(begin().state)); // (another tab began this one)
  campaign.read();
  giveUp(p);
  p.assertSays('campaign-start', 'Refugees');
});

test("a campaign that doesn't fit can be given up for a new one", async () => {
  const p = await menu({}, JSON.stringify({ ...begin().state, width: 99 }));
  p.assertSays('campaign-panel', "doesn't fit");
  giveUp(p);
  assert.equal(p.title('campaign-panel'), 'A new campaign');
  setOff(p);
  assert.equal(p.game.overlay, 'campaign');
});

/** A campaign as an earlier release kept it, whose player has three launch bays. */
function earlier(over: 'won' | null = null): string {
  const c = begin();
  c.state.over = over;
  return JSON.stringify(equip(c, { bays: 2 }).state);
}

test('what was done before there were starts counts when the campaign is given up', async () => {
  const p = await menu({}, earlier());
  giveUp(p);
  assert.deepEqual(kept().unlocked, [BAYS.id]);
  p.assertSays(`start-${BAYS.id}`, BAYS.name, 'New');
});

test('a campaign that was won before there were starts counts, and what it unlocks can be picked', async () => {
  const p = await menu({}, earlier('won'));
  setOff(p);
  assert.deepEqual(kept(), { ...kept(), wins: { [FIRST_START]: { normal: 1 } }, unlocked: [BAYS.id] });
  assert.equal(p.game.overlay, 'menu');
  setOff(p);
  assert.equal(p.game.overlay, 'campaign');
});

for (const how of ['finished', 'gave up'] as const) {
  test(`Continue shows the ways to set off if another tab ${how} the campaign`, async () => {
    const p = await onMap();
    p.game.showMenu();
    if (how === 'gave up') localStorage.removeItem(CAMPAIGN);
    else localStorage.setItem(CAMPAIGN, JSON.stringify({ ...p.game.campaign.kept!.state, over: 'lost' }));
    setOff(p);
    assert.equal(p.game.overlay, 'menu');
    assert.equal(p.title('campaign-panel'), 'A new campaign');
  });
}

test('unlocking a start is told on the map and kept in the browser at once', async () => {
  const p = await onMap();
  raiseBays(p);
  p.assertSays('campaign', TOLD);
  assert.deepEqual(kept().unlocked, [BAYS.id]);
});

test('the news of a start goes with the next thing the player does', async () => {
  const p = await onMap();
  raiseBays(p);
  p.game.campaign.onMap((c) => c.endTurn());
  p.assertNeverSays('campaign', 'You unlocked');
});

test('the news stays while the player sees to the fleet', async () => {
  const p = await onMap();
  raiseBays(p);
  p.game.campaign.onFleet((c) => c.assign(c.state.fleet[1], 0));
  p.assertSays('campaign', TOLD);
});

test('the news is told in the list where the mod was raised, and stays there while more are', async () => {
  const p = await onMap();
  p.game.campaign.showList('ark');
  raiseBays(p);
  p.game.campaign.run!.state.metal = 200;
  p.game.campaign.raiseMod('guns');
  p.assertSays('map-panel', "The ark's mods", TOLD);
  p.game.campaign.showList(null);
  p.assertSays('map-panel', TOLD);
});

test('a start that was just unlocked is marked as new on the menu', async () => {
  const p = await onMap();
  raiseBays(p);
  giveUp(p);
  p.assertSays(`start-${BAYS.id}`, BAYS.name, 'New');
});

test('it is no longer new once the player has set off again', async () => {
  const p = await onMap();
  raiseBays(p);
  giveUp(p);
  setOff(p);
  giveUp(p);
  p.assertNeverSays(`start-${BAYS.id}`, 'New');
});

/** The menu of the campaign with this tweak to its rules, and with this campaign under way. */
async function tweakedMenu(rules: object, campaign?: string): Promise<BareGame> {
  const p = await openGame({
    tweaks: { 'config/campaign.json': rules },
    saved: campaign ? { [CAMPAIGN]: campaign } : {},
  });
  p.game.setMode('campaign');
  return p;
}
/** On the map with a tweak that gives the ark metal for all its bays. */
async function tweaked(): Promise<BareGame> {
  const p = await tweakedMenu({ start: { metal: 200 } });
  setOut(p.game);
  return p;
}

test('tweaked rules unlock nothing', async () => {
  const p = await tweaked();
  raiseBays(p);
  assert.equal(p.game.campaign.run!.launches, 3);
  assert.deepEqual(kept().unlocked, []);
});

test('what was done with tweaked rules still unlocks nothing once the tweak is gone', async () => {
  raiseBays(await tweaked());
  const p = await menu({}, localStorage.getItem(CAMPAIGN)!);
  setOff(p);
  p.game.campaign.onMap((c) => c.endTurn());
  assert.equal(p.game.campaign.run!.launches, 3);
  assert.deepEqual(kept().unlocked, []);
});

test('a campaign from before the tweak unlocks nothing by it when it is given up', async () => {
  const p = await tweakedMenu({ wing: 3 }, JSON.stringify(begin().state));
  giveUp(p);
  assert.deepEqual(kept().unlocked, []);
});

test('a finished campaign from before the tweak unlocks nothing by it when the player sets off again', async () => {
  setOff(await tweakedMenu({ wing: 3 }, earlier('won')));
  assert.deepEqual(kept().unlocked, []);
});

test('what another tab has unlocked meanwhile is not lost', async () => {
  const p = await onMap();
  localStorage.setItem(RECORD, JSON.stringify({ ...NO_RECORD, unlocked: ['deserters'] }));
  raiseBays(p);
  assert.deepEqual(kept().unlocked, ['deserters', BAYS.id]);
});

test('with a storage that takes nothing, a start stays unlocked until the page closes', async (t: TestContext) => {
  const p = await onMap();
  t.mock.method(localStorage, 'setItem', () => {
    throw new Error('full');
  });
  raiseBays(p);
  p.game.campaign.read();
  assert.deepEqual(p.game.campaign.record.unlocked, [BAYS.id]);
});

test('a campaign that is won counts for its start', async () => {
  await won();
  assert.deepEqual(kept().wins, { [FIRST_START]: { normal: 1 } });
});

test('a start that the last battle unlocks is on the result screen, and read out', async () => {
  const p = await won({ wins: { 'wing-leaders': { normal: 30 }, deserters: { easy: 20 } } }),
    told = 'You unlocked a new start for your next campaigns: One small ship.';
  p.assertSays('battle-news', told);
  p.assertSays('announcer', told);
});

test("the button of a campaign's result leads to the menu, to pick how to set off", async () => {
  const p = await won();
  setOff(p);
  assert.equal(p.game.overlay, 'menu');
  assert.equal(p.title('campaign-panel'), 'A new campaign');
});
