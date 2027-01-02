// A gauntlet for two in the real game (integration/support/bare-game.ts): the menu, the keys of both, the choices between fights, the result
// and the best runs. (Its rules: unit/src/gauntlet/coop.test.ts. Layout: e2e/gauntlet/gauntlet.spec.ts.)
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { clearReports, counted } from '../../unit/src/telemetry/fakes/reports.ts'; // (first: see there)
import { openGame, words, type BareGame } from '../support/bare-game.ts';
import { inALine } from '../../unit/support/helpers.ts';
import { browser, meet } from '../../unit/src/online/room.ts';
import type { NetLink } from '../../src/online/net.ts';
import { OURS, THEIRS } from '../../src/sim/world/sides.ts';
import { PLAYER_1, PLAYER_2 } from '../../src/config/players.ts';

const CONCORD = 'concord_explorer',
  TALON = 'talon_interceptor';

// ---------------------------------------------------------------- situations

/** The menu, with the gauntlet for one. */
async function menuForOne(options?: Parameters<typeof openGame>[0]): Promise<BareGame> {
  const p = await openGame(options);
  inALine(p.game.config);
  p.game.setMode('gauntlet');
  return p;
}
/** The menu, with two in the gauntlet and their ships picked. */
async function menuForTwo(options?: Parameters<typeof openGame>[0]): Promise<BareGame> {
  const p = await menuForOne(options);
  p.game.coop.setTogether(true);
  p.game.choose(PLAYER_1, CONCORD);
  p.game.choose(PLAYER_2, TALON);
  return p;
}
/** The first fight of a run. */
async function firstFight(options?: Parameters<typeof openGame>[0]): Promise<BareGame> {
  const p = await menuForTwo(options);
  p.game.startMatch({ seed: 5 });
  p.game.startsIn = 0; // (past the countdown, if there is one)
  return p;
}
/** Player 1 won the first fight with 9 crew left, and player 2 was lost in it. The fire keys count already. */
async function choosing(options?: Parameters<typeof openGame>[0]): Promise<BareGame> {
  const p = await firstFight(options);
  win(p, 9, 0);
  settle(p);
  return p;
}
/** The second fight, after player 1 picked an upgrade and player 2 a repair. */
async function secondFight(options?: Parameters<typeof openGame>[0]): Promise<BareGame> {
  const p = await choosing(options);
  chooseBoth(p, 1, 0);
  return p;
}
/** The result of a run that was lost in the second fight. `points`: what it was worth before that. */
async function runOver(): Promise<BareGame & { points: number }> {
  const p = await secondFight(),
    { points } = p.game.coop.run!;
  p.destroy(0, 1);
  return Object.assign(p, { points });
}

// ---------------------------------------------------------------- what the players do

/** Win the fight with this much crew left on each ship; 0 loses it. */
function win(p: BareGame, ...crew: number[]): void {
  const { ships } = p.game.world!;
  crew.forEach((c, i) => {
    if (c) Object.assign(ships[i], { crew: c, invuln: 99 });
  });
  p.destroy(2, 3, ...crew.flatMap((c, i) => (c ? [] : [i])));
}
/** Wait until the fire keys count on the screen between two fights. */
const settle = (p: BareGame) => p.tick(70);
/** Both players pick one of their offers, which starts the next fight. */
function chooseBoth({ game }: BareGame, one = 0, two = 0): void {
  game.coop.choose(PLAYER_1, one);
  game.coop.choose(PLAYER_2, two);
}
const pressAll = (p: BareGame, ...codes: string[]) => codes.forEach((code) => p.press(code));

// ---------------------------------------------------------------- what is on the screen

const columns = (p: BareGame) => p.all('data-player').map(words);
const PLACES = [0, 1, 2, 3]; // (three offers, and sometimes the special of a ship just beaten)
const offers = (p: BareGame, i: number) => PLACES.flatMap((k) => p.all(`data-offer="${i}.${k}"`)).map(words);
const highlighted = (p: BareGame) =>
  [0, 1].map((i) => PLACES.findIndex((k) => /class="[^"]*\bsel\b/.test(p.all(`data-offer="${i}.${k}"`)[0] ?? '')));
