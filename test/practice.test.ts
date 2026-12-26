// The practice range: a duel against a target, picked beside Human and Computer in player 2's column.
import { clearReports, counted, logs } from './fakes/reports.ts'; // (first: see there)
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame, words, type BareGame } from './bare-game.ts';
import { RANDOM_SHIP } from '../src/picks.ts';
import type { ControlsConfig } from '../src/types.ts';
import { readJson } from './helpers.ts';

beforeEach(clearReports);

const pilots = ({ game }: BareGame) => game.picks.map((p) => (p.target ? 'target' : p.human ? 'human' : 'computer'));
/** What is lit up in player 2's column, of the choices of who flies. */
const lit = (p: BareGame) => [...p.html('data-player="1"').matchAll(/<button[^>]*aria-pressed="true"[^>]*>(Human|Computer|Target)</g)].map((m) => m[1]);
const flown = ({ game }: BareGame) => game.world!.ships[0].cfg.id;

/** The range, with these ships, on a field picked by chance unless there is a seed. */
async function onTheRange(ship = 'red_marlin', target = 'iron_swarm', open?: Parameters<typeof openGame>[0], seed?: number) {
  const p = await openGame(open), { game } = p;
  game.choose(0, ship);
  game.choose(1, target);
  game.setTarget();
  if (seed === undefined) p.press('Enter');
  else {
    game.startMatch({ seed });
    p.tick(); // (a heading is only put in its usual range by a step)
  }
  assert.deepEqual([game.state, game.practice.on], ['playing', true]);
  return p;
}

test('player 2\'s key goes round computer, human and target, and only a person has a target', async () => {
  const p = await openGame();
  assert.deepEqual([pilots(p), lit(p)], [['human', 'computer'], ['Computer']]);
  p.press('Quote');
  assert.deepEqual([pilots(p), lit(p)], [['human', 'human'], ['Human']]);
  p.press('Quote');
  assert.deepEqual([pilots(p), lit(p)], [['human', 'target'], ['Target']]);
  assert.match(p.text('announcer'), /Player 2: [^.]*, target\./);
  p.press('Quote');
  assert.deepEqual([pilots(p), lit(p)], [['human', 'computer'], ['Computer']]);

  p.game.setHuman(0, false);
  p.game.setTarget();
  assert.deepEqual(pilots(p), ['human', 'target'], 'choosing it makes player 1 a person');
  p.press('KeyG');
  assert.deepEqual(pilots(p), ['computer', 'computer'], 'it goes when the computer flies for them');
  p.game.setTarget();
  p.game.setHuman(1, false);
  assert.deepEqual(pilots(p), ['human', 'computer'], 'by click');
});

test('player 2\'s key leaves the target out while the computer flies for player 1, who stays one', async () => {
  const p = await openGame();
  p.press('KeyG');
  assert.doesNotMatch(p.text('menu'), /CPU\/target/, 'and the hint does not promise one');
  p.press('Quote');
  assert.deepEqual(pilots(p), ['computer', 'human']);
  p.press('Quote');
  assert.deepEqual(pilots(p), ['computer', 'computer']);
});

test('only player 2 is offered a target, and with it there is no skill to choose and the menu says what it is', async () => {
  const p = await openGame(), { game } = p;
  const skill = () => /class="skill[^>]*visibility:visible/.test(p.html('data-player="1"'));
  assert.doesNotMatch(p.html('data-player="0"'), /<button[^>]*>Target/);
  assert.match(p.html('data-player="1"'), /<button[^>]*>Target/);
  assert.match(words(p.html('data-player="1"')), /human\/CPU\/target/);
  assert.deepEqual([skill(), /never shoots back/.test(p.text('menu'))], [true, false]);
  game.setTarget();
  assert.deepEqual([skill(), /never shoots back/.test(p.text('menu'))], [false, true]);
});

test('a click on Computer in a team battle, where it is lit already, leaves the duel its target', async () => {
  const p = await openGame(), { game } = p;
  game.setTarget();
  game.setMode('team');
  assert.deepEqual(lit(p), ['Computer']);
  game.setHuman(1, false);
  game.setMode('duel');
  assert.deepEqual(pilots(p), ['human', 'target']);
});

