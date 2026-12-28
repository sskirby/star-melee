// Starting a local match and moving through it as players do: by the picker's keys and buttons. (What
// needs a browser's own focus, or the look of the page, is in e2e/match-flow.spec.ts.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inALine, readJson } from './helpers.ts';
import { openGame, words, type BareGame } from './bare-game.ts';

const humans = (p: BareGame) => p.game.picks.map((pick) => pick.human);
const clickPilot = (p: BareGame, i: number, name: 'Human' | 'Computer') => { p.game.setHuman(i, name === 'Human'); p.tick(); };
const clickShip = (p: BareGame, i: number, id: string) => p.game.choose(i, id);

test('the fire keys do nothing in the picker, in any mode, but for keeping a ship (test/menu.test.ts): Enter starts the match', async () => {
  for (const mode of ['duel', 'team', 'gauntlet'] as const) {
    const p = await openGame(), { game } = p;
    game.setMode(mode);
    clickPilot(p, 1, 'Human');
    if (mode === 'team') for (const key of ['KeyW', 'KeyI']) p.press(key); // to the budget: there is no ship to keep
    const picks = JSON.stringify(game.picks), column = p.html('id="players"');
    for (const key of ['KeyF', 'Semicolon']) p.press(key);
    assert.equal(game.state, 'menu', mode);
    assert.equal(JSON.stringify(game.picks), picks, mode);
    assert.equal(p.html('id="players"'), column, mode);
    assert.doesNotMatch(p.text('players'), /ready|start/i, mode);
    p.press('Enter');
    assert.equal(game.state, 'playing', mode);
  }
});

/** The game with these keys for player 1, in place of the usual ones. */
const withKeys = async (keys: object) => {
  const { players: [one, two] } = await readJson('config/controls.json');
  return openGame({ tweaks: { 'config/controls.json': { players: [{ ...one, ...keys }, two] } } });
};

/** A duel that the numpad's Enter has started. */
async function startedByNumpad() {
  const p = await openGame();
  p.press('NumpadEnter');
  return p;
}

test('the numpad\'s Enter starts a match, as Enter does', async () => {
  assert.equal((await startedByNumpad()).game.state, 'playing');
});

test('the numpad\'s Enter resumes a paused match', async () => {
  const p = await startedByNumpad();
  p.press('Escape');
  assert.equal(p.game.state, 'paused');
  p.press('NumpadEnter');
  assert.equal(p.game.state, 'playing');
});

test('the numpad\'s Enter starts a rematch', async () => {
  const p = await startedByNumpad();
  p.destroy(1);
  p.press('NumpadEnter');
  assert.equal(p.game.state, 'playing');
});

test('the numpad\'s Enter starts nothing once controls.json gives it to an ability', async () => {
  const p = await withKeys({ primary: 'NumpadEnter' });
  p.press('NumpadEnter');
  assert.equal(p.game.state, 'menu');
});