const states = (p: BareGame) => p.all('class="state').map(words);

// ---------------------------------------------------------------- the menu

test("the gauntlet's menu starts out for one player", async () => {
  const p = await menuForOne();
  assert.equal(columns(p).length, 1);
  p.assertSays('open-seats', '1 open seat', 'Add player 2');
});

test("player 2's seat is open beside today's ship too", async () => {
  const p = await menuForOne();
  p.game.gauntlet.daily.today = null;
  p.game.gauntlet.setToday(true);
  p.assertSays('open-seats', 'Add player 2');
});

test('once player 2 has the seat, it is theirs to leave again', async () => {
  const p = await menuForTwo();
  assert.ok(!p.shows('open-seats'));
  assert.ok(p.shows('btn-remove-player'));
});

test("player 2's special key brings them into the gauntlet", async () => {
  const p = await menuForOne();
  p.press('Quote');
  assert.ok(p.game.coop.isPicked);
  assert.deepEqual(
    columns(p).map((column) => column.slice(0, 8)),
    ['Player 1', 'Player 2'],
  );
  p.assertSays('menu', 'Two players side by side over a map of 8 ever harder stops');
  p.assertSays('announcer', 'Player 1: ', ', human.', 'Player 2: ', ', human.');
});

test('the menu for two leaves out what is only for one', async () => {
  const p = await menuForTwo();
  const switches = p.all('aria-pressed=').map(words);
  assert.ok(!switches.includes('Human'));
  assert.ok(!switches.includes('Computer'));
});

test('each of the two picks a ship with their own keys', async () => {
  const p = await menuForTwo();
  p.press('KeyS');
  assert.notEqual(p.game.pair[0].ship, CONCORD);
  assert.equal(p.game.pair[1].ship, TALON);
  p.press('KeyK');
  assert.notEqual(p.game.pair[1].ship, TALON);
});

test("player 1's special key leaves player 2 their seat", async () => {
  const p = await menuForTwo();
  p.press('KeyG');
  assert.ok(p.game.coop.isPicked);
});

test("player 2's special key sends them off again", async () => {
  const p = await menuForOne(),
    { human } = p.game.pair[1];
  pressAll(p, 'Quote', 'Quote');
  assert.ok(!p.game.coop.isPicked);
  assert.equal(p.game.pair[1].human, human, 'as they were before');
  assert.equal(columns(p).length, 1);
});

test("today's run is for one: it is back when player 2 goes", async () => {
  const { game } = await menuForOne();
  game.gauntlet.setToday(true);
  game.coop.setTogether(true);
  assert.equal(game.gauntlet.today, false);
  game.coop.setTogether(false);
  assert.equal(game.gauntlet.today, true);
});

test('that two play, and with which ships, is remembered', async () => {
  const p = await menuForTwo();
  const { game } = await openGame({ saved: p.page.localStorage.all() });
  assert.ok(game.coop.isPicked);
  assert.deepEqual(
    game.pair.map((q) => q.ship),
    [CONCORD, TALON],
  );
});

test('that two play is remembered before either picks a ship', async () => {
  const p = await menuForOne();
  p.game.coop.setTogether(true);
  const { game } = await openGame({ saved: p.page.localStorage.all() });
  assert.ok(game.coop.isPicked);
});

test("that player 1 picked today's run before is remembered while two play", async () => {
  const p = await menuForTwo();
  p.game.gauntlet.setToday(true);
  const { game } = await openGame({ saved: p.page.localStorage.all() });
  assert.equal(game.gauntlet.today, false);
  game.coop.setTogether(false);
  assert.equal(game.gauntlet.today, true);
});

test("player 2 has a colour of player 1's side", async () => {
  const { game } = await menuForTwo(),
    { blue } = game.config.game.render.teamColors;
  assert.deepEqual(game.colors.slice(0, 2), blue.slice(0, 2));
});

// ---------------------------------------------------------------- by touch

