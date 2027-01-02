// A campaign from the menu: setting off, going on, what is kept for later, giving it up and losing it.
// In the real game (integration/support/campaign-game.ts). Its rules: unit/src/campaign/. Drawing, layout and clicks: e2e/campaign/campaign.*.spec.ts.
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame, type BareGame } from '../support/bare-game.ts';
import type { NetLink } from '../../src/online/net.ts';
import { forThese, NO_TALLY, withResult } from '../../src/match/tally.ts';
import {
  KEPT,
  arkAt,
  campaign,
  giveUp,
  lose,
  play,
  pressWhenReady,
  reopened,
  storageFull,
  storeCampaign,
} from '../support/campaign-game.ts';
import type { Campaign } from '../../src/campaign/campaign.ts';
import { PLAYER_1 } from '../../src/config/players.ts';
import { buildShip } from '../../src/campaign/fleet.ts';

/** A campaign that was set off on from the menu, and left for the menu again. */
async function backOnTheMenu(): Promise<BareGame> {
  const p = await openGame();
  p.game.setMode('campaign');
  p.press('Enter');
  p.press('Escape'); // (which leaves the ark's first mod for later)
  p.press('Escape');
  return p;
}

test('the menu offers a new campaign, with no players to pick anything', async () => {
  const p = await openGame();
  p.game.setMode('campaign');
  p.assertStarts('campaign-panel', 'A new campaign');
  assert.equal(p.text('btn-fight'), 'Set off (Enter)');
  assert.equal(p.all('data-player').length, 0);
});

test('Enter on the menu sets off on the map', async () => {
  const p = await openGame();
  p.game.setMode('campaign');
  p.press('Enter');
  assert.deepEqual([p.game.overlay, p.game.state], ['campaign', 'between']);
  p.assertSays('campaign', 'Turn 1');
});

test("a new campaign opens with the ark's first mod to pick, which Esc leaves for later", async () => {
  const p = await openGame();
  p.game.setMode('campaign');
  p.press('Enter');
  p.assertSays(
    'map-panel',
    "The ark's mods",
    '0 of 3 slots in use',
    'Pick one, for nothing',
    'None of these, for 10 metal',
    'Empty slot',
  );
  p.press('Escape');
  assert.deepEqual([p.game.overlay, p.game.campaign.list], ['campaign', null]);
  assert.ok(p.buttons('map-panel').includes('Pick a mod for the ark'));
});

test('Esc on the map goes to the menu', async () => {
  const p = await backOnTheMenu();
  assert.equal(p.game.overlay, 'menu');
});

test('the menu tells how the campaign under way stands', async () => {
  const p = await backOnTheMenu();
  p.assertStarts('campaign-panel', 'Your campaignTurn 1. 3 ships, 25 metal, 60 crew, 0 places held. Alarm 0 of 20.');
  assert.equal(p.text('btn-fight'), 'Continue (Enter)');
});

test('Continue goes on with the campaign that is under way', async () => {
  const p = await backOnTheMenu(),
    { seed } = p.game.campaign.kept!.state;
  p.press('Enter');
  assert.equal(p.game.campaign.run!.state.seed, seed);
});

test('a campaign goes on where it was after the page is closed', async () => {
  const { p, c } = await campaign();
  p.game.campaign.onMap((x) => buildShip(x, 'iron_swarm'));
  const again = await reopened();
  assert.deepEqual(again.game.campaign.kept!.state, c.state);
});

test("a kept campaign that can't be read is left for a new one", async () => {
  const p = await openGame({ saved: { [KEPT]: '{"seed":' } });
  assert.equal(p.game.campaign.kept, null);
});

/** The ark has no ship left, and the flagship is beside it, about to catch it: there is nothing else on the map. */
function leaveHelpless(c: Campaign): void {
  const { state } = c,
    { row, col } = state.ark;
  Object.assign(state, {
    alarm: c.rules.alarm.max,
    fleet: [],
    places: [],
    terrain: [],
    flagship: { row, col: col + 1 },
    hunt: { goal: { row, col } },
  });
}
/**
 * A turn has just ended with the flagship catching an ark that has no ship. A duel and a fight of this campaign came before.
 * `heard` are the sounds of results since, and `sceneResets` how often the scene was cleared at the end of that turn.
 */
async function arkLost() {
  const { p, c } = await campaign(),
    results = mock.method(p.game, 'playResult', () => {}).mock,
    heard = () => results.calls.map((call) => call.arguments[0]);
  p.game.tally = withResult(forThese(NO_TALLY, ['a', 'b']), 0); // a duel before the campaign
  arkAt(p, c, 'planet'); // a fight before it, which isn't what the result is about
  p.press('Space');
  lose(p, ...p.game.world!.ships.keys());
  pressWhenReady(p);
  leaveHelpless(p.game.campaign.run!);
  p.game.render();
  const reset = mock.method(p.game.renderer, 'reset', () => {}).mock,
    sceneResets = () => reset.callCount();
  p.press('Enter');
  return { p, heard, sceneResets };
}

