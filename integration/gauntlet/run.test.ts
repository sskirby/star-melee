// A gauntlet run in the real game (integration/support/bare-game.ts): what each fight is started with, the choices between them,
// the result and the best runs. (Its rules: unit/src/gauntlet/gauntlet.test.ts. Layout, focus and touch: e2e/gauntlet/gauntlet.spec.ts.)
import { mock, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { openGame, words, type BareGame } from '../support/bare-game.ts';
import { inALine, readJson } from '../../unit/support/helpers.ts';
import { graftOf } from '../../src/fight-setup/improvements.ts';
import type { GauntletRun } from '../../src/gauntlet/gauntlet.ts';
import { PLAYER_1, playerNumber } from '../../src/config/players.ts';

const TALON = 'talon_interceptor';

// ---------------------------------------------------------------- situations

/** The menu, with the gauntlet and a ship picked. */
async function menu(options?: Parameters<typeof openGame>[0]): Promise<BareGame> {
  const p = await openGame(options);
  inALine(p.game.config);
  p.game.setMode('gauntlet');
  p.game.choose(PLAYER_1, TALON);
  return p;
}
/** The first fight of a run. `upgrades`: the only ones that it offers. */
async function firstFight({
  upgrades,
  ship = TALON,
  ...options
}: Parameters<typeof openGame>[0] & { upgrades?: string[]; ship?: string } = {}): Promise<BareGame> {
  const p = await menu(options);
  if (upgrades) offerOnly(p, ...upgrades);
  p.game.choose(PLAYER_1, ship);
  p.game.startMatch({ seed: 5 });
  return p;
}
/** The first fight is won, with 5 crew left. */
async function choosing(options?: Parameters<typeof firstFight>[0]): Promise<BareGame> {
  const p = await firstFight(options);
  win(p, 5);
  return p;
}
/** The second fight, with the ship's signature, Rock drill. */
async function withSignature(): Promise<BareGame> {
  const p = await firstFight({ upgrades: [] });
  p.game.gauntlet.run!.rules.signature = 1;
  win(p, 5);
  take(p, 'Rock drill');
  return p;
}
/** The result of a run that was lost in the second fight, after a repair. `points`: what it was worth before that. */
async function runOver(): Promise<BareGame & { points: number }> {
  const p = await choosing(),
    { points } = p.game.gauntlet.run!;
  take(p, 'Repair');
  p.destroy(0);
  return Object.assign(p, { points });
}
/** Five fights are won, and this was taken after each. */
async function longRun(): Promise<BareGame> {
  const p = await firstFight({ upgrades: ['reactor', 'gyros'] });
  for (const [crew, name] of [
    [12, 'Tuned reactor'],
    [3, 'Repair'],
    [12, 'Gyros'],
    [12, 'Tuned reactor'],
    [12, 'Gyros'],
  ] as const) {
    win(p, crew);
    take(p, name);
  }
  return p;
}

// ---------------------------------------------------------------- what the player does

/** Win the fight with this much crew left. */
function win(p: BareGame, crew = 12): void {
  const [me] = p.game.world!.ships;
  Object.assign(me, { crew, invuln: 99 }); // (from whatever is flying about)
  p.destroy(1);
}
/** Take the choice with this name. */
function take(p: BareGame, name: string): void {
  const i = offers(p).findIndex((o) => o.startsWith(name));
  assert.ok(i >= 0, `${name} among ${offers(p)}`);
  p.game.gauntlet.choose(i);
}
function offerOnly(p: BareGame, ...ids: string[]): void {
  const { gauntlet: rules } = p.game.config;
  rules.upgrades = rules.upgrades.filter((u) => ids.includes(u.id));
}

// ---------------------------------------------------------------- what is on the screen

/** What the special of the ship that they fight, or have just beaten, is called. */
const theirSpecial = (p: BareGame): string => p.game.world!.ships[1].cfg.secondary!.name!;
/** The choices on the screen, and which is highlighted. */
const offers = (p: BareGame) => p.all('data-offer').map(words);
const highlighted = (p: BareGame) => p.all('data-offer').findIndex((html) => /class="[^"]*\bsel\b/.test(html));
/** The best runs, as the menu or the result screen lists them. */
const best = (p: BareGame) =>
  (p.game.overlay === 'menu' ? p.board() : p)
    .all('aria-expanded')
    .filter((b) => !b.includes('data-mode'))
    .map(words);