/** The menu on a phone or tablet, where a gauntlet for two was picked before. */
async function touchMenu(): Promise<BareGame> {
  const saved = (await menuForTwo()).page.localStorage.all();
  const p = await openGame({ saved, touch: true });
  p.game.render();
  return p;
}

test('by touch alone the gauntlet is for one, and the open seat leads online', async () => {
  const p = await touchMenu();
  assert.ok(!p.game.coop.isPicked);
  p.assertSays('open-seats', 'Play online');
  assert.ok(!p.shows('btn-add-player'));
  p.game.coop.setTogether(true);
  assert.ok(!p.game.coop.isPicked);
});

test('a gauntlet on a phone goes online as one for two', async () => {
  const p = await touchMenu(),
    other = await browser();
  const r = await meet(p.game, other);
  r.settle();
  assert.deepEqual([p.game.mode, other.mode, p.game.coop.isPicked], ['gauntlet', 'gauntlet', true]);
});

test('on a touch screen Enter starts the run for one that the menu shows, though it is a key', async () => {
  const p = await touchMenu(),
    { game } = p;
  p.press('Enter');
  assert.ok(game.gauntlet.run);
  assert.ok(!game.coop.run);
  assert.equal(game.colors[1], game.config.game.render.playerColors[1]);
});

test('on a touch screen with a keyboard a second player can join', async () => {
  const p = await touchMenu();
  p.press('Quote');
  assert.ok(p.game.coop.isPicked);
  assert.ok(p.shows('btn-remove-player'));
});

// ---------------------------------------------------------------- the leaderboard, which is for one

/** The menu of the gauntlet for one, on the live site, with a run that waits to be sent. */
async function unsentRun(): Promise<BareGame> {
  const p = await menuForOne(),
    { game } = p;
  game.startMatch({ seed: 5 });
  Object.assign(game.world!.ships[0], { invuln: 99 });
  p.destroy(1);
  game.gauntlet.choose(0);
  p.destroy(0);
  game.gauntlet.toSend = {} as typeof game.gauntlet.toSend; // (as on the live site)
  game.gauntlet.runOf = { day: 1, attempt: 1 };
  game.showMenu();
  return p;
}

test('news of the leaderboard is only read out while it is open', async () => {
  const p = (await unsentRun()).board(),
    { game } = p;
  Object.assign(game.gauntlet.leaderboard, { deleting: 'deleted' });
  game.render();
  p.assertSays('announcer', 'Your runs are deleted');
  game.openSidePage(null);
  p.assertNeverSays('announcer', 'Your runs are deleted');
});

test('a run for one that waits to be sent goes as two start', async (t) => {
  const { game } = await unsentRun(),
    sendWaiting = t.mock.method(game.gauntlet, 'nameGiven', () => {});
  game.coop.setTogether(true);
  game.startMatch({ seed: 5 });
  assert.equal(sendWaiting.mock.callCount(), 1);
});

test('the result of a run for two offers nothing to send, though one for one waits', async () => {
  const p = await unsentRun(),
    { game } = p;
  game.coop.setTogether(true);
  game.startMatch({ seed: 5 });
  win(p, 9, 9);
  chooseBoth(p);
  p.destroy(0, 1);
  assert.ok(!p.shows('send-run'));
  p.assertSays('over', 'Your best run yet!');
});

// ---------------------------------------------------------------- a fight

test('Enter starts a run for two, played by both at this keyboard', async () => {
  const p = await menuForTwo(),
    { game } = p;
  p.press('Enter');
  assert.equal(game.state, 'playing');
  assert.ok(game.coop.run);
  assert.equal(game.gauntlet.run, null);
  assert.deepEqual(game.playersHere(), [0, 1]);
});

test('the two fight on one side, in the ships they picked', async () => {
  const { sides, ships } = (await firstFight()).game.world!;
  assert.deepEqual(sides, [OURS, OURS, THEIRS, THEIRS]);
  assert.deepEqual(
    ships.slice(0, 2).map((s) => s.cfg.id),
    [CONCORD, TALON],
  );
});

