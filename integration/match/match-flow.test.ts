// Starting a local match and moving through it as players do: by the picker's keys and buttons. (What
// needs a browser's own focus, or the look of the page, is in e2e/match/match-flow.spec.ts.)
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { inALine, readJson } from '../../unit/support/helpers.ts';
import { openGame, words, type BareGame, paused } from '../support/bare-game.ts';
import { campaign, inPlanetFight } from '../support/campaign-game.ts';
import { browser, meet } from '../../unit/src/online/room.ts';
import { destroy } from '../../unit/src/sim/arena.ts';
import type { Point } from '../../src/sim/space/motion.ts';
import { BOTH_PLAYERS, HOST, PLAYER_1, PLAYER_2, type PlayerNumber } from '../../src/config/players.ts';
import { RANDOM_SHIP } from '../../src/config/reserved-ids.ts';

const humans = (p: BareGame) => p.game.picks.map((pick) => pick.human);
const clickPilot = (p: BareGame, i: PlayerNumber, name: 'Human' | 'Computer') => {
  p.game.choosePilot(i, name === 'Human' ? 'human' : 'computer');
  p.tick();
};
const clickShip = (p: BareGame, i: PlayerNumber, id: string) => p.game.choose(i, id);

/** The menu in this mode, with two people flying. */
async function twoAtTheMenu(mode: 'duel' | 'melee' | 'gauntlet') {
  const p = await openGame();
  p.game.setMode(mode);
  if (mode === 'melee') p.game.seating.addSeat('player 2');
  else clickPilot(p, PLAYER_2, 'Human');
  return p;
}

for (const mode of ['duel', 'melee', 'gauntlet'] as const) {
  test(`the fire keys do nothing in the picker of the ${mode}, but for keeping a ship (integration/ui/menu.test.ts): Enter starts the match`, async () => {
    const p = await twoAtTheMenu(mode),
      { game } = p;
    if (mode === 'melee') for (const key of ['KeyW', 'KeyI']) p.press(key); // to the budget: there is no ship to keep
    const picks = JSON.stringify(game.picks),
      column = p.html('id="players"');
    for (const key of ['KeyF', 'Semicolon']) p.press(key);
    assert.equal(game.state, 'menu', mode);
    assert.equal(JSON.stringify(game.picks), picks, mode);
    assert.equal(p.html('id="players"'), column, mode);
    if (mode !== 'melee') assert.doesNotMatch(p.text('players'), /ready|start/i, mode); // (a melee's columns hold a READY tag, out of sight)
    p.press('Enter');
    assert.equal(game.state, 'playing', mode);
  });
}

/** The game with these keys for player 1, in place of the usual ones. */
const withKeys = async (keys: object) => {
  const {
    players: [one, two],
  } = readJson('config/controls.json');
  return openGame({ tweaks: { 'config/controls.json': { players: [{ ...one, ...keys }, two] } } });
};

/** A duel that the numpad's Enter has started. */
async function startedByNumpad() {
  const p = await openGame();
  p.press('NumpadEnter');
  return p;
}

test("the numpad's Enter starts a match, as Enter does", async () => {
  assert.equal((await startedByNumpad()).game.state, 'playing');
});

test("the numpad's Enter resumes a paused match", async () => {
  const p = await startedByNumpad();
  p.press('Escape');
  assert.equal(p.game.state, 'paused');
  p.press('NumpadEnter');
  assert.equal(p.game.state, 'playing');
});

test("the numpad's Enter starts a rematch", async () => {
  const p = await startedByNumpad();
  p.destroy(1);
  p.press('NumpadEnter');
  assert.equal(p.game.state, 'playing');
});

test("the numpad's Enter starts nothing once controls.json gives it to an ability", async () => {
  const p = await withKeys({ primary: 'NumpadEnter' });
  p.press('NumpadEnter');
  assert.equal(p.game.state, 'menu');
});

test("the numpad's Enter fires in a fight once controls.json makes it the fire key", async () => {
  const p = await withKeys({ primary: 'NumpadEnter' });
  p.press('NumpadEnter');
  p.press('Enter');
  p.down('NumpadEnter');
  assert.equal(p.game.keys.player(0).primary, true);
});

/** Hold Enter for a while: whether player 1's ship fires. */
function holdEnter(p: BareGame): boolean {
  p.down('Enter');
  p.tick();
  p.down('Enter'); // the system repeats it
  p.tick(5);
  return p.game.keys.player(0).primary;
}
/** A match that Enter started, for a player who fires with it. Enter is still down. */
async function startedWithFireOnEnter() {
  const p = await withKeys({ primary: 'Enter' }),
    fired = holdEnter(p);
  return { p, fired };
}
/** The same after Enter was pressed again in the fight, the fight paused, and Enter pressed Resume. Enter is still down. */
async function resumedByEnter() {
  const { p } = await startedWithFireOnEnter();
  p.up('Enter');
  holdEnter(p);
  p.up('Enter');
  p.press('Escape');
  return { p, fired: holdEnter(p) };
}

test('the Enter that starts a match does not fire in it', async () => {
  const { p, fired } = await startedWithFireOnEnter();
  assert.equal(fired, false);
  assert.equal(p.game.state, 'playing');
});

