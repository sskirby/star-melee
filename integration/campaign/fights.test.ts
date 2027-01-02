// The fights of a campaign, from the map to their results: the countdown, the Dominion's ships, the flagship and the final fight.
// In the real game (integration/support/campaign-game.ts). Its rules: unit/src/campaign/. Drawing, layout and clicks: e2e/campaign/campaign.*.spec.ts.
import { flyerInWords } from '../../src/match/flyers.ts';
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import type { BareGame } from '../support/bare-game.ts';
import { NO_SIDE } from '../../src/sim/world/sides.ts';
import type { Hex } from '../../src/maths/hex.ts';
import {
  arkAt,
  assertNoScansOfTheFlagship,
  campaign,
  fightTheFlagship,
  hasButton,
  holdEnter,
  inPlanetFight,
  lose,
  mapAfterTheWin,
  onNewMap,
  listedShips,
  planetWon,
  pressWhenReady,
  struckOut,
  theirSeats,
} from '../support/campaign-game.ts';
import type { Campaign } from '../../src/campaign/campaign.ts';
import type { Fight } from '../../src/sim/fight.ts';
import { unhurt } from '../../unit/src/sim/arena.ts';
import { arkAt as arkOn, arkBeside } from '../../unit/src/campaign/ark.set-up.ts';
import { asInABrowser } from '../support/bare-game.ts';
import { shipNumber } from '../../src/sim/world/seats.ts';

/** As a tweak may have it, every planet has defense platforms and a minefield of its own. */
function defendEveryPlanet(p: BareGame): void {
  const { defensePlatforms, minefield } = p.game.config.game.centralBody;
  defensePlatforms!.perPlanet = minefield!.share = 1;
}

for (const what of ['platforms', 'mines'] as const) {
  test(`a fight round a planet has no ${what} but the campaign's own`, async () => {
    const { p, c } = await campaign();
    defendEveryPlanet(p);
    const w = fightTheFlagship(p, c);
    assert.equal(w.theme.centralBody.kind, 'planet');
    assert.deepEqual(
      w[what].filter((x) => x.side === NO_SIDE),
      [],
    );
  });
}

/** A fight that has just begun with its countdown, and a key held down from before it. */
async function countingDown() {
  const { p, c } = await campaign({ countdown: true }),
    world = fightTheFlagship(p, c);
  p.down('KeyW'); // (held from before it starts, it counts from the first moment)
  return { p, c, world };
}
/** Four seconds into a fight, which was then left for the menu and gone back to from the map. A second and a half of its new countdown has gone by. */
async function resumedFight() {
  const { p } = await countingDown();
  p.tick(4 * 60);
  p.up('KeyW');
  p.game.quitMatch();
  p.game.startMatch(); // back to the map, where that fight is still on
  p.game.campaign.startFight();
  p.tick(90);
  return { p, world: p.game.world! };
}
/** A resumed fight that was paused in its countdown, gone on with, and left for the menu while it still counted. */
async function quitInTheCountdown() {
  const { p } = await resumedFight();
  p.press('Escape');
  p.tick(300);
  p.press('Escape');
  p.game.quitMatch();
  return { p };
}
/** What the countdown says, or '' when there is none. */
const counted = (p: BareGame) => (p.shows('countdown') ? p.text('countdown') : '');

/** Plays this many frames, and notes for each what the countdown said, and whether the fight's time had begun. */
function watched(p: BareGame, world: Fight, frames: number) {
  return Array.from({ length: frames }, () => {
    const seen = { says: counted(p), going: world.time > 0 };
    p.tick();
    return seen;
  });
}
/** What the countdown said, each time that it said something else. */
const inTurn = (frames: { says: string }[]) => frames.map((f) => f.says).filter((says, i, all) => says !== all[i - 1]);

test('a fight that the player flies counts down from 3, with everything standing still until it says Go!', async () => {
  const { p, world } = await countingDown(),
    frames = watched(p, world, 4 * 60);
  for (const { says, going } of frames) assert.equal(going, !['3', '2', '1'].includes(says), `at "${says}"`);
  assert.deepEqual(inTurn(frames), ['3', '2', '1', 'Go!', '']);
  assert.ok(Math.abs(world.time - 1) < 0.05, 'three seconds of the four went by first');
});

test('leaving a fight after its countdown leaves none on the screen', async () => {
  const { p } = await countingDown();
  p.tick(4 * 60);
  p.game.quitMatch();
  assert.ok(!p.shows('countdown'));
});

