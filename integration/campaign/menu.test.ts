// A campaign from the menu: setting off, going on, what is kept for later, giving it up and losing it.
// In the real game (integration/support/campaign-game.ts). Its rules: unit/src/campaign/campaign.test.ts. Drawing, layout and clicks: e2e/campaign/campaign.spec.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame, type BareGame } from '../support/bare-game.ts';
import type { NetLink } from '../../src/online/net.ts';
import { forThese, NO_TALLY, withResult } from '../../src/match/tally.ts';
import { KEPT, arkAt, assertStarts, campaign, lose, play } from '../support/campaign-game.ts';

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
  assertStarts(p, 'campaign-panel', 'A new campaign');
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
  assertStarts(p, 'campaign-panel', 'Your campaignTurn 1. 3 ships, 25 metal, 60 crew, 0 places held. Alarm 0 of 20.');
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
  p.game.campaign.onMap((x) => x.build('iron_swarm'));
  const again = await openGame({ saved: { [KEPT]: localStorage.getItem(KEPT)! } });
  assert.deepEqual(again.game.campaign.kept!.state, c.state);
});

test("a kept campaign that can't be read is left for a new one", async () => {
  const p = await openGame({ saved: { [KEPT]: '{"seed":' } });
  assert.equal(p.game.campaign.kept, null);
});

/** A turn has just ended with the flagship catching an ark that has no ship. A duel and a battle of this campaign came before. */
async function arkLost() {
  const { p, c } = await campaign(),
    cues: string[] = [],
    cleared = { ships: false };
  p.game.playResult = (cue) => cues.push(cue);
  p.game.tally = withResult(forThese(NO_TALLY, ['a', 'b']), 0); // a duel before the campaign
  arkAt(p, c, 'planet'); // a battle before it, which isn't what the result is about
  p.press('Space');
  lose(p, ...p.game.world!.ships.keys());
  p.tick(60);
  p.press('Enter');
  const { state } = p.game.campaign.run!,
    { row, col } = state.ark;
  Object.assign(state, {
    alarm: c.rules.alarm.max,
    fleet: [],
    places: [],
    terrain: [],
    flagship: { row, col: col + 1 },
    hunt: { goal: { row, col } },
  });
  p.game.render();
  p.game.renderer.reset = () => {
    cleared.ships = true;
  };
  p.press('Enter');
  return { p, cues, cleared };
}

test('an ark with no ship left that the flagship catches is lost without a battle', async () => {
  const { p } = await arkLost();
  assertStarts(p, 'over', 'The ark is lostThe flagship finished it.');
  assert.doesNotMatch(p.text('over'), /Your fleet|Watch replay/);
  assert.equal(p.game.world, null);
  p.tick(60);
});

test('the ships of the last battle are gone from behind the result of a lost ark', async () => {
  const { cleared } = await arkLost();
  assert.ok(cleared.ships);
});

test('a lost ark is heard as a loss', async () => {
  const { cues } = await arkLost();
  assert.equal(cues.at(-1), 'over.loss');
});

test('a screen reader hears that the ark is lost, without the score of the duels before', async () => {
  const { p } = await arkLost();
  p.assertSays('announcer', 'The ark is lost');
  p.assertNeverSays('announcer', 'Score:');
});

test('a lost ark has no HUD', async () => {
  const { p } = await arkLost();
  assert.ok(p.html('id="hud"').includes('hidden=""'));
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
  p.tick(60);
  p.press('Enter');
  assert.equal(game.overlay, 'menu');
  play(p, own);
  p.assertSays('campaign-panel', 'Turn 1. 3 ships');
});

test('with storage that takes nothing the campaign lasts until the page closes', async (t) => {
  const { p, c } = await campaign(),
    { game } = p,
    own = game.config;
  t.mock.method(localStorage, 'setItem', () => {
    throw new Error('full');
  });
  game.campaign.onMap((x) => x.endTurn());
  game.showMenu();
  play(p, { ...own, ships: [...own.ships] });
  assert.equal(game.campaign.kept!.state.turn, 2);
  assert.deepEqual(game.campaign.kept!.state, c.state);
});

test('Continue goes on from what another tab has done since', async () => {
  const { p, c } = await campaign();
  p.game.showMenu();
  localStorage.setItem(KEPT, JSON.stringify({ ...c.state, turn: 9 }));
  p.tick(60);
  p.press('Enter');
  assert.equal(p.game.campaign.run!.state.turn, 9);
});

/** Online play, gone to from a campaign's map by way of the menu. */
async function online() {
  const { p } = await campaign(),
    { game } = p;
  game.showMenu();
  game.connectOnline({ send() {}, close() {} } as unknown as NetLink, 0, 'TEST');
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
  game.ownConfig = { ...game.ownConfig, ships }; // as applyTweaks does
  game.useGameConfig(game.ownConfig);
  game.leaveOnline();
  assert.equal(game.mode, 'campaign');
  p.assertSays('campaign-panel', "doesn't fit");
});

test('holding "Give it up" ends the campaign, and the menu offers the ways to set off on another', async () => {
  const { p, c } = await campaign(),
    { game } = p;
  game.campaign.onMap((x) => x.endTurn());
  game.showMenu();
  assert.ok(game.holdButton('newCampaign'));
  p.tick(120);
  assert.equal(game.overlay, 'menu');
  assert.match(p.text('campaign-panel'), /^A new campaign/);
  assert.equal((await openGame({ saved: { [KEPT]: localStorage.getItem(KEPT)! } })).game.campaign.kept, null);
  p.tick(60);
  p.press('Enter');
  assert.notEqual(p.game.campaign.run?.state.seed, c.state.seed);
});