test('Enter pressed again in the fight fires', async () => {
  const { p } = await startedWithFireOnEnter();
  p.up('Enter');
  assert.equal(holdEnter(p), true);
});

test('the Enter that presses Resume does not fire', async () => {
  const { p, fired } = await resumedByEnter();
  assert.equal(fired, false);
  assert.equal(p.game.state, 'playing');
});

test('an Enter that was let go of in another window fires when it is next pressed in the fight', async () => {
  const { p } = await resumedByEnter();
  p.blur();
  p.held.clear(); // (let go of in another window: no key up comes)
  assert.equal(p.game.state, 'paused');
  p.press('Enter');
  assert.equal(holdEnter(p), true);
});

/** This key presses a button that has the focus, which starts a match, and stays down. */
function pressFocusedStart(p: BareGame, code: string): void {
  p.page.window.send('keydown', { code, target: new HTMLButtonElement() });
  p.game.startMatch(); // the button's job
}

for (const key of ['Enter', 'NumpadEnter', 'Space']) {
  test(`${key} on a button that has the focus presses that, and fires nothing until it is pressed again`, async () => {
    const p = await withKeys({ primary: key }),
      { game } = p,
      { window } = p.page;
    pressFocusedStart(p, key);
    assert.equal(game.keys.pressed.size, 0);
    window.send('keydown', { code: key, repeat: true });
    assert.equal(game.keys.player(0).primary, false, key);
    window.send('keyup', { code: key });
    window.send('keydown', { code: key });
    assert.equal(game.keys.player(0).primary, true, key);
  });
}

test('Enter on a link that has the focus opens it, and starts no fight', async () => {
  const p = await openGame(),
    { game } = p,
    { window } = p.page;
  window.send('keydown', { code: 'Enter', target: new HTMLAnchorElement() });
  p.tick();
  assert.equal(game.overlay, 'menu');
  window.send('keyup', { code: 'Enter' });
  p.press('Enter');
  assert.equal(game.overlay, null);
});

for (const keys of [{ thrust: 'Enter' }, { down: 'Enter' }]) {
  test(`Enter takes the choice on the pause screen for a player who has ${Object.keys(keys)[0]} on it too`, async () => {
    const p = await withKeys(keys),
      { game } = p;
    game.startMatch();
    p.press('Escape');
    assert.equal(game.state, 'paused');
    p.press('Enter');
    assert.equal(game.state, 'playing');
  });
}

/** The menu where player 2's special key has made them human. */
async function bothHuman() {
  const p = await openGame();
  p.press('Quote');
  return p;
}

test("player 2's special key makes them human", async () => {
  assert.deepEqual(humans(await bothHuman()), [true, true]);
});

test('a fire key pressed while two play leaves no "ready" that starts the match once player 2 is a computer', async () => {
  const p = await bothHuman();
  p.press('KeyF');
  clickPilot(p, PLAYER_2, 'Computer');
  assert.equal(p.game.state, 'menu');
});

test('choosing who flies by key starts nothing', async () => {
  const p = await bothHuman();
  p.press('KeyG');
  assert.deepEqual(humans(p), [false, true]);
  assert.equal(p.game.state, 'menu');
});

test('choosing who flies by click starts nothing', async () => {
  const p = await bothHuman();
  clickPilot(p, PLAYER_1, 'Computer');
  clickPilot(p, PLAYER_2, 'Computer');
  assert.deepEqual(humans(p), [false, false]);
  clickPilot(p, PLAYER_1, 'Human');
  assert.deepEqual(humans(p), [true, false]);
  assert.equal(p.game.state, 'menu');
});

/** Hold a modifier and press a key: whether the game kept that key from the browser, and whether player 1 turned right. */
function shortcut(p: BareGame, modifier: string, key: string) {
  p.down(modifier);
  const { defaultPrevented } = p.down(key),
    { right } = p.game.keys.player(0);
  p.tick();
  p.up(key);
  p.up(modifier);
  return { defaultPrevented, right };
}

for (const [name, modifier, key] of [
  ['Ctrl+D', 'ControlLeft', 'KeyD'],
  ['Cmd+D', 'MetaLeft', 'KeyD'],
  ['Ctrl+F', 'ControlLeft', 'KeyF'],
]) {
  test(`${name}, a browser shortcut with a game key in it, is left to the browser`, async () => {
    const p = await openGame(),
      { ship } = p.game.picks[0];
    assert.deepEqual(shortcut(p, modifier, key), { defaultPrevented: false, right: false });
    assert.deepEqual([p.game.state, p.game.picks[0].ship], ['menu', ship]);
  });
}

/** Player 1's turning key pressed while Ctrl is down, and Ctrl then let go. `before`: whether the ship turned until then. */
async function ctrlLetGo() {
  const p = await openGame();
  p.down('ControlLeft');
  p.down('KeyD');
  const before = p.game.keys.player(0).right;
  p.up('ControlLeft');
  return { p, before };
}

test('a flight key still down when Ctrl comes up flies from then on', async () => {
  const { p, before } = await ctrlLetGo();
  assert.equal(before, false);
  assert.equal(p.game.keys.player(0).right, true);
});