// ---------------------------------------------------------------- the menu

test("the gauntlet's menu has one player, whose leaderboard says that there are no runs yet", async () => {
  const p = await menu();
  assert.equal(p.all('data-player').length, 1);
  p.board().assertSays('leaderboard', 'None yet');
});

test('the gauntlet has no hazards or special rules among its options, as each fight sets its own', async () => {
  const p = await menu();
  p.game.showOptions(true);
  assert.ok(p.shows('mode-options'));
  assert.deepEqual([p.shows('hazard-level'), p.shows('btn-arena')], [false, false]);
});

test("player 1's special key switches to today's run and back, never to a computer", async () => {
  const p = await menu(),
    { game } = p;
  p.press('KeyG');
  assert.ok(game.gauntlet.today);
  p.press('KeyG');
  assert.ok(!game.gauntlet.today);
  assert.ok(game.picks[0].human);
  assert.equal(game.state, 'menu');
});

/** What player 2 has picked, and who flies it. */
function player2({ picks }: BareGame['game']) {
  const { ship, human } = picks[1];
  return { ship, human };
}

test("player 2's keys change nothing, but for the one that brings them in", async () => {
  // (that one: integration/gauntlet/coop.test.ts)
  const p = await menu(),
    { game } = p,
    [, two] = game.config.controls.players,
    before = player2(game);
  for (const key of [two.thrust, two.down!, two.down!, two.primary]) p.press(key);
  assert.deepEqual(player2(game), before);
});

test('Enter starts the first of eight fights', async () => {
  const p = await menu();
  p.press('Enter');
  assert.equal(p.game.state, 'playing');
  assert.equal(p.text('run-line'), 'Stop 1 of 8 · 0 points');
});

// ---------------------------------------------------------------- between two fights

test('a won fight brings three offers and a fourth, a repair first', async () => {
  const p = await choosing();
  assert.equal(p.title('gauntlet-between'), 'Stop 1 of 8 won');
  assert.equal(offers(p).length, 4);
  assert.ok(offers(p)[0].startsWith('Repair'));
});

test('the fourth offer is the special of the beaten ship, in place of your own', async () => {
  const p = await choosing();
  assert.ok(offers(p)[3].startsWith(theirSpecial(p)), offers(p)[3]);
  assert.ok(offers(p)[3].endsWith('In place of your Seeker Torpedo'), offers(p)[3]);
});

test('the first offer is highlighted at first', async () => {
  assert.equal(highlighted(await choosing()), 0);
});

test('before the first upgrade is taken none are listed', async () => {
  const p = await choosing();
  assert.doesNotMatch(p.html('id="gauntlet-between"'), /Your upgrades/);
});

test('a screen reader hears what the win brought, how the ship is and the offers', async () => {
  const p = await choosing();
  p.assertSays(
    'announcer',
    'Stop 1 of 8 won. ',
    ' in all. ',
    ' pilot ',
    'Talon Interceptor: 8 of 12 crew',
    ' Pick one: Repair',
  );
});

test('neither a fire key nor time takes a choice', async () => {
  const p = await choosing();
  p.press('KeyF');
  p.tick(1200);
  assert.equal(p.game.state, 'between');
});

const shipPlaces = ({ game }: BareGame) => game.world!.ships.map(({ x, y }) => [x, y]);

test('the last fight stands still and silent while the player chooses', async (t) => {
  const p = await choosing(),
    { game } = p;
  const before = shipPlaces(p);
  const reset = t.mock.method(game.sound, 'reset');
  p.tick(1200);
  assert.deepEqual(shipPlaces(p), before);
  assert.ok(reset.mock.callCount(), 'no engine goes on');
});