test('a countdown is not shown over the pause menu', async () => {
  const { p } = await resumedFight();
  p.press('Escape');
  assert.equal(p.game.state, 'paused');
  assert.ok(!p.shows('countdown'));
});

test('the countdown begins again after a pause, as the fingers have left the keys', async () => {
  const { p, world } = await resumedFight();
  p.press('Escape');
  p.tick(300);
  p.press('Escape');
  assert.equal(p.text('countdown'), '3');
  assert.equal(world.time, 0);
});

test("the menu's demo does not wait for the countdown of a fight that was left", async () => {
  const { p } = await quitInTheCountdown(),
    demo = p.game.world!,
    before = demo.time;
  p.tick(30);
  assert.ok(demo.time > before);
});

test('a fight that the crew flies has no countdown', async () => {
  const { p } = await quitInTheCountdown();
  p.game.startMatch();
  p.game.campaign.startFight(true);
  assert.ok(!p.shows('countdown'));
  p.tick(2);
  assert.ok(p.game.world!.time > 0);
});

/** Play this many frames as a browser does, which also counts them for the report. */
function browserFrames(p: BareGame, n: number): void {
  for (let i = 0; i < n; i++) {
    p.game.frame(p.game.last + 1000 / 60);
    p.tick();
  }
}
/** The first moment of a fight with the flagship, whose countdown the config gives this many seconds. It can be run frame by frame as a browser does. */
async function countdownOf(t: TestContext, countdown: number): Promise<BareGame> {
  asInABrowser(t);
  const { p, c } = await onNewMap(7, { tweaks: { 'config/campaign.json': { countdown } }, countdown: true });
  fightTheFlagship(p, c);
  return p;
}

test('the countdown lasts as long as the config says, and is no part of the play that is reported', async (t) => {
  const p = await countdownOf(t, 2);
  assert.equal(p.text('countdown'), '2');
  browserFrames(p, 60);
  assert.equal(p.game.matchStats!.frames, 0);
  browserFrames(p, 90);
  assert.ok(p.game.matchStats!.frames >= 29 && p.game.matchStats!.frames <= 31);
});

test('with a countdown of 0 seconds the fight begins at once', async (t) => {
  const p = await countdownOf(t, 0);
  assert.ok(!p.shows('countdown'));
  p.tick(2);
  assert.ok(p.game.world!.time > 0);
});

/** There is no terrain but a star, in the hex to the left of this one. */
function starBeside(c: Campaign, { row, col }: Hex): void {
  c.state.terrain = [{ kind: 'star', hexes: [{ row, col: col - 1 }] }];
}

test('a fight beside a star is flown around one, and so is its replay', async () => {
  const { p, c } = await campaign(),
    planet = arkAt(p, c, 'planet');
  starBeside(c, planet);
  p.press('Space');
  assert.equal(p.game.world!.theme.centralBody.kind, 'star');
  assert.equal(p.game.setup!.options.theme, p.game.world!.theme);
});

test('Space at a guarded planet begins a fight of the whole fleet against its guards', async () => {
  const { p, foes } = await inPlanetFight(),
    { game } = p;
  assert.deepEqual([game.state, game.overlay, game.world!.ships.length], ['playing', null, 3 + foes]);
});

test('in a fight the player is "You", and the rest of the fleet are wings', async () => {
  const { p } = await inPlanetFight(),
    { game } = p;
  assert.deepEqual(game.world!.ships.map((_, i) => flyerInWords(game, shipNumber(i))).slice(0, 4), [
    'You',
    'Wing 2',
    'Wing 3',
    'Dominion 1',
  ]);
  assert.deepEqual(game.flyers.crowd!.map((x) => x.human).slice(0, 4), [true, false, false, false]);
});

test('a fight won says how many ships are left, and which was lost', async () => {
  const { p } = await planetWon();
  p.assertStarts('over', 'Fight won2 ships left.You got ');
  p.assertSays('over', 'You got ', 'You lost the Chrome Raider.');
});

test('the result of a fight lists both fleets', async () => {
  const { p } = await planetWon();
  p.assertSays('over', 'Your fleet', 'The Dominion');
});

test('the result of a fight says how much crew it cost a ship that came home', async () => {
  const { p } = await planetWon();
  p.assertSays('over', 'Iron Swarm 8 to 5Chrome RaiderStarwing Brawler');
});