test('the HUD names all four ships, and how far the run is', async () => {
  const p = await firstFight();
  p.assertSays(
    'hud',
    'P1 Concord Explorer',
    'P2 Talon Interceptor',
    'Computer 1 (Easy)',
    'Computer 2 (Easy)',
    'Stop 1 of 8 · 0 points',
  );
});

test('both fly at once, each with their own keys', async () => {
  const p = await firstFight(),
    [one, two] = p.game.world!.ships,
    before = [one.angle, two.angle];
  p.down('KeyA');
  p.down('KeyL');
  p.tick(10);
  assert.notEqual(one.angle, before[0]);
  assert.notEqual(two.angle, before[1]);
});

test('the fight goes on when one of the two is lost, and can still be won', async () => {
  const p = await firstFight();
  p.strike(1);
  p.tick(30);
  assert.equal(p.game.state, 'playing');
  win(p, 9);
  assert.equal(p.title('gauntlet-between'), 'Stop 1 of 8 won');
});

test('the ships of the first fight are built ahead, on the menu', async () => {
  const { game } = await menuForTwo();
  assert.deepEqual(
    game.nextShips().map((s) => s.id),
    [CONCORD, TALON],
  );
});

test('the ships of the next fight are built ahead, once this one is won', async () => {
  const p = await firstFight(),
    { game } = p;
  win(p, 9, 9);
  const { runs } = game.coop.run!;
  assert.deepEqual(game.nextShips(), [...runs.map((r) => r.ship), ...runs.map((r) => r.opponents[1])]);
});

// ---------------------------------------------------------------- between two fights

test('after a won fight each hears how their ship is, and whether it was lost', async () => {
  const p = await choosing();
  p.assertSays(
    'gauntlet-between',
    'Concord Explorer: 13 of 20 crew, 4 of them just back.',
    'Talon Interceptor: 4 of 12 crew',
    'Player 2 was lost in this fight and has been towed home.',
  );
});

test('a screen reader hears how both are, what they can pick and who comes next', async () => {
  const p = await choosing();
  p.assertSays(
    'announcer',
    'Stop 1 of 8 won.',
    'Player 1: Concord Explorer: 13 of 20',
    'Pick one: Repair',
    'Player 2: Player 2 was lost in this fight and has been towed home. Talon',
    'Next: ',
    ' and ',
    ', Easy pilots, ',
  );
});

test('a screen reader hears which of two picks comes first', async () => {
  const p = await menuForTwo();
  p.game.config.gauntlet.picks.ship = 2;
  p.game.startMatch({ seed: 5 });
  win(p, 9, 9);
  p.assertSays('announcer', 'Player 1: ', 'Pick 1 of 2: ', 'Player 2: ', 'Pick 1 of 2: ');
});

test('a screen reader hears the upgrades that each has', async () => {
  const p = await choosing();
  chooseBoth(p, 1, 1);
  const [one, two] = p.game.coop.run!.runs.map((run) => run.upgrades[0].name);
  win(p, 9, 9);
  p.assertSays('announcer', 'Player 1: ', `Upgrades: ${one}. In all: `, 'Player 2: ', `Upgrades: ${two}. In all: `);
});

test('a fire key still hammered from the fight picks nothing yet', async () => {
  const p = await firstFight();
  win(p, 9, 0);
  p.press('KeyF');
  assert.deepEqual(p.game.coop.run!.picked, [null, null]);
  p.press('Semicolon');
  assert.deepEqual(p.game.coop.run!.picked, [null, null]);
});

test('Enter picks nothing for either', async () => {
  const p = await choosing();
  p.press('Enter');
  assert.deepEqual(p.game.coop.run!.picked, [null, null]);
  assert.equal(p.game.state, 'between', 'nor for both, which would start the next fight');
});

test('each has a highlight of their own, moved with their own keys', async () => {
  const p = await choosing();
  assert.deepEqual(highlighted(p), [0, 0]);
  p.press('KeyS');
  assert.deepEqual(highlighted(p), [1, 0]);
});