test('an ark with no ship left that the flagship catches is lost without a fight', async () => {
  const { p } = await arkLost();
  p.assertStarts('over', 'The ark is lostThe flagship finished it.');
  assert.doesNotMatch(p.text('over'), /Your fleet|Watch replay/);
  assert.equal(p.game.world, null);
  p.tick(60);
});

test('the ships of the final fight are gone from behind the result of a lost ark', async () => {
  const { sceneResets } = await arkLost();
  assert.ok(sceneResets() > 0);
});

test('a lost ark is heard as a loss', async () => {
  const { heard } = await arkLost();
  assert.equal(heard().at(-1), 'over.loss');
});

test('a screen reader hears that the ark is lost, without the score of the duels before', async () => {
  const { p } = await arkLost();
  p.assertSays('announcer', 'The ark is lost');
  p.assertNeverSays('announcer', 'Score:');
});

/** Whether the element with this id is hidden away. */
const isHidden = (p: BareGame, id: string) => p.html(`id="${id}"`).includes('hidden=""');

test('a lost ark has no HUD', async () => {
  const { p } = await arkLost();
  assert.ok(isHidden(p, 'hud'));
});

/** A campaign is kept, and the rules were then tweaked so that its map doesn't fit them. `text` is what was kept and `own` the rules before. */
async function tweakedAway() {
  const { p } = await campaign(),
    { game } = p,
    text = localStorage.getItem(KEPT),
    own = game.config;
  game.showMenu();
  play(p, { ...own, campaign: { ...own.campaign, map: { ...own.campaign.map, width: 15 } } });
  return { p, game, text, own };
}

test("the menu says that a campaign doesn't fit the rules in use, and how to go on with it", async () => {
  const { p } = await tweakedAway();
  p.assertSays(
    'campaign-panel',
    "doesn't fit the ships and rules in use now. It stays kept: if your tweaks have changed since, put them back ",
    'If not, the game itself has changed.',
  );
});

test("a campaign that the rules in use don't allow stays kept, and Enter does not go on with it", async () => {
  const { p, game, text } = await tweakedAway();
  p.tick(60);
  const demo = game.world;
  p.press('Enter');
  assert.equal(game.world, demo, 'the fight behind the menu goes on');
  assert.deepEqual([game.overlay, localStorage.getItem(KEPT)], ['menu', text]);
});

test('a campaign can go on again once the rules allow it', async () => {
  const { p, game, own } = await tweakedAway();
  pressWhenReady(p);
  assert.equal(game.overlay, 'menu');
  play(p, own);
  p.assertSays('campaign-panel', 'Turn 1. 3 ships');
});

test('with storage that takes nothing the campaign lasts until the page closes', async (t) => {
  const { p, c } = await campaign(),
    { game } = p,
    own = game.config;
  storageFull(t);
  game.campaign.onMap((x) => x.endTurn());
  game.showMenu();
  play(p, { ...own, ships: [...own.ships] });
  assert.equal(game.campaign.kept!.state.turn, 2);
  assert.deepEqual(game.campaign.kept!.state, c.state);
});

test('Continue goes on from what another tab has done since', async () => {
  const { p, c } = await campaign();
  p.game.showMenu();
  storeCampaign({ ...c.state, turn: 9 });
  pressWhenReady(p);
  assert.equal(p.game.campaign.run!.state.turn, 9);
});

/** Online play, gone to from a campaign's map by way of the menu. */
async function online() {
  const { p } = await campaign(),
    { game } = p;
  game.showMenu();
  game.goingOnline.connect({ send() {}, close() {} } as unknown as NetLink, PLAYER_1, 'TEST');
  return { p, game };
}

test('online play leaves the campaign', async () => {
  const { game } = await online();
  assert.equal(game.mode, 'duel');
});

test("online play doesn't offer the campaign", async () => {
  const { game } = await online();
  assert.ok(!game.tabs.includes('campaign'));
  game.setMode('campaign');
  assert.equal(game.mode, 'duel');
});

test("a host's tweaks count in the campaign after online play", async () => {
  const { p, game } = await online(),
    ships = game.config.ships.filter((s) => s.id !== 'chrome_raider');
  game.setMode('campaign');
  play(p, { ...game.ownRuleset.rules, ships }); // as applyTweaks does
  game.goingOnline.leave();
  assert.equal(game.mode, 'campaign');
  p.assertSays('campaign-panel', "doesn't fit");
});

test('holding "Give it up" ends the campaign, and the menu offers the ways to set off on another', async () => {
  const { p, c } = await campaign(),
    { game } = p;
  game.campaign.onMap((x) => x.endTurn());
  giveUp(p);
  assert.equal(game.overlay, 'menu');
  p.assertStarts('campaign-panel', 'A new campaign');
  assert.equal((await reopened()).game.campaign.kept, null);
  pressWhenReady(p);
  assert.notEqual(p.game.campaign.run?.state.seed, c.state.seed);
});