test("the result of a fight says nothing of the crew of the enemy's ships", async () => {
  const { p, c, foes } = await planetWon(),
    theirs = listedShips(p).slice(3);
  assert.equal(theirs.length, foes);
  assert.deepEqual(
    theirs.filter((ship) => !c.ships.some((s) => s.name === ship)),
    [],
  );
});

test('a line may break between a name and the crew that the fight cost, not within those numbers', async () => {
  const { p } = await planetWon();
  assert.ok(p.html('id="over"').includes('Iron Swarm <span class="whitespace-nowrap'));
});

test('what hits a ship behind the result changes nothing about what the fight cost', async () => {
  const { p } = await planetWon();
  p.game.world!.ships[0].crew = 2;
  p.game.render();
  p.assertSays('over', 'Iron Swarm 8 to 5');
});

test('a ship that came home short of crew is not struck out if it is destroyed behind the result', async () => {
  const { p } = await planetWon();
  p.strike(0);
  p.tick(60);
  p.game.render();
  assert.equal(p.game.world!.ships[0].alive, false);
  assert.equal(struckOut(p)[0], 'Chrome Raider', 'the first that is lost is the second of the fleet');
});

test('a ship that came home unhurt is not struck out if it is destroyed behind the result', async () => {
  const { p } = await planetWon();
  p.strike(2);
  p.tick(60);
  p.game.render();
  assert.deepEqual([p.game.world!.ships[2].alive, struckOut(p).includes('Starwing Brawler')], [false, false]);
});

test('the result of a fight offers the map and the menu', async () => {
  const { p } = await planetWon();
  assert.deepEqual(p.buttons('over').slice(0, 2), ['To the map (Enter)', 'To the menu (Esc)']);
});

test('a ship that is lost in a fight is gone, and those left keep the crew that they have', async () => {
  const { c } = await planetWon();
  assert.deepEqual(c.state.fleet, [
    { id: 'iron_swarm', crew: 5, wins: 1 },
    { id: 'starwing_brawler', crew: c.state.fleet[1].crew, wins: 1 },
  ]);
});

test('Enter on the result goes back to the map, where nobody of the fight is left', async () => {
  const { p } = await mapAfterTheWin();
  assert.equal(p.game.overlay, 'campaign');
  assert.deepEqual(p.game.flyers.names, ['', '']);
});

test('a planet that is won is held', async () => {
  const { p, planet } = await mapAfterTheWin();
  p.assertStarts('hex-info', planet.name);
  p.assertSays('hex-info', planet.name, 'Yours.');
});

test('the map tells what came of a fight', async () => {
  const { p } = await mapAfterTheWin();
  p.assertStarts('map-news', 'You got');
});

test('a fight that nobody survives says so, and the way is clear', async () => {
  const { p, c, planet } = await inPlanetFight();
  lose(p, ...p.game.world!.ships.keys());
  p.assertStarts('over', 'Nobody is leftThe ark falls back, without a ship left. Build more.');
  assert.deepEqual([c.state.fleet, planet.guards[0], planet.ours], [[], [], false]);
});

test("the crew flies in the player's place, if they say so", async () => {
  const { p, c } = await campaign();
  p.game.campaign.setWhoFlies('crew');
  assert.doesNotMatch(p.text('fleet'), /You\b/);
  arkAt(p, c, 'planet');
  p.press('Space');
  assert.equal(flyerInWords(p.game, shipNumber(0)), 'Wing 1');
  const { x, y } = p.game.world!.ships[0];
  p.tick(120);
  assert.notDeepEqual([p.game.world!.ships[0].x, p.game.world!.ships[0].y], [x, y]);
  assert.ok(!p.game.flyers.crowd!.some((s) => s.human));
});

test('a fight that is left half way waits on the map', async () => {
  const { p, c } = await campaign();
  arkAt(p, c, 'planet');
  p.press('Space');
  p.tick(30);
  p.press('Escape');
  p.assertSays('pause', 'Leave the fight');
  p.game.quitMatch();
  assert.equal(p.game.state, 'menu');
  p.tick(60);
  p.press('Enter');
  assert.deepEqual(p.buttons('map-panel').slice(0, 1), ['Start the fight (Space)']);
  p.tick(60);
  p.press('Space');
  assert.equal(p.game.state, 'playing');
});

