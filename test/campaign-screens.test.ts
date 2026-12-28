// A campaign in the real game (test/bare-game.ts): the menu, the map with its keys and words, battles, their results and
// what is kept for later. (Its rules: test/campaign.test.ts. Drawing, layout and clicks: e2e/campaign.spec.ts.)
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { openGame, type BareGame } from './bare-game.ts';
import { frameTime, headingTo, hexAt, mapSize, placeOf } from '../src/campaign-map.ts';
import { NO_RECORD, StartsStore } from '../src/campaign-starts.ts';
import { battleResult, factOf, guardsOf, optionText, outcomeText, placesWithFact } from '../src/campaign-words.ts';
import { asPicture } from '../src/portraits.ts';
import { hexDistance, hexesOf, sameHex } from '../src/hex.ts';
import type { CampaignOption, Config } from '../src/types.ts';
import { takeOn, couldBe, lookAt, nothing, oddityOf, stepOf, walkAway } from '../src/quests.ts';
import type { NetLink } from '../src/net.ts';
import type { Campaign, Outcome, Place } from '../src/campaign.ts';
import { caughtBy } from '../src/campaign-battle.ts';
import { turnsOf } from '../src/dominion.ts';
import { forThese, NO_TALLY, withResult } from '../src/tally.ts';
import { NOBODY } from '../src/sim/common.ts';
import { wellEquipped } from './helpers.ts';
import { toDegrees, radians } from '../src/angles.ts';

const { keptCampaignNews } = await import('../src/campaign-ui.tsx'); // (which only bare-game.ts makes Node able to read)

const KEPT = 'kirbyMelee.campaign';

/** New campaigns as they are kept, once each has been dealt out: by how many rare places its map has room for. */
const dealt = new Map<number | undefined, string>();
/**
 * A campaign on the map, always the same one. Dealing out its map takes longer than all the rest of a test, so
 * that is done once, and each game after the first goes on with what the first kept. `rare`: so many rare places.
 * (The player has unlocked every start before, so no news speaks of them: test/campaign-starts.test.ts is about those.)
 */
async function campaign(options?: Parameters<typeof openGame>[0], rare?: number): Promise<{ p: BareGame; c: Campaign }> {
  const kept = dealt.get(rare);
  const p = await openGame({ ...options, saved: kept ? { [KEPT]: kept } : {} });
  p.game.campaign.record = { ...NO_RECORD, unlocked: p.game.config.campaign.starts.map((s) => s.id) };
  new StartsStore().save(p.game.campaign.record);
  if (rare !== undefined) p.game.config.campaign.map.rare = rare; // (as a tweak would, but reading a tweaked config takes too long to do for every test)
  p.game.setMode('campaign');
  if (kept) p.game.startMatch();
  else p.game.campaign.startNew(7);
  dealt.set(rare, kept ?? localStorage.getItem(KEPT)!);
  return { p, c: wellEquipped(p.game.campaign.run!) };
}
/** Put the ark at the first place of a kind. */
function arkAt(p: BareGame, c: Campaign, look: string): Place {
  const place = c.state.places.find((x) => c.kindOf(x).look === look)!;
  Object.assign(c.state, { ark: { row: place.row, col: place.col }, moved: 0, acted: false });
  c.state.seen.push(...hexesOf(c.rules.map).keys());
  p.game.campaign.mapCursor = null;
  p.game.render();
  return place;
}
/** The ark has used up its moves for the turn. */
function haveMoved(p: BareGame, c: Campaign): void {
  c.state.moved = c.ark.moves;
  p.game.render();
}
/** Hold Enter for as long as it takes to end a turn that the ark could still use. */
function holdEnter(p: BareGame): void {
  p.down('Enter');
  p.tick(70);
  p.up('Enter');
}
/** Go on with other rules and ships, as after a tweak on the menu. */
function play(p: BareGame, { game, ships, teams, gauntlet, campaign: rules, missions }: Config): void {
  p.game.ownConfig = { game, ships, teams, gauntlet, campaign: rules, missions };
  p.game.useGameConfig(p.game.ownConfig);
}
/** Destroy these ships of the battle, and play on to its result. */
function lose(p: BareGame, ...ships: number[]): void {
  const world = p.game.world!;
  world.ships.forEach((s, i) => { if (!ships.includes(i)) s.invuln = 99; }); // (from whatever is flying about)
  p.destroy(...ships);
}
/** Fail unless the element with this id begins with these words. */
function assertStarts(p: BareGame, id: string, start: string): void {
  const text = p.text(id);
  assert.ok(text.startsWith(start), `${id} doesn't begin with "${start}": ${text}`);
}

/** A campaign that was set off on from the menu, and left for the menu again. */
async function backOnTheMenu(): Promise<BareGame> {
  const p = await openGame();
  p.game.setMode('campaign');
  p.press('Enter');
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
  const p = await backOnTheMenu(), { seed } = p.game.campaign.kept!.state;
  p.press('Enter');
  assert.equal(p.game.campaign.run!.state.seed, seed);
});

test('a campaign goes on where it was after the page is closed', async () => {
  const { p, c } = await campaign();
  p.game.campaign.onMap((x) => x.build('iron_swarm'));
  const again = await openGame({ saved: { [KEPT]: localStorage.getItem(KEPT)! } });
  assert.deepEqual(again.game.campaign.kept!.state, c.state);
});

test('a kept campaign that can\'t be read is left for a new one', async () => {
  const p = await openGame({ saved: { [KEPT]: '{"seed":' } });
  assert.equal(p.game.campaign.kept, null);
});

/** Send the ark at the flagship, and return the world of that battle. */
function fightTheFlagship(p: BareGame, c: Campaign, crewFlies = false) {
  c.state.ark = { ...c.state.flagship };
  p.game.campaign.onMap((x) => x.attackFlagship(), crewFlies);
  return p.game.world!;
}
for (const what of ['platforms', 'mines'] as const) {
  test(`a battle round a planet has no ${what} but the campaign's own`, async () => {
    const { p, c } = await campaign(), { defensePlatforms, minefield } = p.game.config.game.centralBody;
    defensePlatforms!.perPlanet = minefield!.share = 1;
    const w = fightTheFlagship(p, c);
    assert.equal(w.theme.centralBody.kind, 'planet');
    assert.deepEqual(w[what].filter((x) => x.side === NOBODY), []);
  });
}

/** A battle that has just begun with its countdown, and a key held down from before it. */
async function countingDown() {
  const { p, c } = await campaign({ countdown: true }), world = fightTheFlagship(p, c);
  p.down('KeyW'); // (held from before it starts, it counts from the first moment)
  return { p, c, world };
}
/** Four seconds into a battle, which was then left for the menu and gone back to from the map. A second and a half of its new countdown has gone by. */
async function resumedBattle() {
  const { p } = await countingDown();
  p.tick(4 * 60);
  p.up('KeyW');
  p.game.quitMatch();
  p.game.startMatch(); // back to the map, where that battle is still on
  p.game.campaign.startBattle();
  p.tick(90);
  return { p, world: p.game.world! };
}
/** A resumed battle that was paused in its countdown, gone on with, and left for the menu while it still counted. */
async function quitInTheCountdown() {
  const { p } = await resumedBattle();
  p.press('Escape');
  p.tick(300);
  p.press('Escape');
  p.game.quitMatch();
  return { p };
}
/** What the countdown says, or '' when there is none. */
const counted = (p: BareGame) => (p.shows('countdown') ? p.text('countdown') : '');

test('a battle that the player flies counts down from 3, with everything standing still until it says Go!', async () => {
  const { p, world } = await countingDown(), seen: string[] = [];
  for (let i = 0; i < 4 * 60; i++) {
    const text = counted(p);
    if (text !== seen.at(-1)) seen.push(text);
    assert.equal(world.time > 0, !['3', '2', '1'].includes(text), `at "${text}"`);
    p.tick();
  }
  assert.deepEqual(seen, ['3', '2', '1', 'Go!', '']);
  assert.ok(Math.abs(world.time - 1) < 0.05, 'three seconds of the four went by first');
});

test('leaving a battle after its countdown leaves none on the screen', async () => {
  const { p } = await countingDown();
  p.tick(4 * 60);
  p.game.quitMatch();
  assert.ok(!p.shows('countdown'));
});

test('a countdown is not shown over the pause menu', async () => {
  const { p } = await resumedBattle();
  p.press('Escape');
  assert.equal(p.game.state, 'paused');
  assert.ok(!p.shows('countdown'));
});

test('the countdown begins again after a pause, as the fingers have left the keys', async () => {
  const { p, world } = await resumedBattle();
  p.press('Escape');
  p.tick(300);
  p.press('Escape');
  assert.equal(p.text('countdown'), '3');
  assert.equal(world.time, 0);
});

test('the menu\'s demo does not wait for the countdown of a battle that was left', async () => {
  const { p } = await quitInTheCountdown(), demo = p.game.world!, before = demo.time;
  p.tick(30);
  assert.ok(demo.time > before);
});

test('a battle that the crew flies has no countdown', async () => {
  const { p } = await quitInTheCountdown();
  p.game.startMatch();
  p.game.campaign.startBattle(true);
  assert.ok(!p.shows('countdown'));
  p.tick(2);
  assert.ok(p.game.world!.time > 0);
});

/** The first moment of a battle with the flagship, whose countdown the config gives this many seconds. It can be run frame by frame as a browser does. */
async function countdownOf(t: TestContext, countdown: number): Promise<BareGame> {
  Object.assign(globalThis, { requestAnimationFrame: () => 0 });
  t.after(() => { Reflect.deleteProperty(globalThis, 'requestAnimationFrame'); });
  const p = await openGame({ tweaks: { 'config/campaign.json': { countdown } }, countdown: true });
  p.game.setMode('campaign');
  p.game.campaign.startNew(7);
  fightTheFlagship(p, p.game.campaign.run!);
  return p;
}

test('the countdown lasts as long as the config says, and is no part of the play that is reported', async (t) => {
  const p = await countdownOf(t, 2);
  assert.equal(p.text('countdown'), '2');
  const frames = (n: number) => { for (let i = 0; i < n; i++) { p.game.frame(p.game.last + 1000 / 60); p.tick(); } };
  frames(60);
  assert.equal(p.game.matchStats!.frames, 0);
  frames(90);
  assert.ok(p.game.matchStats!.frames >= 29 && p.game.matchStats!.frames <= 31);
});

test('with a countdown of 0 seconds the battle begins at once', async (t) => {
  const p = await countdownOf(t, 0);
  assert.ok(!p.shows('countdown'));
  p.tick(2);
  assert.ok(p.game.world!.time > 0);
});

test('the keys and the arrows move over the map', async () => {
  const { p, c } = await campaign(), { row, col } = c.state.ark;
  p.press('KeyD');
  assert.deepEqual(p.game.campaign.cursor, { row, col: col + 1 });
  assert.equal(p.buttons('map-panel')[0], 'Move here (Space)');
  p.press('KeyS');
  p.press('KeyW');
  p.press('ArrowLeft');
  assert.deepEqual(p.game.campaign.cursor, { row, col }, 'as do the arrows');
});

test('Space takes the ark to the hex under the cursor', async () => {
  const { p, c } = await campaign(), { row, col } = c.state.ark;
  p.press('ArrowRight');
  p.press('Space');
  assert.deepEqual(c.state.ark, { row, col: col + 1 });
  assert.equal(p.game.campaign.mapCursor, null, 'on to where the ark is');
});

test('the cursor stops at the edge of the map', async () => {
  const { p } = await campaign();
  for (let i = 0; i < 30; i++) p.press('KeyA');
  assert.equal(p.game.campaign.cursor.col, 0);
});

test('while the ark can still move, the turn asks for Enter to be held', async () => {
  const { p, c } = await campaign();
  assert.equal(p.text('map-end'), 'End turn (hold Enter)');
  p.press('Enter');
  assert.equal(c.state.turn, 1);
});

test('an ark that is kept where it is has no moves to hold Enter for', async () => {
  const { p, c } = await campaign();
  c.state.stuck = true;
  p.game.render();
  assert.equal(p.text('map-end'), 'End turn (Enter)');
});

test('a second press of Enter ends no other turn, as the ark can move again', async () => {
  const { p, c } = await campaign();
  haveMoved(p, c);
  p.press('Enter');
  p.press('Enter');
  assert.equal(c.state.turn, 2);
});

test('Enter ends the turn once the ark has moved and there is nothing to do', async () => {
  const { p, c } = await campaign();
  haveMoved(p, c);
  assert.equal(p.buttons('map-panel')[0], 'End turn (Enter)');
  p.press('Enter');
  assert.equal(c.state.turn, 2);
  p.assertSays('campaign', 'Turn 2');
});

test('Space does not end a turn in which there is nothing to do', async () => {
  const { p, c } = await campaign();
  haveMoved(p, c);
  p.press('Space');
  assert.equal(c.state.turn, 1);
});

test('holding Enter ends the turn also when the ark could move to the cursor, and leaves it where it is', async () => {
  const { p, c } = await campaign(), ark = { ...c.state.ark };
  p.press('KeyD');
  assert.deepEqual(p.buttons('map-panel').slice(0, 2), ['Move here (Space)', 'End turn (hold Enter)']);
  holdEnter(p);
  assert.deepEqual([c.state.turn, c.state.ark], [2, ark]);
});

test('however often Space is pressed it moves the ark, and ends no turn', async () => {
  const { p, c } = await campaign(), { col } = c.state.ark;
  p.press('KeyD');
  holdEnter(p);
  c.state.places = [];
  p.press('KeyD');
  p.press('Space');
  p.press('Space');
  p.press('Space');
  assert.deepEqual([c.state.turn, c.state.ark.col], [2, col + 2]);
});

/** At a planet with guards, which the ark could still fight, and nobody to come by. */
async function atAPlanet() {
  const { p, c } = await campaign(), planet = arkAt(p, c, 'planet');
  c.state.places = [planet]; // (nobody comes by)
  haveMoved(p, c); // (so that only its work is left)
  return { p, c };
}
/** Hold Enter for half a second, and look at another window. */
function holdAndLookAway(p: BareGame): void {
  p.down('Enter');
  p.tick(30);
  p.blur();
  p.tick(60);
}
/** Hold Enter for half a second, and have the ships to build listed. */
function holdAndListShips(p: BareGame): void {
  p.down('NumpadEnter');
  p.tick(30);
  p.game.campaign.showList('ships');
  p.tick(60);
  p.up('NumpadEnter');
  p.game.campaign.showList(null);
}

test('where the ark could still do something, the turn asks for Enter to be held', async () => {
  const { p } = await atAPlanet();
  assert.equal(p.text('map-end'), 'End turn (hold Enter)');
});

test('a tap on Enter shows the start of the bar, and ends no turn', async () => {
  const { p, c } = await atAPlanet();
  p.press('Enter');
  assert.ok(p.html('id="map-end"').includes('linear-gradient'), 'the bar has started');
  p.tick(90);
  assert.deepEqual([c.state.turn, p.game.hold], [1, null]);
});

test('the turn asks for a hold wherever the cursor is', async () => {
  const { p } = await atAPlanet();
  p.press('Enter');
  p.tick(90);
  p.press('KeyA');
  assert.equal(p.text('map-end'), 'End turn (hold Enter)');
});

test('holding Enter ends one turn, however long it is held', async () => {
  const { p, c } = await atAPlanet();
  p.down('Enter');
  p.tick(50);
  p.down('Enter'); // (the system repeats it)
  assert.equal(c.state.turn, 1);
  p.tick(15);
  assert.equal(c.state.turn, 2);
  p.tick(120);
  assert.equal(c.state.turn, 2);
});

test('a hold ends no turn once the player looks at another window', async () => {
  const { p, c } = await atAPlanet();
  holdAndLookAway(p);
  assert.equal(c.state.turn, 1);
});

test('a hold ends no turn once the ships to build are listed', async () => {
  const { p, c } = await atAPlanet();
  holdAndListShips(p);
  assert.equal(c.state.turn, 1);
});

test('holding the End turn button ends the turn too, also after holds that were broken off', async () => {
  const { p, c } = await atAPlanet();
  holdAndLookAway(p);
  p.up('Enter');
  holdAndListShips(p);
  assert.ok(p.game.holdButton('endTurn'));
  p.tick(70);
  assert.equal(c.state.turn, 2);
});

test('once the work of the turn is done, a tap on Enter ends it', async () => {
  const { p, c } = await atAPlanet();
  c.state.acted = true;
  p.game.render();
  assert.equal(p.text('map-end'), 'End turn (Enter)');
  p.press('Enter');
  assert.equal(c.state.turn, 2);
});

test('a new turn has work again, and asks for a hold', async () => {
  const { p, c } = await atAPlanet();
  c.state.acted = true;
  p.game.render();
  p.press('Enter');
  haveMoved(p, c); // (so that only its work counts)
  assert.equal(p.game.holdButton('endTurn'), true);
});

/** At a planet with work left, and a mine beside it with work of its own. `hold` presses a key, does `then` half way, and returns how many turns went by. */
async function byAPlanetAndAMine() {
  const { p, c } = await campaign(), planet = arkAt(p, c, 'planet');
  const mine = { ...c.state.places.find((x) => x.kind === 'mine')!, row: planet.row, col: planet.col + (planet.col ? -1 : 1) };
  c.state.places = [planet, mine];
  const hold = (key: string, then: () => void = () => {}) => { const { turn } = c.state; p.down(key); p.tick(30); then(); p.tick(60); p.up(key); p.tick(30); return c.state.turn - turn; };
  return { p, c, mine, hold };
}

