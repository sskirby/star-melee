// The ark's list in the real game (integration/support/campaign-game.ts): picking a mod, raising one and taking one out. The rules: unit/src/campaign/ark-mods.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { BareGame } from '../support/bare-game.ts';
import type { Campaign } from '../../src/campaign/campaign.ts';
import { levelOf, modsAboard, raisingCost, refundOf } from '../../src/campaign/ark-mods.ts';
import { equip } from '../../unit/src/campaign/equipped.ts';
import { arkAt, campaign, storeCampaign } from '../support/campaign-game.ts';
import { fillAllCrews } from '../../src/campaign/fleet.ts';

/** The ark's list is open, with these mods aboard, 100 metal, and these mods to pick from. */
async function arkList(mods: Record<string, number>, offer?: string[]) {
  const { p, c } = await campaign();
  equip(c, mods);
  c.state.metal = 100;
  if (offer) c.state.modOffers = [offer];
  p.game.campaign.showList('ark');
  return { p, c };
}
/** The dry dock, just raised to level 2. */
async function docksRaised() {
  const s = await arkList({ docks: 1 });
  s.p.game.campaign.raiseMod('docks');
  return s;
}
/** One mod aboard and two free slots, and the guns were just picked. */
async function gunsPicked() {
  const s = await arkList({ docks: 1 }, ['guns', 'crates', 'drive']);
  s.p.game.campaign.pickMod('guns');
  return s;
}

test('a new campaign begins with a mod to pick', async () => {
  const { p } = await campaign();
  p.game.campaign.startNew(7);
  assert.equal(p.game.campaign.list, 'ark');
  p.assertSays('mod-choices', 'Pick one, for nothing', 'None of these, for 10 metal');
});

/** The ids of the mods in the ark's slots. */
const aboard = (c: Campaign) => modsAboard(c).map((m) => m.mod.id);

test('the mod that is picked is aboard, and a screen reader hears it', async () => {
  const { p, c } = await gunsPicked();
  assert.deepEqual(aboard(c), ['docks', 'guns']);
  p.assertSays('announcer', 'The ark has this now: ');
});

test('the list stays open after a pick, with nothing more to pick', async () => {
  const { p } = await gunsPicked();
  assert.equal(p.game.campaign.list, 'ark');
  p.assertNeverSays('map-panel', 'Pick one, for nothing');
});

test('leaving the mods brings metal', async () => {
  const { p, c } = await arkList({ docks: 1 }, ['guns', 'crates', 'drive']);
  p.game.campaign.skipMods();
  assert.deepEqual([c.state.metal, modsAboard(c).length], [110, 1]);
});

test('with all slots full, the list says to take a mod out for a new one', async () => {
  const { p } = await arkList({ docks: 1, drive: 1, sensors: 1 }, ['guns', 'crates', 'salvage']);
  p.assertSays('mod-choices', 'No slot is free. Take a mod out first, if you want a new one.');
});

test('with all slots full, nothing has to come out to raise a mod that is aboard', async () => {
  const { p } = await arkList({ docks: 1, drive: 1, sensors: 1 }, ['docks', 'drive', 'sensors']);
  p.assertNeverSays('mod-choices', 'No slot is free.');
});

/** Whether the map's panel has the button to pick a mod. */
const offersPick = (p: BareGame) => p.html('id="map-panel"').includes('id="map-mod"');

test('a pick that is put off has its button on the map', async () => {
  const { p } = await arkList({ docks: 1 }, ['guns', 'crates', 'drive']);
  assert.ok(!offersPick(p));
  p.press('Escape');
  assert.ok(offersPick(p));
});

/** Can the button that raises the dry dock be pressed, with this much metal aboard? */
async function canPressRaise(metal: number): Promise<boolean> {
  const { p, c } = await arkList({ docks: 1 });
  c.state.metal = metal;
  p.game.render();
  return p.ariaDisabled('id="mod-raise-docks"') === 'false';
}

test('the button that raises a mod is on with the metal for it, and off without', async () => {
  const { c } = await arkList({ docks: 1 }),
    cost = raisingCost(c, 'docks')!;
  assert.deepEqual([await canPressRaise(cost), await canPressRaise(cost - 1)], [true, false]);
});