/** The ark is where the flagship is, with its escorts all in the fight. */
async function atTheFlagship() {
  const { p, c } = await campaign();
  arkOn(c, c.state.flagship);
  c.state.escorts.length = 2; // (all in the fight from the start)
  p.game.render();
  return { p, c };
}
/** The flagship and its escorts have been beaten, and the result is up. */
async function flagshipBeaten() {
  const s = await atTheFlagship();
  s.p.press('Space');
  lose(s.p, ...theirSeats(s.p));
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
  p.assertStarts('over', 'The galaxy is free!');
  assert.equal(p.buttons('over')[0], 'New campaign (Enter)');
});

test('after a campaign that is won, the menu offers a new one', async () => {
  const { p } = await flagshipBeaten();
  p.game.showMenu();
  p.assertStarts('campaign-panel', 'A new campaign');
  pressWhenReady(p);
  assert.equal(p.game.campaign.run!.state.turn, 1);
});

for (const [over, title, color] of [
  ['won', 'The galaxy is free!', 'crew'],
  ['lost', 'The ark is lost', 'muted'],
] as const) {
  test(`the result of a campaign that is ${over} says so, in its colour`, async () => {
    const { p, c } = await flagshipBeaten();
    c.state.over = over;
    p.game.render();
    assert.deepEqual([p.title('over'), p.titleColor('over')], [title, color]);
  });
}

/** The alarm is full, the flagship is four hexes off and knows where the ark is, and the cursor is on it. */
async function alarmFull() {
  const { p, c } = await campaign(),
    { row, col } = c.state.ark;
  Object.assign(c.state, {
    places: [],
    terrain: [],
    alarm: c.rules.alarm.max,
    flagship: { row, col: col + 4 },
    spotted: { row, col },
  });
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
  const s = await flagshipHunting(),
    { p, c } = s;
  for (let i = 0; i < 4; i++) {
    assert.equal(c.state.fight, null);
    p.game.campaign.onMap((x) => x.endTurn());
  }
  return s;
}

test('with the alarm full, the panel warns that the flagship is about to leave home', async () => {
  const { p } = await alarmFull();
  p.assertStarts('hex-info', 'The flagshipThe alarm is full: it leaves home');
});

test('the news tells that the flagship has left home', async () => {
  const { p } = await flagshipHunting();
  p.assertSays('map-news', 'The alarm is full: the flagship has left home to hunt you down!');
});

test('the panel tells that the flagship hunts the ark, and where it is headed', async () => {
  const { p } = await flagshipHunting();
  p.assertStarts('hex-info', 'The flagshipIt has left home, and it hunts the ark.');
  p.assertSays('hex-info', 'Headed forthe ark, 4 turns away');
});

test('a hunted ark can still end its turn', async () => {
  const { p } = await flagshipHunting();
  p.assertStarts('map-end', 'End turn');
});

test('the news and the panel tell that the flagship has caught the ark', async () => {
  const { p } = await caughtByTheFlagship();
  p.assertSays('map-news', 'The flagship has caught the ark!');
  p.assertStarts('hex-info', 'Caught!The flagship has caught the ark.');
});

test('a flagship that has caught the ark still has no scans counted', async () => {
  const { p, c } = await caughtByTheFlagship();
  assertNoScansOfTheFlagship(p, c);
});