test('the steering keys move the highlight', async () => {
  const p = await choosing();
  p.press('KeyD');
  assert.equal(highlighted(p), 1);
  p.press('KeyA');
  assert.equal(highlighted(p), 0);
});

test('Enter takes the highlighted choice', async () => {
  const p = await choosing(),
    run = p.game.gauntlet.run!,
    [, second] = run.offers;
  assert.ok('upgrade' in second);
  p.press('KeyD');
  p.press('Enter');
  assert.deepEqual(run.upgrades, [second.upgrade]);
});

test('after the choice comes the fight that was announced', async () => {
  const p = await choosing(),
    { game } = p,
    { opponents, points } = game.gauntlet.run!;
  p.press('Enter');
  assert.equal(game.state, 'playing');
  assert.equal(game.world!.ships[1].cfg.id, opponents[1].id);
  assert.equal(p.text('run-line'), `Stop 2 of 8 · ${points} points`);
});

test('a full crew is told as all of it', async () => {
  const p = await firstFight();
  win(p, 12);
  p.assertSays('gauntlet-between', 'Talon Interceptor: 12 of 12 crew.');
});

test('crew stolen past the full number is told as more than usual', async () => {
  const p = await firstFight({ ship: 'mire_leech' });
  win(p, 25);
  p.assertSays('gauntlet-between', 'Mire Leech: 25 crew, 5 more than its usual 20.');
});

test('a repair brings back no more crew than the ship has room for', async () => {
  const p = await choosing();
  take(p, 'Repair');
  assert.equal(p.game.world!.ships[0].crew, 12, '5 left, 3 back with the win and 4 with the repair');
});

/** The keys as shipped, but that player 1 thrusts with Enter. */
function thrustingWithEnter() {
  const {
    players: [one, two],
  } = readJson('config/controls.json');
  return { 'config/controls.json': { players: [{ ...one, thrust: 'Enter' }, two] } };
}

test('a player who flies with Enter takes the highlighted choice with it', async () => {
  const p = await firstFight({ tweaks: thrustingWithEnter() });
  win(p);
  p.tickUntil(() => offers(p).length > 0, 1200);
  p.tick(120);
  p.press('ArrowRight');
  assert.equal(highlighted(p), 1);
  p.press('Enter');
  assert.equal(p.game.state, 'playing');
});

// ---------------------------------------------------------------- upgrades

const regen = (p: BareGame) => p.game.world!.ships[0].cfg.energy.regenPerSecond;

test('an upgrade is on the ship in the next fight', async () => {
  const p = await firstFight({ upgrades: ['reactor'] }),
    plain = regen(p);
  win(p);
  take(p, 'Tuned reactor');
  assert.equal(regen(p), plain * 1.25);
});

test('a new run starts without the upgrades of the last', async () => {
  const p = await firstFight({ upgrades: ['reactor'] }),
    plain = regen(p);
  win(p);
  take(p, 'Tuned reactor');
  p.destroy(0);
  p.press('Enter');
  assert.equal(regen(p), plain);
  assert.equal(p.game.world!.ships[0].crew, 12);
  assert.equal(p.text('run-line'), 'Stop 1 of 8 · 0 points');
});

test('an upgrade that changes how the ship plays is named with what the others come to', async () => {
  const p = await firstFight({ upgrades: ['reactor', 'ram'] });
  win(p);
  take(p, 'Battering ram');
  assert.ok(p.game.world!.ships[0].cfg.gear?.ram);
  win(p);
  p.assertSays('announcer', 'In all: battering ram. Next:');
  take(p, 'Tuned reactor');
  win(p);
  p.assertSays('announcer', 'In all: energy refill +25%, battering ram. Next:');
});

test('a graft is on the ship in the next fight, under its own name', async () => {
  const p = await firstFight(),
    special = theirSpecial(p);
  win(p);
  take(p, special);
  assert.equal(p.game.world!.ships[0].cfg.secondary!.name, special);
});