test('the button that takes a mod out says how much metal comes back', async () => {
  const { p, c } = await arkList({ docks: 2, guns: 1 });
  assert.equal(p.text('mod-out-docks'), `Take out (+${refundOf(c, 'docks')}) (hold)`);
  assert.equal(p.text('mod-out-guns'), 'Take out (hold)');
});

test('a mod to pick that is aboard already says which level it goes up to', async () => {
  const { p } = await arkList({ docks: 1 }, ['docks', 'guns']);
  p.assertSays('mod-pick-docks', 'up to level 2');
  p.assertNeverSays('mod-pick-guns', 'up to level');
});

test('raising a mod says its new level, and the list stays open', async () => {
  const { p } = await docksRaised();
  p.assertSays('mods-said', 'level 2 now.');
  assert.equal(p.game.campaign.list, 'ark');
});

test('a screen reader hears that a mod was raised', async () => {
  const { p } = await docksRaised();
  p.assertStarts('announcer', 'Dry dock: level 2 now.');
});

test("a mod can't be raised without the metal", async () => {
  const { p, c } = await arkList({ docks: 1 });
  c.state.metal = 0;
  p.game.campaign.raiseMod('docks');
  assert.equal(levelOf(c, 'docks'), 1);
});

test('raised docks show in the fleet', async () => {
  const { p, c } = await docksRaised();
  p.press('Escape');
  p.assertSays('fleet', `3 of ${c.ark.docks} docks`);
});

test("Enter ends no turn while the ark's list is open", async () => {
  const { p, c } = await docksRaised();
  arkAt(p, c, 'planet');
  p.press('Enter');
  assert.deepEqual([c.state.turn, p.game.campaign.list], [1, 'ark']);
});

test("Esc closes the ark's list", async () => {
  const { p } = await docksRaised();
  p.press('Escape');
  assert.equal(p.game.campaign.list, null);
});

test('a mod is taken out by holding its button, and the list says so', async () => {
  const { p, c } = await arkList({ docks: 1, guns: 1 });
  assert.ok(p.game.holdButton('take out guns'));
  p.tick(90);
  assert.deepEqual(aboard(c), ['docks']);
  p.assertSays('mods-said', 'The ark has this no more: ');
});

test('a hold that is let go early takes no mod out', async () => {
  const { p, c } = await arkList({ docks: 1, guns: 1 });
  p.game.holdButton('take out guns');
  p.tick(20);
  p.game.releaseButton('take out guns');
  p.tick(90);
  assert.equal(modsAboard(c).length, 2);
});

/** The ark has just come by a mod to pick at a shipyard. */
async function atTheYard() {
  const s = await arkList({ docks: 1 }),
    { p, c } = s;
  p.game.campaign.showList(null);
  arkAt(p, c, 'shipyard');
  p.game.campaign.onMap((x) => x.act(0));
  return s;
}

test("a place that gives a mod opens the ark's list", async () => {
  const { p } = await atTheYard();
  assert.equal(p.game.campaign.list, 'ark');
});

test('a pick that is put off stays put off while the player sees to the fleet', async () => {
  const { p } = await atTheYard();
  p.press('Escape');
  p.game.campaign.onFleet((c) => fillAllCrews(c));
  assert.equal(p.game.campaign.list, null);
});

test("a campaign that goes on in a fight doesn't open the ark's list, though there is a mod to pick", async () => {
  const { p, c } = await arkList({ docks: 1 }, ['guns', 'crates', 'drive']);
  c.state.fight = 'flagship';
  storeCampaign(c.state); // (as a page that was closed in it left it)
  p.game.showMenu();
  p.game.campaign.start();
  assert.equal(p.game.campaign.list, null);
});

/** What the button that leaves the mods says it is for. */
const skipsOffer = (p: BareGame) => p.html('id="map-panel"').match(/id="mod-skip" data-for="([^"]*)"/)![1];

test('the button that leaves the mods is another one for each offer, so a double click leaves one', async () => {
  const { p, c } = await arkList({ docks: 1 }, ['guns', 'crates', 'drive']);
  c.state.modOffers!.push(['bays', 'scramble', 'sickbay']);
  p.game.render();
  const first = skipsOffer(p);
  p.game.campaign.skipMods();
  assert.notEqual(skipsOffer(p), first);
});