test('Space flies the fight with a flagship that has caught the ark', async () => {
  const { p, c } = await caughtByTheFlagship();
  assert.ok(p.buttons('map-panel')[0].startsWith('Start the fight'));
  p.press('Space');
  assert.deepEqual([p.game.state, c.state.fight], ['playing', 'flagship']);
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

for (const [what, ambush] of [
  ['nobody lies in wait', []],
  ['ships lie in wait', ['iron_swarm']],
] as const) {
  test(`without a ship, what may be guarded is not offered, also where ${what}`, async () => {
    const { p, c } = await derelictWithoutShips([...ambush]);
    p.assertSays('map-panel', NO_SHIPS);
    assert.equal(hasButton(p, 'Board it'), false);
    assert.equal(c.act(1), null);
  });
}

test('without a ship, what nobody guards is still offered', async () => {
  const { p } = await derelictWithoutShips(['iron_swarm']);
  assert.ok(p.buttons('map-panel')[0].startsWith('Strip it for metal'));
});

test("without a ship, the panel of the flagship says why it can't be attacked", async () => {
  const { p, c } = await derelictWithoutShips(['iron_swarm']);
  arkOn(c, c.state.flagship);
  p.game.campaign.pointAt(c.state.ark);
  p.assertSays('map-panel', NO_SHIPS);
});

/** A patrol beside the ark is all there is on the map, and the cursor is on it. */
async function patrolBeside({ ships = true, unseen = false } = {}) {
  const { p, c } = await campaign(),
    [patrol] = c.patrols,
    { row, col } = c.state.ark;
  Object.assign(patrol, { row, col: col + 1 });
  Object.assign(c.state, { places: [patrol], terrain: [] });
  const { fleet } = c.state;
  if (!ships) c.state.fleet = [];
  if (unseen) c.state.seen = [];
  p.game.campaign.pointAt(patrol);
  return { p, c, fleet };
}

test("without a ship, the panel says why ships of the Dominion can't be attacked or passed", async () => {
  const { p } = await patrolBeside({ ships: false });
  p.assertSays('map-panel', "You have no ships to fight them with, and the ark can't get past them.");
  assert.equal(hasButton(p, 'Move') || hasButton(p, 'Attack'), false);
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
  const { p, c } = await campaign(),
    { row, col } = c.state.ark,
    { fleet } = c.state;
  Object.assign(c.state, { places: [], terrain: [], flagship: { row, col: col + 1 }, seen: [], fleet: [] });
  p.game.campaign.pointAt(c.state.flagship);
  return { p, c, fleet };
}

test("without a ship, the panel says why the flagship can't be attacked from beside it", async () => {
  const { p } = await flagshipBeside();
  p.assertSays('map-panel', 'You have no ships to fight them with');
});

test('the flagship can be attacked from beside it, once the ark has ships again', async () => {
  const { p, c, fleet } = await flagshipBeside();
  c.state.fleet = fleet;
  p.game.render();
  assert.ok(p.buttons('map-panel')[0].startsWith('Attack the flagship'));
  p.press('Space');
  assert.deepEqual([p.game.state, c.state.fight], ['playing', 'flagship']);
});

test('ships that the ark runs into are shown on the map first, and fought from there', async () => {
  const { p } = await patrolBeside({ unseen: true });
  assert.ok(p.buttons('map-panel')[0].startsWith('Move here'));
  p.press('Space');
  assert.deepEqual([p.game.overlay, p.game.state], ['campaign', 'between']);
  p.assertSays('map-panel', "Ships of the Dominion are in the ark's way!");
  assert.ok(p.buttons('map-panel')[0].startsWith('Start the fight'));
  p.press('Space');
  assert.equal(p.game.state, 'playing');
});

/** The panel shows a planet in the middle of the map with three guards, of whom two fight at a time. */
async function atGarrison(): Promise<BareGame> {
  const { p, c } = await campaign(),
    planet = arkAt(p, c, 'planet');
  Object.assign(planet, { col: 6, guards: planet.guards.map(() => ['iron_swarm', 'chrome_raider', 'mire_leech']) });
  Object.assign(c.rules, { enemyWing: { two: 0.5, three: 0.85 } });
  c.state.places = [planet];
  arkBeside(c, planet);
  p.game.campaign.pointAt(planet);
  return p;
}

/** The ships in the panel, as [their ids, whether they are dimmed]. */
const shipsShown = (p: BareGame): [string, boolean][] =>
  [...p.html('id="hex-info"').matchAll(/<li data-tip-ship="(\w+)"[^>]*class="([^"]*)"/g)].map(([, id, look]) => [
    id,
    look.split(' ').includes('opacity-60'),
  ]);

test('the panel says how many ships fight at once', async () => {
  const p = await atGarrison();
  assert.equal(p.text('at-once'), 'Two of three fight at a time, against three of yours');
});

test('the ships that wait are dimmed, after those that fight', async () => {
  assert.deepEqual(shipsShown(await atGarrison()), [
    ['iron_swarm', false],
    ['chrome_raider', false],
    ['mire_leech', true],
  ]);
});

test('a screen reader hears how many fight at a time', async () => {
  const p = await atGarrison();
  p.assertSays('announcer', 'Mire Leech. Two of three fight at a time, against three of yours.');
});

/** How many ships the panel lists as there, and how many of them have a stat card. */
function shipsThere(p: BareGame) {
  const [, ships] = p.html('id="hex-info"').split('Ships there');
  return {
    listed: [...ships.matchAll(/<li[^>]* title=/g)].length,
    withCards: [...ships.matchAll(/data-tip-ship/g)].length,
  };
}

test('the flagship has no stat card, which would be of an ordinary ship of its kind', async () => {
  const { p, c } = await campaign();
  p.game.campaign.pointAt(c.state.flagship);
  const ships = shipsThere(p);
  assert.equal(ships.listed, 1 + c.state.escorts.length);
  assert.equal(ships.withCards, c.state.escorts.length);
});

/** A patrol has just caught the ark, as its turn ended. */
async function caughtByAPatrol() {
  const { p, c } = await campaign(),
    [patrol] = c.patrols,
    { row, col } = c.state.ark;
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
  const { p } = await caughtByAPatrol();
  p.press('Space');
  assert.equal(p.game.state, 'playing');
  lose(p, ...theirSeats(p));
  p.assertStarts('over', 'Fight won');
});