/** Player 1 moved down by one offer, and player 2 pressed down more often than there are offers. */
async function pushedToTheLast(): Promise<BareGame> {
  const p = await choosing();
  pressAll(p, 'KeyS', 'KeyK', 'KeyK', 'KeyK', 'KeyK');
  return p;
}

test('a highlight goes no further than the last offer', async () => {
  const p = await pushedToTheLast(),
    last = offers(p, 1).length - 1;
  assert.ok(last >= 2, 'a few to move over');
  assert.deepEqual(highlighted(p), [1, last]);
});

test('a highlight goes back up to the first offer, by either way of moving it', async () => {
  const p = await pushedToTheLast();
  pressAll(p, 'KeyI', 'KeyJ', 'KeyJ', 'KeyJ', 'KeyJ');
  assert.deepEqual(highlighted(p), [1, 0]);
});

test("a player's fire key picks what is highlighted, and the other is waited for", async () => {
  const p = await choosing(),
    { game } = p;
  pressAll(p, 'KeyS', 'KeyF');
  assert.deepEqual(game.coop.run!.picked, [1, null]);
  assert.equal(game.state, 'between');
  assert.equal(states(p)[0], 'Ready');
  p.assertSays('announcer', 'Player 1 picked ');
});

test('the highlight stays on a pick that is made', async () => {
  const p = await choosing();
  pressAll(p, 'KeyS', 'KeyF', 'KeyW');
  assert.deepEqual(highlighted(p), [1, 0]);
});

test("the fire key takes a pick back while the other hasn't picked", async () => {
  const p = await choosing();
  pressAll(p, 'KeyS', 'KeyF', 'KeyF');
  assert.deepEqual(p.game.coop.run!.picked, [null, null]);
});

test('the next fight counts down once both have picked', async () => {
  const p = await choosing({ countdown: true });
  pressAll(p, 'KeyF', 'Semicolon');
  assert.equal(p.game.state, 'playing');
  assert.equal(p.text('countdown'), '33', 'one number for each player');
});

/** Both picked, player 2 last and still holding their fire key, a third of a second into the next fight. */
async function settledByFire(): Promise<BareGame> {
  const p = await choosing();
  p.press('KeyF');
  p.down('Semicolon');
  p.tick(20);
  return p;
}
const shotsOfPlayer2 = ({ game }: BareGame) =>
  game.world!.projectiles.filter((s) => s.owner === game.world!.ships[1]).length; // (the enemy may have by now)

test("the key press that settles the pick doesn't fire in the next fight", async () => {
  const p = await settledByFire();
  assert.equal(p.game.state, 'playing');
  assert.equal(shotsOfPlayer2(p), 0);
});

test('the press after the one that settled the pick fires', async () => {
  const p = await settledByFire();
  p.up('Semicolon');
  p.down('Semicolon');
  p.tick(2);
  assert.ok(shotsOfPlayer2(p));
});

test('the highlight is back at the top after the next fight', async () => {
  const p = await choosing();
  pressAll(p, 'KeyS', 'KeyF', 'Semicolon');
  win(p, 9, 9);
  assert.deepEqual(highlighted(p), [0, 0]);
});

test('what each picked is theirs in the next fight', async () => {
  const p = await choosing();
  assert.ok(offers(p, 1)[0].startsWith('Repair'));
  chooseBoth(p, 1, 0);
  const { game } = p,
    { runs, start } = game.coop.run!;
  assert.equal(runs[0].upgrades.length, 1);
  assert.equal(runs[1].repairs, 1);
  assert.deepEqual(
    game.world!.ships.map((s) => s.cfg),
    start.seats.map((s) => s.ship),
  );
  assert.equal(game.world!.ships[1].crew, runs[1].crew);
});

test('the HUD goes on to the second fight, with the points so far', async () => {
  const p = await secondFight();
  assert.equal(p.text('run-line'), `Stop 2 of 8 · ${p.game.coop.run!.points} points`);
});

// ---------------------------------------------------------------- the result

test('a lost run says who won which fight, and what the run was worth', async () => {
  const p = await runOver();
  assert.equal(p.title('over'), 'Run over');
  p.assertSays('over', ' and ', ' (Easy) won at stop 2 of 8');
  assert.equal(p.text('run-points'), `${p.points} points`);
});