// On a Mac nobody says that a key came up while Cmd was down.
test('a flight key is let go of when Cmd comes up', async () => {
  const { p } = await ctrlLetGo();
  p.down('MetaLeft');
  p.up('MetaLeft');
  assert.equal(p.game.keys.player(0).right, false);
});

for (const thrust of ['ControlLeft', 'MetaLeft']) {
  test(`a player who has moved thrust to ${thrust} keeps their other keys while they hold it`, async () => {
    const p = await withKeys({ thrust });
    assert.deepEqual(shortcut(p, thrust, 'KeyD'), { defaultPrevented: true, right: true });
  });
}

/** Whether the middle of this is on the screen. */
function inView(r: BareGame['game']['renderer'], world: NonNullable<BareGame['game']['world']>, at: Point): boolean {
  return (
    Math.abs(world.arena.dx(r.view, at)) < (r.view.h * r.aspect) / 2 &&
    Math.abs(world.arena.dy(r.view, at)) < r.view.h / 2
  );
}

test('the camera keeps a ship that explodes in view until the result shows', async () => {
  const p = await openGame(),
    { game } = p;
  p.press('Enter');
  const world = game.world!,
    r = game.renderer,
    [survivor, wreck] = world.ships;
  Object.assign(survivor, { x: -1500, y: 900, vx: -500, vy: 0 }); // flying away from where the other dies
  Object.assign(wreck, { x: -1300, y: 900 });
  r.updateCamera(world, 'at once');
  destroy(world, wreck);
  for (let s = 0.25; s <= 2; s += 0.25) {
    p.tick(15);
    r.updateCamera(world, 0.25); // drawing is off, so the camera is moved by hand
    assert.ok(inView(r, world, wreck), `${s} s after the death`);
  }
  assert.equal(game.state, 'playing');
});

/** The mode whose tab is pressed. */
const modeShown = (p: BareGame) =>
  p
    .all('data-mode')
    .find((tab) => tab.includes('aria-pressed="true"'))!
    .match(/data-mode="(\w+)"/)![1];

test('T switches between melee, gauntlet and campaign', async () => {
  const p = await openGame();
  const shown = [1, 2, 3].map(() => {
    p.press('KeyT');
    return modeShown(p);
  });
  assert.deepEqual(shown, ['gauntlet', 'campaign', 'melee']);
});

/** How many players' columns say what their ships come to. */
const teamsShown = (p: BareGame) => p.text('players').match(/[\d.]+ pts/g)?.length ?? 0;

test("the menu that T comes back to shows everyone's ships in a melee", async () => {
  const p = await openGame();
  p.game.pickSides('free');
  for (let i = 0; i < 3; i++) p.press('KeyT');
  assert.equal(teamsShown(p), 3);
});

test('once T has come round to the duel again, no team is shown', async () => {
  const p = await openGame();
  for (let i = 0; i < 3; i++) p.press('KeyT');
  assert.equal(p.game.mode, 'duel');
  assert.equal(teamsShown(p), 0);
});

test('a player whose special ability is on T uses it on the menu, where it no longer switches modes', async () => {
  const p = await withKeys({ secondary: 'KeyT' });
  p.assertNeverSays('mode-tabs', 'switches');
  p.press('KeyT');
  assert.deepEqual(humans(p), [false, false]);
  assert.equal(p.game.mode, 'duel');
});

/** A player who has their primary ability on T has pressed it on the menu. That key does nothing there, so it switched modes. */
async function onPrimaryT() {
  const p = await withKeys({ primary: 'KeyT' }),
    said = p.text('mode-tabs');
  p.press('KeyT');
  return { p, said };
}

test('a primary ability on T leaves T to switch modes on the menu', async () => {
  const { p, said } = await onPrimaryT();
  assert.ok(said.includes('T switches'), said);
  assert.equal(p.game.mode, 'gauntlet');
});

test('in a melee a primary ability on T keeps a ship, and switches no mode', async () => {
  const p = await withKeys({ primary: 'KeyT' });
  p.game.pickSides('free');
  p.assertNeverSays('mode-tabs', 'switches');
  p.press('KeyT');
  assert.deepEqual([p.game.mode, p.game.seating.keptOf(p.game.picks[0])], ['melee', [0]]);
});

test('a player without a key for down goes round from the budget to the last ship', async () => {
  const {
    players: [{ down: _, ...one }, two],
  } = readJson('config/controls.json');
  const p = await openGame({ tweaks: { 'config/controls.json': { players: [one, two] } } }),
    { game } = p;
  game.setMode('melee');
  const [pick] = game.picks;
  p.assertSays('players', 'W move · F keep · A/D new team');
  const n = pick.team.length;
  assert.deepEqual(
    [1, 2, 3].map(() => {
      p.press('KeyW');
      return game.seating.teamRow(pick);
    }),
    [0, n, n - 1],
  );
});

test('the picker does not say that a fire key on Enter keeps a ship, as Enter starts the match', async () => {
  const p = await withKeys({ primary: 'Enter' });
  p.game.setMode('melee');
  p.game.seating.addSeat('player 2');
  assert.doesNotMatch(p.text('players'), /Enter keep/);
  assert.match(p.text('players'), /; keep/, 'player 2 has another key for it');
  p.press('Enter');
  assert.equal(p.game.state, 'playing');
});