/** The ark holds a world whose rebels join in against the flagship. */
function holdARebelWorld(c: Campaign): void {
  const kind = c.rules.places.find((k) => k.finalFight?.rebels)!;
  c.state.places.push({ row: 0, col: 0, kind: kind.id, name: 'Ember', ours: true, visited: true, guards: [[]] });
}
/** The final fight, flown by the player, with rebels to come. `seat` is the first one's, `first` their name and `others` the ships of the rest. */
async function finalFight() {
  const { p, c } = await campaign(),
    { game } = p;
  holdARebelWorld(c);
  c.state.escorts.length = 2; // (all in the fight from the start)
  const [ship, ...others] = c.rebels,
    first = game.shipById(ship)!.name;
  const world = fightTheFlagship(p, c);
  game.startsIn = 0;
  const seat = world.seats.findIndex((s) => s.joins);
  return { p, c, game, world, seat, first, others };
}
/** The first rebel has joined. */
async function rebelJoined() {
  const s = await finalFight(),
    { p, world, seat } = s;
  unhurt(world.ships);
  p.tickUntil(() => world.ships[seat].alive, 300);
  p.tick(2);
  return s;
}
/** The player's fleet and the rebels on the result, as it is while the campaign goes on: once it is won, that shows the whole campaign instead. */
function foughtWith({ p, c }: Awaited<ReturnType<typeof finalFight>>): string {
  c.state.over = null;
  p.game.render();
  return p.all('class="fleets').join().split('The Dominion')[0];
}
/** The first rebel has been lost, the second has come, and the fight is won. `rebelSide` is the fleet that they were in, on the result. */
async function rebelLost() {
  const s = await rebelJoined(),
    { p, world, seat } = s;
  p.strike(seat);
  unhurt(world.ships);
  p.tickUntil(() => world.ships[seat].alive, 600);
  lose(p, 3, 4, 5);
  const rebelSide = foughtWith(s);
  return { ...s, rebelSide };
}

test('a rebel who has yet to join the final fight is not in the HUD', async () => {
  const { p } = await finalFight();
  p.assertNeverSays('hud', 'Rebel');
});

test('a rebel who joins the final fight has a name of their own', async () => {
  const { p, first } = await rebelJoined();
  p.assertSays('hud', `Rebel ${first}`);
});

test('rebels have a colour of their own', async () => {
  const { game, world } = await rebelJoined();
  const ofRebels = world.seats.flatMap(({ joins }, i) => (joins ? [game.colors[i]] : []));
  assert.deepEqual(ofRebels, [game.world!.game.render.rebelColor]);
});

/** Matches a rebel of this name in a fleet of the result, who is listed with classes like these. */
const rebelListed = (classes: string, name: string) =>
  new RegExp(`class="${classes}"[^>]*>${name} \\((<!-- -->)?Rebel`);

test('a rebel who is lost is struck out on the result, and gone for good', async () => {
  const { c, rebelSide, first, others } = await rebelLost();
  assert.match(rebelSide, rebelListed('[^"]*lost[^"]*', first));
  assert.deepEqual(c.state.rebels, others);
});

test('a rebel who lives is not struck out', async () => {
  const { game, rebelSide, others } = await rebelLost();
  assert.match(rebelSide, rebelListed('cursor-help', game.shipById(others[0])!.name));
});

test('a rebel who never came is not in the result of the final fight', async () => {
  const s = await rebelJoined(),
    { p, game, first, others } = s;
  lose(p, 3, 4, 5);
  const rebelSide = foughtWith(s);
  assert.ok(rebelSide.includes(`${first} (`));
  assert.ok(!rebelSide.includes(`${game.shipById(others[0])!.name} (`));
});
