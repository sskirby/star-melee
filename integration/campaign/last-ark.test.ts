// The wreck of the last ark, as the player meets it: which campaigns leave one, and what the screens say.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setOut } from '../support/campaign-game.ts';
import { type BareGame, openGame } from '../support/bare-game.ts';
import { Campaign, type CampaignState, type Place } from '../../src/campaign/campaign.ts';
import { begin } from '../../unit/src/campaign/last-ark.set-up.ts';

// ---------------------------------------------------------------- the wreck on the map

const wreckOf = (c: Campaign): Place => c.state.places.find((p) => p.kind === 'last-ark')!;

// ---------------------------------------------------------------- in the game

const CAMPAIGN = 'starMelee.campaign', AHEAD = 'Your last ark is out there somewhere, broken.';
/** A new campaign, after one that is kept like this. */
async function after(state: Partial<CampaignState>, tweaks?: object): Promise<BareGame> {
  const p = await openGame({ saved: { [CAMPAIGN]: JSON.stringify({ ...begin().state, ...state }) }, ...(tweaks && { tweaks: { 'config/campaign.json': tweaks } }) });
  p.game.setMode('campaign');
  setOut(p.game);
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

test('a lost campaign that doesn\'t fit the rules any more still leaves a wreck', async () => {
  const p = await after({ over: 'lost', escorts: ['a ship that is no more'] });
  assert.ok(hasWreck(p));
});

test('a campaign that was given up leaves no wreck', async () => {
  const p = await after({});
  p.game.showMenu();
  assert.ok(p.game.holdButton('newCampaign'));
  p.tick(120);
  setOut(p.game);
  assert.ok(!hasWreck(p));
});

test('the wreck is there for one campaign only', async () => {
  const p = await after({ over: 'lost' });
  p.game.campaign.run!.state.over = 'won';
  setOut(p.game);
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