test('a graft is named with what the upgrades come to, and only the last one', async () => {
  const p = await firstFight({ upgrades: [] }),
    had: string[] = [];
  for (let i = 0; i < 2; i++) {
    had.push(theirSpecial(p));
    win(p, 5);
    take(p, had[i]);
  }
  win(p, 5);
  p.assertSays('announcer', `Your upgrades: ${had[1]}. In all: ${had[1].toLowerCase()}. Next:`);
});

test('a signature is named with what the upgrades come to', async () => {
  const p = await withSignature();
  win(p, 5);
  p.assertSays('announcer', 'Your upgrades: Rock drill. In all: rock drill. Next:');
});

test('the list of best runs names a signature', async () => {
  const p = await withSignature();
  p.destroy(0);
  assert.ok(best(p)[0].endsWith('Rock drill'), best(p)[0]);
});

test('the list of best runs names a graft', async () => {
  const p = await firstFight({ upgrades: [] }),
    special = theirSpecial(p);
  win(p, 5);
  take(p, special);
  p.destroy(0);
  assert.ok(best(p)[0].endsWith(special), best(p)[0]);
});

/** The run has taken the specials of these ships, in this order. */
function haveGrafted(p: BareGame, ...ids: string[]): void {
  p.game.gauntlet.run!.upgrades.push(...ids.map((id) => graftOf(p.game.shipById(id)!)!));
}

test('a graft taken twice, with another between, is on the list of best runs without a number', async () => {
  const p = await firstFight();
  haveGrafted(p, 'red_marlin', 'chrome_raider', 'red_marlin');
  win(p, 5);
  p.game.gauntlet.choose(0);
  p.destroy(0);
  assert.ok(best(p)[0].endsWith('Chaff Decoy, Jump Drive, 1 repair'), best(p)[0]);
});

test('between fights the upgrades are listed, with what they come to', async () => {
  const p = await firstFight({ upgrades: ['reactor', 'gyros'] });
  for (const name of ['Tuned reactor', 'Gyros']) {
    win(p);
    take(p, name);
  }
  win(p);
  p.assertSays('gauntlet-between', 'Tuned reactorGyrosenergy refill +25%, turning +25%');
});

test('an upgrade taken twice is listed once, and counts twice', async () => {
  const p = await firstFight({ upgrades: ['reactor', 'gyros'] });
  for (const name of ['Tuned reactor', 'Gyros', 'Tuned reactor']) {
    win(p);
    take(p, name);
  }
  win(p);
  p.assertSays('gauntlet-between', 'Tuned reactor ×2Gyrosenergy refill +56%, turning +25%');
  p.assertSays(
    'announcer',
    '. Your upgrades: Tuned reactor ×2, Gyros. In all: energy refill +56%, turning +25%. Next:',
  );
});

/** Take the only upgrade there is after each of some wins, and win once more. */
function takeEachTime(p: BareGame, name: string, times: number): void {
  for (let i = 0; i < times; i++) {
    win(p, 5);
    take(p, name);
  }
  win(p, 5);
}

test('the crew shown as added is what the ship has, rounded each time', async () => {
  const p = await firstFight({ upgrades: ['bunks'] });
  takeEachTime(p, 'Extra bunks', 3);
  p.assertSays('gauntlet-between', 'of 24 crew', 'Extra bunks ×3', 'crew +100%'); // (from 12, by way of 15 and 19)
});

test('the energy shown as added is what the ship has, rounded each time', async () => {
  const p = await firstFight({ upgrades: ['battery'], ship: 'chrome_raider' });
  takeEachTime(p, 'Spare battery', 2);
  p.assertSays('gauntlet-between', 'Spare battery ×2', 'energy +80%'); // (from 20, by way of 27 to 36)
});

/** The rest of the test runs as on a browser that has no Map.groupBy. */
function withoutGroupBy(t: TestContext): void {
  const { groupBy } = Map;
  t.after(() => {
    Map.groupBy = groupBy;
  });
  (Map as { groupBy?: unknown }).groupBy = undefined;
}