/** Hold a key while the system repeats it, this many times in all, with a frame after each. Then let it go. */
function holdRepeating(p: BareGame, key: string, times: number): void {
  for (let i = 0; i < times; i++) {
    p.down(key);
    p.tick();
  }
  p.up(key);
}

test('holding a picker key repeats it, as the system repeats the key', async () => {
  const p = await openGame(),
    { game } = p;
  const list = game.duelChoices(game.picks[0]),
    index = () => list.indexOf(game.picks[0].ship),
    before = index();
  holdRepeating(p, 'KeyS', 4);
  p.tick();
  assert.equal(index(), (before + 4) % list.length);
});

/** The settings lie over the menu. */
async function settingsOverMenu() {
  const p = await openGame();
  p.game.toggleSettings();
  p.tick();
  return { p, game: p.game };
}

/** Press two keys so quickly that one frame sees both. */
function pressTogether(p: BareGame, ...keys: [string, string]): void {
  for (const key of keys) p.down(key);
  for (const key of keys) p.up(key);
  p.tick();
}

test('holding a picker key behind the settings picks nothing', async () => {
  const { p, game } = await settingsOverMenu(),
    { ship } = game.picks[0];
  holdRepeating(p, 'KeyS', 4);
  assert.equal(game.picks[0].ship, ship);
});

test('a highlight moves before Enter takes it, if both are pressed in one frame', async () => {
  const p = await duel();
  p.press('Escape');
  pressTogether(p, 'KeyS', 'Enter'); // (down to the button that leaves)
  assert.equal(p.game.state, 'menu');
});

test('Esc and the key that pauses, pressed in one frame, pause once', async () => {
  const p = await openGame({ tweaks: { 'config/controls.json': { pause: 'KeyP' } } });
  p.startDuelOfTwo();
  pressTogether(p, 'KeyP', 'Escape');
  assert.equal(p.game.state, 'paused');
});

test('a player who steers with the key that also mutes moves the highlight with it', async () => {
  const p = await openGame({ tweaks: { 'config/controls.json': { mute: 'KeyS' } } });
  p.startDuelOfTwo();
  p.press('Escape');
  p.press('KeyS');
  assert.equal(p.game.pauseChoice, 1);
});

test('a player can fly with the key that also mutes', async () => {
  const p = await openGame({ tweaks: { 'config/controls.json': { mute: 'KeyW' } } });
  p.startDuelOfTwo();
  p.down('KeyW');
  p.tick();
  assert.equal(p.game.keys.player(0).thrust, true);
});

/** Two people at this keyboard in a melee, with player 2's keys on their budget. */
async function onTheBudget() {
  const p = await openGame(),
    { game } = p;
  game.setMode('melee');
  game.seating.addSeat('player 2');
  p.press('KeyI');
  return { p, game };
}

test('holding a key repeats a step of the budget', async () => {
  const { p, game } = await onTheBudget(),
    { budget } = game.picks[1],
    { budgetStep, minBudget } = game.config.teams;
  holdRepeating(p, 'KeyJ', 2);
  assert.equal(game.picks[1].budget, Math.max(minBudget, budget - 2 * budgetStep));
  holdRepeating(p, 'KeyL', 3);
  assert.equal(game.picks[1].budget, Math.max(minBudget, budget - 2 * budgetStep) + 3 * budgetStep);
});

test('holding a key repeats a move over the ships of a team', async () => {
  const { p, game } = await onTheBudget();
  holdRepeating(p, 'KeyK', 3);
  assert.equal(game.seating.teamRow(game.picks[1]), 3);
});

/** The ids of the ships that each of the two players gets over this many matches. */
function shipsDrawn(game: BareGame['game'], matches: number): string[][] {
  const seen: string[][] = [[], []];
  for (let n = 0; n < matches; n++) {
    game.startMatch();
    game.world!.ships.forEach((s, i) => seen[i].push(s.cfg.id));
  }
  return seen;
}

test('Random draws different ships from match to match, and stays the pick', async () => {
  const p = await openGame(),
    { game } = p;
  for (const i of BOTH_PLAYERS) clickShip(p, i, 'random');
  const seen = shipsDrawn(game, 12);
  // 12 draws out of 36 ships: all the same by chance once in 10^17.
  for (const ids of seen) assert.ok(new Set(ids).size > 1);
  assert.deepEqual(
    game.picks.map((pick) => pick.ship),
    ['random', 'random'],
  );
  game.world!.ships.forEach((s, i) => assert.ok(p.text('hud').includes(`P${i + 1} ${s.cfg.name}`)));
});

test("a team's points are shown without rounding noise when scores have decimals", async () => {
  const p = await openGame(),
    { game } = p,
    three = game.config.ships.slice(0, 3);
  [20.1, 21.2, 19.3].forEach((score, i) => {
    three[i].score = score;
  });
  game.setMode('melee');
  game.picks[0].team = three.map((s) => s.id);
  game.render();
  p.assertSays('players', '60.6 pts');
});

/** The numbers on the screen, and whose they are. */
const numbers = (p: BareGame) =>
  [0, 1, 2, 3].flatMap((i) => p.all(`data-launch="${i}"`).map((html) => `${i}: ${words(html)}`));