test('Enter let go half way ends no turn', async () => {
  const { p, hold } = await byAPlanetAndAMine();
  assert.equal(hold('Enter', () => p.up('Enter')), 0);
});

test('holding the numpad\'s Enter ends the turn too, also after one that was let go', async () => {
  const { p, hold } = await byAPlanetAndAMine();
  hold('Enter', () => p.up('Enter'));
  assert.equal(hold('NumpadEnter'), 1);
});

for (const [what, open] of [
  ['the settings are opened', ({ game }: BareGame) => game.openSidePage('settings')],
  ['a probe is aimed', ({ game }: BareGame) => game.campaign.aimProbe(true)],
  ['the improvements are shown', ({ game }: BareGame) => game.campaign.showImprovements('')],
] as const) {
  test(`a hold ends no turn once ${what}`, async () => {
    const { p, hold } = await byAPlanetAndAMine();
    assert.equal(hold('Enter', () => open(p)), 0);
  });
}

test('an Enter whose release the game never saw is not held by a tap on the other Enter', async () => {
  const { p, c } = await byAPlanetAndAMine();
  p.down('Enter');
  p.tick(20);
  p.blur();
  p.held.clear(); // let go where the game doesn't see it
  p.press('NumpadEnter');
  p.tick(90);
  assert.equal(c.state.turn, 1);
});

test('Enter let go under Cmd, as on a Mac, ends no turn', async () => {
  const { p, c } = await byAPlanetAndAMine();
  p.down('Enter');
  p.tick(10);
  p.down('MetaLeft');
  p.held.delete('Enter'); // (as on a Mac)
  p.tick(90);
  p.up('MetaLeft');
  assert.equal(c.state.turn, 1);
});

test('a hold ends no turn once the ark has gone on to a place with work of its own', async () => {
  const { p, c, mine } = await byAPlanetAndAMine();
  p.game.campaign.pointAt(mine);
  p.down('Enter');
  p.tick(40);
  p.press('Space');
  p.tick(60);
  assert.deepEqual([c.state.ark.col, c.state.turn], [mine.col, 1]);
  p.up('Enter');
});

/** A battle at a planet that was begun and left, so that it waits. */
async function battleLeftWaiting() {
  const { p, c } = await campaign(), planet = arkAt(p, c, 'planet');
  p.press('Space');
  p.press('Escape');
  p.game.quitMatch();
  return { p, c, planet };
}

test('End turn can be held soon after coming to the map', async () => {
  const { p, c } = await campaign();
  arkAt(p, c, 'planet');
  p.game.dialogGrace = 0.5;
  p.tick(40);
  assert.ok(p.game.holdButton('endTurn'));
});

test('while a battle waits there is no turn to end, held or not', async () => {
  const { p, c } = await battleLeftWaiting();
  p.press('Enter');
  p.tick(60);
  assert.ok(p.game.choosing && c.state.battle);
  assert.equal(p.all('id="map-end"').length, 0);
  assert.equal(p.game.holdButton('endTurn'), false);
});

test('a way through a black hole is a move that is left to make', async () => {
  const { p, c } = await campaign(), hole = c.terrain.find((t) => c.terrainOf(t).leads)!;
  c.state.ark = { ...hole.hexes[0] };
  c.state.places = [];
  c.state.terrain!.push({ kind: 'star', hexes: hexesOf(c.rules.map).filter((h) => hexDistance(h, hole.hexes[0]) === 1) }); // (it can go nowhere else)
  c.state.seen = [...hexesOf(c.rules.map).keys()];
  p.game.campaign.mapCursor = null;
  p.game.render();
  assertStarts(p, 'map-through', 'Go back through');
  assert.equal(p.text('map-end'), 'End turn (hold Enter)');
});

/** A campaign with these controls changed. */
const withControls = (controls: object) => campaign({ tweaks: { 'config/controls.json': controls } });
/** The two players' own keys. */
const ownKeys = async () => (await openGame()).game.config.controls.players;
/** Player 1 thrusts with Space, and the cursor has been moved and gone to with it. */
async function flyingWithSpace() {
  const [one, two] = await ownKeys(), { p, c } = await withControls({ players: [{ ...one, thrust: 'Space' }, two] }), { row, col } = c.state.ark;
  p.press('KeyD');
  p.press('Space');
  return { p, c, row, col };
}

test('where a player flies with Space, it still takes the ark to the cursor', async () => {
  const { p, c, row, col } = await flyingWithSpace();
  assert.deepEqual([p.game.campaign.cursor, c.state.ark], [{ row, col: col + 1 }, { row, col: col + 1 }], 'the ark has moved, not the cursor');
});

test('where a player flies with Space, the arrow moves the cursor instead', async () => {
  const { p, row } = await flyingWithSpace();
  p.assertSays('map-panel', 'A D ↑ S move over the map');
  p.press('ArrowUp');
  assert.equal(p.game.campaign.cursor.row, row - 1);
});

test('where the arrow has other work too, player 2\'s key moves over the map', async () => {
  const [one, two] = await ownKeys(), { p } = await withControls({ players: [{ ...one, thrust: 'Space', secondary: 'ArrowUp' }, two] });
  p.assertSays('map-panel', 'A D I S move over the map');
});

test('where Space pauses, it still takes the ark to the cursor, and Esc leaves the map', async () => {
  const { p, c } = await withControls({ pause: 'Space' }), { row, col } = c.state.ark;
  p.press('KeyD');
  p.press('Space');
  assert.deepEqual([p.game.state, c.state.ark], ['between', { row, col: col + 1 }]);
  p.press('Escape');
  assert.equal(p.game.state, 'menu');
});

test('a Space held since the map fires nothing in the battle', async () => {
  const [one, two] = await ownKeys(), { p, c } = await withControls({ players: [{ ...one, primary: 'Space' }, two] });
  arkAt(p, c, 'planet');
  p.down('Space');
  p.tick(5);
  assert.equal(p.game.state, 'playing');
  assert.equal(p.game.keys.player(0).primary, false);
});

test('Enter never begins a battle that waits', async () => {
  const { p, c } = await battleLeftWaiting();
  p.press('Enter');
  assert.equal(p.game.state, 'between');
  p.tick(60);
  p.press('Enter');
  assert.deepEqual([p.game.state, c.state.turn], ['between', 1]);
});

/** The panel asks which way the probe goes. */
async function aiming() {
  const { p, c } = await campaign();
  p.game.campaign.aimProbe(true);
  return { p, c };
}
/** A probe has been sent, to the way that S picks. */
async function probeSent() {
  const { p, c } = await aiming();
  p.press('KeyS');
  p.press('Space');
  return { p, c };
}

test('the map offers to send a probe', async () => {
  const { p } = await campaign();
  assert.ok(p.buttons('map-panel').includes('Send a probe (2 left)'));
});

test('to send a probe, the panel says how it flies and asks which way', async () => {
  const { p } = await aiming();
  assertStarts(p, 'map-panel', 'Send a probeIt flies straight');
  p.assertSays('map-panel', '2 of 2 left. A new one takes 4 turns.');
  assert.deepEqual(p.buttons('map-panel'), ['Send it this way (Space)', 'Keep it']);
});

test('a screen reader hears how a probe flies, and which way it goes', async () => {
  const { p } = await aiming(), heard = p.text('announcer');
  assertStarts(p, 'announcer', 'Send a probe. It flies straight');
  assert.ok(heard.endsWith(' It goes to the right.'), heard);
});

test('Enter sends no probe, and Esc keeps it', async () => {
  const { p, c } = await aiming(), { turn } = c.state;
  p.press('Enter');
  p.press('Escape');
  assert.deepEqual([p.game.campaign.probing, p.game.state, c.state.turn, c.probes.left], [false, 'between', turn, 2]);
});

test('Space sends the probe, and the ark stays where it is', async () => {
  const { p, c } = await campaign(), ark = { ...c.state.ark };
  p.game.campaign.aimProbe(true);
  p.press('KeyS');
  p.press('Space');
  assert.deepEqual([p.game.campaign.probing, c.probes.left, c.state.ark], [false, 1, ark]);
});

test('the news tells what became of a probe, to a screen reader too', async () => {
  const { p } = await probeSent();
  assertStarts(p, 'map-news', 'The probe ');
  p.assertSays('announcer', 'The probe ');
});

test('leaving the map ends the aiming of a probe', async () => {
  const { p } = await probeSent();
  p.game.campaign.aimProbe(true);
  p.game.showMenu();
  p.press('Enter');
  assert.deepEqual([p.game.state, p.game.campaign.probing], ['between', false]);
});

test('with no probe left, the map offers to send none', async () => {
  const { p } = await campaign();
  p.game.campaign.run!.state.probes = { left: 0, next: 9 };
  p.game.render();
  assert.ok(!p.buttons('map-panel').some((b) => b.startsWith('Send a probe')));
});

test('a battle beside a star is flown around one, and so is its replay', async () => {
  const { p, c } = await campaign(), planet = arkAt(p, c, 'planet');
  c.state.terrain = [{ kind: 'star', hexes: [{ row: planet.row, col: planet.col - 1 }] }];
  p.press('Space');
  assert.equal(p.game.world!.theme.centralBody.kind, 'star');
  assert.equal(p.game.setup!.options.theme, p.game.world!.theme);
});

/** The ships to build are listed. */
async function buildList() {
  const { p, c } = await campaign();
  p.game.campaign.showList('ships');
  return { p, c };
}
/** Draw the map again with this much metal and crew. */
function holding(p: BareGame, c: Campaign, metal: number, crew: number): void {
  Object.assign(c.state, { metal, crew });
  p.game.render();
}
/** As many ships as there are docks have been built, or tried for. */
async function docksFull() {
  const { p, c } = await buildList();
  c.state.metal = c.state.crew = 500;
  for (let i = 0; i < 5; i++) p.game.campaign.onMap((x) => x.build('iron_swarm'));
  return { p, c };
}

test('the list of ships to build tells the free docks and what each ship takes', async () => {
  const { p } = await buildList();
  p.assertSays('map-panel', '3 of 6 docks are free.', 'Iron Swarm 14 14 metal, 8 crew');
});

test('a ship that is built joins the fleet', async () => {
  const { p, c } = await buildList();
  p.game.campaign.onMap((x) => x.build('iron_swarm'));
  assert.equal(c.state.fleet.length, 4);
});

test('without metal no ship on the list can be built', async () => {
  const { p, c } = await buildList();
  c.state.metal = 0;
  p.game.render();
  assert.equal([...p.html('id="map-panel"').matchAll(/aria-disabled="true"/g)].length, c.state.blueprints.length);
});

test('where the ark is short of crew, the list tells how many there are', async () => {
  const { p, c } = await buildList();
  holding(p, c, 500, 5);
  p.assertSays('map-panel', 'Iron Swarm 14 14 metal, 5 of 8 crew');
});

test('with no crew at all, the list tells what each ship takes in full, and it can still be built', async () => {
  const { p, c } = await buildList();
  holding(p, c, 500, 0);
  p.assertSays('map-panel', 'Iron Swarm 14 14 metal, 8 crew');
  assert.ok(p.html('id="map-panel"').includes('aria-label="Build the Iron Swarm (hold)"'), 'a button for it');
});

test('once the docks are full, the list of ships to build says so', async () => {
  const { p } = await docksFull();
  p.assertSays('map-panel', 'All docks are taken');
});

test('the fleet shows all its docks taken', async () => {
  const { p, c } = await docksFull();
  p.game.campaign.pointAt(c.state.ark);
  p.assertSays('fleet', '6 of 6 docks', 'Iron Swarm8 / 8 You', 'Reserve');
});

/** The ships to build are listed, with metal and crew for many. `press` holds a ship's button for some frames, `built` counts the new ships and `heard` the sounds of them. */
async function readyToBuild() {
  const { p, c } = await campaign(), { game } = p, built = () => c.state.fleet.length - 3, heard = { sounds: 0 };
  Object.assign(c.state, { metal: 500, crew: 500 });
  game.dialogGrace = 0.2; // (left over from another screen)
  p.tick(20);
  game.campaign.showList('ships');
  game.sound.built = () => { heard.sounds++; };
  const press = (ship: string, frames: number) => { assert.ok(game.holdButton(`build ${ship}`)); p.tick(frames); game.releaseButton(`build ${ship}`); p.tick(30); };
  return { p, c, game, built, heard, press };
}
/** Clicked, and held too briefly, so that nothing is built yet. */
async function afterClicks() {
  const s = await readyToBuild();
  for (let i = 0; i < 3; i++) s.press('iron_swarm', 6);
  s.press('iron_swarm', 50);
  return s;
}
/** Three Iron Swarms built: by a long hold, by another, and by a second finger that took over from a hold of the Chrome Raider. */
async function threeBuilt() {
  const s = await afterClicks(), { p, game, press } = s;
  press('iron_swarm', 200);
  press('iron_swarm', 62);
  game.holdButton('build chrome_raider');
  game.holdButton('build iron_swarm'); // with a second finger
  game.releaseButton('build chrome_raider');
  p.tick(62);
  return s;
}

test('clicks and holds that are let go early build nothing', async () => {
  const { built } = await afterClicks();
  assert.equal(built(), 0);
});

test('only the button that is held fills up', async () => {
  const { p, game } = await readyToBuild();
  game.holdButton('build iron_swarm');
  p.tick(30);
  assert.equal([...p.html('id="map-panel"').matchAll(/linear-gradient/g)].length, 1);
});

test('each new hold builds one ship, however long it is held', async () => {
  const { built, press } = await afterClicks();
  press('iron_swarm', 200);
  assert.equal(built(), 1);
  press('iron_swarm', 62);
  assert.equal(built(), 2);
});

test('a second finger takes the hold over to its own button, and what it builds is kept', async () => {
  const { built } = await threeBuilt();
  assert.equal(built(), 3);
  assert.equal(JSON.parse(localStorage.getItem(KEPT)!).fleet.at(-1).id, 'iron_swarm');
});

test('each ship that is built by a hold is heard once', async () => {
  const { heard } = await threeBuilt();
  assert.equal(heard.sounds, 3);
});

test('closing the list stops a hold', async () => {
  const { p, game, built } = await readyToBuild();
  game.holdButton('build iron_swarm');
  p.tick(30);
  p.press('Escape');
  p.tick(60);
  assert.deepEqual([game.campaign.list, built()], [null, 0]);
});