test('upgrades and what they add are listed on a browser without Map.groupBy (iOS 16) too', async (t) => {
  withoutGroupBy(t);
  const p = await firstFight({ upgrades: ['bunks'] });
  takeEachTime(p, 'Extra bunks', 2);
  p.assertSays('gauntlet-between', 'Extra bunks ×2', 'crew +58%');
});

// ---------------------------------------------------------------- the result

test('a lost run says what it was worth', async () => {
  const p = await runOver(),
    { points } = p;
  assert.equal(p.title('over'), 'Run over');
  assert.equal(p.text('run-points'), `${points} points`);
  p.assertSays('over', 'Your best run yet!');
  p.assertSays('announcer', `${points} points. Your best run yet!`);
});

test('a run behind three better ones says which number it is', async () => {
  const p = await choosing(),
    { gauntlet } = p.game,
    [own] = gauntlet.bestRuns;
  gauntlet.bestRuns = [1, 2, 3].map((n) => ({ ...own, at: n, points: 1_000_000 * n }));
  take(p, 'Repair');
  p.destroy(0);
  p.assertSays('over', 'Number 4 of your best runs.');
});

test('the result has a replay, and no score of duels', async () => {
  const p = await runOver();
  assert.ok(p.shows('btn-replay'));
  assert.ok(!p.shows('tally'));
});

test('a run is no part of the score of duels', async () => {
  const { game } = await runOver();
  assert.deepEqual(game.tally.wins, []);
});

test('the result lists the run just played with what was picked', async () => {
  const p = await runOver();
  assert.ok(best(p)[0].endsWith('1 repair'));
});

test('a fight that neither survives ends the run, and the result says so', async () => {
  const p = await choosing();
  take(p, 'Repair');
  p.destroy(0, 1);
  p.assertSays('over', 'took each other out at stop 2 of 8');
});

test('clearing the last fight wins the gauntlet', async () => {
  const p = await menu();
  p.game.config.gauntlet.fights.length = 1;
  p.press('Enter');
  win(p, 5);
  assert.equal(p.title('over'), 'Gauntlet cleared!');
  p.assertSays('over', 'Talon Interceptor got past the only stop, with 5 crew left');
  assert.match(best(p)[0], /Cleared.*No upgrades or repairs$/);
});

// ---------------------------------------------------------------- the best runs

test('the leaderboard lists a run by its ship, wins and points, on the next visit too', async () => {
  const p = await runOver(),
    entry = `1Talon Interceptor1 of 8${p.points}`;
  p.press('Escape');
  assert.equal(best(p).length, 1);
  assert.ok(best(p)[0].startsWith(entry));
  const again = await p.nextVisit();
  assert.equal(again.game.mode, 'gauntlet');
  assert.ok(best(again)[0].startsWith(entry));
});

test('each pick is saved with the run as it is made', async () => {
  const { game } = await longRun(),
    { upgrades, repairs, won } = game.gauntlet.bestRuns[0];
  assert.deepEqual(
    { upgrades, repairs, won },
    { upgrades: ['reactor', 'gyros', 'reactor', 'gyros'], repairs: 1, won: 5 },
  );
});

test('a run on the list says all that was picked in it', async () => {
  const p = await longRun();
  p.destroy(0);
  assert.ok(best(p)[0].endsWith('Tuned reactor ×2, Gyros ×2, 1 repair'));
});

test('an upgrade that has left the game since is not named on the list', async () => {
  const p = await longRun();
  p.destroy(0);
  offerOnly(p, 'gyros');
  p.game.render();
  assert.ok(best(p)[0].endsWith('An upgrade you no longer have ×2, Gyros ×2, 1 repair'));
});

test('a run without a win is not listed', async () => {
  const p = await firstFight();
  p.destroy(0);
  assert.equal(best(p).length, 0);
});