/** These players are counted in from 3, with the world standing still until the Go, and then the numbers go. */
function assertCountsDown(p: BareGame, players = [0, 1]) {
  const { world } = p.game,
    { time } = world!,
    say = (text: string) => players.map((i) => `${i}: ${text}`);
  assert.deepEqual(numbers(p), say('3'));
  p.tick(175);
  assert.deepEqual([numbers(p), world!.time], [say('1'), time]);
  p.tick(10);
  assert.deepEqual(numbers(p), say('Go!'));
  assert.ok(world!.time > time);
  p.tick(50);
  assert.deepEqual(numbers(p), []);
}
/** No numbers, and the world is on its way. */
function assertFliesAtOnce(p: BareGame) {
  assert.deepEqual(numbers(p), []);
  p.tick(2);
  assert.ok(p.game.world!.time > 0);
}
/** A duel that counts down, as for players. */
async function duel(humans = [true, true]) {
  const p = await openGame({ countdown: true }),
    [a, b] = p.game.config.ships.map((s) => s.id);
  p.game.startMatch({ ships: [a, b], humans, seed: 1 });
  return p;
}

test('a duel counts down for both its players, and the world stands still until the Go', async () => {
  assertCountsDown(await duel());
});

test('a fight counts down again after a pause', async () => {
  const p = await duel();
  p.tick(240); // (past the first countdown)
  p.pauseAndGoOn();
  assert.ok(p.game.world!.time > 0);
  assertCountsDown(p);
});

/** A duel under way that was paused as the window lost its focus. */
async function lookedAwayInFight() {
  const p = await duel();
  p.tick(240);
  p.blur();
  return p;
}

test('a paused fight shows no numbers', async () => {
  const p = await lookedAwayInFight();
  assert.deepEqual([p.game.state, numbers(p)], ['paused', []]);
});

test('a fight counts down again when resumed after looking away', async () => {
  const p = await lookedAwayInFight();
  p.game.resume();
  assertCountsDown(p);
});

test('a pause in the countdown starts it again from the top, however long it is set to be', async () => {
  const p = await openGame({ countdown: true }),
    { game } = p,
    [a, b] = game.config.ships.map((s) => s.id);
  game.config.campaign.countdown = 5;
  game.startMatch({ ships: [a, b], humans: [true, true], seed: 1 });
  p.tick(150);
  assert.deepEqual(numbers(p), ['0: 3', '1: 3']);
  p.press('Escape');
  assert.deepEqual([game.state, numbers(p)], ['paused', []]);
  p.press('Escape');
  assert.deepEqual([numbers(p), game.world!.time], [['0: 5', '1: 5'], 0]);
});

test('a player who is alone skips the countdown by pressing a key with each hand', async () => {
  const p = await duel([true, false]);
  p.tick(30);
  p.down('KeyW');
  p.down('KeyF');
  p.tick(2);
  assert.ok(p.game.world!.time > 0);
  assert.deepEqual(numbers(p), ['0: Go!']);
});

test('the two keys that skip a countdown may come one after the other', async () => {
  const p = await duel([true, false]);
  p.tick(2);
  p.holdFor('KeyA', 3);
  p.holdFor('KeyG', 3);
  assert.ok(p.game.world!.time > 0);
});

for (const keys of [
  ['KeyW', 'KeyD'],
  ['KeyF', 'KeyG'],
])
  test(`${keys.join(' and ')}, of one hand, skip no countdown`, async () => {
    const p = await duel([true, false]);
    for (const key of keys) p.down(key);
    assertCountsDown(p, [0]);
  });

test('of two at one keyboard, the one who skips their countdown is ready, and the other is still counted in', async () => {
  const p = await duel();
  p.tick(2);
  p.down('KeyW');
  p.down('KeyF');
  p.tick(2);
  assert.deepEqual([numbers(p), p.game.world!.time], [['0: Ready', '1: 3'], 0]);
});

test('the fight of two at one keyboard starts early once both have skipped their countdowns', async () => {
  const p = await duel();
  p.tick(2);
  for (const key of ['KeyW', 'KeyF', 'KeyJ', 'Quote']) p.holdFor(key, 2);
  assert.ok(p.game.world!.time > 0);
});

test('keys still held from before a pause skip nothing of the countdown after it', async () => {
  const p = await duel([true, false]);
  p.tick(240);
  p.down('KeyW');
  p.down('KeyF');
  p.tick(2);
  p.pauseAndGoOn();
  assertCountsDown(p, [0]);
});

test('the clock of the start ring does not jump as a countdown is skipped', async () => {
  const p = await duel([true, false]),
    age = () => p.game.waited + p.game.world!.time;
  p.tick(30);
  p.down('KeyW');
  p.down('KeyF');
  p.tick(3);
  assert.ok(age() < 0.6, `${age()} s`);
});

test('keys pressed before a pause skip nothing of the countdown after it', async () => {
  const p = await duel();
  p.tick(2);
  p.holdFor('KeyW', 2);
  p.holdFor('KeyF', 2);
  p.press('Escape');
  p.press('Escape');
  p.tick(2);
  assert.deepEqual(numbers(p), ['0: 3', '1: 3']);
});

