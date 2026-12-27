// Starting a local match and moving through it as players do: by the picker's keys and buttons. (What
// needs a browser's own focus, or the look of the page, is in e2e/match-flow.spec.ts.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readJson } from './helpers.ts';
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

test('the numpad\'s Enter does what Enter does on the screens, unless controls.json gives it something else to do', async () => {
  const p = await openGame(), { game } = p;
  p.press('NumpadEnter');
  assert.equal(game.state, 'playing');
  p.press('Escape');
  assert.equal(game.state, 'paused');
  p.press('NumpadEnter');
  assert.equal(game.state, 'playing', 'Resume');
  p.destroy(1);
  p.press('NumpadEnter');
  assert.equal(game.state, 'playing', 'a rematch');

  const bound = await withKeys({ primary: 'NumpadEnter' });
  bound.press('NumpadEnter');
  assert.equal(bound.game.state, 'menu');
  bound.press('Enter');
  bound.down('NumpadEnter');
  assert.equal(bound.game.keys.player(0).primary, true);
});

test('an Enter that a screen answers doesn\'t fire too, until it is pressed again', async () => {
  const p = await withKeys({ primary: 'Enter' }), { game } = p, fires = () => game.keys.player(0).primary;
  /** Hold Enter for a while: whether the ship fires. */
  const held = () => {
    p.down('Enter');
    p.tick();
    p.down('Enter'); // the system repeats it
    p.tick(5);
    return fires();
  };
  assert.equal(held(), false);
  assert.equal(game.state, 'playing');
  p.up('Enter');
  assert.equal(held(), true, 'pressed in the fight');
  p.up('Enter');
  p.press('Escape');
  assert.equal(held(), false, 'on Resume');
  assert.equal(game.state, 'playing');
  p.blur();
  p.held.clear(); // (let go of in another window: no key up comes)
  assert.equal(game.state, 'paused');
  p.press('Enter');
  assert.equal(held(), true);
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

test('choosing who flies starts nothing, by click or by key', async () => {
  const p = await openGame();
  p.press('Quote');
  assert.deepEqual(humans(p), [true, true]);
  p.press('KeyF');
  clickPilot(p, 1, 'Computer');
  assert.equal(p.game.state, 'menu', 'no key says that player 1 is waiting');
  p.press('Quote');
  p.press('KeyG');
  assert.deepEqual(humans(p), [false, true]);
  clickPilot(p, 1, 'Computer');
  assert.deepEqual(humans(p), [false, false]);
  clickPilot(p, 0, 'Human');
  assert.deepEqual(humans(p), [true, false]);
  assert.equal(p.game.state, 'menu');
});

test('browser shortcuts with a game key in them are left to the browser, unless a player flies with Ctrl', async () => {
  const p = await openGame();
  /** Hold a modifier and press a key: whether the game kept that key from the browser, and what it did with it. */
  const shortcut = (p: BareGame, modifier: string, key: string) => {
    p.down(modifier);
    const { defaultPrevented } = p.down(key), { right } = p.game.keys.player(0);
    p.tick();
    p.up(key);
    p.up(modifier);
    return { defaultPrevented, right };
  };
  const { ship } = p.game.picks[0];
  for (const [modifier, key] of [['ControlLeft', 'KeyD'], ['MetaLeft', 'KeyD'], ['ControlLeft', 'KeyF']]) {
    assert.deepEqual(shortcut(p, modifier, key), { defaultPrevented: false, right: false }, `${modifier} ${key}`);
    assert.deepEqual([p.game.state, p.game.picks[0].ship], ['menu', ship], `${modifier} ${key}`);
  }

  // A flight key still down when Ctrl comes up flies from then on. On a Mac nobody says that a key came up while Cmd was down.
  const right = () => p.game.keys.player(0).right;
  p.down('ControlLeft');
  p.down('KeyD');
  assert.equal(right(), false);
  p.up('ControlLeft');
  assert.equal(right(), true, 'Ctrl let go');
  p.down('MetaLeft');
  p.up('MetaLeft');
  assert.equal(right(), false, 'Cmd let go');
  p.up('KeyD');

  // Player 1 has moved thrust to Ctrl, or Cmd: it must not switch their other keys off.
  const { players: [one, two] } = await readJson('config/controls.json');
  for (const thrust of ['ControlLeft', 'MetaLeft']) {
    const own = await openGame({ tweaks: { 'config/controls.json': { players: [{ ...one, thrust }, two] } } });
    assert.deepEqual(shortcut(own, thrust, 'KeyD'), { defaultPrevented: true, right: true }, thrust);
  }
});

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
  p.press('KeyT');
  assert.equal(modeShown(p), 'Team battle');
  assert.equal(p.text('players').match(/pts spent/g)?.length, 2, 'both teams');
  p.press('KeyT');
  assert.equal(modeShown(p), 'Melee');
  p.press('KeyT');
  assert.equal(modeShown(p), 'Gauntlet');
  p.press('KeyT');
  assert.equal(modeShown(p), 'Campaign');
  p.press('KeyT');
  assert.equal(modeShown(p), 'Duel');
  assert.doesNotMatch(p.text('players'), /pts spent/);
});