test('runs with tweaked ships are not kept, which the leaderboard and the result say', async () => {
  const p = await menu({ tweaks: { [`config/ships/${TALON}.json`]: { crew: 90 } } });
  p.board().assertSays('leaderboard', 'not kept');
  p.press('Enter');
  win(p);
  p.press('Enter');
  p.destroy(0);
  p.assertSays('over', 'Runs with tweaked ships or rules are not kept.');
  assert.equal(p.page.localStorage.getItem('starMelee.gauntlet'), null);
});

// ---------------------------------------------------------------- leaving

test("a tap on Escape between two fights doesn't leave the run", async () => {
  const p = await choosing();
  p.press('Escape');
  p.tick(90);
  assert.equal(p.game.state, 'between');
});

test('holding Escape leaves the run, and what was won is kept', async () => {
  const p = await choosing();
  p.down('Escape');
  p.tick(70);
  assert.equal(p.game.state, 'menu');
  assert.equal(best(p).length, 1);
});

test('a duel after a run has nothing of it', async () => {
  const p = await runOver();
  p.press('Escape');
  p.press('KeyT'); // (to the campaign)
  p.press('KeyT');
  assert.equal(p.game.mode, 'duel');
  p.press('Enter');
  p.destroy(1);
  assert.equal(p.title('over'), 'You win!');
  assert.ok(!p.shows('run-points'));
});

/** The modes that the menu has a tab for. */
const tabs = (p: BareGame) => p.all('data-mode').map((tab) => tab.match(/data-mode="(\w+)"/)![1]);
/** The menu was on a gauntlet for one, and an online room was opened from there. */
async function hostingFromTheGauntlet(): Promise<BareGame> {
  const p = await menu();
  p.goOnline();
  return p;
}

test('a gauntlet for one is not for an online room, which starts with a duel', async () => {
  const p = await hostingFromTheGauntlet();
  assert.equal(p.game.mode, 'duel');
});

test('an online room has the gauntlet for two', async () => {
  const p = await hostingFromTheGauntlet(),
    { game } = p;
  assert.deepEqual(tabs(p), ['melee', 'gauntlet']);
  game.setMode('gauntlet');
  assert.ok(game.coop.isPicked); // (integration/online/gauntlet.test.ts)
});

/** A run is paused in its second fight, and the highlight is on "End the run". */
async function aboutToEnd(): Promise<BareGame> {
  const p = await choosing();
  take(p, 'Repair');
  p.press('Escape');
  p.press('KeyS');
  assert.equal(p.game.pauseChoice, 1);
  return p;
}

test('the button on the pause screen that ends a run says that it has to be held', async () => {
  const p = await aboutToEnd();
  assert.equal(p.text('btn-quit'), 'End the run (hold)');
});

test('a tap on Enter does not end a paused run', async () => {
  const p = await aboutToEnd();
  p.press('Enter');
  p.tick(80);
  assert.equal(p.game.state, 'paused');
});

test('holding Enter ends a paused run, and what was won is kept', async () => {
  const p = await aboutToEnd();
  p.down('Enter');
  p.tick(65);
  assert.equal(p.game.state, 'menu');
  assert.equal(p.game.gauntlet.bestRuns.length, 1);
});

test('a paused run does not end as Enter is pressed together with the key that moves the highlight there', async () => {
  const p = await firstFight();
  p.press('Escape');
  p.down('KeyS');
  p.press('Enter');
  assert.equal(p.game.state, 'paused');
});

test('a player who resumes while still holding Enter flies on', async () => {
  const p = await aboutToEnd();
  p.down('Enter');
  p.tick(20);
  p.press('Escape');
  p.tick(80);
  assert.equal(p.game.state, 'playing');
});

test('a paused run does not end if the highlight goes back to Resume while Enter is held', async () => {
  const p = await aboutToEnd();
  p.down('Enter');
  p.tick(20);
  p.press('KeyW');
  p.tick(80);
  assert.equal(p.game.state, 'paused');
});

