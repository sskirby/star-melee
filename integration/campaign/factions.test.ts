// The factions on the campaign's screen: whom they trust, and choosing a ship.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { campaignRules } from '../../src/config/campaign-rules.ts';
import { shipCard } from '../../src/campaign/campaign-words.ts';
import { loadConfig } from '../../src/config/config.ts';
import { factionCard, factionsOf, shipPick, sized } from '../../src/campaign/factions.ts';
import { keptState, onNewMap } from '../support/campaign-game.ts';
import type { BareGame } from '../support/bare-game.ts';
import { readJson } from '../../unit/support/helpers.ts';

const loaded = loadConfig(readJson),
  { ships } = loaded,
  shipped = campaignRules(loaded);
const { steps } = shipped.factions;
const ship = (id: string) => ships.find((s) => s.id === id);

// ---------------------------------------------------------------- in the real game

/** The map of a campaign, where the first faction shares a small ship and then a middle one, but has no free homeworld. */
async function trusted() {
  const { p, c } = await onNewMap(),
    { game } = p,
    [f] = factionsOf(c);
  c.uncover(f.home);
  f.trust = steps.great;
  game.render();
  return { p, c, f, mode: game.campaign, name: factionCard(c, f.id).name };
}

test('the panel says how to earn trust', async () => {
  const { p } = await trusted();
  p.assertSays('trust', 'Win fights in their space', 'finish calls for help', 'free their homeworld');
});

test('the panel says who trusts the ark, and has a button for the ship to choose', async () => {
  const { p, name } = await trusted();
  p.assertSays('trust', 'Who trusts you', name, '○○○', 'Trust 7', 'They will share a ship with you now.');
  assert.equal(p.text('map-pick'), `Choose a ship from ${name.replace('The', 'the')}`);
});

test('the list of ships to choose from says what comes of it, and is read out too', async () => {
  const { p, c, mode, name } = await trusted();
  mode.showList('pick');
  assert.equal(p.title('map-panel'), name);
  p.assertSays('map-panel', 'The one you choose joins your fleet');
  p.assertSays(
    'announcer',
    `${name}: choose a ship. The one you choose joins your fleet`,
    ...shipPick(c)!.ships.map((s) => s.name),
  );
});

test('the choice can wait: Escape closes the list', async () => {
  const { p, f, mode } = await trusted();
  mode.showList('pick');
  p.press('Escape');
  assert.deepEqual([mode.list, f.step, p.shows('map-pick')], [null, 0, true]);
});

test("a ship that isn't on the list can't be chosen", async () => {
  const { f, mode } = await trusted();
  mode.pickShip('no_such_ship');
  assert.equal(f.step, 0);
});

test('with one ship chosen, the list goes on to the next, and closes after the last', async () => {
  const { p, c, mode } = await trusted();
  mode.showList('pick');
  const first = shipPick(c)!.ships[0];
  mode.pickShip(first.id);
  assert.deepEqual([c.state.fleet.at(-1)!.id, mode.list], [first.id, 'pick']);
  const second = shipPick(c)!.ships[0];
  mode.pickShip(second.id);
  assert.equal(mode.list, null);
  p.assertSays('map-news', `You can now build the ${second.name}.`);
  p.assertSays('trust', 'They share a great ship once their homeworld is free.');
});

test('a choice that is made is saved at once', async () => {
  const { c, mode } = await trusted();
  mode.pickShip(shipPick(c)!.ships[0].id);
  assert.equal(keptState().factions![0].step, 1);
});

/** The ids of the ships that the list offers to build, from the top. */
const listedToBuild = (p: BareGame) =>
  [...p.html('id="map-panel"').matchAll(/data-builds="(\w+)"/g)].map(([, id]) => id);

test('ships to build are listed from the cheapest to the dearest', async () => {
  const { p, c, mode } = await trusted();
  c.state.blueprints = ['hex_bloom', 'wraithsong_corsair', 'iron_swarm']; // (the corsair has the lower score of the first two)
  mode.showList('ships');
  assert.deepEqual(listedToBuild(p), ['iron_swarm', 'hex_bloom', 'wraithsong_corsair']);
});

for (const [id, size] of [
  ['iron_swarm', []],
  ['tomb_scythe', ['Middle ship']],
  ['hive_kraken', ['Great ship']],
] as const) {
  test(`on the campaign's map, the card of any ${id} has its size and its stats there`, async () => {
    const { p } = await trusted(),
      card = shipCard(p.game, id)!;
    assert.deepEqual(card, { ship: sized(shipped, ship(id)!), top: size });
  });
}

test("in a duel, a great ship's card is as plain as ever", async () => {
  const { p } = await trusted();
  p.game.setMode('duel');
  assert.deepEqual(shipCard(p.game, 'hive_kraken'), { ship: ship('hive_kraken'), top: [] });
});

test('the card of an ace of the fleet tells its size, its kind and its perk', async () => {
  const { p, c } = await trusted();
  c.state.fleet[0] = { id: 'hive_kraken', crew: 9, name: 'Old Grudge', perk: 'reactor' };
  const { ship: own, top } = shipCard(p.game, 'hive_kraken', '0')!;
  assert.deepEqual([own.name, top], ['Old Grudge', ['Great ship', 'Hive Kraken', 'Tuned reactor']]);
});