test('a match asked for by its ships or teams is no practice', async () => {
  const { game } = await openGame(), { id } = game.config.ships[0];
  for (const match of [{ ships: [id, id] }, { teams: [[id], [id]] }]) {
    game.setTarget();
    game.startMatch({ ...match, humans: [false, true] });
    assert.deepEqual([game.practice.on, game.picks[1].target], [false, false]);
    game.showMenu();
    game.setMode('duel');
  }
});

test('there is a target in a duel only: a team battle, the gauntlet and online play have none', async () => {
  const p = await openGame(), { game } = p;
  game.setTarget();
  for (const mode of ['team', 'gauntlet'] as const) {
    game.setMode(mode);
    assert.doesNotMatch(p.text('players'), /Target/, mode);
    assert.equal(game.practising, false, mode);
    p.press('Enter');
    assert.deepEqual([game.practice.on, game.controllers.map((c) => Object.keys(c)[0])], [false, ['human', 'ai']], mode);
    game.showMenu();
  }
  game.setMode('team');
  p.press('Quote');
  p.press('Quote');
  assert.deepEqual(pilots(p), ['human', 'computer'], 'its key leaves it out');
  game.setMode('duel');
  game.setTarget();
  game.connectOnline({ send() {}, close() {}, onMessage() {}, onClose() {} }, 0, 'ABCDE');
  assert.equal(game.practising, false);
  assert.doesNotMatch(p.text('players'), /Target/);
  game.leaveOnline();
  assert.deepEqual(pilots(p), ['human', 'target'], 'back');
});

test('the target is remembered between visits, but not one for the computer to fly against', async () => {
  let p = await openGame();
  p.game.setTarget();
  const saved = p.page.localStorage.all();
  p = await openGame({ saved });
  assert.deepEqual(pilots(p), ['human', 'target']);
  p = await openGame({ saved: { 'kirbyMelee.picks': JSON.stringify({ mode: 'duel', players: [{ human: false }, { human: true, target: true }] }) } });
  assert.deepEqual(pilots(p), ['human', 'target']);
});

test('the target presses nothing, and whoever is lost comes back: no result ever comes up', async () => {
  // (a set field: on some, the drifting target is lost on its own too, and is one gate ahead)
  const p = await onTheRange(undefined, undefined, undefined, 5), { game } = p;
  for (const key of ['KeyI', 'KeyJ', 'Semicolon', 'Quote']) p.down(key); // (player 2's keys fly nobody)
  const world = game.world!, angle = world.ships[1].angle;
  p.tick(120);
  assert.deepEqual([world.ships[1].angle, world.energyUsed[1] ?? 0], [angle, 0]);
  for (let n = 1; n <= 2; n++) for (const i of [1, 0]) {
    p.strike(i);
    p.tick(60 * 5);
    assert.deepEqual([game.state, world.ships[i].alive, world.ships[i].nth], ['playing', true, n]);
  }
  assert.equal(game.world, world);
  assert.deepEqual([game.recording, logs.length], [null, 0], 'nothing is recorded, or reported as a duel');
  assert.equal(game.matchStats!.info.ships, undefined, 'they change');
  p.press('Escape');
  assert.match(p.text('pause'), /You.*Target/);
  assert.doesNotMatch(p.text('pause'), /Player 2/);
  game.quitMatch();
  assert.deepEqual([game.state, game.practice.on, game.tally.wins.join()], ['menu', false, '0,0']);
  assert.deepEqual(counted, ['match/duel/practice']);
});

test('a duel after practising is an ordinary one', async () => {
  const p = await onTheRange(), { game } = p;
  game.showMenu();
  game.setHuman(1, false);
  p.press('Enter');
  assert.equal(p.shows('practice-bar'), false);
  p.destroy(1);
  assert.equal(game.state, 'over');
  assert.ok(game.canReplay);
});