test('nor if Enter goes down together with the key that moves it back', async () => {
  const p = await aboutToEnd();
  p.down('KeyW');
  p.down('Enter');
  p.tick(80);
  assert.equal(p.game.state, 'paused');
});

test('the button ends a paused run once it has been held for a second', async () => {
  const p = await aboutToEnd();
  p.game.holdButton('leave');
  p.tick(50);
  assert.equal(p.game.state, 'paused');
  p.tick(15);
  assert.equal(p.game.state, 'menu');
});

// ---------------------------------------------------------------- how a fight is started

/** What a fight was started with: who has each seat, with which ship, and then the seed and the rest. */
const startedWith = ([seats, seed, start]: Parameters<BareGame['game']['newWorld']>) => [
  seats.map(({ ship, ...seat }) => ({ id: ship.id, ...seat })),
  seed,
  start,
];
/** What the run says of its next fight, in the same shape. */
const asTheRunSays = (run: GauntletRun) => [
  [
    { id: run.ship.id, crew: run.crew, human: true },
    { id: run.fight.ship.id, skill: run.fight.skill },
  ],
  run.fight.seed,
  { hazards: run.fight.hazards, crowd: null },
];

/** The menu is set otherwise than a run is: high hazards, and player 1's seat a computer's, with hard pilots. */
function setMenuOtherwise(game: BareGame['game']): void {
  game.setArena({ hazards: 'high' });
  game.choosePilot(PLAYER_1, 'computer');
  for (const i of [0, 1]) game.setSkill(playerNumber(i), 'hard');
}
/** Take an upgrade that leaves the crew as it is. */
function takeOtherThanCrew({ game }: BareGame): void {
  const { offers: offered } = game.gauntlet.run!;
  game.gauntlet.choose(offered.findIndex((o) => 'upgrade' in o && !o.upgrade.multiply?.crew));
}

test('each fight has the crew, pilot, hazards and seed the run says, whatever the menu was set to', async (t) => {
  const p = await menu(),
    { game } = p;
  setMenuOtherwise(game);
  const { mock } = t.mock.method(game, 'newWorld');
  game.startMatch({ seed: 21 });
  const run = game.gauntlet.run!,
    want = [asTheRunSays(run)];
  win(p, 4);
  takeOtherThanCrew(p);
  want.push(asTheRunSays(run));
  assert.deepEqual(
    mock.calls.map((call) => startedWith(call.arguments)),
    want,
  );
  const [me] = game.world!.ships;
  assert.ok(me.crew < me.cfg.crew, 'hurt');
  assert.ok('human' in game.flyers.controllers[0], 'the player flies, though the computer had the seat in a duel');
});

/** The next fight that the game tries to start fails. */
function failNextStart(t: TestContext, game: BareGame['game']): void {
  const fail = () => {
    throw new Error('once');
  };
  t.mock.method(game, 'newWorld', fail, { times: 1 });
}

test('a fight that failed to start can be tried again', async (t) => {
  const p = await choosing(),
    { game } = p;
  p.press('KeyD');
  failNextStart(t, game);
  assert.throws(() => p.press('Enter'), /once/);
  game.render();
  assert.ok(offers(p)[0].startsWith('Carry on'));
  assert.equal(highlighted(p), 0);
  p.press('Enter');
  assert.equal(game.state, 'playing');
  p.assertSays('run-line', 'Stop 2 of 8');
  assert.equal(game.gauntlet.run!.upgrades.length, 1);
});

test('tweaks to the gauntlet count in a run', async () => {
  const p = await menu({ tweaks: { 'config/gauntlet.json': { choices: 2, graft: 0 } } });
  p.press('Enter');
  win(p);
  assert.equal(offers(p).length, 2);
});

// ---------------------------------------------------------------- what is heard

test('what a win offers is heard as it is taken', async () => {
  const p = await choosing(),
    acted = mock.method(p.game.sound, 'acted', () => {}).mock;
  p.game.gauntlet.choose(0);
  assert.deepEqual(
    acted.calls.map((call) => call.arguments),
    [['upgraded']],
  );
});
