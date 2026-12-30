// The ark's list in the real game (test/campaign-game.ts): picking a mod, raising one and taking one out. The rules: test/ark-mods.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { levelOf, modsAboard } from '../src/ark-mods.ts';
import { equip } from './helpers.ts';
import { arkAt, assertStarts, campaign } from './campaign-game.ts';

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

test('the mod that is picked is aboard, and a screen reader hears it', async () => {
  const { p, c } = await gunsPicked();
  assert.deepEqual(modsAboard(c).map((m) => m.mod.id), ['docks', 'guns']);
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

test('a pick that is put off has its button on the map', async () => {
  const { p } = await arkList({ docks: 1 }, ['guns', 'crates', 'drive']);
  assert.ok(!p.html('id="map-panel"').includes('id="map-mod"'));
  p.press('Escape');
  assert.ok(p.html('id="map-panel"').includes('id="map-mod"'));
});

test('raising a mod says its new level, and the list stays open', async () => {
  const { p } = await docksRaised();
  p.assertSays('mods-said', 'level 2 now.');
  assert.equal(p.game.campaign.list, 'ark');
});

test('a screen reader hears that a mod was raised', async () => {
  const { p } = await docksRaised();
  assertStarts(p, 'announcer', 'Dry dock: level 2 now.');
});

test('a mod can\'t be raised without the metal', async () => {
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

test('Enter ends no turn while the ark\'s list is open', async () => {
  const { p, c } = await docksRaised();
  arkAt(p, c, 'planet');
  p.press('Enter');
  assert.deepEqual([c.state.turn, p.game.campaign.list], [1, 'ark']);
});

test('Esc closes the ark\'s list', async () => {
  const { p } = await docksRaised();
  p.press('Escape');
  assert.equal(p.game.campaign.list, null);
});

test('a mod is taken out by holding its button, and the list says so', async () => {
  const { p, c } = await arkList({ docks: 1, guns: 1 });
  assert.ok(p.game.holdButton('take out guns'));
  p.tick(90);
  assert.deepEqual(modsAboard(c).map((m) => m.mod.id), ['docks']);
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