test('N and B, or the buttons, go through the ships as the menu lists them, and the menu has the last one picked', async () => {
  const p = await onTheRange(), { game } = p;
  game.showMenu();
  game.setSort(0, 'name');
  game.setFilter(0, 'marlin');
  p.press('Enter');
  const ids = game.duelChoices({ ...game.picks[0], filter: '' }).filter((id) => id !== RANDOM_SHIP), at = ids.indexOf('red_marlin');
  assert.deepEqual(p.buttons('practice-bar'), ['‹ Previous ship (B)', 'Next ship (N) ›']);
  p.press('KeyN');
  assert.equal(flown(p), ids[at + 1]);
  assert.ok(p.text('announcer').includes(`You fly the ${game.ship(ids[at + 1]).name}.`));
  assert.ok(p.text('hud').includes(`You ${game.ship(ids[at + 1]).name}`));
  p.press('KeyB');
  p.press('KeyB');
  assert.equal(flown(p), ids[at - 1]);
  game.practice.stepShip(1);
  assert.equal(flown(p), 'red_marlin');
  for (let i = 0; i < ids.length; i++) p.press('KeyN');
  assert.equal(flown(p), 'red_marlin', 'round the end');
  p.press('KeyN');
  p.press('Escape');
  p.press('KeyN');
  assert.equal(flown(p), ids[at + 1], 'not while paused');
  assert.equal(p.shows('practice-bar'), false);
  game.quitMatch();
  assert.equal(game.picks[0].ship, ids[at + 1]);
  assert.equal(game.localChoices.players[0].ship, ids[at + 1]);
});

test('changing ships while the own one is lost brings the new one', async () => {
  const p = await onTheRange(), { game } = p;
  p.strike(0);
  p.press('KeyN');
  p.press('KeyN');
  const { ship } = game.picks[0];
  assert.notEqual(ship, 'red_marlin');
  const { name, primary } = game.ship(ship);
  assert.ok(p.text('hud').includes(`You ${name}`) && p.text('hud').includes(primary!.name!), p.text('hud'));
  game.touchUi = true;
  game.render();
  assert.ok(p.text('touch-controls').includes(primary!.name!), p.text('touch-controls'));
  game.touchUi = false;
  p.press('Escape');
  assert.ok(p.text('pause').includes(name) && !p.text('pause').includes('Red Marlin'));
  p.press('Escape');
  p.tick(60 * 4);
  assert.deepEqual([flown(p), game.world!.ships[0].alive], [ship, true]);
});

test('from Random the steps go on from the ship that was drawn', async () => {
  const p = await onTheRange(RANDOM_SHIP), { game } = p;
  const ids = game.duelChoices(game.picks[0]).filter((id) => id !== RANDOM_SHIP), at = ids.indexOf(flown(p));
  assert.ok(p.text('announcer').includes(`You fly the ${game.world!.ships[0].cfg.name}.`));
  p.press('KeyN');
  assert.equal(flown(p), ids[(at + 1) % ids.length]);
});

test('a key that does something else changes no ships, and no button names it', async () => {
  const { players: [one, two] } = await readJson('config/controls.json') as ControlsConfig;
  for (const controls of [{ players: [{ ...one, primary: 'KeyN' }, two] }, { mode: 'KeyN' }, { pause: 'KeyN' }, { mute: 'KeyN' }]) {
    const p = await onTheRange('red_marlin', 'iron_swarm', { tweaks: { 'config/controls.json': controls } });
    assert.deepEqual(p.buttons('practice-bar'), ['‹ Previous ship (B)', 'Next ship ›'], JSON.stringify(controls));
    p.press('KeyN');
    assert.equal(flown(p), 'red_marlin');
  }
});

test('the new ship is drawn in place of the old, which leaves nothing behind', async () => {
  const p = await onTheRange(), { game } = p;
  game.setRendering(true);
  p.tick(3);
  const was = game.world!.ships[0].id;
  p.press('KeyN');
  p.tick(2);
  assert.equal(game.renderer.shipView(was), undefined);
  assert.ok(game.renderer.shipView(game.world!.ships[0].id));
});