test('the ships that are built are seen in the docks', async () => {
  const { p, game } = await readyToBuild();
  for (let i = 0; i < 3; i++) game.campaign.onMap((x) => x.build('iron_swarm'));
  game.campaign.showList(null);
  game.campaign.showList('ships');
  const docks = p.html('id="docks"');
  assert.deepEqual([...docks.matchAll(/title="([^"]*)"/g)].map(([, name]) => name).slice(3), ['Iron Swarm', 'Iron Swarm', 'Iron Swarm']);
});

test('without the metal for a ship its button can\'t be held', async () => {
  const { c, game } = await readyToBuild();
  c.state.metal = 0;
  assert.equal(game.holdButton('build iron_swarm'), false);
});

/** A campaign that has just begun, and `read`, which puts the cursor on a hex and returns what the panel says of it. */
async function reading() {
  const { p, c } = await campaign();
  const read = (at: { row: number; col: number }) => { p.game.campaign.pointAt(at); return p.text('hex-info'); };
  return { p, c, read };
}

test('the panel says of a signal only that something is there', async () => {
  const { p, c, read } = await reading();
  read(c.state.places.find((x) => c.isNoticed(x) && !c.isSeen(x))!);
  assertStarts(p, 'hex-info', 'A signal');
});

test('a hex that nobody has seen is unexplored', async () => {
  const { p, c, read } = await reading();
  read(hexesOf(c.rules.map).find((h) => !c.isSeen(h) && !c.placeAt(h) && h.col !== c.state.flagship.col)!);
  assertStarts(p, 'hex-info', 'Unexplored');
});

test('the panel tells the flagship\'s crew, and how much it is weakened', async () => {
  const { p, c, read } = await reading(), text = read(c.state.flagship);
  assertStarts(p, 'hex-info', 'The flagship');
  p.assertSays('hex-info', 'Crew', 'Weakened by0 of ');
  assert.match(text, /Crew\d+/);
  assert.match(text, /by0 of \d worlds/);
});

test('a place that has not been noticed is unexplored like any empty hex', async () => {
  const { p, c, read } = await reading(), hidden = c.state.places.find((x) => !c.isNoticed(x));
  assert.ok(hidden, 'there is one');
  read(hidden);
  assertStarts(p, 'hex-info', 'Unexplored');
});

test('once the ark is at a planet, the panel tells its name and who is in the way', async () => {
  const { p, c, read } = await reading();
  read(c.state.flagship);
  const planet = arkAt(p, c, 'planet');
  assertStarts(p, 'hex-info', planet.name);
  p.assertSays('hex-info', planet.name, 'to beat');
  assert.equal(p.all('data-tip-ship').length, planet.guards[0].length + c.state.fleet.length);
});

/** The words that would tell what a place gives. */
const GIVES = /\d+ (metal|crew|blueprint)|fifth|Then every turn/;
/** Every hex of the map has been seen, and the ark has been nowhere. */
async function allSeen() {
  const { p, c } = await campaign();
  c.state.seen.push(...hexesOf(c.rules.map).keys());
  return { p, c };
}
/** The ark has been to the wrecks, and gone back. */
async function beenToTheWrecks() {
  const { p, c } = await allSeen();
  const wreck = c.state.places.find((x) => c.kindOf(x).look === 'wrecks')!, before = { row: wreck.row, col: wreck.col ? wreck.col - 1 : 1 };
  c.state.ark = before;
  p.game.campaign.onMap((x) => x.move(wreck));
  p.game.campaign.onMap((x) => x.move(before));
  return { p, c, wreck };
}

test('only a danger is written over a place that the ark has not been to, so that a click elsewhere is one on the hex behind', async () => {
  const { c } = await allSeen();
  assert.deepEqual(placesWithFact(c), c.state.places.filter((x) => guardsOf(c, x).length && !['rival', 'vault'].includes(x.kind) /* which are no danger */));
});

test('the panel does not tell what a place gives before the ark has been there', async () => {
  const { p, c } = await allSeen();
  for (const place of c.state.places) {
    p.game.campaign.pointAt(place);
    assertStarts(p, 'hex-info', place.name);
    assert.doesNotMatch(p.text('hex-info'), GIVES, place.kind);
  }
});

test('nor do the words over a place', async () => {
  const { c } = await allSeen();
  for (const place of c.state.places) assert.doesNotMatch(factOf(c, place)?.text ?? '', GIVES, place.kind);
});

test('the panel does show who is in the way at a place', async () => {
  const { p, c } = await allSeen();
  for (const place of c.state.places) {
    p.game.campaign.pointAt(place);
    assert.equal([...p.html('id="hex-info"').matchAll(/data-tip-ship/g)].length, guardsOf(c, place).length, place.name);
  }
});

test('once the ark has been at a place, the panel and the map tell what it gives', async () => {
  const { p, c, wreck } = await beenToTheWrecks();
  p.game.campaign.pointAt(wreck);
  p.assertSays('hex-info', '15 metal and 10 crew');
  assert.equal(factOf(c, wreck)!.text, '15 metal');
});

test('which places the ark has been to is kept with the campaign', async () => {
  const { wreck } = await beenToTheWrecks();
  const again = await openGame({ saved: { [KEPT]: localStorage.getItem(KEPT)! } }), kept = again.game.campaign.kept!;
  assert.deepEqual(kept.state.places.filter((x) => kept.isKnown(x)).map((x) => x.name), [wreck.name]);
});

test('a held place that gives two kinds of goods has only the first over it, so that the words of two side by side don\'t meet', async () => {
  const { c } = await campaign(), colony = c.state.places.find((p) => p.kind === 'colony')!;
  colony.held = true;
  assert.deepEqual(factOf(c, colony), { text: '+2 metal', tone: 'ours' });
});

/** Space has been pressed at a planet with guards, and the battle for it is on. */
async function inPlanetBattle() {
  const { p, c } = await campaign(), planet = arkAt(p, c, 'planet'), foes = planet.guards[0].length;
  p.press('Space');
  return { p, c, planet, foes };
}
/** The result of the battle for a planet: won, with the second ship lost and the first left with 5 crew. */
async function planetWon() {
  const s = await inPlanetBattle(), { p, planet } = s;
  p.game.world!.ships[0].crew = 5;
  lose(p, 1, ...planet.guards[0].map((_, i) => 3 + i));
  return s;
}
/** Back on the map after that battle. */
async function mapAfterTheWin() {
  const s = await planetWon();
  s.p.tick(60);
  s.p.press('Enter');
  return s;
}
/** As above, and the second ship of the fleet was then given the lead. `came` is what the map said before that. */
async function leadChanged() {
  const s = await mapAfterTheWin(), { p } = s;
  const [, brawler] = p.game.campaign.run!.state.fleet, came = p.text('map-news'); // (read again from what is kept)
  p.game.campaign.onFleet((x) => x.lead(brawler));
  return { ...s, came };
}

test('Space at a guarded planet begins a battle of the whole fleet against its guards', async () => {
  const { p, foes } = await inPlanetBattle(), { game } = p;
  assert.deepEqual([game.state, game.overlay, game.world!.ships.length], ['playing', null, 3 + foes]);
});

test('in a battle the player is "You", and the rest of the fleet are wings', async () => {
  const { p } = await inPlanetBattle(), { game } = p;
  assert.deepEqual(game.world!.ships.map((_, i) => game.playerName(i)).slice(0, 4), ['You', 'Wing 2', 'Wing 3', 'Dominion 1']);
  assert.deepEqual(game.fightCrowd!.map((x) => x.human).slice(0, 4), [true, false, false, false]);
});

test('a battle won says how many ships are left, and which was lost', async () => {
  const { p } = await planetWon();
  assertStarts(p, 'over', 'Battle won2 ships left.You got ');
  p.assertSays('over', 'You got ', 'You lost the Chrome Raider.');
});

test('the result of a battle lists both fleets', async () => {
  const { p } = await planetWon();
  p.assertSays('over', 'Your fleet', 'The Dominion');
});

test('the result of a battle offers the map and the menu', async () => {
  const { p } = await planetWon();
  assert.deepEqual(p.buttons('over').slice(0, 2), ['To the map (Enter)', 'To the menu (Esc)']);
});

test('a ship that is lost in a battle is gone, and those left keep the crew that they have', async () => {
  const { c } = await planetWon();
  assert.deepEqual(c.state.fleet, [{ id: 'iron_swarm', crew: 5, wins: 1 }, { id: 'starwing_brawler', crew: c.state.fleet[1].crew, wins: 1 }]);
});

test('Enter on the result goes back to the map, where nobody of the battle is left', async () => {
  const { p } = await mapAfterTheWin();
  assert.equal(p.game.overlay, 'campaign');
  assert.deepEqual(p.game.fightNames, ['', '']);
});

test('a planet that is won is held', async () => {
  const { p, planet } = await mapAfterTheWin();
  assertStarts(p, 'hex-info', planet.name);
  p.assertSays('hex-info', planet.name, 'Yours.');
});

test('the map tells what came of a battle', async () => {
  const { p } = await mapAfterTheWin();
  assertStarts(p, 'map-news', 'You got');
});

test('what came of a battle stays as the fleet is changed, and with it the place of the buttons', async () => {
  const { p, came } = await leadChanged();
  assert.equal(p.text('map-news'), came);
});

test('the fleet shows who leads, and how far each ship is from its first perk', async () => {
  const { p } = await leadChanged();
  p.assertSays('fleet', '2 of 6 docks', 'Starwing Brawler', 'You1 of 3 wins', 'Iron Swarm5 / 8 WingCrew +3Lead');
});

/** `lost` takes this many of the crew from each ship, and draws. `all` is the button that crews all of them, if there is one. */
async function crewing() {
  const { p, c } = await campaign(), { fleet } = c.state, all = () => p.buttons('fleet').filter((b) => b.startsWith('Crew all'));
  const lost = (...crew: number[]) => { fleet.forEach((f, i) => { f.crew = c.builtOf(f.id).crew - (crew[i] ?? 0); }); p.game.render(); };
  return { p, c, all, lost };
}
/** Three ships have lost 6 of their crew between them. */
async function fleetShort() {
  const s = await crewing();
  s.lost(1, 3, 2);
  return s;
}

test('a fleet that misses nobody has no button to crew it all', async () => {
  const { all } = await crewing();
  assert.deepEqual(all(), []);
});

test('where only one ship has lost some crew, its own button does', async () => {
  const { all, lost } = await crewing();
  lost(0, 3);
  assert.deepEqual(all(), []);
});

test('one button crews the whole fleet where more than one ship has lost some', async () => {
  const { all } = await fleetShort();
  assert.deepEqual(all(), ['Crew all +6']);
});

test('the button that crews the fleet sends no more people than the ark has', async () => {
  const { p, c, all } = await fleetShort();
  c.state.crew = 5;
  p.game.render();
  assert.deepEqual(all(), ['Crew all +5']);
});

test('with nobody aboard the ark, the button that crews the fleet is off', async () => {
  const { p, c } = await fleetShort();
  c.state.crew = 0;
  p.game.render();
  assert.ok(p.html('id="map-crew-all"').includes('disabled=""'));
});

test('while a battle waits, there is no button to crew the fleet', async () => {
  const { p, c, all } = await fleetShort();
  arkAt(p, c, 'planet');
  c.act(0);
  p.game.render();
  assert.deepEqual(all(), []);
});

test('a battle that nobody survives says so, and the way is clear', async () => {
  const { p, c, planet } = await inPlanetBattle();
  lose(p, ...p.game.world!.ships.keys());
  assertStarts(p, 'over', 'Nobody is leftThe ark falls back, without a ship left. Build more.');
  assert.deepEqual([c.state.fleet, planet.guards[0], planet.held], [[], [], false]);
});

/** At a station that a Mire Leech guards, which the ark has no blueprint of. */
async function atTheLeech() {
  const { p, c } = await campaign(), station = arkAt(p, c, 'station');
  station.guards = [['mire_leech']];
  p.game.render();
  return { p, c };
}
/** The battle against it is won, and its result is up. */
async function leechBeaten() {
  const s = await atTheLeech();
  s.p.press('Space');
  lose(s.p, 3);
  return s;
}

test('the panel tells how many scans the ark has of a ship that guards a place', async () => {
  const { p } = await atTheLeech();
  p.assertSays('campaign', 'Scans: 0 of 2');
});

test('a battle won against a ship that the ark can\'t build says how many scans of it there are', async () => {
  const { p } = await leechBeaten();
  p.assertSays('over', 'Scans: Mire Leech 1 of 2. There is an improvement to choose for one of your blueprints.');
});

test('an improvement to choose opens with the map', async () => {
  const { p } = await leechBeaten();
  p.press('Enter');
  p.assertSays('campaign', 'Improve a blueprint');
});

test('the list of ships to build tells how far the scans of a ship are', async () => {
  const { p } = await leechBeaten();
  p.press('Enter');
  p.press('Escape');
  p.game.campaign.showList('ships');
  p.assertSays('scans', 'beat 2 of a kind to build itScans: 1 of 2');
});

/** Whether the element with this id is in the campaign's screen. */
const onScreen = (p: BareGame, id: string) => p.html('id="campaign"').includes(`id="${id}"`);
/** Two choices of improvements wait, and the map is drawn. */
async function improvementsWaiting() {
  const { p, c } = await campaign(), [ship] = c.state.fleet;
  c.state.offers = [['bunks', 'armor', 'mass'], ['engine']];
  p.game.render();
  return { p, c, ship };
}
/** The list was opened, put off, opened again, and the extra bunks picked from it: now to which blueprint. */
async function bunksPicked() {
  const s = await improvementsWaiting(), { p } = s;
  p.game.campaign.showImprovements('');
  p.press('Escape');
  p.game.campaign.showImprovements('');
  p.game.campaign.showImprovements('bunks');
  return s;
}
/** The bunks have gone to the first ship's blueprint. */
async function bunksGiven() {
  const s = await bunksPicked();
  s.p.game.campaign.improve(s.ship.id);
  return s;
}
/** And the bigger engine of the second choice to the same one. */
async function bothGiven() {
  const s = await bunksGiven();
  s.p.game.campaign.showImprovements('engine');
  s.p.game.campaign.improve(s.ship.id);
  return s;
}

test('the map offers no improvement while there is none to choose', async () => {
  const { p } = await campaign();
  assert.ok(!onScreen(p, 'map-improve'));
});

test('the map offers to choose an improvement once one waits', async () => {
  const { p } = await improvementsWaiting();
  assert.ok(onScreen(p, 'map-improve'));
});

test('the list shows what can be chosen, before the ships that could get it', async () => {
  const { p } = await improvementsWaiting();
  p.game.campaign.showImprovements('');
  p.assertSays('campaign', 'Extra bunks', 'Mass production');
  assert.ok(!onScreen(p, 'improve-ships'));
});

test('Enter is for the buttons of the list of improvements, not for the map', async () => {
  const { p, c } = await improvementsWaiting();
  p.game.campaign.showImprovements('');
  p.press('Enter');
  assert.equal(c.state.turn, 1);
});

test('Esc puts the choice of an improvement off', async () => {
  const { p } = await improvementsWaiting();
  p.game.campaign.showImprovements('');
  p.press('Enter');
  p.press('Escape');
  assert.ok(!onScreen(p, 'improve-bunks'));
});

test('each ship that can take an improvement says how much room it has', async () => {
  const { p } = await bunksPicked();
  p.assertSays('improve-ships', 'Room for 3 more');
});

test('the blueprint that is picked gets the improvement, and the next choice is up', async () => {
  const { p, c, ship } = await bunksGiven();
  assert.deepEqual(c.state.improved, { [ship.id]: ['bunks'] });
  assert.equal(p.game.campaign.improving, '');
});

test('a screen reader hears what a ship has now, and then the next choice', async () => {
  const { p } = await bunksGiven();
  p.assertSays('announcer', 'The Iron Swarm has Extra bunks now. Improve a blueprint. Bigger engine: 25% more thrust');
});

test('after the last choice the list of improvements closes', async () => {
  const { p } = await bothGiven();
  assert.equal(p.game.campaign.improving, null);
});

test('a screen reader hears of the last improvement, and only once', async () => {
  const { p } = await bothGiven();
  p.assertSays('announcer', 'The Iron Swarm has Bigger engine now. Turn 1.');
  p.press('Escape');
  p.press('Enter');
  p.assertNeverSays('announcer', 'has Bigger engine now');
});

test('the card of a ship shows its improvements', async () => {
  const { p } = await bothGiven();
  p.press('Escape');
  p.press('Enter');
  p.assertSays('fleet', 'Extra bunksBigger engine');
});

test('improvements are kept with the campaign', async () => {
  const { p, ship } = await bothGiven();
  assert.equal(p.game.campaign.kept!.improvementsOf(ship.id).length, 2);
});

/** The list of who could get mass production, which takes the room of two, at a planet. Two of the ships have room for one. */
async function massOffered() {
  const { p, c } = await campaign(), planet = arkAt(p, c, 'planet');
  c.state.offers = [['mass'], ['mass']];
  c.state.improved = { chrome_raider: ['engine', 'gyros'], starwing_brawler: ['engine', 'gyros'] };
  p.game.campaign.showImprovements('mass');
  return { p, planet };
}
/** The first ship got it, so that nothing can take the second one. */
async function massGiven() {
  const s = await massOffered();
  s.p.game.campaign.improve('iron_swarm');
  return s;
}

test('a ship without room for an improvement says how much it takes', async () => {
  const { p } = await massOffered();
  p.assertSays('improve-ships', 'Room for 3 more', 'Room for 1, and it takes 2');
});

test('a click on the map closes the list of improvements', async () => {
  const { p } = await massOffered();
  p.game.campaign.pointAt({ row: 0, col: 0 });
  assert.equal(p.game.campaign.improving, null);
});

test('a battle that waits comes before an improvement', async () => {
  const { p, planet } = await massOffered();
  p.game.campaign.pointAt({ row: 0, col: 0 });
  p.game.campaign.pointAt(planet);
  p.press('Space');
  p.press('Escape');
  p.game.quitMatch();
  p.game.setMode('campaign');
  p.press('Enter');
  p.assertSays('campaign', 'Fly the battle');
  assert.ok(!onScreen(p, 'map-improve'));
});

test('the list of improvements closes once no blueprint can take what is left', async () => {
  const { p } = await massGiven();
  assert.equal(p.game.campaign.improving, null);
});

test('after the list of improvements, Enter ends the turn once its work is done', async () => {
  const { p } = await massGiven();
  const { turn } = p.game.campaign.run!.state;
  p.game.campaign.pointAt({ row: 0, col: 0 });
  p.game.campaign.run!.state.acted = true;
  p.press('Enter');
  assert.equal(p.game.campaign.run!.state.turn, turn + 1);
});

test('why a blueprint can\'t take an improvement', async () => {
  const { p, c } = await campaign();
  c.state.offers = [['stripped']];
  c.state.improved = { iron_swarm: ['stripped'], chrome_raider: ['mass', 'engine'], starwing_brawler: ['mass'] };
  p.game.campaign.showImprovements('stripped');
  p.assertSays('improve-ships', 'Iron Swarm', 'Has it already', 'Chrome Raider', 'No room left');
  c.state.offers = [['mass']];
  p.game.campaign.showImprovements('mass');
  p.assertSays('improve-ships', 'Starwing Brawler', 'Has it already');
});

/** The Chrome Raider's signature and a bigger engine are on offer, and the list is open. */
async function signatureOffered() {
  const { p, c } = await campaign();
  c.state.offers = [['signature:chrome_raider', 'engine']];
  p.game.campaign.showImprovements('');
  return { p };
}

test('a signature says whose it is, to a screen reader too', async () => {
  const { p } = await signatureOffered();
  p.assertSays('campaign', 'Proximity fuses for the Chrome Raider');
  p.assertSays('announcer', 'Proximity fuses, only for the Chrome Raider: Blast Shells');
});

test('a signature has the picture of its ship for an icon, not a drawing as other improvements have', async () => {
  const { p } = await signatureOffered();
  assert.ok(!p.html('id="improve-signature:chrome_raider"').includes('<svg'));
  assert.ok(p.html('id="improve-engine"').includes('<svg'));
});

test('a signature is offered to no blueprint but its own', async () => {
  const { p } = await signatureOffered();
  p.game.campaign.showImprovements('signature:chrome_raider');
  p.assertSays('improve-ships', 'Chrome Raider');
  p.assertNeverSays('improve-ships', 'Iron Swarm');
});

test('the card of a ship shows its signature', async () => {
  const { p } = await signatureOffered();
  p.game.campaign.showImprovements('signature:chrome_raider');
  p.game.campaign.improve('chrome_raider');
  p.assertSays('fleet', 'Proximity fuses');
});

test('why a great ship can\'t have a graft is told by the battery that it has in the campaign', async () => {
  const p = await openGame({ tweaks: { 'config/ships/nova_ascendant.json': { secondary: { energyCost: 46 } } } }); // (a Dawnstar's holds 40, and 52 in the campaign)
  p.game.setMode('campaign');
  p.game.campaign.startNew(3);
  const c = p.game.campaign.run!;
  c.state.blueprints.push('dawnstar_battleship');
  c.state.improved = { dawnstar_battleship: ['signature:dawnstar_battleship'] };
  c.state.offers = [['graft:nova_ascendant', 'engine']];
  p.game.campaign.showImprovements('graft:nova_ascendant');
  p.assertSays('improve-ships', 'Dawnstar Battleship', 'Its Fast capacitors needs its own special');
});

/** The Nova Ascendant's special is on offer as a graft. The Talon Interceptor has its signature and the Starwing Brawler a graft. */
async function graftOffered() {
  const { p, c } = await campaign();
  c.state.blueprints.push('nova_ascendant', 'talon_interceptor');
  c.state.improved = { talon_interceptor: ['signature:talon_interceptor'], starwing_brawler: ['graft:chrome_raider'] };
  c.state.offers = [['graft:nova_ascendant', 'engine']];
  p.game.campaign.showImprovements('graft:nova_ascendant');
  return { p, c };
}
/** As above, but the Chrome Raider's special is what is on offer. */
async function raiderGraftOffered() {
  const s = await graftOffered();
  s.c.state.offers = [['graft:chrome_raider', 'engine']];
  s.p.game.campaign.showImprovements('graft:chrome_raider');
  return s;
}
/** And the Iron Swarm got it. */
async function raiderGraftGiven() {
  const s = await raiderGraftOffered();
  s.p.game.campaign.improve('iron_swarm');
  return s;
}

test('a graft says whose special it is, what that does and the room that it takes', async () => {
  const { p } = await graftOffered();
  p.assertSays('campaign', 'Graft: Nova Bomb from the Nova Ascendant', 'A bomb that goes off near an enemy', 'the room of 2');
});

test('the card of a graft shows what the ship that it comes from does', async () => {
  const { p } = await graftOffered();
  assert.ok(p.html('id="improve-graft:nova_ascendant"').includes('data-tip-ship="nova_ascendant"'));
});

test('a screen reader hears whose special a graft is', async () => {
  const { p } = await graftOffered();
  p.assertSays('announcer', 'Nova Bomb, a graft from the Nova Ascendant');
});

test('a blueprint whose battery is too small for a graft is told so', async () => {
  const { p } = await graftOffered();
  p.assertSays('improve-ships', 'Iron Swarm', 'Its battery is too small for that');
});

test('a graft says what special it takes the place of', async () => {
  const { p } = await graftOffered();
  p.assertSays('improve-ships', 'Chrome Raider', 'In place of Jump Drive');
});

test('a graft is not offered to the ship that it comes from', async () => {
  const { p } = await graftOffered();
  p.assertNeverSays('improve-ships', 'Nova Ascendant');
});

test('a graft that replaces a special without a name says so', async () => {
  const { p } = await graftOffered();
  p.game.shipById('chrome_raider')!.secondary!.name = ''; // (a mod need not name a special)
  p.game.campaign.showImprovements('graft:nova_ascendant');
  p.assertSays('improve-ships', 'Chrome Raider', 'In place of its own special');
});

test('a blueprint that has a graft can\'t have another', async () => {
  const { p } = await raiderGraftOffered();
  p.assertSays('improve-ships', 'Starwing Brawler', 'Has a graft already');
});

test('a blueprint whose signature needs its own special is told so', async () => {
  const { p } = await raiderGraftOffered();
  p.assertSays('improve-ships', 'Talon Interceptor', 'Its Rock drill needs its own special');
});

test('a graft still counts while the ship that it came from is not there', async () => {
  const { p, c } = await raiderGraftOffered();
  c.state.improved!.starwing_brawler = ['graft:gone'];
  c.rules.blueprints.room = 5;
  p.game.render();
  p.assertSays('improve-ships', 'Starwing Brawler', 'Has a graft already');
});

test('the card of a ship shows its graft, and where that is from', async () => {
  const { p } = await raiderGraftGiven();
  p.assertSays('fleet', 'Jump Drive');
  assert.ok(p.html('id="fleet"').includes('title="Jump Drive, a graft from the Chrome Raider: In place of its own special"'));
});

test('a ship with a graft is described as flying with the other\'s special', async () => {
  const { c } = await raiderGraftGiven();
  assert.ok(c.builtOf('iron_swarm').description!.includes('special of the Chrome Raider'));
});

/** At a station that the ark has been to, with its guards gone. */
async function atAVisitedStation() {
  const { p, c } = await campaign(), station = arkAt(p, c, 'station');
  station.guards = [[]];
  station.visited = true;
  p.game.render();
  return { p, c };
}

test('what a station gives, once the ark has been there', async () => {
  const { p } = await atAVisitedStation();
  p.assertSays('campaign', 'an improvement of a blueprint');
});

test('the panel counts no scans for the flagship itself, which can not be scanned', async () => {
  const { p, c } = await atAVisitedStation();
  p.game.campaign.pointAt(c.state.flagship);
  assert.equal([...p.html('id="hex-info"').matchAll(/Scans: \d of 2/g)].length, c.state.escorts.filter((id) => c.scansOf(id)).length);
});

/** At a call for this quest, which the ark has not answered. `emptyAround`: with no terrain, which would be told too. */
async function atCall(quest: { id: string; ship?: string; target?: { row: number; col: number } }, { emptyAround = false } = {}) {
  const { p, c } = await campaign(), call = arkAt(p, c, 'call');
  if (emptyAround) c.state.terrain = [];
  call.quest = quest;
  p.game.render();
  return { p, c, call };
}
/** The smuggler's cargo is aboard. */
async function smuggling() {
  const s = await atCall({ id: 'smugglers-run' });
  s.p.press('Space');
  const [q] = s.c.state.quests!;
  return { ...s, q };
}
/** The ark has brought the cargo to the buyer. */
async function atTheBuyer() {
  const s = await smuggling(), { p, c, q } = s;
  p.game.campaign.pointAt(q.at);
  Object.assign(c.state, { ark: { row: q.at.row, col: q.at.col - 1 }, moved: 0, acted: false });
  p.game.render();
  p.press('Space');
  return s;
}
/** At the buyer in the last turn that the quest has. */
async function lastTurnAtTheBuyer() {
  const s = await atTheBuyer();
  s.c.state.turn = s.q.until;
  s.p.game.render();
  return s;
}

test('the panel tells what a call asks and how long there is, to a screen reader too', async () => {
  const { p } = await atCall({ id: 'smugglers-run' });
  p.assertSays('hex-info', 'Smuggler\'s run', 'Take this across for me', 'Time5 turns');
  p.assertSays('announcer', 'Time: 5 turns');
});

test('Space takes a quest on', async () => {
  const { p } = await smuggling();
  p.assertSays('announcer', 'Smuggler\'s run: taken on.');
});

test('the list of quests says what to do next, and how long is left', async () => {
  const { p } = await smuggling();
  p.assertSays('quests', 'Your quests, 1 of 2Smuggler\'s run5 turns leftBring the cargo across');
});

test('once a quest is taken on, the ark can go on', async () => {
  const { p, c } = await smuggling();
  haveMoved(p, c);
  assert.equal(p.text('map-end'), 'End turn (Enter)');
});

test('the hex that a quest leads to says what to do there', async () => {
  const { p, q } = await smuggling();
  p.game.campaign.pointAt(q.at);
  assertStarts(p, 'hex-info', 'Smuggler\'s runBring the cargo across');
});

test('where a quest ends, the panel says in which ways, to a screen reader too', async () => {
  const { p } = await atTheBuyer();
  p.assertSays('hex-info', 'Hand it overThe buyer pays in metal.Open it');
  p.assertSays('announcer', 'Hand it over: The buyer pays in metal. Open it: ');
});

test('the list of quests warns of the last turn', async () => {
  const { p } = await lastTurnAtTheBuyer();
  p.assertSays('quests', 'Last turn');
});

test('handing the cargo over pays, and ends the quest', async () => {
  const { p, c } = await lastTurnAtTheBuyer(), { metal } = c.state;
  p.press('Space');
  assert.deepEqual([c.state.metal, c.state.quests], [metal + 80, []]);
});

test('the news tells what came of a quest, and the list of quests is gone', async () => {
  const { p } = await lastTurnAtTheBuyer();
  p.press('Space');
  assert.equal(p.text('map-news'), 'Smuggler\'s run: done. You got 80 metal.');
  assert.ok(!onScreen(p, 'quests'));
});

/** The egg has been taken, and the Kraken that comes for it is all there is on the map, beside a black hole that hides it. */
async function krakenComing() {
  const { p, c } = await campaign(), call = arkAt(p, c, 'call');
  c.state.places = [call];
  Object.assign(c.state, { alarm: 0, noticed: [] });
  c.state.terrain = [{ kind: 'black-hole', hexes: [{ row: call.row, col: call.col > 6 ? call.col - 5 : call.col + 5 }] }];
  call.quest = { id: 'egg', ship: 'hive_kraken' };
  p.game.render();
  p.press('Space');
  const [kraken] = c.state.places;
  return { p, c, kraken };
}
/** The Kraken is beside the ark. `away` is the campaign as it is, to put back. */
async function krakenBeside() {
  const s = await krakenComing(), { c, kraken } = s;
  Object.assign(kraken, { row: c.state.ark.row, col: c.state.ark.col + 1 });
  return { ...s, at: { row: kraken.row, col: kraken.col }, away: structuredClone(c.state) };
}
/** It has caught the ark, and the battle with it is on. */
async function fightingTheKraken() {
  const s = await krakenBeside();
  s.p.game.campaign.onMap((x) => x.endTurn());
  s.p.press('Space');
  return s;
}

test('the news names the Kraken that comes for the egg', async () => {
  const { p, kraken } = await krakenComing();
  assert.equal(p.text('map-news'), `The egg: taken on. The ${kraken.name} is after the ark!`);
});

test('the panel says where the Kraken is headed', async () => {
  const { p, kraken } = await krakenComing();
  p.game.campaign.pointAt(kraken);
  assertStarts(p, 'hex-info', kraken.name);
  p.assertSays('hex-info', kraken.name, 'Headed forthe ark, 2 turns away');
});

test('the ark can go for a Kraken that it sees, and that needs no words', async () => {
  const { c, at } = await krakenBeside();
  assert.equal(c.move(at), true);
});

test('a Kraken that the ark runs into unseen has its name in the news', async () => {
  const { p, c, kraken, at } = await krakenBeside();
  c.state.seen = [];
  const words = outcomeText(c.move(at) as Outcome, (id) => p.game.shipById(id), c.rules.quests.list);
  assert.ok(words.includes(`The ${kraken.name} is in the ark's way!`), words);
});

test('a Kraken that catches the ark has its name in the news', async () => {
  const { p, kraken } = await krakenBeside();
  p.game.campaign.onMap((x) => x.endTurn());
  assert.equal(p.text('map-news'), `The ${kraken.name} has caught the ark!`);
});

test('the battle with a Kraken calls it by its name', async () => {
  const { p, kraken } = await fightingTheKraken();
  assert.deepEqual(p.game.world!.ships.map((_, i) => p.game.playerName(i)), ['You', 'Wing 2', 'Wing 3', kraken.name]);
});

test('the result of a battle with a Kraken lists its side by its name, not as the Dominion', async () => {
  const { p, kraken } = await fightingTheKraken();
  lose(p, 3);
  p.assertSays('over', 'Your fleet', `The ${kraken.name}`);
  p.assertNeverSays('over', 'Dominion');
});

test('a Kraken that sets out later is told of as the turn begins', async () => {
  const { p, c, away } = await krakenBeside();
  Object.assign(c.state, structuredClone(away), { places: [], turn: away.turn + 1 });
  p.game.campaign.onMap((x) => x.endTurn());
  assert.match(p.text('map-news'), /^The \w+ Kraken is after the ark!$/);
});

/** The improbable cargo is aboard, and every battle has an odd rule. */
async function improbableCargo() {
  const s = await atCall({ id: 'improbable-cargo', ship: 'golden_improbability' }, { emptyAround: true });
  s.p.press('Space');
  const [cargo] = s.c.state.quests!;
  return { ...s, cargo };
}
/** The cargo only has to be held for one more turn. */
async function cargoHeld() {
  const s = await improbableCargo();
  s.cargo.held = s.c.state.turn + 1;
  s.p.game.render();
  return s;
}
/** A patrol has caught the ark that has the cargo. `rule` was the next battle's before it did. */
async function caughtWithCargo() {
  const s = await cargoHeld(), { p, c } = s;
  const patrol = c.state.places.find((x) => c.kindOf(x).id === 'patrol')!, { row, col } = c.state.ark, rule = oddityOf(c)!;
  c.state.places = [{ ...patrol, row, col: col + 1, goal: { row, col } }];
  p.game.campaign.onMap((x) => x.endTurn());
  return { ...s, patrol, row, col, rule };
}

test('a quest that brings an odd rule says which the next battle has', async () => {
  const { p, c } = await improbableCargo();
  p.assertSays('quests', '3 turns leftKeep the cargo aboard', `Next battle: ${oddityOf(c)!.name}.`);
});

test('a quest that is only to be kept leaves the hex of the call empty space', async () => {
  const { p } = await improbableCargo();
  assertStarts(p, 'hex-info', 'Empty space');
});

test('other quests say nothing of an odd rule', async () => {
  const { p, c } = await improbableCargo();
  c.state.quests!.push({ id: 'smugglers-run', step: 0, at: { row: 0, col: 0 }, until: 9 });
  p.game.render();
  assert.equal(p.text('quests').match(/Next battle/g)!.length, 1);
});

test('the last turn of a quest that only has to be held out is no reason to hurry', async () => {
  const { p } = await cargoHeld();
  p.assertSays('quests', '1 turn left');
  assert.ok(!p.html('id="quests"').includes('text-error'));
});

test('who is caught reads the odd rule before the fight', async () => {
  const { p, rule } = await caughtWithCargo();
  assertStarts(p, 'hex-info', 'Caught!');
  p.assertSays('hex-info', 'Caught!', `Odd rule${rule.name}. ${rule.text}`);
});

test('a screen reader hears the odd rule too', async () => {
  const { p, rule } = await caughtWithCargo();
  p.assertSays('announcer', `Odd rule: ${rule.name}.`);
});

test('who runs into ships unseen reads the odd rule too', async () => {
  const { p, c, cargo, patrol, row, col } = await caughtWithCargo();
  c.settle([c.state.fleet.map((s) => s.crew), [1]]);
  Object.assign(c.state, { quests: [{ ...cargo, step: 0, held: c.state.turn + 2 }], seen: [], noticed: [], moved: 0, acted: false, ark: { row, col }, places: [{ ...patrol, row, col: col + 1 }] });
  p.game.campaign.onMap((x) => x.move({ row, col: col + 1 }));
  assert.ok(c.state.battle && !caughtBy(c));
  assertStarts(p, 'hex-info', 'Patrol');
  p.assertSays('hex-info', 'Patrol', `Odd rule${oddityOf(c)!.name}`);
});

/** At the call for the tournament. */
const tournamentCall = () => atCall({ id: 'tournament' }, { emptyAround: true });
/** The tournament has been taken on, and waits to be entered. */
async function tournamentTaken() {
  const s = await tournamentCall();
  s.p.press('Space');
  const [q] = s.c.state.quests!;
  return { ...s, q };
}
/** The fee is paid: the first duel is next. */
async function enteredTournament() {
  const s = await tournamentTaken();
  s.c.state.metal = 20;
  s.p.game.render();
  s.p.press('Space');
  return s;
}
/** The first duel is won, and left the ship with 3 of its crew. */
async function secondRound() {
  const s = await enteredTournament(), { p, c, q } = s;
  assert.equal(c.fightFor(q), true);
  p.game.campaign.news = c.settle([[3], [0]], 1);
  p.game.render();
  return s;
}
/** As above, with no other ship left, and a patrol where the next duel is. `raider` and `brawler` are those that were left, and `places` what was on the map. */
async function onlyTheShipInIt() {
  const s = await secondRound(), { p, c, q } = s;
  const [raider, brawler] = c.state.fleet, patrol = { ...c.state.places.find((x) => c.kindOf(x).id === 'patrol')!, row: q.at.row, col: q.at.col }, places = c.state.places;
  Object.assign(c.state, { fleet: [], places: [...places, patrol], acted: false });
  p.game.render();
  return { ...s, raider, brawler, places };
}
/** The second duel is on, with the fleet back and the ship in the tournament called Plan B. */
async function duellingPlanB() {
  const s = await onlyTheShipInIt(), { p, c, q, raider, brawler, places } = s;
  c.state.fleet = [raider, brawler];
  c.state.places = places;
  Object.assign(q.entered!, { name: 'Plan B' });
  c.fightFor(q);
  p.game.render();
  return s;
}

test('the panel does not tell what the prize of the tournament is', async () => {
  const { p } = await tournamentCall();
  assert.doesNotMatch(p.text('hex-info'), /rare|part|ark/i);
});

test('without a ship, the panel says so before anybody pays for the tournament', async () => {
  const { p, c } = await tournamentTaken();
  c.state.fleet = [];
  p.game.render();
  p.assertSays('map-panel', 'You have no ships to fight with');
});

test('without the metal to enter the tournament, the panel says how much it takes', async () => {
  const { p, c } = await tournamentTaken();
  c.state.metal = 3;
  p.game.render();
  p.assertSays('map-panel', 'You need 15 metal for this.');
});

test('the button says what it costs to enter the tournament', async () => {
  const { p, c } = await tournamentTaken();
  c.state.metal = 20;
  p.game.render();
  assert.equal(p.text('map-quest-tournament').replace(/ ?\(Space\)/, ''), 'Enter the tournament (15 metal)');
});

test('a tournament that is free to enter says no price', async () => {
  const { p, c, q } = await tournamentTaken();
  c.state.metal = 20;
  stepOf(c, q).give!.metal = 0;
  p.game.render();
  assert.equal(p.text('map-quest-tournament').replace(/ ?\(Space\)/, ''), 'Enter the tournament');
});

test('once the tournament is entered, the panel says which round is up, and with which ship', async () => {
  const { p } = await enteredTournament();
  p.assertSays('hex-info', 'Round1 of 3You enterthe Iron Swarm, 8 of 8 crew');
});

test('before the first duel there is no walking away', async () => {
  const { p } = await enteredTournament();
  p.assertNeverSays('map-panel', 'Walk away');
});

test('between two rounds the panel tells how the ship is, and so does the list of quests', async () => {
  const { p } = await secondRound();
  p.assertSays('hex-info', 'Round2 of 3Your shipthe Iron Swarm, 3 of 8 crew');
  p.assertSays('quests', 'Round 2 of 3 is next, for the Iron Swarm, 3 of 8 crew.');
});

test('between two rounds the player may walk away with the ship', async () => {
  const { p } = await secondRound();
  p.assertSays('map-leave-tournament', 'Walk away with your ship');
});

test('the news tells how many rounds of the tournament are won', async () => {
  const { c, q } = await secondRound();
  const words = outcomeText({ ...nothing(), quests: [{ id: q.id, how: 'next', rounds: { won: 1, of: 3 } }] }, () => undefined, c.rules.quests.list);
  assert.ok(words.includes('The tournament: round 1 of 3 is won.'), words);
});

test('a duel of the tournament leaves the rest of the fleet as it was', async () => {
  const { c } = await secondRound();
  assert.equal(battleResult(c, 'won').sub, '3 ships left.');
});

test('a ship that is in the tournament counts, with no other left', async () => {
  const { p } = await onlyTheShipInIt();
  assert.doesNotMatch(p.text('map-panel'), /no ships/i);
  p.assertSays('fleet', 'No others. Build some.');
});

test('a duel lost with no other ship makes the ark fall back', async () => {
  const { c } = await onlyTheShipInIt();
  assert.equal(battleResult(c, 'lost').sub, 'The ark falls back.');
  assert.deepEqual(battleResult(c, 'drawn'), { title: 'Nobody is left', sub: 'The ark falls back.' });
});

test('the menu counts the ship that is in the tournament', async () => {
  const { c } = await onlyTheShipInIt();
  const news = keptCampaignNews({ campaign: { kept: c } } as Parameters<typeof keptCampaignNews>[0]);
  assert.ok(news.startsWith('Turn 1. 1 ship,'), news);
});

test('during a duel of the tournament the panel tells the ship by its name', async () => {
  const { p } = await duellingPlanB();
  p.assertSays('hex-info', 'Your shipPlan B, the Iron Swarm, 3 of 8 crew');
});

test('walking away brings the ship back, and a captain who waited for one gets it at once', async () => {
  const { p, c, q } = await duellingPlanB();
  p.game.campaign.news = c.settle([[2], [0]], 1);
  delete q.entered!.name;
  for (const f of c.state.fleet) f.name = 'Taken';
  c.state.waiting = [{ name: 'Last Word', wins: 5 }];
  p.game.campaign.onMap((x) => walkAway(x, x.state.quests![0]));
  p.assertSays('map-news', 'The tournament: you walked away. The Iron Swarm is back. Last Word flies the Iron Swarm now.');
});

type Hex = { row: number; col: number };
/** Whether a reading here could say different things for the hexes that the signal could come from. */
const tells = (c: Campaign, h: Hex) => new Set(couldBe(c, c.state.quests![0]).map((one) => hexDistance(one, h))).size > 1;
/** The ghost signal has been taken on, with its first reading. */
async function ghostSignal() {
  const s = await atCall({ id: 'ghost-signal' });
  s.p.press('Space');
  const [q] = s.c.state.quests!;
  return { ...s, q, n: couldBe(s.c, q).length, away: q.readings![0].away };
}
/** The ark has moved to where another reading would tell more, but would not settle it. */
async function movedForAnother() {
  const s = await ghostSignal(), { p, c, q } = s;
  c.state.places = [];
  c.state.noticed = [];
  const leaves = (h: Hex) => couldBe(c, q).filter((one) => hexDistance(one, h) === hexDistance(q.signal!, h)).length; // (more than one)
  q.signal = couldBe(c, q)[2];
  const to = c.hexes.find((h) => c.canMove(h) && tells(c, h) && leaves(h) > 1 && !couldBe(c, q).some((one) => sameHex(one, h)))!;
  p.game.campaign.onMap((x) => x.move(to));
  p.game.render(); // (the panel follows the ark)
  return s;
}
/** A second reading has been taken there. */
async function secondReading() {
  const s = await movedForAnother();
  s.p.press('Space');
  return s;
}

test('the list of quests tells how many hexes a signal could come from after one reading', async () => {
  const { p, n } = await ghostSignal();
  p.assertSays('quests', `1 reading so far. It could come from ${n} hexes. All of them are as far from here`);
});

test('the panel tells the reading of the hex where it was taken, and offers no other there', async () => {
  const { p, away } = await ghostSignal();
  p.assertSays('hex-info', `Signal${away} hexes away from here`);
  assert.ok(!p.buttons('map-panel').some((b) => b.includes('Take a reading')));
});

test('a hex that a signal could come from says so, and how many others could, to a screen reader too', async () => {
  const { p, c, q, n } = await ghostSignal();
  p.game.campaign.pointAt(lookAt(c, q));
  p.game.render();
  p.assertSays('hex-info', `Signalit could come from here, or from ${n - 1} other hexes`);
  p.assertSays('announcer', 'Signal: it could come from here');
});

test('where a reading would tell more, there is a button for one, and the list no longer says that all are as far', async () => {
  const { p } = await movedForAnother();
  assert.equal(p.text('map-read-ghost-signal').replace(/ ?\(Space\)/, ''), 'Take a reading');
  p.assertNeverSays('quests', 'as far from here');
});

test('Space takes another reading of a signal', async () => {
  const { p, q } = await secondReading();
  assert.equal(q.readings!.length, 2);
  p.assertNeverSays('quests', 'as far from here'); // (not of the hex where it has just been told)
});

test('the news tells what a new reading says', async () => {
  const { p } = await secondReading();
  assert.match(p.text('map-news'), /Ghost signal: it is \d hexes? away, and could come from (only one hex|\d+ hexes)\./);
});

test('once the readings leave one hex, the panel says that the signal has to come from there', async () => {
  const { p, c, q } = await secondReading();
  q.readings = c.hexes.filter((h) => !sameHex(h, q.signal!)).map((h) => ({ ...h, away: hexDistance(h, q.signal!) }));
  p.game.campaign.pointAt(q.signal!);
  p.game.render();
  p.assertSays('hex-info', 'Signalit has to come from here');
  p.assertSays('quests', 'It can only come from one hex now.');
});

/** The signal has been taken on, and the ark is at one end of a way through, where another reading would tell more. */
async function signalByAWayThrough() {
  const s = await ghostSignal(), { p, c, q } = s;
  Object.assign(c.state, { places: [], noticed: [] });
  const [here, there] = c.hexes.filter((h) => tells(c, h) && !couldBe(c, q).some((one) => sameHex(one, h)) && !sameHex(h, c.state.flagship));
  c.state.terrain = [{ kind: c.rules.terrain.find((t) => t.leads)!.id, hexes: [here, there] }];
  Object.assign(c.state, { ark: here, from: here, moved: 0, acted: false });
  for (const h of [here, there]) c.uncover(h);
  p.game.campaign.pointAt(here);
  p.game.render();
  return s;
}

test('beside a way through, Space goes through rather than take a reading', async () => {
  const { p } = await signalByAWayThrough();
  assert.deepEqual(p.buttons('map-panel').slice(0, 2), ['Go back through (Space)', 'Take a reading']);
});

test('while the ark is caught, the list of quests does not say where to read from', async () => {
  const { p, c } = await signalByAWayThrough();
  c.state.battle = 'flagship';
  p.game.render();
  p.assertSays('quests', 'reading so far');
  p.assertNeverSays('quests', 'as far from here');
});

test('two signals at once are told apart', async () => {
  const { p, c } = await campaign(), one = c.rules.quests.list.find((q) => q.id === 'ghost-signal')!;
  c.rules.quests.list.push({ ...one, id: 'second', name: 'Second signal' });
  try {
    Object.assign(c.state, { places: [], noticed: [], terrain: [] });
    for (const id of ['ghost-signal', 'second']) takeOn(c, { id }, c.state.ark);
    p.game.campaign.pointAt(c.state.ark);
    p.game.render();
    assert.match(p.text('hex-info'), /Signal ?Ghost signal: \d hexes away from here\. Second signal: \d hexes away from here/);
    const to = c.hexes.find((h) => c.canMove(h) && c.state.quests!.every((q) => !couldBe(c, q).some((a) => sameHex(a, h)) && new Set(couldBe(c, q).map((a) => hexDistance(a, h))).size > 1))!;
    p.game.campaign.onMap((x) => x.move(to));
    p.game.render();
    assert.deepEqual(p.buttons('map-panel').slice(0, 2), ['Take a reading: Ghost signal (Space)', 'Take a reading: Second signal']);
  } finally { c.rules.quests.list.pop(); }
});

/** At the call to lend a ship, against the guards of a planet. `mine` is the first ship of the fleet. */
async function freighterCall() {
  const { p, c } = await campaign(), call = arkAt(p, c, 'call'), planet = c.state.places.find((x) => c.kindOf(x).look === 'planet')!;
  c.state.terrain = []; // (what else is there would be told too)
  call.quest = { id: 'trojan-freighter', target: { row: planet.row, col: planet.col } };
  const [mine] = c.state.fleet;
  p.game.render();
  return { p, c, planet, mine };
}
/** Taken on, with only one ship left to lend. */
async function oneShipToLend() {
  const s = await freighterCall(), { p, c, mine } = s;
  p.press('Space');
  c.state.fleet = [mine];
  p.game.render();
  return s;
}
/** Taken on, with two. */
async function twoShipsToLend() {
  const s = await oneShipToLend();
  s.c.state.fleet.push({ id: 'chrome_raider', crew: 5 });
  s.p.game.render();
  return s;
}
/** A ship is away. */
async function shipLent() {
  const s = await twoShipsToLend();
  s.p.press('Space');
  return s;
}
/** Three turns later. */
async function shipBack() {
  const s = await shipLent();
  for (let i = 0; i < 3; i++) { s.c.state.places = s.c.state.places.filter((x) => !s.c.kindOf(x).moves); s.p.game.campaign.onMap((x) => x.endTurn()); }
  return s;
}

test('the call to lend a ship says where the food goes', async () => {
  const { p, planet } = await freighterCall();
  p.assertSays('hex-info', `We carry food to ${planet.name}`);
});

test('the last ship can\'t be lent', async () => {
  const { p } = await oneShipToLend();
  p.assertSays('campaign', 'You can\'t lend your last ship');
  p.assertNeverSays('campaign', 'Lend the');
});

test('with two ships, there is a button to lend one', async () => {
  const { p } = await twoShipsToLend();
  assert.equal(p.text('map-lend-iron_swarm'), 'Lend the Iron Swarm');
});

test('a ship that is away is not counted among those left', async () => {
  const { c } = await shipLent();
  assert.equal(battleResult(c, 'won').sub, '1 ship left.');
});

test('the list of quests says which ship is away, and for how long', async () => {
  const { p } = await shipLent();
  p.assertSays('quests', 'Back in 3 turnsThe Chrome Raider is away.');
});

test('there is nothing to do at the call while the ship is away', async () => {
  const { p } = await shipLent();
  assertStarts(p, 'hex-info', 'Empty space');
});

test('a ship that was lent comes back, and the news says that those it was lent against are short of crew', async () => {
  const { p, planet } = await shipBack();
  p.assertSays('map-news', `Trojan freighter: done. The Chrome Raider is back. Those who guard ${planet.name} are short of crew now.`);
});

test('the panel of a planet says that its guards are short of crew', async () => {
  const { p, planet } = await shipBack();
  p.game.campaign.pointAt(planet);
  planet.visited = true;
  p.game.render();
  p.assertSays('hex-info', ' to beat, short of crew');
});

/** The Mire Leech is to be saved, and the ark has no ship of its own. */
async function borrowedWings() {
  const s = await atCall({ id: 'borrowed-wings', ship: 'mire_leech' });
  s.p.press('Space');
  s.c.state.fleet = [];
  s.p.game.render();
  return s;
}

test('the call for borrowed wings says which ship', async () => {
  const { p } = await atCall({ id: 'borrowed-wings', ship: 'mire_leech' });
  p.assertSays('hex-info', 'coming for our Mire Leech');
});

test('the battle of a quest is flown from the map, also without a ship of its own', async () => {
  const { p } = await borrowedWings();
  assert.equal(p.text('map-quest-borrowed-wings'), 'Fly it (Space)');
  p.press('Space');
  assert.equal(p.game.world!.ships[0].cfg.id, 'mire_leech');
});

test('losing the battle of a quest is told on its result', async () => {
  const { p } = await borrowedWings();
  p.press('Space');
  lose(p, 0);
  p.assertSays('over', 'Borrowed wings: The Mire Leech is gone.');
});

test('a quest whose battle nobody comes home from has failed, and the ark falls back', async () => {
  const { p, c } = await campaign(), call = arkAt(p, c, 'call'), ships = c.state.fleet.length;
  call.quest = { id: 'borrowed-wings', ship: 'mire_leech' };
  p.press('Space');
  p.press('Space');
  p.game.startsIn = 0;
  p.destroy(...p.game.world!.ships.keys());
  assert.equal(c.state.fleet.length, ships, 'the fleet was not in it');
  assertStarts(p, 'over', 'Nobody is leftThe ark falls back.');
});

/** The ship to win back is where a patrol is, and the ark is far off, with the cursor on that hex. */
async function oldFriendsAtAPatrol() {
  const { p, c } = await campaign(), patrol = arkAt(p, c, 'patrol');
  const quest = { id: 'old-friends', ship: 'mire_leech', step: 1, at: { row: patrol.row, col: patrol.col }, until: 9, guards: ['iron_swarm'] };
  c.state.quests = [quest];
  c.state.ark = { row: 0, col: 0 };
  p.game.campaign.pointAt(quest.at);
  return { p, c, patrol, quest };
}
/** The ark is at that hex, and the patrol is still there. */
async function thereWithThePatrol() {
  const s = await oldFriendsAtAPatrol(), { p, c, quest } = s;
  c.state.seen = [];
  p.game.render();
  Object.assign(c.state, { ark: quest.at, seen: [quest.at.row * c.rules.map.width + quest.at.col] });
  p.game.render();
  return s;
}
/** The patrol is gone. */
async function thereAlone() {
  const s = await thereWithThePatrol(), { p, c, patrol, quest } = s;
  c.state.ark = { row: 0, col: 0 };
  c.state.places = c.state.places.filter((x) => x !== patrol);
  c.state.ark = quest.at;
  p.game.render();
  return s;
}

test('a patrol in sight at the hex of a quest is what the panel tells of', async () => {
  const { p } = await oldFriendsAtAPatrol();
  assertStarts(p, 'hex-info', 'Patrol');
});

test('ships that the player can\'t see are a secret: the panel tells of the quest', async () => {
  const { p, c } = await oldFriendsAtAPatrol();
  c.state.seen = [];
  p.game.render();
  assertStarts(p, 'hex-info', 'Old friends');
});

test('once the ark is there, the panel is about the quest first, and then about the patrol', async () => {
  const { p } = await thereWithThePatrol();
  assertStarts(p, 'hex-info', 'Old friends');
  assert.match(p.text('hex-info'), /Attack the patrol30 metal, \d ships? to beat/);
});

test('with the patrol gone, the ship can be won back', async () => {
  const { p } = await thereAlone();
  assertStarts(p, 'hex-info', 'Old friends');
  assert.equal(p.text('map-quest-old-friends'), 'Win it back (Space)');
});

test('without a ship, the panel says that a quest\'s battle takes one', async () => {
  const { p, c } = await thereAlone();
  c.state.fleet = [];
  p.game.render();
  p.assertSays('campaign', 'You have no ships to fight with');
});

test('what an unvisited call is about stays a secret', async () => {
  const { p, c } = await campaign(), call = arkAt(p, c, 'call');
  call.quest = { id: 'lifeboat' };
  call.visited = false;
  c.state.ark = { row: call.row, col: call.col - 1 };
  p.game.campaign.pointAt(call);
  p.assertNeverSays('hex-info', 'Lifeboat');
});

/** The last duel is next, with more ships in the fleet than the ark has docks. */
async function lastDuel() {
  const { p, c } = await campaign(), patrol = arkAt(p, c, 'patrol');
  c.state.places = c.state.places.filter((x) => x !== patrol);
  c.state.fleet = Array.from({ length: c.rules.ark.docks + 2 }, () => ({ id: 'iron_swarm', crew: 5 }));
  c.state.quests = [{ id: 'last-duel', ship: 'kharr_raptor', step: 1, at: { ...c.state.ark }, until: 9, guards: [] }];
  p.game.render();
  return { p, c };
}

test('docks don\'t keep a ship away: a fleet can have more ships than the ark has docks', async () => {
  const { p, c } = await lastDuel();
  p.assertSays('fleet', `Your fleet, ${c.rules.ark.docks + 2} ships, ${c.rules.ark.docks} docks`);
});

test('a duel that is won is won, even if both ships are gone', async () => {
  const { p, c } = await lastDuel();
  p.press('Space');
  lose(p, 0, 1);
  assert.deepEqual(p.game.world!.winners(), []);
  p.assertSays('over', 'Battle won');
  assert.ok(p.html('id="over"').includes('--color-crew'), 'in the colour of a win');
  assert.equal(c.state.quests![0].step, 2);
});

test('names stand in all of a quest\'s texts and buttons', async () => {
  const { p, c } = await campaign(), call = arkAt(p, c, 'call'), planet = c.state.places.find((x) => c.kindOf(x).look === 'planet')!, card = c.rules.quests.list.find((q) => q.id === 'last-duel')!;
  c.state.terrain = []; // (what else is there would be told too)
  card.steps[1].fight!.name = 'Win the {ship} at {place}';
  card.steps[2].choose![0].name = 'Give the {ship} to {place}';
  card.failed = 'The {ship} has left {place}.';
  const q = { id: 'last-duel', ship: 'kharr_raptor', target: { row: planet.row, col: planet.col }, step: 1, at: { row: call.row, col: call.col }, until: c.state.turn, guards: [] };
  c.state.quests = [q];
  p.game.render();
  assert.equal(p.text('map-quest-last-duel'), `Win the Kharr Raptor at ${planet.name} (Space)`);
  q.step = 2;
  p.game.render();
  assert.equal(p.text('map-quest-last-duel-0'), `Give the Kharr Raptor to ${planet.name} (Space)`);
  p.game.campaign.onMap((x) => x.endTurn());
  p.assertSays('map-news', `The last duel: The Kharr Raptor has left ${planet.name}.`);
});

test('with two quests already, a call says that the ark can take on no more', async () => {
  const { p, c } = await campaign(), call = arkAt(p, c, 'call'), quest = { step: 0, at: { row: 0, col: 0 }, until: 9 };
  call.quest = { id: 'lifeboat' };
  c.state.quests = [{ ...quest, id: 'smugglers-run' }, { ...quest, id: 'old-friends', ship: 'mire_leech' }];
  haveMoved(p, c);
  p.assertSays('campaign', 'You have 2 quests already');
  assert.equal(p.text('map-end'), 'End turn (Enter)');
});

test('a call that is over says that nobody is calling any more', async () => {
  const { p, c } = await campaign(), call = arkAt(p, c, 'call');
  delete call.quest;
  haveMoved(p, c);
  p.assertSays('hex-info', 'Nobody is calling any more');
  assert.equal(p.text('map-end'), 'End turn (Enter)');
});

test('the crew flies in the player\'s place, if they say so', async () => {
  const { p, c } = await campaign();
  p.game.campaign.setWhoFlies('crew');
  assert.doesNotMatch(p.text('fleet'), /You\b/);
  arkAt(p, c, 'planet');
  p.press('Space');
  assert.equal(p.game.playerName(0), 'Wing 1');
  const { x, y } = p.game.world!.ships[0];
  p.tick(120);
  assert.notDeepEqual([p.game.world!.ships[0].x, p.game.world!.ships[0].y], [x, y]);
  assert.ok(!p.game.fightCrowd!.some((s) => s.human));
});

test('a battle that is left half way waits on the map', async () => {
  const { p, c } = await campaign();
  arkAt(p, c, 'planet');
  p.press('Space');
  p.tick(30);
  p.press('Escape');
  p.assertSays('pause', 'Leave the battle');
  p.game.quitMatch();
  assert.equal(p.game.state, 'menu');
  p.tick(60);
  p.press('Enter');
  assert.deepEqual(p.buttons('map-panel').slice(0, 1), ['Fly the battle (Space)']);
  p.tick(60);
  p.press('Space');
  assert.equal(p.game.state, 'playing');
});

/** The ark is where the flagship is, with its escorts all in the fight. */
async function atTheFlagship() {
  const { p, c } = await campaign();
  c.state.ark = { ...c.state.flagship };
  c.state.escorts.length = 2; // (all in the fight from the start)
  p.game.render();
  return { p };
}
/** The flagship and its escorts have been beaten, and the result is up. */
async function flagshipBeaten() {
  const s = await atTheFlagship();
  s.p.press('Space');
  const { ships, sides } = s.p.game.world!;
  lose(s.p, ...ships.flatMap((_, i) => (sides[i] ? [i] : [])));
  return s;
}

test('where the flagship is, the map offers to attack it', async () => {
  const { p } = await atTheFlagship();
  assert.ok(p.buttons('map-panel')[0].startsWith('Attack the flagship'));
});

test('the flagship is stronger than the ship that it is made of', async () => {
  const { p } = await atTheFlagship();
  p.press('Space');
  assert.ok(p.game.world!.ships[3].cfg.crew > 100);
});

test('beating the flagship wins the campaign', async () => {
  const { p } = await flagshipBeaten();
  assertStarts(p, 'over', 'The galaxy is free!');
  assert.equal(p.buttons('over')[0], 'New campaign (Enter)');
});

test('after a campaign that is won, the menu offers a new one', async () => {
  const { p } = await flagshipBeaten();
  p.game.showMenu();
  assertStarts(p, 'campaign-panel', 'A new campaign');
  p.tick(60);
  p.press('Enter');
  assert.equal(p.game.campaign.run!.state.turn, 1);
});

/** The alarm is full, the flagship is four hexes off and knows where the ark is, and the cursor is on it. */
async function alarmFull() {
  const { p, c } = await campaign(), { row, col } = c.state.ark;
  Object.assign(c.state, { places: [], terrain: [], alarm: c.rules.alarm.max, flagship: { row, col: col + 4 }, spotted: { row, col } });
  p.game.campaign.pointAt(c.state.flagship);
  return { p, c };
}
/** The turn has ended, the flagship has set out, and the cursor is on it. */
async function flagshipHunting() {
  const s = await alarmFull();
  s.p.game.campaign.onMap((x) => x.endTurn());
  s.p.game.campaign.pointAt(s.c.state.flagship);
  return s;
}
/** Four turns on, it is where the ark is. */
async function caughtByTheFlagship() {
  const s = await flagshipHunting(), { p, c } = s;
  for (let i = 0; i < 4; i++) { assert.equal(c.state.battle, null); p.game.campaign.onMap((x) => x.endTurn()); }
  return s;
}

test('with the alarm full, the panel warns that the flagship is about to leave home', async () => {
  const { p } = await alarmFull();
  assertStarts(p, 'hex-info', 'The flagshipThe alarm is full: it leaves home');
});

test('the news tells that the flagship has left home', async () => {
  const { p } = await flagshipHunting();
  p.assertSays('map-news', 'The alarm is full: the flagship has left home to hunt you down!');
});

test('the panel tells that the flagship hunts the ark, and where it is headed', async () => {
  const { p } = await flagshipHunting();
  assertStarts(p, 'hex-info', 'The flagshipIt has left home, and it hunts the ark.');
  p.assertSays('hex-info', 'Headed forthe ark, 4 turns away');
});

test('a hunted ark can still end its turn', async () => {
  const { p } = await flagshipHunting();
  assert.ok(p.text('map-end').startsWith('End turn'));
});

test('the news and the panel tell that the flagship has caught the ark', async () => {
  const { p } = await caughtByTheFlagship();
  p.assertSays('map-news', 'The flagship has caught the ark!');
  assertStarts(p, 'hex-info', 'Caught!The flagship has caught the ark.');
});

test('a flagship that has caught the ark still has no scans counted', async () => {
  const { p, c } = await caughtByTheFlagship();
  assert.equal([...p.html('id="hex-info"').matchAll(/Scans: \d of 2/g)].length, c.state.escorts.filter((id) => c.scansOf(id)).length);
});

test('Space flies the battle with a flagship that has caught the ark', async () => {
  const { p, c } = await caughtByTheFlagship();
  assert.ok(p.buttons('map-panel')[0].startsWith('Fly the battle'));
  p.press('Space');
  assert.deepEqual([p.game.state, c.state.battle], ['playing', 'flagship']);
});

/** A turn has just ended with the flagship catching an ark that has no ship. A duel and a battle of this campaign came before. */
async function arkLost() {
  const { p, c } = await campaign(), cues: string[] = [], cleared = { ships: false };
  p.game.playResult = (cue) => cues.push(cue);
  p.game.tally = withResult(forThese(NO_TALLY, ['a', 'b']), 0); // a duel before the campaign
  arkAt(p, c, 'planet'); // a battle before it, which isn't what the result is about
  p.press('Space');
  lose(p, ...p.game.world!.ships.keys());
  p.tick(60);
  p.press('Enter');
  const { state } = p.game.campaign.run!, { row, col } = state.ark;
  Object.assign(state, { alarm: c.rules.alarm.max, fleet: [], places: [], terrain: [], flagship: { row, col: col + 1 }, hunt: { goal: { row, col } } });
  p.game.render();
  p.game.renderer.reset = () => { cleared.ships = true; };
  p.press('Enter');
  return { p, cues, cleared };
}

test('an ark with no ship left that the flagship catches is lost without a battle', async () => {
  const { p } = await arkLost();
  assertStarts(p, 'over', 'The ark is lostThe flagship finished it on turn 2.');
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

test('Enter and Esc leave the map alone while the ships to build are listed', async () => {
  const { p, c } = await campaign();
  p.game.campaign.showList('ships');
  arkAt(p, c, 'planet');
  p.press('Enter');
  p.press('Space');
  assert.equal(c.state.battle, null);
  assert.deepEqual([c.state.turn, p.game.campaign.list], [1, 'ships']);
  p.press('Escape');
  assert.deepEqual([p.game.overlay, p.game.campaign.list], ['campaign', null]);
});

const NO_SHIPS = 'You have no ships to fight with. Build one first.';
/** At a derelict with no ship in the fleet. `ambush` is who lies in wait for who boards it. */
async function derelictWithoutShips(ambush: string[] = []) {
  const { p, c } = await campaign();
  c.state.fleet = [];
  const derelict = arkAt(p, c, 'derelict');
  derelict.guards[1] = ambush;
  p.game.render();
  return { p, c };
}

for (const [what, ambush] of [['nobody lies in wait', []], ['ships lie in wait', ['iron_swarm']]] as const) {
  test(`without a ship, what may be guarded is not offered, also where ${what}`, async () => {
    const { p, c } = await derelictWithoutShips([...ambush]);
    p.assertSays('map-panel', NO_SHIPS);
    assert.equal(p.buttons('map-panel').some((b) => b.startsWith('Board it')), false);
    assert.equal(c.act(1), null);
  });
}

test('without a ship, what nobody guards is still offered', async () => {
  const { p } = await derelictWithoutShips(['iron_swarm']);
  assert.ok(p.buttons('map-panel')[0].startsWith('Strip it for metal'));
});

test('without a ship, the panel of the flagship says why it can\'t be attacked', async () => {
  const { p, c } = await derelictWithoutShips(['iron_swarm']);
  c.state.ark = { ...c.state.flagship };
  p.game.campaign.pointAt(c.state.ark);
  p.assertSays('map-panel', NO_SHIPS);
});

/** A patrol beside the ark is all there is on the map, and the cursor is on it. */
async function patrolBeside({ ships = true } = {}) {
  const { p, c } = await campaign(), [patrol] = c.patrols, { row, col } = c.state.ark;
  Object.assign(patrol, { row, col: col + 1 });
  Object.assign(c.state, { places: [patrol], terrain: [] });
  const { fleet } = c.state;
  if (!ships) c.state.fleet = [];
  p.game.campaign.pointAt(patrol);
  return { p, c, fleet };
}

test('without a ship, the panel says why ships of the Dominion can\'t be attacked or passed', async () => {
  const { p } = await patrolBeside({ ships: false });
  p.assertSays('map-panel', 'You have no ships to fight them with, and the ark can\'t get past them.');
  assert.equal(p.buttons('map-panel').some((b) => /^(Move|Attack)/.test(b)), false);
});

test('the button on ships of the Dominion attacks them from beside them', async () => {
  const { p } = await patrolBeside();
  assert.ok(p.buttons('map-panel')[0].startsWith('Attack the patrol'));
  p.press('Space');
  assert.equal(p.game.state, 'playing');
});

test('once the ark has a ship again, the button on ships of the Dominion is back', async () => {
  const { p, c, fleet } = await patrolBeside({ ships: false });
  c.state.fleet = fleet;
  p.game.render();
  assert.ok(p.buttons('map-panel')[0].startsWith('Attack the patrol'));
  p.press('Space');
  assert.equal(p.game.state, 'playing');
});

/** The flagship beside the ark is all there is on the map, unseen, and the cursor is on it. The ark has no ship. */
async function flagshipBeside() {
  const { p, c } = await campaign(), { row, col } = c.state.ark, { fleet } = c.state;
  Object.assign(c.state, { places: [], terrain: [], flagship: { row, col: col + 1 }, seen: [], fleet: [] });
  p.game.campaign.pointAt(c.state.flagship);
  return { p, c, fleet };
}

test('without a ship, the panel says why the flagship can\'t be attacked from beside it', async () => {
  const { p } = await flagshipBeside();
  p.assertSays('map-panel', 'You have no ships to fight them with');
});

test('the flagship can be attacked from beside it, once the ark has ships again', async () => {
  const { p, c, fleet } = await flagshipBeside();
  c.state.fleet = fleet;
  p.game.render();
  assert.ok(p.buttons('map-panel')[0].startsWith('Attack the flagship'));
  p.press('Space');
  assert.deepEqual([p.game.state, c.state.battle], ['playing', 'flagship']);
});

test('ships that the ark runs into are shown on the map first, and fought from there', async () => {
  const { p, c } = await campaign(), [patrol] = c.patrols, { row, col } = c.state.ark;
  Object.assign(patrol, { row, col: col + 1 });
  Object.assign(c.state, { places: [patrol], terrain: [], seen: [] });
  p.game.campaign.pointAt(patrol);
  assert.ok(p.buttons('map-panel')[0].startsWith('Move here'));
  p.press('Space');
  assert.deepEqual([p.game.overlay, p.game.state], ['campaign', 'between']);
  p.assertSays('map-panel', 'Ships of the Dominion are in the ark\'s way!');
  assert.ok(p.buttons('map-panel')[0].startsWith('Fly the battle'));
  p.press('Space');
  assert.equal(p.game.state, 'playing');
});

/** The panel shows a planet in the middle of the map with three guards, of whom two fight at a time. */
async function atGarrison(): Promise<BareGame> {
  const { p, c } = await campaign(), planet = arkAt(p, c, 'planet');
  Object.assign(planet, { col: 6, guards: planet.guards.map(() => ['iron_swarm', 'chrome_raider', 'mire_leech']) });
  Object.assign(c.rules, { enemyWing: { two: 0.5, three: 0.85 } });
  c.state.places = [planet];
  c.state.ark = { row: planet.row, col: 5 };
  p.game.campaign.pointAt(planet);
  return p;
}

/** The ships in the panel, as [their ids, whether they are dimmed]. */
const shipsShown = (p: BareGame): [string, boolean][] => [...p.html('id="hex-info"').matchAll(/<li data-tip-ship="(\w+)"[^>]*class="([^"]*)"/g)].map(([, id, look]) => [id, look.split(' ').includes('opacity-60')]);

test('the panel says how many ships fight at once', async () => {
  const p = await atGarrison();
  assert.equal(p.text('at-once'), 'Two of three fight at a time, against three of yours');
});

test('the ships that wait are dimmed, after those that fight', async () => {
  assert.deepEqual(shipsShown(await atGarrison()), [['iron_swarm', false], ['chrome_raider', false], ['mire_leech', true]]);
});

test('a screen reader hears how many fight at a time', async () => {
  const p = await atGarrison();
  p.assertSays('announcer', 'Mire Leech. Two of three fight at a time, against three of yours.');
});

test('the flagship has no stat card, which would be of an ordinary ship of its kind', async () => {
  const { p, c } = await campaign();
  p.game.campaign.pointAt(c.state.flagship);
  const [, ships] = p.html('id="hex-info"').split('Ships there');
  assert.equal([...ships.matchAll(/<li[^>]* title=/g)].length, 1 + c.state.escorts.length);
  assert.equal([...ships.matchAll(/data-tip-ship/g)].length, c.state.escorts.length);
});

/** A campaign is kept, and the rules were then tweaked so that its map doesn't fit them. `text` is what was kept and `own` the rules before. */
async function tweakedAway() {
  const { p } = await campaign(), { game } = p, text = localStorage.getItem(KEPT), own = game.config;
  game.showMenu();
  play(p, { ...own, campaign: { ...own.campaign, map: { ...own.campaign.map, width: 15 } } });
  return { p, game, text, own };
}

test('the menu says that a campaign doesn\'t fit the rules in use, and how to go on with it', async () => {
  const { p } = await tweakedAway();
  p.assertSays('campaign-panel', 'doesn\'t fit the ships and rules in use now. It stays kept: if your tweaks have changed since, put them back ', 'If not, the game itself has changed.');
});

test('a campaign that the rules in use don\'t allow stays kept, and Enter does not go on with it', async () => {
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

test('a battle won while a tweak takes a ship away: the campaign is kept, not begun again', async () => {
  const { p, c } = await campaign(), { game } = p, planet = arkAt(p, c, 'planet'), own = game.config;
  p.press('Space');
  lose(p, ...planet.guards[0].map((_, i) => 3 + i));
  const text = localStorage.getItem(KEPT);
  game.ownConfig = { ...game.ownConfig, ships: own.ships.filter((s) => s.id !== 'chrome_raider') }; // (it waits for the next match)
  game.startMatch();
  assert.deepEqual([game.overlay, localStorage.getItem(KEPT)], ['menu', text]);
});

test('with storage that takes nothing the campaign lasts until the page closes', async (t) => {
  const { p, c } = await campaign(), { game } = p, own = game.config;
  t.mock.method(localStorage, 'setItem', () => { throw new Error('full'); });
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
  const { p } = await campaign(), { game } = p;
  game.showMenu();
  game.connectOnline({ send() {}, close() {} } as unknown as NetLink, 0, 'TEST');
  return { p, game };
}

test('online play leaves the campaign', async () => {
  const { game } = await online();
  assert.equal(game.mode, 'duel');
});

test('online play doesn\'t offer the campaign', async () => {
  const { game } = await online();
  assert.ok(!game.modes.includes('campaign'));
  game.setMode('campaign');
  assert.equal(game.mode, 'duel');
});

test('a host\'s tweaks count in the campaign after online play', async () => {
  const { p, game } = await online(), ships = game.config.ships.filter((s) => s.id !== 'chrome_raider');
  game.setMode('campaign');
  game.ownConfig = { ...game.ownConfig, ships }; // as applyTweaks does
  game.useGameConfig(game.ownConfig);
  game.leaveOnline();
  assert.equal(game.mode, 'campaign');
  p.assertSays('campaign-panel', 'doesn\'t fit');
});

test('holding "Give it up" ends the campaign, and the menu offers the ways to set off on another', async () => {
  const { p, c } = await campaign(), { game } = p;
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

/** Every hex has been seen. `headed` puts the cursor on a place and returns what the panel says of it. */
async function patrolsInSight() {
  const { p, c } = await campaign(), mine = c.state.places.find((x) => x.kind === 'mine')!, [patrol, other] = c.patrols;
  c.state.seen.push(...hexesOf(c.rules.map).keys());
  const headed = (at: Place) => { p.game.campaign.pointAt(at); return p.text('hex-info'); };
  return { p, c, mine, patrol, other, headed };
}
/** A mine of the ark's that the second patrol raids, `n` turns away. */
async function raided() {
  const s = await patrolsInSight(), { c, mine, other } = s;
  Object.assign(mine, { held: true, guards: [[]] });
  Object.assign(other, { raid: true, goal: { row: mine.row, col: mine.col } });
  return { ...s, n: turnsOf(c, other) };
}

test('the panel says that ships are headed for empty space and when they get there, to a screen reader too', async () => {
  const { p, patrol, headed } = await patrolsInSight();
  assert.match(headed(patrol), /Headed forempty space, \d+ turns? away/);
  assert.match(p.text('announcer'), /Headed for empty space, \d+ turns? away\./);
});

test('a goal that nobody has seen is unexplored space', async () => {
  const { p, c, patrol, headed } = await patrolsInSight();
  c.state.seen = [patrol.row * c.rules.map.width + patrol.col];
  headed(patrol);
  p.assertSays('hex-info', 'Headed forunexplored space');
});

test('a goal that is a place is told by its name', async () => {
  const { p, mine, patrol, headed } = await patrolsInSight();
  Object.assign(mine, { row: patrol.goal!.row, col: patrol.goal!.col });
  headed(patrol);
  p.assertSays('hex-info', `Headed for${mine.name}, `);
});

test('ships that are at a goal now are not told of as a place, as they go on', async () => {
  const { p, patrol, other, headed } = await patrolsInSight();
  Object.assign(other, patrol.goal);
  headed(patrol);
  p.assertSays('hex-info', 'Headed forempty space');
});

test('the panel says when ships are headed for the ark', async () => {
  const { c, patrol, headed } = await patrolsInSight();
  patrol.goal = { ...c.state.ark };
  assert.match(headed(patrol), /Headed forthe ark, \d+ turns? away/);
});

test('the panel says when ships go where they last saw the ark', async () => {
  const { p, c, patrol, headed } = await patrolsInSight();
  const at = patrol.goal!;
  c.state.trail = patrol.goal = at;
  headed(patrol);
  p.assertSays('hex-info', 'Headed forwhere it last saw the ark');
});

test('raiders say which place they come for, and when they get there', async () => {
  const { p, mine, other, headed, n } = await raided();
  headed(other);
  p.assertSays('hex-info', `${mine.name}, ${n} turn`);
});

test('a place that raiders come for says when they get there', async () => {
  const { p, c, mine, headed, n } = await raided();
  headed(mine);
  p.assertSays('hex-info', `raiders get here in ${n} turn`);
  assert.match(factOf(c, mine)!.text, /^Raid in \d+$/);
});

test('raiders say the place that they come for also with the ark there', async () => {
  const { p, c, mine, other, headed, n } = await raided();
  c.state.ark = { row: mine.row, col: mine.col };
  headed(other);
  p.assertSays('hex-info', `${mine.name}, ${n} turn`);
});

test('nobody knows of raiders out of sight', async () => {
  const { p, c, mine, headed } = await raided();
  c.state.seen = [mine.row * c.rules.map.width + mine.col];
  headed(mine);
  p.assertSays('hex-info', 'Yours.');
});

/** A patrol has just caught the ark, as its turn ended. */
async function caughtByAPatrol() {
  const { p, c } = await campaign(), [patrol] = c.patrols, { row, col } = c.state.ark;
  Object.assign(patrol, { row, col: col + 1, goal: { row, col } });
  c.state.places = [patrol];
  c.kindOf(patrol).options[0].guards!.chance = 0.5; // (as a mod may have it: they are here now)
  p.game.campaign.pointAt({ row: 0, col: 12 }); // (whatever the player was looking at)
  holdEnter(p);
  return { p, c, patrol };
}

test('ships that catch the ark are shown on the map first', async () => {
  const { p } = await caughtByAPatrol();
  assert.deepEqual([p.game.overlay, p.game.state], ['campaign', 'between']);
  p.assertSays('map-panel', 'Caught!', 'have caught the ark!');
  assert.ok(p.buttons('map-panel')[0].startsWith('Fight them off'));
});

test('the panel shows who has caught the ark', async () => {
  const { p, c, patrol } = await caughtByAPatrol();
  assert.equal(p.all('data-tip-ship').length, patrol.guards[0].length + c.state.fleet.length);
});

test('ships that have caught the ark are fought from the map', async () => {
  const { p, patrol } = await caughtByAPatrol();
  p.press('Space');
  assert.equal(p.game.state, 'playing');
  lose(p, ...patrol.guards[0].map((_, i) => 3 + i));
  assertStarts(p, 'over', 'Battle won');
});

test('the news of a turn: what was taken, who is on the way and who has caught the ark', () => {
  const ship = () => undefined;
  assert.equal(outcomeText({ taken: ['Rime', 'Iron Shoal'], raids: [{ place: 'Pyros', turns: 1 }], caught: false }, ship, []), 'The Dominion took Rime and Iron Shoal back. Raiders are headed for Pyros: 1 turn away.');
  assert.equal(outcomeText({ taken: [], raids: [], caught: false }, ship, []), '');
});

test('nothing on the map moves away from where it is going when a frame began before the last change', () => {
  assert.deepEqual([frameTime(500, 200), frameTime(500, 516), frameTime(500, 9000)], [0, 0.016, 0.1]);
});

test('the map fits its room, and the hex under the pointer is the one drawn there', () => {
  const map = { width: 14, height: 9 };
  for (const room of [{ width: 940, height: 620 }, { width: 400, height: 900 }, { width: 300, height: 200 }]) {
    const size = mapSize(map, room);
    assert.ok(size.width >= room.width && size.height >= room.height);
    for (const h of hexesOf(map)) {
      const { x, y, hex, flat } = placeOf(h, size);
      assert.ok(x - hex * 0.8 > 0 && x + hex * 0.8 < size.width && y - hex * flat > 0 && y + hex * flat < size.height);
      for (const [dx, dy] of [[0, 0], [0.4, -0.4], [-0.7, 0], [0, 0.8]]) assert.deepEqual(hexAt(map, size, x + dx * hex, y + dy * hex * flat), h);
    }
    assert.equal(hexAt(map, size, -size.hex, 0), null);
  }
});

test('a click on the fact over a place is a click on the place, also where it stands out over the hex behind', () => {
  const map = { width: 14, height: 9 }, size = mapSize(map, { width: 940, height: 620 }), places = [{ row: 0, col: 3 }, { row: 4, col: 6 }, { row: 8, col: 2 }];
  for (const p of places) {
    const { x, y, hex } = placeOf(p, size);
    for (const dx of [-0.5, 0, 0.5]) assert.deepEqual(hexAt(map, size, x + dx * hex, y - 0.8 * hex, places), p);
  }
  for (const h of hexesOf(map)) { const { x, y } = placeOf(h, size); assert.deepEqual(hexAt(map, size, x, y, places), h); }
});

test('the map lies tilted: its far side is smaller and flatter, its rows closer together and level', () => {
  const size = mapSize({ width: 14, height: 9 }, { width: 940, height: 620 }), at = (row: number, col = 0) => placeOf({ row, col }, size);
  for (let row = 1; row < 9; row++) assert.ok(at(row).hex > at(row - 1).hex && at(row).flat > at(row - 1).flat && at(row).flat < 1);
  for (let row = 2; row < 9; row++) assert.ok(at(row).y - at(row - 1).y > at(row - 1).y - at(row - 2).y);
  assert.equal(at(4, 0).y, at(4, 13).y);
  // What is in line on the map is in line on screen.
  const [a, b, c] = [at(0, 2), at(4, 2), at(8, 2)];
  assert.ok(Math.abs((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y)) < 1e-6);
});

test('the ark points where it goes on the map, straight up too', () => {
  const from = { x: 3, y: 3 }, way = (x: number, y: number) => headingTo(from, { x: 3 + x, y: 3 + y });
  assert.equal(way(0, 0), null);
  assert.deepEqual([way(0, -2), way(2, 0), way(0, 2)].map((a) => Math.round(toDegrees(radians(Number(a))))), [0, 90, 180]);
});

test('other ships get other pictures', async () => {
  const { p } = await campaign();
  let cleared = 0;
  p.game.portraits.clear = () => { cleared++; };
  play(p, { ...p.game.config, ships: [...p.game.config.ships] });
  assert.equal(cleared, 1);
});

test('a picture of what the GPU drew: the right way up, and as bright at its soft edges as inside', () => {
  const dim = Math.round(255 * 0.5 ** (1 / 2.2)); // half a white pixel over nothing
  const drawn = new Uint8Array([255, 0, 0, 255, 0, 0, 0, 0, dim, dim, dim, 128, 0, 0, 0, 0]); // two rows of two, the bottom one first
  assert.deepEqual([...asPicture(drawn, 2)], [255, 255, 255, dim, 0, 0, 0, 0, 255, 0, 0, 255, 0, 0, 0, 0]);
});

/** The list of what makes the ark better, with 20 metal aboard. */
async function arkList() {
  const { p, c } = await campaign();
  c.state.metal = 20;
  p.game.campaign.showList('ark');
  return { p, c };
}
/** With the plans of a smelter found, the bigger docks are bought for 15. There is no metal left for the faster drive. */
async function docksBought() {
  const s = await arkList();
  s.c.state.plans = ['smelter'];
  s.p.game.campaign.buyPart('docks');
  s.p.game.campaign.buyPart('drive');
  return s;
}

test('a screen reader hears what each improvement of the ark costs and does', async () => {
  const { p } = await arkList();
  p.assertSays('announcer', 'Each works at once, and for good. You have 20 metal.', ' Bigger docks, 15 metal: Room for two more ships in the fleet.');
});

test('the list of what makes the ark better tells the metal there is, and where rare parts come from', async () => {
  const { p } = await arkList();
  assertStarts(p, 'map-panel', 'Improve the arkDone');
  p.assertSays('map-panel', 'You have 20 metal. Rare parts are out there to be found.Second launch bay', 'Longer sensors');
});

test('a rare part is not listed before the ark has its plans', async () => {
  const { p } = await arkList();
  p.assertNeverSays('map-panel', 'Smelter');
});

test('buying says what the ark has now and what metal is left, to a screen reader too', async () => {
  const { p } = await docksBought();
  assertStarts(p, 'announcer', 'The ark has this now: Bigger docks. ');
  p.assertSays('announcer', 'You have 5 metal');
  p.assertNeverSays('announcer', 'Bigger docks, 15');
});

test('the list stays open after buying, with the part aboard and the rare part that has plans', async () => {
  const { p } = await docksBought();
  assert.equal(p.game.campaign.list, 'ark');
  p.assertSays('map-panel', 'You have 5 metal', 'Bigger docksRoom for two more ships in the fleetAboard', 'Smelter Rare');
});

test('Enter ends no turn while the ark\'s list is open, and Esc closes it', async () => {
  const { p, c } = await docksBought();
  p.press('Enter');
  assert.equal(c.state.turn, 1);
  p.press('Escape');
  assert.equal(p.game.campaign.list, null);
});

test('bigger docks show in the fleet', async () => {
  const { p } = await docksBought();
  p.press('Escape');
  p.assertSays('fleet', '3 of 8 docks');
});

/** A battle has just been won that makes every ship of the fleet an ace. */
async function acesMade() {
  const { p, c } = await campaign();
  for (const s of c.state.fleet) s.wins = 2;
  arkAt(p, c, 'planet');
  p.game.campaign.onMap((x) => x.act(0));
  const { sides } = p.game.world!;
  lose(p, ...sides.flatMap((side, i) => (side ? [i] : [])));
  p.tick(300);
  return { p };
}
/** Back on the map. `ship` is the first ace, whose perk is asked first. */
async function acesOnTheMap() {
  const { p } = await acesMade();
  p.press('Enter');
  const c = p.game.campaign.run!, [ship] = c.state.fleet;
  return { p, c, ship };
}
/** The first ace's perk was put off, then picked. */
async function perkPicked() {
  const s = await acesOnTheMap(), { p, c } = s;
  p.press('Escape');
  p.game.campaign.showList('ace');
  const [perk] = c.newAce!.perks;
  p.game.campaign.choosePerk(perk.id);
  return { ...s, perk };
}
/** And those of the two other aces. */
async function allPerksPicked() {
  const s = await perkPicked(), { p, c } = s;
  p.game.campaign.choosePerk(c.newAce!.perks[0].id);
  p.game.campaign.choosePerk(c.newAce!.perks[0].id);
  return s;
}

test('a battle that makes an ace says so', async () => {
  const { p } = await acesMade(), [ship] = p.game.campaign.run!.state.fleet;
  p.assertSays('battle-news', `is an ace now: ${ship.name}.`);
});

test('back on the map, the perks of a new ace are up', async () => {
  const { p } = await acesOnTheMap();
  assert.deepEqual([p.game.state, p.game.campaign.list], ['between', 'ace']);
});

test('the panel says whose perk is to be picked, to a screen reader too', async () => {
  const { p, ship } = await acesOnTheMap();
  assertStarts(p, 'map-panel', `★ ${ship.name}`);
  p.assertSays('map-panel', `★ ${ship.name}`, 'Later', `Your Iron Swarm. ${ship.name} is an ace. Pick a perk`);
  p.assertSays('announcer', 'is an ace. Pick a perk that is all its own.');
});

test('a perk that is put off is still on offer on the map', async () => {
  const { p, ship } = await acesOnTheMap();
  p.press('Escape');
  assert.ok(p.buttons('map-panel').includes(`Choose a perk for ${ship.name}`));
});

test('the perks are said to be for the next ace once one is picked, so a double click picks none for that one', async () => {
  const { p, c } = await perkPicked(), whose = [...p.html('id="map-panel"').matchAll(/data-for="([^"]*)"/g)].map(([, name]) => name);
  assert.deepEqual(whose, c.newAce!.perks.map(() => c.newAce!.ship.name));
});

test('the ace gets the perk that is picked, a screen reader hears it, and the next ace is up', async () => {
  const { p, ship, perk } = await perkPicked();
  assert.equal(ship.perk, perk.id);
  assertStarts(p, 'announcer', `${ship.name} has ${perk.name} now.`);
  assert.equal(p.game.campaign.list, 'ace');
});

test('after the last ace\'s perk the list closes', async () => {
  const { p } = await allPerksPicked();
  assert.equal(p.game.campaign.list, null);
});

test('the card of an ace with a perk has its name, and no count towards a first one', async () => {
  const { p, ship } = await allPerksPicked();
  p.assertSays('fleet', `★ Ace, Iron Swarm: ${ship.name}`);
  p.assertNeverSays('fleet', 'of 3 wins');
});

/** No place or quest is left that would bring a rare part. */
async function noRareParts() {
  const { p, c } = await campaign();
  c.state.places = c.state.places.filter((x) => !['shipyard', 'market'].includes(c.kindOf(x).look));
  c.state.called = ['tournament'];
  return { p, c };
}

test('nothing is said of rare parts where none can be found', async () => {
  const { p } = await noRareParts();
  p.game.campaign.showList('ark');
  p.assertNeverSays('map-panel', 'Rare parts');
});

test('a screen reader hears the list of ships to build', async () => {
  const { p, c } = await noRareParts();
  p.game.campaign.showList('ark');
  p.game.campaign.showList('ships');
  assertStarts(p, 'announcer', `Build ships. 3 of 6 docks are free. You have ${c.state.metal} metal`);
});

test('a ship that comes in for one that is lost has won the battle too', async () => {
  const { p, c } = await campaign();
  c.state.fleet.push({ id: 'iron_swarm', crew: 8 }, { id: 'iron_swarm', crew: 8 });
  arkAt(p, c, 'planet');
  p.game.campaign.onMap((x) => x.act(0));
  p.strike(1);
  const w = p.game.world!, { sides } = w, ours = () => w.ships.filter((s) => s.side === 0);
  for (const s of w.ships) s.invuln = 99;
  p.tickUntil(() => ours().some((s) => s.nth === 3), 1200);
  for (const s of ours()) s.invuln = 99;
  p.destroy(...sides.flatMap((side, i) => (side ? [i] : [])));
  p.tick(300);
  assert.deepEqual(p.game.campaign.run!.state.fleet.map((s) => s.wins), [1, 1, 1, undefined]);
});

/** A campaign that has every rare place there is. */
const withRare = () => campaign(undefined, 99);

/** The refugees are in sight, and the ark is elsewhere. */
async function refugeesInSight() {
  const { p, c } = await withRare();
  const fleet = c.state.places.find((x) => c.kindOf(x).look === 'refugees')!;
  c.uncover(fleet);
  p.game.campaign.pointAt(fleet);
  return { p, c };
}
/** The ark is among them. */
async function amongRefugees() {
  const s = await refugeesInSight();
  arkAt(s.p, s.c, 'refugees');
  return s;
}
/** They have been taken in. `crew` is what the ark had before. */
async function refugeesAboard() {
  const s = await amongRefugees(), { crew } = s.c.state;
  s.p.press('Space');
  return { ...s, crew };
}
/** A turn later, with the cursor two hexes off. */
async function slowedDown() {
  const s = await refugeesAboard(), { p, c } = s;
  p.press('Enter');
  const { row, col } = c.state.ark, far = hexesOf(c.rules.map).find((h) => h.row === row && Math.abs(h.col - col) === 2)!;
  p.game.campaign.pointAt(far);
  return s;
}

test('from afar, a refugee fleet does not tell who they are or what they bring', async () => {
  const { p } = await refugeesInSight();
  p.assertSays('map-panel', 'with all their lights on. Who are they?');
  p.assertNeverSays('hex-info', '40 crew');
});

test('among the refugees, the panel says what each choice brings', async () => {
  const { p } = await amongRefugees();
  p.assertSays('hex-info', 'Take them in40 crew, but the ark goes only 1 hex a turn for 3 turnsWish them lucka look at everything within 3 hexes');
});

test('taking the refugees in brings their crew, and slows the ark', async () => {
  const { p, c, crew } = await refugeesAboard();
  assert.equal(c.state.crew, crew + 40);
  assert.equal(p.text('map-news'), 'You got 40 crew. The ark goes only 1 hex a turn for 3 turns.');
});

test('a slowed ark says how far it can go, and for how long it is slow', async () => {
  const { p } = await slowedDown();
  p.assertSays('map-panel', 'Too far for this turn: the ark can go 1 more hex. It is slowed down for this turn and 2 more.');
});

test('in its last slow turn, the ark says so', async () => {
  const { p, c } = await slowedDown();
  c.state.slowed!.until = c.state.turn;
  p.game.render();
  p.assertSays('map-panel', 'It is slowed down for this turn.');
});

/** At a listening post. */
async function atAPost() {
  const { p, c } = await withRare(), post = arkAt(p, c, 'listeningPost');
  return { p, c, post };
}
/** The duel for it has been won. */
async function postWon() {
  const s = await atAPost();
  s.p.press('Space');
  s.p.game.startsIn = 0;
  lose(s.p, 1);
  return s;
}
/** Back on the map, at the post that the ark now holds. */
async function postHeld() {
  const s = await postWon();
  s.p.press('Enter');
  s.p.game.campaign.mapCursor = null;
  s.p.game.render();
  return s;
}

test('the panel tells what a listening post gives, and that it is fought for in a duel', async () => {
  const { p } = await atAPost();
  p.assertSays('hex-info', 'Take the posta look at everything within 3 hexes, 1 ship to beatA duelOnly the first ship of your fleet flies.Once it is yoursit hears every ship of the Dominion on the move');
});

test('only the first ship of the fleet fights for a listening post, without help from the ark', async () => {
  const { p, c } = await atAPost();
  p.press('Space');
  assert.deepEqual([c.battle!.teamFleets[0].length, p.game.setup!.help], [1, undefined]);
});

test('winning a listening post holds it, uncovers what lies around it and leaves the rest of the fleet', async () => {
  const { p, c, post } = await postWon();
  p.assertSays('battle-news', 'What lies around here is on the map now.');
  assert.ok(post.held);
  assert.equal(c.state.fleet.length, 3);
});

test('a post that the ark holds says what it hears', async () => {
  const { p, post } = await postHeld();
  p.assertSays('hex-info', post.name);
  p.assertSays('hex-info', 'Yours.It hearsevery ship of the Dominion on the move: a ? on the map.');
});

test('against more than one ship there is no duel, once raiders took a post back', async () => {
  const { p, post } = await postHeld();
  Object.assign(post, { held: false, guards: [['iron_swarm', 'iron_swarm']] });
  p.game.render();
  p.assertNeverSays('hex-info', 'A duel');
});

test('a duel for a place that neither ship comes home from has still won it, and says so', async () => {
  const { p, post } = await atAPost();
  p.press('Space');
  p.game.startsIn = 0;
  p.destroy(0, 1);
  assert.ok(post.held);
  assertStarts(p, 'over', 'Neither came home2 ships left.');
});

/** A beast's nest is in sight, and the ark is elsewhere. */
async function nestInSight() {
  const { p, c } = await withRare(), nest = c.state.places.find((x) => c.kindOf(x).look === 'nest')!;
  c.state.terrain = []; // (no ambush)
  c.uncover(nest);
  p.game.campaign.pointAt(nest);
  return { p, c, nest };
}
/** The ark is at the nest. */
async function atTheNest() {
  const s = await nestInSight();
  arkAt(s.p, s.c, 'nest');
  return s;
}
/** The fight for an egg is on. `beast` is its seat. */
async function fightingForAnEgg() {
  const s = await atTheNest();
  s.p.game.campaign.onMap((x) => x.act(1));
  return { ...s, beast: s.p.game.world!.ships.findIndex((x) => x.cfg.id === 'hive_kraken') };
}

test('one beast guards a nest, however many things there are to fight it for', async () => {
  const { c, nest } = await nestInSight();
  assert.deepEqual([guardsOf(c, nest), factOf(c, nest)!.text], [['hive_kraken'], '1 ship']);
});

test('from afar the panel tells how strong the beast of a nest is, not what it guards', async () => {
  const { p } = await nestInSight();
  p.assertSays('hex-info', 'Its crew1.2 times as many as usual');
  assert.doesNotMatch(p.text('hex-info'), /metal|blueprint/);
});

test('at a nest there are two things to fight the beast for', async () => {
  const { p } = await atTheNest();
  p.assertSays('hex-info', 'Fight it for the wrecks50 metal, 1 ship to beatFight it for an egg1 blueprint, 1 ship to beat');
});

test('the beast of a nest has a fifth more crew in battle than one that the ark builds', async () => {
  const { p, c, beast } = await fightingForAnEgg();
  assert.equal(p.game.world!.ships[beast].crew, Math.round(1.2 * c.builtOf('hive_kraken').crew));
});

test('taking an egg from the nest gives the blueprint, and the nest is gone', async () => {
  const { p, c, nest, beast } = await fightingForAnEgg();
  p.game.startsIn = 0;
  lose(p, beast);
  p.assertSays('battle-news', 'You can now build the Hive Kraken.');
  assert.ok(!c.state.places.includes(nest));
});

/** `says` gives a place these options, and returns what each says of itself. `guards` are those of another place, to make options of. */
async function optionsOfAPlace() {
  const { p, c } = await withRare(), place = c.state.places.find((x) => c.kindOf(x).look === 'refugees')!, kind = c.kindOf(place), [, base] = c.kindOf(c.state.places.find((x) => c.kindOf(x).look === 'nest')!).options;
  const says = (...options: CampaignOption[]) => { kind.options = options; place.guards = options.map((o) => (o.guards ? ['iron_swarm'] : [])); return options.map((o, i) => optionText(c, place, o, i)); };
  const { same: _, ...guards } = base.guards!;
  return { p, c, place, says, guards };
}
/** As above, with every place uncovered. */
async function optionsOnAKnownMap() {
  const s = await optionsOfAPlace();
  for (const p of s.c.state.places) s.c.uncover(p);
  return s;
}
/** An option that might be ambushed, and another with the same guards. */
const ambushed = (guards: Omit<NonNullable<CampaignOption['guards']>, 'same'>): CampaignOption[] => [{ name: '', guards: { ...guards, chance: 0.5, duel: true, platforms: 2 } }, { name: '', guards: { ...guards, same: true } }];

test('an option says that the ark goes nowhere, if it slows it that much', async () => {
  const { says } = await optionsOfAPlace();
  assert.deepEqual(says({ name: '', slows: { moves: 0, turns: 2 } }, { name: '', slows: { moves: 9, turns: 2 } }), ['but the ark goes nowhere for 2 turns', '']);
});

test('an option that would tell of places says so if there is nothing left to tell', async () => {
  const { says } = await optionsOnAKnownMap();
  assert.deepEqual(says({ name: '', tells: 2 }, { name: '', tells: 2, calms: 2.5 }), ['they know of nothing that you don\'t', '2.5 off the alarm']);
});

test('an option says what a convoy brings for each transport, what it uncovers and who escorts it', async () => {
  const { says, guards } = await optionsOnAKnownMap(), convoy = { transports: 3 };
  assert.deepEqual(says({ name: '', guards: { ...guards, convoy }, gives: { crew: 5 }, uncovers: 2 }), ['5 crew for each of the 3 transports that you stop and a look at everything within 2 hexes, escorted by 1 ship']);
});

test('an ambush is as uncertain for an option that has the same guards', async () => {
  const { says, guards } = await optionsOnAKnownMap();
  assert.deepEqual(says(...ambushed(guards)), ['perhaps an ambush', 'perhaps an ambush']);
});

test('the panel does not give an ambush away', async () => {
  const { p, c, place, says, guards } = await optionsOnAKnownMap();
  says(...ambushed(guards));
  c.uncover(place);
  p.game.campaign.pointAt(place);
  assert.doesNotMatch(p.text('hex-info'), /duel|Its crew|Defenses/);
});

/** The last battle, flown by the player, with rebels to come. `seat` is the first one's, `first` their name and `others` the ships of the rest. */
async function lastBattle() {
  const { p, c } = await campaign(), { game } = p;
  const kind = c.rules.places.find((k) => k.lastBattle?.rebels)!;
  c.state.places.push({ row: 0, col: 0, kind: kind.id, name: 'Ember', held: true, visited: true, guards: [[]] });
  c.state.ark = { ...c.state.flagship };
  c.state.escorts.length = 2; // (all in the fight from the start)
  const [ship, ...others] = c.rebels, first = game.shipById(ship)!.name;
  game.campaign.onMap((x) => x.attackFlagship(), false);
  game.startsIn = 0;
  const world = game.world!, seat = world.seats.findIndex((s) => s.joins);
  return { p, c, game, world, seat, first, others };
}
/** The first rebel has joined. */
async function rebelJoined() {
  const s = await lastBattle(), { p, world, seat } = s;
  for (const x of world.ships) x.invuln = 99;
  p.tickUntil(() => world.ships[seat].alive, 300);
  p.tick(2);
  return s;
}
/** The first rebel has been lost, the second has come, and the battle is won. `rebelSide` is the fleet that they were in, on the result. */
async function rebelLost() {
  const s = await rebelJoined(), { p, world, seat } = s;
  Object.assign(world.ships[seat], { shield: 0, invuln: 0, arriving: 0 });
  world.damageShip(world.ships[seat], 999);
  for (const s of world.ships) s.invuln = 99;
  p.tickUntil(() => world.ships[seat].alive, 600);
  lose(p, 3, 4, 5);
  const [rebelSide] = p.all('class="fleets').join().split('The Dominion');
  return { ...s, rebelSide };
}

test('a rebel who has yet to join the last battle is not in the HUD', async () => {
  const { p } = await lastBattle();
  p.assertNeverSays('hud', 'Rebel');
});

test('a rebel who joins the last battle has a name of their own', async () => {
  const { p, first } = await rebelJoined();
  p.assertSays('hud', `Rebel ${first}`);
});

test('rebels have a colour of their own', async () => {
  const { game, world } = await rebelJoined();
  assert.deepEqual(world.seats.flatMap(({ joins }, i) => (joins ? [game.colors[i]] : [])), [game.world!.game.render.rebelColor]);
});

test('a rebel who is lost is struck out on the result, and gone for good', async () => {
  const { c, rebelSide, first, others } = await rebelLost();
  assert.match(rebelSide, new RegExp(`class="[^"]*lost[^"]*"[^>]*>${first} \\((<!-- -->)?Rebel`));
  assert.deepEqual(c.state.rebels, others);
});

test('a rebel who lives is not struck out', async () => {
  const { game, rebelSide, others } = await rebelLost();
  assert.match(rebelSide, new RegExp(`class="cursor-help"[^>]*>${game.shipById(others[0])!.name} \\((<!-- -->)?Rebel`));
});

test('a rebel who never came is not in the result of the last battle', async () => {
  const { p, game, first, others } = await rebelJoined();
  lose(p, 3, 4, 5);
  const [rebelSide] = p.all('class="fleets').join().split('The Dominion');
  assert.ok(rebelSide.includes(`${first} (`));
  assert.ok(!rebelSide.includes(`${game.shipById(others[0])!.name} (`));
});

test('a hex in two storms, which a tweak can lay over each other, says so once', async () => {
  const { p, c } = await campaign(), storm = c.rules.terrain.find((t) => t.id === 'storm')!;
  const terrain = c.state.terrain!, lies = terrain.find((t) => t.kind === 'storm')!, at = lies.hexes.find((h) => c.terrain.every((t) => t.kind === 'storm' || !t.hexes.some((x) => sameHex(x, h))) && !c.placeAt(h))!;
  terrain.push(structuredClone(lies));
  c.state.seen.push(...hexesOf(c.rules.map).keys());
  assert.equal(c.terrainAt(at).length, 2);
  p.game.campaign.pointAt(at);
  assert.equal(p.text('hex-info').split(storm.name).length, 2);
  // The same at a place in both.
  const place = c.state.places.find((x) => c.terrainAt(x).length === 0 && !sameHex(x, c.state.ark))!;
  for (const t of terrain) if (t.kind === 'storm') t.hexes.push({ row: place.row, col: place.col });
  p.game.campaign.pointAt({ row: place.row, col: place.col });
  assert.equal(p.text('hex-info').split(storm.name).length, 2);
});

/** One ace in the fleet, and another who waits for a ship, with metal and crew to build it. */
async function planBWaiting() {
  const { p, c } = await campaign(), [first] = c.state.fleet;
  Object.assign(first, { name: 'Last Word', wins: 4, perk: 'battery' });
  c.state.fleet = [first];
  Object.assign(c.state, { waiting: [{ name: 'Plan B', wins: 10, perk: 'battery', more: ['reactor'] }], metal: 500, crew: 50 });
  p.game.render();
  return { p, c };
}
/** A ship has been built from the list, and Plan B flies it. */
async function planBFlies() {
  const s = await planBWaiting();
  s.p.game.campaign.showList('ships');
  s.p.game.campaign.held(`build ${s.c.state.blueprints[0]}`);
  return s;
}
/** The list is closed again. */
async function listClosed() {
  const s = await planBFlies();
  s.p.press('Escape');
  return s;
}
/** Plan B is owed a second perk, and the list that asks for it is up. */
async function secondPerk() {
  const s = await listClosed(), { p, c } = s;
  const [, ship] = c.state.fleet;
  ship.perks = ['engine'];
  p.game.campaign.showList('ace');
  return s;
}

test('the fleet shows who waits for a ship', async () => {
  const { p } = await planBWaiting();
  p.assertSays('fleet', '★ Plan B waits for a ship.');
});

test('the fleet shows how far an ace is from the next perk', async () => {
  const { p } = await planBWaiting();
  p.assertSays('fleet', '4/6');
});

test('a new ship goes to who waits for one, and the list says so as it stays open', async () => {
  const { p, c } = await planBWaiting();
  p.game.campaign.showList('ships');
  p.assertSays('map-panel', 'docks are free');
  p.game.campaign.held(`build ${c.state.blueprints[0]}`);
  assertStarts(p, 'map-panel', `Build shipsDonePlan B flies the Iron Swarm now. You have ${c.state.metal} metal`);
});

test('a screen reader hears who flies a new ship', async () => {
  const { p } = await planBFlies();
  p.assertSays('announcer', 'Plan B flies the');
});

test('the map says who flies a new ship, once the list is closed', async () => {
  const { p } = await listClosed();
  assert.equal(p.text('map-news'), 'Plan B flies the Iron Swarm now.');
});

test('the list of ships tells no old news the next time', async () => {
  const { p } = await listClosed();
  p.game.campaign.showList('ships');
  p.assertSays('map-panel', 'docks are free');
});

test('who waited has the new ship, and waits no more', async () => {
  const { p, c } = await listClosed();
  p.assertNeverSays('fleet', 'waits for a ship');
  const [, ship] = c.state.fleet;
  assert.equal(ship.name, 'Plan B');
});

test('an ace with enough battles picks another perk', async () => {
  const { p } = await secondPerk();
  p.assertSays('map-panel', 'Plan B has won 10 battles. Pick another perk for it.');
});

test('a pod that may bring an ace home is spoken of once the ark has pods', async () => {
  const { p, c } = await secondPerk();
  p.assertNeverSays('map-panel', 'get home in its pod');
  c.state.refits = ['pods'];
  p.game.render();
  p.assertSays('map-panel', 'If the ship is lost, it may get home in its pod.');
});