test('a player who flies with T uses it on the menu, where it no longer switches modes', async () => {
  const { players: [one, two] } = await readJson('config/controls.json');
  const flies = (use: string) => openGame({ tweaks: { 'config/controls.json': { players: [{ ...one, [use]: 'KeyT' }, two] } } });
  const p = await flies('secondary');
  assert.doesNotMatch(p.text('mode-tabs'), /switches/);
  p.press('KeyT');
  assert.deepEqual(humans(p), [false, false]);
  assert.equal(p.game.mode, 'duel');
  // The primary ability's key does nothing on the menu, so there it is free to switch modes.
  const q = await flies('primary');
  assert.match(q.text('mode-tabs'), /T switches/);
  q.press('KeyT');
  assert.equal(q.game.mode, 'team');
  // But for in a team battle, where it keeps a ship.
  assert.doesNotMatch(q.text('mode-tabs'), /switches/);
  q.press('KeyT');
  assert.deepEqual([q.game.mode, q.game.keptOf(q.game.picks[0])], ['team', [0]]);
});

test('a player without a key for down goes round from the budget to the last ship', async () => {
  const { players: [{ down: _, ...one }, two] } = await readJson('config/controls.json');
  const p = await openGame({ tweaks: { 'config/controls.json': { players: [one, two] } } }), { game } = p, [pick] = game.picks;
  game.setMode('team');
  assert.match(p.text('players'), /W move · F keep · A\/D new team/);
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

test('every fight that someone flies counts down first, for each of them, in every mode, and again after a pause', async () => {
  const p = await openGame({ countdown: true }), { game } = p, [a, b, c, d] = game.config.ships.map((s) => s.id);
  /** The numbers on the screen, and whose they are. */
  const numbers = () => [0, 1, 2, 3].flatMap((i) => p.all(`data-launch="${i}"`).map((html) => `${i}: ${words(html)}`));
  const seen = (what: string, players = [0, 1]) => {
    const { world } = game, { time } = world!, say = (text: string) => players.map((i) => `${i}: ${text}`);
    assert.deepEqual(numbers(), say('3'), what);
    p.tick(175);
    assert.deepEqual([numbers(), world!.time], [say('1'), time], what);
    p.tick(10);
    assert.deepEqual(numbers(), say('Go!'), what);
    assert.ok(world!.time > time, what);
    p.tick(50);
    assert.deepEqual(numbers(), [], what);
  };
  const none = (what: string) => {
    assert.deepEqual(numbers(), [], what);
    p.tick(2);
    assert.ok(game.world!.time > 0, what);
  };
  game.startMatch({ ships: [a, b], humans: [true, true], seed: 1 });
  seen('a duel');
  p.press('Escape');
  p.press('Escape');
  assert.ok(game.world!.time > 0);
  seen('after a pause');
  p.blur();
  assert.deepEqual([game.state, numbers()], ['paused', []]);
  game.resume();
  seen('after looking away');
  game.config.campaign.countdown = 5;
  game.startMatch({ ships: [a, b], humans: [true, true], seed: 1 });
  p.tick(150);
  assert.deepEqual(numbers(), ['0: 3', '1: 3']);
  p.press('Escape');
  assert.deepEqual([game.state, numbers()], ['paused', []]);
  p.press('Escape');
  assert.deepEqual([numbers(), game.world!.time], [['0: 5', '1: 5'], 0], 'a pause in the countdown starts it again');
  game.config.campaign.countdown = 3;
  for (const me of [0, 1]) {
    game.startMatch({ ships: [a, b], humans: [me === 0, me === 1], seed: 1 });
    seen('a duel against the computer', [me]);
    p.press('Escape');
    p.press('Escape');
    seen('and after a pause', [me]);
  }
  game.startMatch({ ships: [a, b], humans: [false, false], seed: 1 });
  none('a duel of two computers');
  p.press('Escape');
  p.press('Escape');
  none('and after a pause');
  game.startMatch({ teams: [[a, b], [c, d]], humans: [true, true], seed: 1 });
  seen('a team battle');
  p.destroy(1);
  assert.deepEqual([game.state, numbers()], ['between', []]);
  p.press('Enter');
  seen('its next duel');

  game.showMenu();
  game.setMode('melee');
  game.setHuman(1, false);
  game.startMatch({ seed: 1 });
  seen('a melee against computers', [0]);
  game.showMenu();
  game.addSeat('player 2');
  game.startMatch({ seed: 1 });
  seen('a melee');
  game.showMenu();
  game.setMode('gauntlet');
  game.startMatch({ seed: 1 });
  seen('a gauntlet', [0]);
  p.destroy(1);
  p.tick(60); // (keys do nothing at first)
  p.press('Enter');
  seen('its next fight', [0]);
});

/** Start a team battle of two ships a side and play to the standings after its first duel. */
function toBetween(p: BareGame, humans = [true, true]): void {
  const [a, b, c, d] = p.game.config.ships.map((s) => s.id);
  p.game.startMatch({ teams: [[a, b], [c, d]], humans, seed: 1 });
  p.destroy(1); // (and only just until the duel is called: the countdown has all its time left)
  assert.equal(p.game.state, 'between');
}

test('between duels the next one starts by itself, by Enter or by button, and holding Esc or Quit leaves', async () => {
  const p = await openGame(), { game } = p;
  const nextDuel = (how: string) => {
    assert.equal(game.state, 'playing', how);
    assert.equal(game.world!.ships[1].cfg.id, game.config.ships[3].id, how);
  };
  toBetween(p);
  const seconds = game.config.teams.intermissionSeconds;
  assert.match(p.text('btn-next'), new RegExp(`\\b${seconds}s`));
  p.tick((seconds - 1) * 60 + 5);
  assert.equal(game.state, 'between');
  assert.match(p.text('btn-next'), /\b1s/);
  p.tick(60);
  nextDuel('the countdown');

  toBetween(p);
  p.press('Enter');
  nextDuel('Enter');
  toBetween(p);
  game.nextDuelPressed();
  nextDuel('the button');

  toBetween(p);
  assert.match(p.text('btn-between-quit'), /\(hold Esc\)/);
  p.down('Escape');
  p.tick(30);
  assert.equal(game.state, 'between', 'held for half a second');
  assert.match(p.html('id="btn-between-quit"'), / (49|50|51)[.\d]*%/); // fills up
  p.tick(32);
  assert.equal(game.state, 'menu');
  p.up('Escape');

  // Its button has to be held as well. A tap shows the start of the bar for a moment, and isn't one of Esc.
  toBetween(p);
  game.holdButton('leave');
  p.tick(6);
  game.releaseButton('leave');
  p.tick(6);
  assert.match(p.html('id="btn-between-quit"'), / 10(\.\d+)?%/);
  p.tick(90);
  assert.doesNotMatch(p.html('id="btn-between-quit"'), /linear-gradient/);
  assert.deepEqual([game.state, game.countdownPaused], ['between', false]);
  game.holdButton('leave');
  game.releaseButton('leave'); // within a frame
  p.tick();
  assert.match(p.html('id="btn-between-quit"'), / 5%/);
  game.holdButton('leave');
  p.tick(55);
  assert.equal(game.state, 'between');
  p.tick(7);
  assert.equal(game.state, 'menu');
  // Also when the next duel starts meanwhile.
  toBetween(p);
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

test('between duels a tap of Esc pauses the countdown, and another lets it go on', async () => {
  const p = await openGame(), { game } = p, paused = /paused/;
  toBetween(p);
  p.press('Escape');
  p.tick(600);
  assert.equal(game.state, 'between');
  assert.match(p.text('btn-next'), paused);
  assert.match(p.text('between'), /Tap Esc to go on/);
  p.press('Escape');
  assert.doesNotMatch(p.text('btn-next'), paused);
  p.tick(300);
  assert.equal(game.state, 'playing');

  // The next duel doesn't start under a finger on its way to leave, and Enter starts a paused one.
  toBetween(p);
  assert.doesNotMatch(p.text('btn-next'), paused, 'the pause was for that countdown only');
  game.betweenTimer = 0.1;
  p.down('Escape');
  p.tick(30);
  p.up('Escape');
  p.tick();
  assert.equal(game.state, 'between');
  p.press('Enter');
  assert.equal(game.state, 'playing');

  // Cmd empties the keys that are down: Esc is still held, so that is no tap. Nor is one let go in the next duel.
  toBetween(p);
  p.down('Escape');
  p.tick();
  p.press('MetaLeft');
  p.up('Escape');
  p.tick();
  assert.doesNotMatch(p.text('btn-next'), paused);
  p.down('Escape');
  p.tick();
  p.press('Enter');
  assert.equal(game.state, 'playing');
  p.up('Escape');
  p.tick();
  toBetween(p);
  p.tick();
  assert.doesNotMatch(p.text('btn-next'), paused);
});

for (const how of ['blur', 'hidden'] as const) test(`a local fight pauses when its ${how === 'blur' ? 'window loses the focus' : 'page is hidden'}, and waits to be resumed`, async () => {
  const p = await openGame(), { game } = p;
  const lookAway = () => {
    if (how === 'blur') { p.blur(); return; }
    for (const value of ['hidden', 'visible']) {
      p.page.document.visibilityState = value;
      p.page.document.send('visibilitychange');
    }
  };
  const start = (humans: boolean[]) => game.startMatch({ ships: game.config.ships.slice(0, 2).map((s) => s.id), humans, seed: 1 });
  start([false, true]);
  p.tick(5);
  p.down('Escape'); // not seen by the game yet: it must not end the pause that comes first
  p.up('Escape');
  lookAway();
  assert.ok(p.shows('pause'));
  const at = game.world!.time;
  p.down('Escape');
  p.up('Escape');
  lookAway(); // once more, already paused
  p.page.window.send('focus');
  p.tick(30);
  assert.equal(game.state, 'paused');
  assert.equal(game.world!.time, at);
  game.togglePause();
  p.tick(5);
  assert.ok(game.world!.time > at);

  // Two computers fight on, and the menu stays the menu.
  start([false, false]);
  lookAway();
  assert.equal(game.state, 'playing');
  game.showMenu();
  lookAway();
  assert.equal(game.state, 'menu');

  // Between duels the countdown waits instead, even with Esc on its way down.
  toBetween(p);
  lookAway();
  p.tick(300);
  assert.equal(game.state, 'between');
  assert.match(p.text('btn-next'), /paused/);
  toBetween(p);
  p.down('Escape');
  p.tick();
  lookAway();
  p.up('Escape');
  p.tick(600);
  assert.equal(game.state, 'between');
  assert.match(p.text('btn-next'), /paused/);
  toBetween(p, [false, false]);
  p.down('Escape');
  p.tick();
  p.blur();
  lookAway();
  p.tick(300);
  p.up('Escape');
  assert.equal(game.state, 'playing');
});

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

test('How to play opens from the pause screen, and Esc goes back there and not to the fight', async () => {
  const p = await openGame(), { game } = p;
  game.startMatch({ seed: 1 });
  game.openSidePage('howToPlay');
  assert.equal(game.sidePage, null, 'not over a fight that goes on');
  p.press('Escape');
  assert.deepEqual(p.buttons('pause').slice(0, 4), ['Resume (Esc)', 'Quit to menu'], 'as Tab goes through them');
  game.newHere = true;
  game.openSidePage('howToPlay');
  assert.equal(game.newHere, false, 'and the menu need not point it out any more');
  assert.deepEqual([p.shows('how-to-play'), p.shows('pause')], [true, false]);
  assert.match(p.text('how-to-play'), /A \/ D/);
  assert.deepEqual(p.buttons('how-to-play'), ['Back (Esc)']);
  assert.match(p.text('announcer'), /How to play\./);
  p.press('KeyS'); // (moves nothing on the screen behind it)
  for (const back of ['Escape', 'Enter']) {
    game.openSidePage('howToPlay');
    p.press(back);
    assert.deepEqual([p.shows('how-to-play'), p.shows('pause'), game.state, game.pauseChoice], [false, true, 'paused', 0], back);
  }
  game.openSidePage('howToPlay');
  game.quitMatch();
  assert.deepEqual([p.shows('how-to-play'), p.shows('menu')], [false, true]);
});

test('either player quits a paused duel from the keyboard', async () => {
  const p = await openGame(), { game } = p;
  const pause = () => {
    game.startMatch({ ships: game.config.ships.slice(0, 2).map((s) => s.id), humans: [true, true], seed: 1 });
    p.tick(2);
    p.press('Escape');
  };
  const chosen = () => p.html('id="pause"').match(/<button id="([\w-]+)"[^>]* class="[^"]*\bsel\b/)?.[1];
  for (const [down, up] of [['KeyS', 'KeyW'], ['ArrowDown', 'ArrowUp']]) {
    pause();
    assert.equal(chosen(), 'btn-resume');
    p.press(down);
    assert.equal(chosen(), 'btn-quit');
    p.press(up);
    assert.equal(chosen(), 'btn-resume');
    p.press(down);
    p.press('Enter');
    assert.ok(p.shows('menu'));
    assert.equal(game.state, 'menu');
  }

  // Enter on Resume carries on with the match.
  pause();
  p.press('Enter');
  assert.ok(!p.shows('pause'));
  assert.equal(game.state, 'playing');
});

test('the buttons that say Esc answer to it when the pause key is another one', async () => {
  const p = await openGame({ tweaks: { 'config/controls.json': { pause: 'KeyP' } } }), { game } = p;
  const start = () => { const [a, b, c] = game.config.ships.map((s) => s.id); game.startMatch({ teams: [[a, b], [c]], humans: [true, true], seed: 1 }); };
  start();
  p.press('KeyP');
  assert.match(p.text('btn-resume'), /\(Esc\)/);
  p.press('Escape');
  assert.equal(game.state, 'playing');
  for (const key of ['KeyP', 'Escape']) {
    start();
    p.destroy(0);
    assert.match(p.text('btn-between-quit'), /\(hold Esc\)/);
    p.down(key);
    p.tick(65);
    p.up(key);
    assert.equal(game.state, 'menu', key);
  }
  start();
  p.destroy(1);
  assert.match(p.text('btn-menu'), /\(Esc\)/);
  p.press('Escape');
  assert.equal(game.state, 'menu');
});