test('nobody waits for a player whose ship is lost to skip the countdown after a pause', async () => {
  const p = await openGame({ countdown: true }),
    { game } = p;
  game.setMode('melee');
  game.seating.addSeat('player 2');
  game.startMatch({ seed: 1 });
  p.tick(240);
  p.strikeOut(1);
  p.tick(2);
  const { time } = game.world!;
  p.pauseAndGoOn();
  p.holdFor('KeyW', 2);
  p.holdFor('KeyF', 2);
  assert.ok(game.world!.time > time);
});

for (const me of BOTH_PLAYERS) {
  const alone = () => duel([me === PLAYER_1, me === PLAYER_2]);

  test(`player ${me + 1} against the computer is counted in alone`, async () => {
    assertCountsDown(await alone(), [me]);
  });

  test(`player ${me + 1} against the computer is counted in alone again after a pause`, async () => {
    const p = await alone();
    p.tick(240);
    p.pauseAndGoOn();
    assertCountsDown(p, [me]);
  });
}

test('a duel of two computers starts at once', async () => {
  assertFliesAtOnce(await duel([false, false]));
});

test('a duel of two computers goes on at once after a pause', async () => {
  const p = await duel([false, false]);
  p.tick(2);
  p.pauseAndGoOn();
  assertFliesAtOnce(p);
});

for (const [fight, set, players] of [
  [
    'a melee against computers',
    (game) => {
      game.setMode('melee');
      game.choosePilot(PLAYER_2, 'computer');
    },
    [0],
  ],
  [
    'a melee of two people and two computers',
    (game) => {
      game.setMode('melee');
      game.seating.addSeat('player 2');
    },
    [0, 1],
  ],
  ['a gauntlet', (game) => game.setMode('gauntlet'), [0]],
] as [string, (game: BareGame['game']) => void, number[]][]) {
  test(`${fight} counts down for who flies it`, async () => {
    const p = await openGame({ countdown: true });
    set(p.game);
    p.game.startMatch({ seed: 1 });
    assertCountsDown(p, players);
  });
}

test('the next fight of a gauntlet counts down too', async () => {
  const p = await openGame({ countdown: true });
  inALine(p.game.config);
  p.game.setMode('gauntlet');
  p.game.startMatch({ seed: 1 });
  p.destroy(1);
  p.tick(60); // (keys do nothing at first)
  p.press('Enter');
  assertCountsDown(p, [0]);
});

/** Between the first two fights of a gauntlet, once keys count. */
async function between() {
  const p = await openGame(),
    { game } = p;
  inALine(game.config);
  game.setMode('gauntlet');
  game.choose(PLAYER_1, 'talon_interceptor'); // (it fires shots)
  game.startMatch({ seed: 1 });
  p.destroy(1);
  p.tick(60);
  assert.equal(game.state, 'between');
  return { p, game };
}

/** How full the quit button's bar is, as it is on the screen. */
const quitBar = (p: BareGame) => p.html('id="btn-between-quit"');

test('the quit button between two fights says to hold Esc', async () => {
  const { p } = await between();
  p.assertSays('btn-between-quit', '(hold Esc)');
});

/** The same with Esc held for half a second. */
async function escHeld() {
  const m = await between();
  m.p.down('Escape');
  m.p.tick(30);
  return m;
}

test('half a second of Esc between two fights fills the quit button by half, and does not leave yet', async () => {
  const { p, game } = await escHeld();
  assert.equal(game.state, 'between');
  assert.match(quitBar(p), / (49|50|51)[.\d]*%/);
});

test('Esc held for a second between two fights leaves for the menu', async () => {
  const { p, game } = await escHeld();
  p.tick(32);
  assert.equal(game.state, 'menu');
});

/** A tap on the quit button, which has to be held as Esc has to. */
async function tappedQuit() {
  const m = await between();
  m.game.holdButton('leave');
  m.p.tick(6);
  m.game.releaseButton('leave');
  m.p.tick(6);
  return m;
}

test('a tap on the quit button shows the start of its bar for a moment', async () => {
  const { p } = await tappedQuit();
  assert.match(quitBar(p), / 10(\.\d+)?%/);
  p.tick(90);
  assert.doesNotMatch(quitBar(p), /linear-gradient/);
});

test('a tap on the quit button does not leave', async () => {
  const { p, game } = await tappedQuit();
  p.tick(90);
  assert.equal(game.state, 'between');
});

test('a tap on the quit button that is over within a frame still shows', async () => {
  const { p, game } = await between();
  game.holdButton('leave');
  game.releaseButton('leave');
  p.tick();
  assert.match(quitBar(p), / 5%/);
});

test('holding the quit button for a second leaves, and no less does', async () => {
  const { p, game } = await between();
  game.holdButton('leave');
  p.tick(55);
  assert.equal(game.state, 'between');
  p.tick(7);
  assert.equal(game.state, 'menu');
});

test('a quit button that is held still leaves when the next fight starts meanwhile', async () => {
  const { p, game } = await between();
  game.holdButton('leave');
  p.tick(30);
  p.press('Enter');
  p.tick(20);
  assert.equal(game.state, 'playing');
  p.tick(12);
  assert.equal(game.state, 'menu');
});

