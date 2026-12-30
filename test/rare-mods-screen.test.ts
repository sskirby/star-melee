// The ark's rare mods in the real game: how the ark's list shows them, a ship that is turned in a battle, taking a battle back and jumping on the map.
// What they do: test/rare-mods.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sameHex } from '../src/hex.ts';
import { campaign, haveMoved, inPlanetBattle, lose, arkAt } from './campaign-game.ts';
import { equip } from './helpers.ts';

/** The battle for a planet is on, for an ark with these mods. */
async function battleWith(mods: Record<string, number>) {
  const { p, c } = await campaign(), planet = arkAt(p, c, 'planet');
  equip(c, mods);
  p.press('Space');
  return { p, c, planet, world: p.game.world! };
}
/** That battle was lost, by an ark with a time core, and its result is up. */
async function battleLost(mods: Record<string, number> = { bays: 2, time: 1 }) {
  const s = await battleWith(mods);
  lose(s.p, ...s.world.ships.flatMap((x, i) => (x.side ? [] : [i])));
  return s;
}

test('a rare mod to pick says that it is rare', async () => {
  const { p, c } = await campaign();
  c.state.modOffers = [['phoenix', 'bays']];
  p.game.campaign.showList('ark');
  p.assertSays('mod-pick-phoenix', 'Phoenix core', 'Rare');
  p.assertNeverSays('mod-pick-bays', 'Rare');
});

test('a rare mod that is aboard has no button to raise it', async () => {
  const { p, c } = await campaign();
  equip(c, { phoenix: 1, docks: 1 });
  p.game.campaign.showList('ark');
  assert.ok(!p.html('id="mods"').includes('mod-raise-phoenix'));
  assert.ok(p.html('id="mods"').includes('mod-raise-docks'));
});

test('the ark\'s list says that its time core is ready', async () => {
  const { p, c } = await campaign();
  equip(c, { time: 1 });
  p.game.campaign.showList('ark');
  p.assertSays('mods', 'Time core', 'Ready.');
});

test('the turncoat codes have a button and the number after those of the others', async () => {
  const { p } = await battleWith({ bays: 2, codes: 1, guns: 1 });
  p.game.startsIn = 0;
  p.press('KeyE');
  assert.equal(p.text('btn-help-turncoat'), 'Turncoat (4)');
});

test('4 has an enemy ship fight for the player, under a name that says so', async () => {
  const { p, world } = await battleWith({ bays: 2, codes: 1 }), seat = world.seats.findIndex((s) => s.turncoat);
  p.game.startsIn = 0;
  for (const s of world.ships) s.invuln = 99;
  p.press('KeyE');
  p.press('Digit4');
  assert.ok(world.ships[seat].alive);
  assert.equal(world.ships[seat].side, 0);
  assert.equal(p.game.fightNames[seat], 'Turncoat');
});

test('a player who has lost all ships doesn\'t take over the one that came over', async () => {
  const { p, world } = await battleWith({ codes: 1 }), seat = world.seats.findIndex((s) => s.turncoat);
  p.game.startsIn = 0;
  for (const s of world.ships) s.invuln = 99;
  p.press('KeyE');
  p.press('Digit4');
  world.fleets.forEach((_, i) => { if (!world.ships[i].side && i !== seat) p.destroy(i); });
  p.tick(300);
  assert.deepEqual(p.game.campaign.takeOvers, []);
});

test('the result of a lost battle has a button to take it back', async () => {
  const { p } = await battleLost();
  assert.ok(p.shows('btn-take-back'));
});

test('without a time core it has none', async () => {
  const { p } = await battleLost({ bays: 2 });
  assert.ok(!p.shows('btn-take-back'));
});

test('taking a battle back begins it again', async () => {
  const { p, c, world } = await battleLost();
  p.game.campaign.takeBack();
  assert.equal(p.game.state, 'playing');
  assert.notEqual(p.game.world, world);
  assert.ok(c.battle);
});

test('a battle that was lost can still be taken back from the map', async () => {
  const { p } = await battleLost();
  p.tick(60);
  p.press('Enter');
  p.assertSays('map-panel', 'Take back the lost battle');
});

test('the ark jumps to the hex that the player looks at', async () => {
  const { p, c } = await campaign();
  equip(c, { wormhole: 1 });
  arkAt(p, c, 'planet');
  haveMoved(p, c);
  const to = c.state.places.find((x) => !x.held && !c.knownFoesAt(x) && c.canJump(x)) ?? { row: 0, col: 0 };
  p.game.campaign.pointAt(to);
  p.press('Space');
  assert.ok(sameHex(c.state.ark, to));
});

test('a won battle is not taken back', async () => {
  const { p, c, planet } = await inPlanetBattle();
  equip(c, { bays: 2, time: 1 });
  lose(p, ...planet.guards[0].map((_, i) => 3 + i));
  assert.ok(!p.shows('btn-take-back'));
});