test('the result lists the run among the best, with what each picked', async () => {
  const p = await runOver();
  p.assertSays(
    'over',
    'Your best run yet!',
    'Concord Explorer & Talon Interceptor',
    '1 of 8',
    'Player 1: ',
    'Player 2: 1 repair',
  );
});

test('a screen reader hears that the run is over, and its points', async () => {
  const p = await runOver();
  p.assertSays('announcer', 'Run over.', `${p.points} points. Your best run yet!`);
});

test('the result offers a new run, other ships and a replay', async () => {
  const p = await runOver();
  assert.deepEqual(
    ['btn-rematch', 'btn-menu', 'btn-replay'].map((id) => p.text(id)),
    ['New run (Enter)', 'Change ships (Esc)', 'Watch replay of the last fight (R)'],
  );
});

test('the result has nothing of a duel, a melee or the leaderboard', async () => {
  const p = await runOver();
  assert.ok(!p.shows('send-run'));
  assert.ok(!p.shows('tally'));
  assert.doesNotMatch(p.html('id="over"'), /class="fleets/);
});

/** What was counted about matches and gauntlets. */
const countedOfRuns = () => counted.filter((c) => /^(match|gauntlet)\//.test(c));

test('a run for two is counted once as it starts and once as it ends', async () => {
  const p = await menuForTwo();
  clearReports();
  p.press('Enter');
  win(p, 9, 9);
  chooseBoth(p);
  p.destroy(0, 1);
  assert.deepEqual(countedOfRuns(), ['match/gauntlet/two-players', 'gauntlet/coop-won-1']);
});

/** Both win this many fights, and pick after each. */
function winStops(p: BareGame, stops: number): void {
  for (let stop = 0; stop < stops; stop++) {
    win(p, 9, 9);
    chooseBoth(p);
  }
}

test('a cleared run says who came home and who was towed', async () => {
  const p = await firstFight();
  winStops(p, 7);
  win(p, 9, 0);
  assert.equal(p.title('over'), 'Gauntlet cleared!');
  p.assertSays('over', 'Concord Explorer (9 crew left) and Talon Interceptor (towed home) got past all 8 stops');
});

test('a fight that nobody survives ends the run, and the result says so', async () => {
  const p = await firstFight();
  p.destroy(0, 1, 2, 3);
  p.assertSays('over', 'All four ships were lost at stop 1 of 8');
});

/** The first fight, and the sounds of the results that it and what follows come to. */
async function listeningForTheResult() {
  const p = await firstFight(),
    cues: string[] = [];
  p.game.playResult = (cue) => cues.push(cue);
  return { p, cues };
}

test('a cleared run sounds like a win', async () => {
  const { p, cues } = await listeningForTheResult();
  p.game.config.gauntlet.fights.length = 1;
  win(p, 9, 9);
  assert.deepEqual(cues, ['over']);
});

test('a run that is over sounds like a loss', async () => {
  const { p, cues } = await listeningForTheResult();
  p.destroy(0, 1);
  assert.deepEqual(cues, ['over.loss']);
});

test('Enter on the result starts a new run', async () => {
  const p = await runOver(),
    { game } = p,
    old = game.coop.run;
  p.press('Enter');
  assert.equal(game.state, 'playing');
  assert.notEqual(game.coop.run, old);
  assert.equal(game.coop.run!.won, 0);
});

test('Escape on the result goes back to the menu for two', async () => {
  const p = await runOver(),
    { game } = p;
  p.press('Escape');
  assert.equal(game.state, 'menu');
  assert.equal(game.coop.run, null);
  assert.ok(game.coop.isPicked);
});

// ---------------------------------------------------------------- the best runs

test('a run for two is on their own list on the next visit', async () => {
  const p = await runOver();
  const { game } = await openGame({ saved: p.page.localStorage.all() });
  assert.deepEqual(
    game.coop.bestRuns.map((r) => [r.ship, r.partner.ship, r.points]),
    [[CONCORD, TALON, p.points]],
  );
});

test('a run for two is not among the runs of one', async () => {
  const { game } = await runOver();
  assert.deepEqual(game.gauntlet.bestRuns, []);
});

test('a run without a win is not on the list', async () => {
  const p = await firstFight();
  p.destroy(0, 1);
  assert.deepEqual(p.game.coop.bestRuns, []);
});

test('what was just picked is saved with the run at once', async () => {
  const { game } = await secondFight(),
    [run] = game.coop.bestRuns;
  assert.equal(run.upgrades.length + run.repairs, 1);
});

test('runs with tweaked rules are not kept', async () => {
  const p = await firstFight({ tweaks: { 'config/gauntlet.json': { towedCrew: 1 } } });
  win(p, 9, 0);
  assert.equal(p.game.coop.run!.runs[1].crew, 12, 'the tweak is in use');
  chooseBoth(p);
  p.destroy(0, 1);
  assert.deepEqual(p.game.coop.bestRuns, []);
  p.assertSays('over', 'Runs with tweaked ships or rules are not kept');
});

// ---------------------------------------------------------------- leaving

test('Escape pauses a run, with a button that ends it', async () => {
  const p = await firstFight();
  p.press('Escape');
  assert.equal(p.game.state, 'paused');
  assert.equal(p.text('btn-quit'), 'End the run (hold)');
});

test('Escape again goes on with the fight', async () => {
  const p = await firstFight();
  pressAll(p, 'Escape', 'Escape');
  assert.equal(p.game.state, 'playing');
});

test('holding Escape between two fights ends the run, and what was won counts', async () => {
  const p = await choosing(),
    { game } = p;
  p.down('Escape');
  p.tick(80);
  assert.equal(game.state, 'menu');
  assert.equal(game.coop.run, null);
  assert.equal(game.coop.bestRuns.length, 1);
});

test('after a run for two, one for a single player has nothing of it', async () => {
  const p = await runOver(),
    { game } = p;
  p.press('Escape');
  game.coop.setTogether(false);
  game.startMatch({ seed: 5 });
  assert.ok(game.gauntlet.run);
  assert.ok(!game.coop.run);
  assert.ok(!game.flyers.crowd);
});

test("after a run for two, a duel has player 2's ship and usual colour", async () => {
  const p = await runOver(),
    { game } = p;
  p.press('Escape');
  game.setMode('duel');
  assert.equal(game.pair[1].ship, TALON);
  assert.equal(game.colors[1], game.config.game.render.playerColors[1]);
});

// ---------------------------------------------------------------- online

const link = () => ({ send() {}, close() {} }) as unknown as NetLink;

test('a gauntlet for two goes on into an online room, and is back on leaving', async () => {
  const { game } = await menuForTwo();
  game.goingOnline.connect(link(), PLAYER_1, 'TEST');
  assert.equal(game.mode, 'gauntlet');
  assert.ok(game.coop.isPicked);
  game.goingOnline.leave();
  assert.ok(game.coop.isPicked);
});

test('a gauntlet for one does not go on into an online room, and is back on leaving', async () => {
  const { game } = await menuForOne();
  game.goingOnline.connect(link(), PLAYER_1, 'TEST');
  assert.equal(game.mode, 'duel');
  game.goingOnline.leave();
  assert.equal(game.mode, 'gauntlet');
  assert.ok(!game.coop.isPicked);
});

// ---------------------------------------------------------------- what is heard

test('what a win offers is heard as each of the two settles on it, and not as they take that back', async () => {
  const p = await choosing(),
    acted = mock.method(p.game.sound, 'acted', () => {}).mock;
  p.game.coop.choose(PLAYER_1, 1);
  assert.equal(acted.callCount(), 1);
  p.game.coop.choose(PLAYER_1, 1);
  assert.equal(acted.callCount(), 1, 'taken back');
  p.game.coop.choose(PLAYER_1, 1);
  p.game.coop.choose(PLAYER_2, 0);
  assert.equal(acted.callCount(), 3);
});