/** The game builds the ships of the next fight ahead, as it does for a player, until the test is over. */
function buildShipsAhead(t: TestContext, game: BareGame['game']): void {
  game.manual = false; // or no ships are built ahead
  game.rendering = true;
  t.after(() => game.renderer.shipYard.stop());
}

test('leaving between two fights goes back to the menu while the next ships are being built', async (t) => {
  const { p, game } = await between();
  buildShipsAhead(t, game);
  game.quitMatch();
  assert.deepEqual([game.state, game.overlay], ['menu', 'menu']);
  assert.equal(game.nextShips()[0].id, p.game.picks[0].ship);
});

for (const how of ['blur', 'hidden'] as const) {
  const when = how === 'blur' ? 'when the window loses the focus' : 'when the page is hidden';
  const lookAway = (p: BareGame) => {
    if (how === 'blur') {
      p.blur();
      return;
    }
    p.hide();
    p.hide(false);
  };
  const fight = async (humans: boolean[]) => {
    const p = await openGame();
    p.game.startMatch({ ships: p.game.config.ships.slice(0, 2).map((s) => s.id), humans, seed: 1 });
    return p;
  };
  /** A fight against the computer that was paused by looking away. */
  const lookedAway = async () => {
    const p = await fight([false, true]);
    p.tick(5);
    p.down('Escape'); // not seen by the game yet: it must not end the pause that comes first
    p.up('Escape');
    lookAway(p);
    return p;
  };

  test(`a local fight pauses ${when}`, async () => {
    assert.ok((await lookedAway()).shows('pause'));
  });

  test(`a fight paused ${when} waits to be resumed, whatever comes after`, async () => {
    const p = await lookedAway(),
      at = p.game.world!.time;
    p.down('Escape');
    p.up('Escape');
    lookAway(p); // once more, already paused
    p.page.window.send('focus');
    p.tick(30);
    assert.equal(p.game.state, 'paused');
    assert.equal(p.game.world!.time, at);
  });

  test(`a fight paused ${when} goes on once resumed`, async () => {
    const p = await lookedAway(),
      at = p.game.world!.time;
    p.game.togglePause();
    p.tick(5);
    assert.ok(p.game.world!.time > at);
  });

  test(`two computers fight on ${when}`, async () => {
    const p = await fight([false, false]);
    lookAway(p);
    assert.equal(p.game.state, 'playing');
  });

  test(`the menu stays the menu ${when}`, async () => {
    const p = await fight([false, false]);
    p.game.showMenu();
    lookAway(p);
    assert.equal(p.game.state, 'menu');
  });

  test(`Esc that is held between two fights is let go ${when}, so the run goes on`, async () => {
    const { p, game } = await between();
    p.down('Escape');
    p.tick(30);
    lookAway(p);
    p.tick(60);
    assert.equal(game.state, 'between');
  });
}

test('keys held as the window loses focus are let go', async () => {
  const p = await openGame(),
    { game } = p;
  p.press('Enter');
  assert.equal(game.state, 'playing');
  p.down('KeyW');
  p.down('KeyF');
  const { thrust, primary } = game.humanInput(PLAYER_1);
  assert.deepEqual({ thrust, primary }, { thrust: true, primary: true });
  p.blur();
  assert.deepEqual(game.humanInput(PLAYER_1), {
    thrust: false,
    left: false,
    right: false,
    primary: false,
    secondary: false,
  });
});

test('fire held between two fights still fires as the next one starts', async () => {
  const { p, game } = await between();
  p.down('KeyF');
  p.tick();
  p.press('Enter');
  p.tick(3);
  assert.equal(game.state, 'playing');
  assert.ok(game.world!.projectiles.some((shot) => shot.owner === game.world!.ships[0]));
});

/** The same with How to play opened from there, by somebody new to the game. */
async function reading() {
  const p = await paused();
  p.game.newHere = true;
  p.game.openSidePage('howToPlay');
  return p;
}
const readingOrPaused = (p: BareGame) => [p.shows('how-to-play'), p.shows('pause')];

test('How to play does not open over a fight that goes on', async () => {
  const p = await openGame();
  p.game.startMatch({ seed: 1 });
  p.game.openSidePage('howToPlay');
  assert.equal(p.game.sidePage, null);
});

for (const [what, humans] of [
  ['two computers', [false, false]],
  ['a player and a computer', [true, false]],
] as const) {
  test(`by touch, a fight between ${what} has a pause button`, async () => {
    const p = await openGame(),
      { game } = p;
    game.touchUi = true;
    game.picks.forEach((pick, i) => {
      pick.human = humans[i];
    });
    game.startMatch();
    assert.ok(p.shows('touch-pause'));
  });
}

test('without touch, a fight between two computers has no pause button: Esc does it', async () => {
  const p = await openGame(),
    { game } = p;
  for (const pick of game.picks) pick.human = false;
  game.startMatch();
  assert.ok(!p.shows('touch-pause'));
  p.press('Escape');
  assert.ok(p.shows('pause'));
});

test('the pause screen has Resume and then Quit, as Tab goes through them', async () => {
  assert.deepEqual((await paused()).buttons('pause').slice(0, 4), ['Resume (Esc)', 'Quit to menu']);
});

