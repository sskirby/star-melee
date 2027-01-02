// A captain who may join, on the campaign's screen: talking, trading, and the duel.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { arkAtMadeInto, labelOf, onNewMap } from '../support/campaign-game.ts';
import { builtAs } from '../../src/campaign/fleet.ts';
import { actionsAt } from '../../src/campaign/map-actions.ts';

// ---------------------------------------------------------------- in the real game

/** The real game with the ark at a captain: any place will do, as not every map has one. */
async function atCaptain() {
  const { p, c } = await onNewMap(),
    { game } = p;
  c.state.factions = []; // (whose space it is in is another matter)
  arkAtMadeInto(p, c, { kind: 'rival', name: 'Magpie', guards: [[], [], ['kharr_raptor']] });
  const press = (id: string) => game.campaign.doOnMap(actionsAt(c, c.state.ark).find((a) => a.id === id)!);
  return { p, game, c, press };
}

test('the panel says who the captain is and what there is to do', async () => {
  const { p } = await atCaptain(),
    facts = p.facts();
  assert.equal(p.title('hex-info'), 'Magpie');
  assert.deepEqual(Object.keys(facts), ['Flies', 'Talk', 'Trade ships', 'Duel']);
  assert.ok(facts.Flies.startsWith('the Kharr Raptor: '));
  assert.equal(facts.Talk, '3 places marked on your map');
  assert.equal(facts['Trade ships'], 'one of yours for theirs, captain and all');
  assert.ok(facts.Duel.startsWith('your first ship against theirs, short of crew. The loser joins the winner'));
});

test('talking is the first button, on Space', async () => {
  const { p } = await atCaptain();
  assert.equal(p.text('map-option-0'), 'Talk (Space)');
});

test('for a trade the panel asks which ship of the fleet goes', async () => {
  const { p, press } = await atCaptain();
  press('trade-ships');
  p.assertSays(
    'map-panel',
    'Which ship do you give Magpie? It goes with its crew, and you get the Kharr Raptor, captain and all.',
  );
  p.assertSays('announcer', 'Which ship do you give Magpie?', 'Your ships: Iron Swarm');
  assert.ok(p.shows('trade-ship-2'));
  assert.ok(!p.shows('trade-ship-3'), 'one button for each of the three');
});

test('for a trade, two ships of one kind are told apart by their docks, for a screen reader', async () => {
  const { p, c, press } = await atCaptain();
  c.state.fleet.push({ ...c.state.fleet[0] });
  press('trade-ships');
  const { name } = builtAs(c, c.state.fleet[0]);
  assert.equal(labelOf(p, 'trade-ship-0'), `Give the ${name} in dock 1`);
});

test('the player can keep all ships after all', async () => {
  const { p, game, press } = await atCaptain();
  press('trade-ships');
  game.campaign.showList(null);
  assert.equal(p.title('hex-info'), 'Magpie');
});

test('after a trade the panel says so, and the captain is in the fleet', async () => {
  const { p, game, c, press } = await atCaptain();
  press('trade-ships');
  game.campaign.tradeShip(c.state.fleet[0]);
  assert.equal(game.campaign.list, null);
  p.assertSays('map-news', 'Magpie flies for you now');
  p.assertSays('fleet', 'Magpie');
});

test('in the duel the captain goes by their own name, and not as the Dominion', async () => {
  const { game, press } = await atCaptain();
  press('option-2');
  assert.deepEqual([game.campaign.foes, game.flyers.names[1]], ['Magpie', 'Magpie']);
});