test('the numpad\'s Enter fires in a fight once controls.json makes it the fire key', async () => {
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
  const p = await withKeys({ primary: 'Enter' }), fired = holdEnter(p);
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

test('Enter on a button that has the focus presses that, and fires nothing until it is pressed again', async () => {
  for (const key of ['Enter', 'NumpadEnter', 'Space']) {
    const p = await withKeys({ primary: key }), { game } = p, { window } = p.page;
    window.send('keydown', { code: key, target: new HTMLButtonElement() });
    game.startMatch(); // the button's job
    assert.equal(game.keys.pressed.size, 0);
    window.send('keydown', { code: key, repeat: true });
    assert.equal(game.keys.player(0).primary, false, key);
    window.send('keyup', { code: key });
    window.send('keydown', { code: key });
    assert.equal(game.keys.player(0).primary, true, key);
  }
});

test('Enter on a link that has the focus opens it, and starts no fight', async () => {
  const p = await openGame(), { game } = p, { window } = p.page;
  window.send('keydown', { code: 'Enter', target: new HTMLAnchorElement() });
  p.tick();
  assert.equal(game.overlay, 'menu');
  window.send('keyup', { code: 'Enter' });
  p.press('Enter');
  assert.equal(game.overlay, null);
});

test('Enter takes the choice on the pause screen for a player who flies with it too', async () => {
  for (const keys of [{ thrust: 'Enter' }, { down: 'Enter' }]) {
    const p = await withKeys(keys), { game } = p;
    game.startMatch();
    p.press('Escape');
    assert.equal(game.state, 'paused');
    p.press('Enter');
    assert.equal(game.state, 'playing');
  }
});

/** The menu where player 2's special key has made them human. */
async function bothHuman() {
  const p = await openGame();
  p.press('Quote');
  return p;
}

test('player 2\'s special key makes them human', async () => {
  assert.deepEqual(humans(await bothHuman()), [true, true]);
});

test('a fire key pressed while two play leaves no "ready" that starts the match once player 2 is a computer', async () => {
  const p = await bothHuman();
  p.press('KeyF');
  clickPilot(p, 1, 'Computer');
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
  clickPilot(p, 0, 'Computer');
  clickPilot(p, 1, 'Computer');
  assert.deepEqual(humans(p), [false, false]);
  clickPilot(p, 0, 'Human');
  assert.deepEqual(humans(p), [true, false]);
  assert.equal(p.game.state, 'menu');
});

/** Hold a modifier and press a key: whether the game kept that key from the browser, and whether player 1 turned right. */
function shortcut(p: BareGame, modifier: string, key: string) {
  p.down(modifier);
  const { defaultPrevented } = p.down(key), { right } = p.game.keys.player(0);
  p.tick();
  p.up(key);
  p.up(modifier);
  return { defaultPrevented, right };
}

for (const [name, modifier, key] of [['Ctrl+D', 'ControlLeft', 'KeyD'], ['Cmd+D', 'MetaLeft', 'KeyD'], ['Ctrl+F', 'ControlLeft', 'KeyF']]) {
  test(`${name}, a browser shortcut with a game key in it, is left to the browser`, async () => {
    const p = await openGame(), { ship } = p.game.picks[0];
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

test('the camera keeps a ship that explodes in view until the result shows', async () => {
  const p = await openGame(), { game } = p;
  p.press('Enter');
  const world = game.world!, r = game.renderer, [survivor, wreck] = world.ships;
  Object.assign(survivor, { x: -1500, y: 900, vx: -500, vy: 0 }); // flying away from where the other dies
  Object.assign(wreck, { x: -1300, y: 900 });
  r.updateCamera(world, 0, true);
  world.damageShip(wreck, 999);
  for (let s = 0.25; s <= 2; s += 0.25) {
    p.tick(15);
    r.updateCamera(world, 0.25); // drawing is off, so the camera is moved by hand
    assert.ok(Math.abs(world.arena.dx(r.view, wreck)) < r.view.h * r.aspect / 2 && Math.abs(world.arena.dy(r.view, wreck)) < r.view.h / 2, `${s} s after the death`);
  }
  assert.equal(game.state, 'playing');
});

/** The mode whose tab is pressed. */
const modeShown = (p: BareGame) => words(p.html('id="mode-tabs"').match(/<button[^>]* aria-pressed="true".*?<\/button>/)![0]);

test('T switches between duel, team battle, melee, gauntlet and campaign', async () => {
  const p = await openGame();
  const shown = [1, 2, 3, 4, 5].map(() => { p.press('KeyT'); return modeShown(p); });
  assert.deepEqual(shown, ['Team battle', 'Melee', 'Gauntlet', 'Campaign', 'Duel']);
});

/** How many players' columns say what they have spent on a team. */
const teamsSpent = (p: BareGame) => p.text('players').match(/pts spent/g)?.length ?? 0;

test('the menu that T switches to shows both teams of a team battle', async () => {
  const p = await openGame();
  p.press('KeyT');
  assert.equal(teamsSpent(p), 2);
});

test('once T has come round to the duel again, no team is shown', async () => {
  const p = await openGame();
  for (let i = 0; i < 5; i++) p.press('KeyT');
  assert.equal(teamsSpent(p), 0);
});

test('a player whose special ability is on T uses it on the menu, where it no longer switches modes', async () => {
  const p = await withKeys({ secondary: 'KeyT' });
  p.assertNeverSays('mode-tabs', 'switches');
  p.press('KeyT');
  assert.deepEqual(humans(p), [false, false]);
  assert.equal(p.game.mode, 'duel');
});

/** A player who has their primary ability on T has pressed it on the menu. That key does nothing there, so it switched modes. */
async function teamBattleByPrimaryT() {
  const p = await withKeys({ primary: 'KeyT' }), said = p.text('mode-tabs');
  p.press('KeyT');
  return { p, said };
}

test('a primary ability on T leaves T to switch modes on the menu', async () => {
  const { p, said } = await teamBattleByPrimaryT();
  assert.ok(said.includes('T switches'), said);
  assert.equal(p.game.mode, 'team');
});

test('in a team battle a primary ability on T keeps a ship, and switches no mode', async () => {
  const { p } = await teamBattleByPrimaryT();
  p.assertNeverSays('mode-tabs', 'switches');
  p.press('KeyT');
  assert.deepEqual([p.game.mode, p.game.keptOf(p.game.picks[0])], ['team', [0]]);
});

test('a player without a key for down goes round from the budget to the last ship', async () => {
  const { players: [{ down: _, ...one }, two] } = await readJson('config/controls.json');
  const p = await openGame({ tweaks: { 'config/controls.json': { players: [one, two] } } }), { game } = p, [pick] = game.picks;
  game.setMode('team');
  p.assertSays('players', 'W move · F keep · A/D new team');
  const n = pick.team.length;
  assert.deepEqual([1, 2, 3].map(() => { p.press('KeyW'); return game.teamRow(pick); }), [0, n, n - 1]);
});

test('the picker does not say that a fire key on Enter keeps a ship, as Enter starts the match', async () => {
  const p = await withKeys({ primary: 'Enter' });
  p.game.setMode('team');
  assert.doesNotMatch(p.text('players'), /Enter keep/);
  assert.match(p.text('players'), /; keep/, 'player 2 has another key for it');
  p.press('Enter');
  assert.equal(p.game.state, 'playing');
});

test('holding a picker key repeats it, as the system repeats the key', async () => {
  const p = await openGame(), { game } = p;
  const list = game.duelChoices(game.picks[0]), index = () => list.indexOf(game.picks[0].ship), before = index();
  for (let i = 0; i < 4; i++) { p.down('KeyS'); p.tick(); }
  p.up('KeyS');
  p.tick();
  assert.equal(index(), (before + 4) % list.length);

  // The team budget repeats too.
  game.setMode('team');
  const { budget } = game.picks[1], { budgetStep, minBudget } = game.config.teams;
  const hold = (key: string, times: number) => { for (let i = 0; i < times; i++) { p.down(key); p.tick(); } p.up(key); };
  p.press('KeyI');
  hold('KeyJ', 2);
  assert.equal(game.picks[1].budget, Math.max(minBudget, budget - 2 * budgetStep));
  hold('KeyL', 3);
  assert.equal(game.picks[1].budget, Math.max(minBudget, budget - 2 * budgetStep) + 3 * budgetStep);
  // ...and so does moving over the ships.
  hold('KeyK', 3);
  assert.equal(game.teamRow(game.picks[1]), 3);
});

test('Random draws different ships from match to match, and stays the pick', async () => {
  const p = await openGame(), { game } = p, seen: string[][] = [[], []];
  for (const i of [0, 1]) clickShip(p, i, 'random');
  for (let n = 0; n < 12; n++) { game.startMatch(); game.world!.ships.forEach((s, i) => seen[i].push(s.cfg.id)); }
  // 12 draws out of 36 ships: all the same by chance once in 10^17.
  for (const ids of seen) assert.ok(new Set(ids).size > 1);
  assert.deepEqual(game.picks.map((pick) => pick.ship), ['random', 'random']);
  game.world!.ships.forEach((s, i) => assert.ok(p.text('hud').includes(`P${i + 1} ${s.cfg.name}`)));
});

test('a team\'s points are shown without rounding noise when scores have decimals', async () => {
  const p = await openGame(), { game } = p, three = game.config.ships.slice(0, 3);
  [20.1, 21.2, 19.3].forEach((score, i) => { three[i].score = score; });
  game.picks[0].team = three.map((s) => s.id);
  game.setMode('team');
  assert.match(p.text('players'), /60\.6 pts spent/);
});

/** The numbers on the screen, and whose they are. */
const numbers = (p: BareGame) => [0, 1, 2, 3].flatMap((i) => p.all(`data-launch="${i}"`).map((html) => `${i}: ${words(html)}`));
/** These players are counted in from 3, with the world standing still until the Go, and then the numbers go. */
function assertCountsDown(p: BareGame, players = [0, 1]) {
  const { world } = p.game, { time } = world!, say = (text: string) => players.map((i) => `${i}: ${text}`);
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
  const p = await openGame({ countdown: true }), [a, b] = p.game.config.ships.map((s) => s.id);
  p.game.startMatch({ ships: [a, b], humans, seed: 1 });
  return p;
}
const pauseAndResume = (p: BareGame) => { p.press('Escape'); p.press('Escape'); };

test('a duel counts down for both its players, and the world stands still until the Go', async () => {
  assertCountsDown(await duel());
});

test('a fight counts down again after a pause', async () => {
  const p = await duel();
  p.tick(240); // (past the first countdown)
  pauseAndResume(p);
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
  const p = await openGame({ countdown: true }), { game } = p, [a, b] = game.config.ships.map((s) => s.id);
  game.config.campaign.countdown = 5;
  game.startMatch({ ships: [a, b], humans: [true, true], seed: 1 });
  p.tick(150);
  assert.deepEqual(numbers(p), ['0: 3', '1: 3']);
  p.press('Escape');
  assert.deepEqual([game.state, numbers(p)], ['paused', []]);
  p.press('Escape');
  assert.deepEqual([numbers(p), game.world!.time], [['0: 5', '1: 5'], 0]);
});

for (const me of [0, 1]) {
  const alone = () => duel([me === 0, me === 1]);

  test(`player ${me + 1} against the computer is counted in alone`, async () => {
    assertCountsDown(await alone(), [me]);
  });

  test(`player ${me + 1} against the computer is counted in alone again after a pause`, async () => {
    const p = await alone();
    p.tick(240);
    pauseAndResume(p);
    assertCountsDown(p, [me]);
  });
}

test('a duel of two computers starts at once', async () => {
  assertFliesAtOnce(await duel([false, false]));
});

test('a duel of two computers goes on at once after a pause', async () => {
  const p = await duel([false, false]);
  p.tick(2);
  pauseAndResume(p);
  assertFliesAtOnce(p);
});

/** A team battle of two ships a side between two people, counting down to its first duel. */
async function teamBattle() {
  const p = await openGame({ countdown: true }), [a, b, c, d] = p.game.config.ships.map((s) => s.id);
  p.game.startMatch({ teams: [[a, b], [c, d]], humans: [true, true], seed: 1 });
  return p;
}
/** The same between its first two duels. */
async function teamBattleBetween() {
  const p = await teamBattle();
  p.destroy(1);
  return p;
}

test('a team battle counts down', async () => {
  assertCountsDown(await teamBattle());
});

test('no numbers are shown between two duels', async () => {
  const p = await teamBattleBetween();
  assert.deepEqual([p.game.state, numbers(p)], ['between', []]);
});

test('the next duel of a team battle counts down too', async () => {
  const p = await teamBattleBetween();
  p.press('Enter');
  assertCountsDown(p);
});

for (const [fight, set, players] of [
  ['a melee against computers', (game) => { game.setMode('melee'); game.setHuman(1, false); }, [0]],
  ['a melee of two people and two computers', (game) => { game.setMode('melee'); game.addSeat('player 2'); }, [0, 1]],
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

/** Start a team battle of two ships a side and play to the standings after its first duel. */
function toBetween(p: BareGame, humans = [true, true]): void {
  const [a, b, c, d] = p.game.config.ships.map((s) => s.id);
  p.game.startMatch({ teams: [[a, b], [c, d]], humans, seed: 1 });
  p.destroy(1); // (and only just until the duel is called: the countdown has all its time left)
  assert.equal(p.game.state, 'between');
}

/** A team battle between its first two duels. */
async function between(humans?: boolean[]) {
  const p = await openGame();
  toBetween(p, humans);
  return { p, game: p.game };
}
function assertNextDuel(game: BareGame['game']) {
  assert.equal(game.state, 'playing');
  assert.equal(game.world!.ships[1].cfg.id, game.config.ships[3].id);
}

test('between duels the button says how long it is until the next', async () => {
  const { p, game } = await between(), seconds = game.config.teams.intermissionSeconds;
  assert.match(p.text('btn-next'), new RegExp(`\\b${seconds}s`));
  p.tick((seconds - 1) * 60 + 5);
  assert.match(p.text('btn-next'), /\b1s/);
});

test('the next duel starts by itself when the countdown is over, and not before', async () => {
  const { p, game } = await between();
  p.tick((game.config.teams.intermissionSeconds - 1) * 60 + 5);
  assert.equal(game.state, 'between');
  p.tick(60);
  assertNextDuel(game);
});

for (const [how, go] of [['Enter', (p: BareGame) => p.press('Enter')], ['its button', (p: BareGame) => p.game.nextDuelPressed()]] as const) {
  test(`${how} starts the next duel`, async () => {
    const { p, game } = await between();
    go(p);
    assertNextDuel(game);
  });
}

/** How full the quit button's bar is, as it is on the screen. */
const quitBar = (p: BareGame) => p.html('id="btn-between-quit"');

test('the quit button between duels says to hold Esc', async () => {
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

test('half a second of Esc between duels fills the quit button by half, and does not leave yet', async () => {
  const { p, game } = await escHeld();
  assert.equal(game.state, 'between');
  assert.match(quitBar(p), / (49|50|51)[.\d]*%/);
});

test('Esc held for a second between duels leaves for the menu', async () => {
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

test('a tap on the quit button does not leave, nor pause the countdown as a tap of Esc does', async () => {
  const { p, game } = await tappedQuit();
  p.tick(90);
  assert.deepEqual([game.state, game.countdownPaused], ['between', false]);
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

test('a quit button that is held still leaves when the next duel starts meanwhile', async () => {
  const { p, game } = await between();
  game.holdButton('leave');
  p.tick(30);
  game.nextDuelPressed();
  p.tick(20);
  assert.equal(game.state, 'playing');
  p.tick(12);
  assert.equal(game.state, 'menu');
});

test('leaving between two duels goes back to the menu while the next ships are being built', async () => {
  const p = await openGame(), { game } = p;
  toBetween(p);
  game.manual = false; // or no ships are built ahead
  game.rendering = true;
  try {
    game.quitMatch();
    assert.deepEqual([game.state, game.overlay], ['menu', 'menu']);
    assert.deepEqual(game.nextShips().map((s) => s.id), game.picks.map((pick) => pick.team[0]));
  } finally { game.renderer.shipYard.stop(); }
});

/** Between two duels, the countdown paused by a tap of Esc, and ten seconds gone by. */
async function pausedCountdown() {
  const m = await between();
  m.p.press('Escape');
  m.p.tick(600);
  return m;
}

test('between duels a tap of Esc pauses the countdown, and the screen says how to go on', async () => {
  const { p, game } = await pausedCountdown();
  assert.equal(game.state, 'between');
  p.assertSays('btn-next', 'paused');
  p.assertSays('between', 'Tap Esc to go on');
});

test('another tap of Esc lets the countdown go on', async () => {
  const { p, game } = await pausedCountdown();
  p.press('Escape');
  p.assertNeverSays('btn-next', 'paused');
  p.tick(300);
  assert.equal(game.state, 'playing');
});

test('a pause of the countdown is for that one only', async () => {
  const { p } = await pausedCountdown();
  p.press('Escape');
  p.tick(300);
  toBetween(p);
  p.assertNeverSays('btn-next', 'paused');
});

/** Esc was on its way down and up as the countdown would have ended. */
async function tapAsItEnds() {
  const m = await between();
  m.game.betweenTimer = 0.1;
  m.p.down('Escape');
  m.p.tick(30);
  m.p.up('Escape');
  m.p.tick();
  return m;
}

test('the next duel does not start under a finger that is on its way to leave', async () => {
  assert.equal((await tapAsItEnds()).game.state, 'between');
});

test('Enter starts the next duel while the countdown is paused', async () => {
  const { p, game } = await tapAsItEnds();
  p.press('Enter');
  assert.equal(game.state, 'playing');
});

// Cmd empties the keys that are down: Esc is still held, so that is no tap.
test('Cmd pressed while Esc is held does not make a tap of it', async () => {
  const { p } = await between();
  p.down('Escape');
  p.tick();
  p.press('MetaLeft');
  p.up('Escape');
  p.tick();
  p.assertNeverSays('btn-next', 'paused');
});

test('an Esc let go of in the next duel is no tap for the countdown after it', async () => {
  const { p, game } = await between();
  p.down('Escape');
  p.tick();
  p.press('Enter');
  assert.equal(game.state, 'playing');
  p.up('Escape');
  p.tick();
  toBetween(p);
  p.tick();
  p.assertNeverSays('btn-next', 'paused');
});

for (const how of ['blur', 'hidden'] as const) {
  const when = how === 'blur' ? 'when the window loses the focus' : 'when the page is hidden';
  const lookAway = (p: BareGame) => {
    if (how === 'blur') { p.blur(); return; }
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
    const p = await lookedAway(), at = p.game.world!.time;
    p.down('Escape');
    p.up('Escape');
    lookAway(p); // once more, already paused
    p.page.window.send('focus');
    p.tick(30);
    assert.equal(p.game.state, 'paused');
    assert.equal(p.game.world!.time, at);
  });

  test(`a fight paused ${when} goes on once resumed`, async () => {
    const p = await lookedAway(), at = p.game.world!.time;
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

  test(`the countdown between duels waits ${when}`, async () => {
    const { p, game } = await between();
    lookAway(p);
    p.tick(300);
    assert.equal(game.state, 'between');
    p.assertSays('btn-next', 'paused');
  });

  test(`the countdown between duels waits ${when}, even with Esc on its way down`, async () => {
    const { p, game } = await between();
    p.down('Escape');
    p.tick();
    lookAway(p);
    p.up('Escape');
    p.tick(600);
    assert.equal(game.state, 'between');
    p.assertSays('btn-next', 'paused');
  });

  test(`a team battle of two computers goes on ${when}, between duels too`, async () => {
    const { p, game } = await between([false, false]);
    p.down('Escape');
    p.tick();
    p.blur();
    lookAway(p);
    p.tick(300);
    p.up('Escape');
    assert.equal(game.state, 'playing');
  });
}

test('keys held as the window loses focus are let go', async () => {
  const p = await openGame(), { game } = p;
  p.press('Enter');
  assert.equal(game.state, 'playing');
  p.down('KeyW');
  p.down('KeyF');
  const { thrust, primary } = game.humanInput(0);
  assert.deepEqual({ thrust, primary }, { thrust: true, primary: true });
  p.blur();
  assert.deepEqual(game.humanInput(0), { thrust: false, left: false, right: false, primary: false, secondary: false });
});

const shots = (p: BareGame) => p.game.world!.projectiles.filter((shot) => shot.owner === p.game.world!.ships[0]).length;

test('fire held through the countdown between duels still fires as the next one starts', async () => {
  const p = await openGame(), { game } = p;
  game.startMatch({ teams: [['talon_interceptor', 'talon_interceptor'], ['bastion_carrier', 'bastion_carrier']], humans: [true, false], seed: 1 });
  p.tick(2);
  p.destroy(1);
  assert.equal(game.state, 'between');
  p.down('KeyF');
  p.tick();
  game.betweenTimer = 0;
  p.tick(3);
  assert.equal(game.state, 'playing');
  assert.ok(shots(p) > 0);
});

/** A duel, paused. */
async function paused() {
  const p = await openGame();
  p.game.startMatch({ seed: 1 });
  p.press('Escape');
  return p;
}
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

for (const [what, humans] of [['two computers', [false, false]], ['a player and a computer', [true, false]]] as const) {
  test(`by touch, a fight between ${what} has a pause button`, async () => {
    const p = await openGame(), { game } = p;
    game.touchUi = true;
    game.picks.forEach((pick, i) => { pick.human = humans[i]; });
    game.startMatch();
    assert.ok(p.shows('touch-pause'));
  });
}

test('without touch, a fight between two computers has no pause button: Esc does it', async () => {
  const p = await openGame(), { game } = p;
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

test('How to play from a pause has the keys, and one button back', async () => {
  const p = await reading();
  p.assertSays('how-to-play', 'A / D');
  assert.deepEqual(p.buttons('how-to-play'), ['Back (Esc)']);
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

for (const [who, down, up] of [['player 1', 'KeyS', 'KeyW'], ['player 2', 'ArrowDown', 'ArrowUp']]) {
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

/** A team battle of two ships against one, where P is the pause key. */
async function pausingWithP() {
  const p = await openGame({ tweaks: { 'config/controls.json': { pause: 'KeyP' } } }), [a, b, c] = p.game.config.ships.map((s) => s.id);
  p.game.startMatch({ teams: [[a, b], [c]], humans: [true, true], seed: 1 });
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
  test(`between duels holding ${key} leaves, though the button says Esc`, async () => {
    const p = await pausingWithP();
    p.destroy(0);
    p.assertSays('btn-between-quit', '(hold Esc)');
    p.down(key);
    p.tick(65);
    p.up(key);
    assert.equal(p.game.state, 'menu');
  });
}

test('the menu button on a result says Esc and answers to it, when the pause key is another one', async () => {
  const p = await pausingWithP();
  p.destroy(1);
  p.assertSays('btn-menu', '(Esc)');
  p.press('Escape');
  assert.equal(p.game.state, 'menu');
});