test('How to play takes the place of the pause screen', async () => {
  assert.deepEqual(readingOrPaused(await reading()), [true, false]);
});

test('once How to play has been opened, the menu need not point it out', async () => {
  assert.equal((await reading()).game.newHere, false);
});

test('How to play from a pause has the keys, its two tabs and one button back', async () => {
  const p = await reading();
  p.assertSays('how-to-play', 'A / D');
  assert.deepEqual(p.buttons('how-to-play'), ['Basics', 'Modes', 'Back (Esc)']);
});

test('a screen reader is told that How to play has opened', async () => {
  (await reading()).assertSays('announcer', 'How to play.');
});

for (const back of ['Escape', 'Enter']) {
  test(`${back} goes from How to play to the pause screen and not to the fight, whose choice no key moved`, async () => {
    const p = await reading();
    p.press('KeyS'); // (moves nothing on the screen behind it)
    p.game.openSidePage('howToPlay');
    p.press(back);
    assert.deepEqual([...readingOrPaused(p), p.game.state, p.game.pauseChoice], [false, true, 'paused', 0]);
  });
}

test('quitting while How to play is up goes to the menu', async () => {
  const p = await reading();
  p.game.quitMatch();
  assert.deepEqual([p.shows('how-to-play'), p.shows('menu')], [false, true]);
});

/** The button of the pause screen that the keys are on. */
const chosen = (p: BareGame) => p.html('id="pause"').match(/<button id="([\w-]+)"[^>]* class="[^"]*\bsel\b/)?.[1];
/** A duel between two people, paused. */
async function pausedDuel() {
  const p = await openGame();
  p.game.startMatch({ ships: p.game.config.ships.slice(0, 2).map((s) => s.id), humans: [true, true], seed: 1 });
  p.tick(2);
  p.press('Escape');
  return p;
}

for (const [who, down, up] of [
  ['player 1', 'KeyS', 'KeyW'],
  ['player 2', 'ArrowDown', 'ArrowUp'],
]) {
  test(`${who}'s keys move the choice on the pause screen, which starts on Resume`, async () => {
    const p = await pausedDuel();
    assert.equal(chosen(p), 'btn-resume');
    p.press(down);
    assert.equal(chosen(p), 'btn-quit');
    p.press(up);
    assert.equal(chosen(p), 'btn-resume');
  });

  test(`${who} quits a paused duel from the keyboard`, async () => {
    const p = await pausedDuel();
    p.press(down);
    p.press('Enter');
    assert.ok(p.shows('menu'));
    assert.equal(p.game.state, 'menu');
  });
}

test('Enter on Resume carries on with the match', async () => {
  const p = await pausedDuel();
  p.press('Enter');
  assert.ok(!p.shows('pause'));
  assert.equal(p.game.state, 'playing');
});

/** A gauntlet's first fight, where P is the pause key. */
async function pausingWithP() {
  const p = await openGame({ tweaks: { 'config/controls.json': { pause: 'KeyP' } } });
  p.game.setMode('gauntlet');
  p.game.startMatch({ seed: 1 });
  return p;
}

test('Resume says Esc and answers to it, when the pause key is another one', async () => {
  const p = await pausingWithP();
  p.press('KeyP');
  p.assertSays('btn-resume', '(Esc)');
  p.press('Escape');
  assert.equal(p.game.state, 'playing');
});

for (const key of ['KeyP', 'Escape']) {
  test(`between two fights holding ${key} leaves, though the button says Esc`, async () => {
    const p = await pausingWithP();
    p.destroy(1);
    p.assertSays('btn-between-quit', '(hold Esc)');
    p.down(key);
    p.tick(65);
    p.up(key);
    assert.equal(p.game.state, 'menu');
  });
}

test('the menu button on a result says Esc and answers to it, when the pause key is another one', async () => {
  const p = await pausingWithP();
  p.destroy(0);
  p.assertSays('btn-menu', '(Esc)');
  p.press('Escape');
  assert.equal(p.game.state, 'menu');
});

/** Where a player may be when Safari takes them back to the page before, and whether that loses something. */
const LEAVING: [string, () => Promise<{ p: BareGame }>, boolean][] = [
  ['on the menu', async () => ({ p: await openGame() }), false],
  ['in a fight that is paused', async () => ({ p: await paused() }), true],
  ['between two fights of the gauntlet', between, true],
  ["on the campaign's map, which is saved", campaign, false],
  ['in a fight of the campaign', inPlanetFight, true],
  [
    'in an online room, picking ships',
    async () => {
      const p = await openGame();
      await meet(p.game, await browser());
      return { p };
    },
    true,
  ],
];
for (const [where, get, loses] of LEAVING)
  test(`leaving the page ${loses ? 'loses something' : 'loses nothing'} ${where}`, async () => {
    const { p } = await get();
    assert.equal(p.game.leavingLoses, loses);
  });

for (const [who, me, coming] of [
  ['the host knows both ships, and has drawn for Random', HOST, 2],
  ["a guest doesn't know which ship Random will be", PLAYER_2, 1],
] as const)
  test(`before an online duel ${who}`, async () => {
    const p = await openGame();
    p.goOnline(me);
    p.game.choose(me, RANDOM_SHIP);
    assert.equal(p.game.nextShips().length, coming);
  });
