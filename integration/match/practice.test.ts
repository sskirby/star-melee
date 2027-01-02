// The practice range: a duel against a target, picked beside Human and Computer in player 2's column.
import { clearReports, counted } from '../../unit/src/telemetry/fakes/reports.ts'; // (first: see there)
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame, words, type BareGame } from '../support/bare-game.ts';
import type { ControlsConfig } from '../../src/config/types.ts';
import { readJson } from '../../unit/support/helpers.ts';
import { RANDOM_SHIP } from '../../src/config/reserved-ids.ts';
import { muteChannel } from '../../unit/src/online/room.ts';
import { PLAYER_1, PLAYER_2 } from '../../src/config/players.ts';

beforeEach(clearReports);

const pilots = ({ game }: BareGame) =>
  game.picks.map((p) => {
    if (p.target) return 'target';
    return p.human ? 'human' : 'computer';
  });
/** What is lit up in player 2's column, of the choices of who flies. */
const lit = (p: BareGame) =>
  [...p.html('data-player="1"').matchAll(/<button[^>]*aria-pressed="true"[^>]*>(Human|Computer|Target)</g)].map(
    (m) => m[1],
  );
const flown = ({ game }: BareGame) => game.world!.ships[0].cfg.id;

/** The range, with these ships, on a field picked by chance unless there is a seed. */
async function onTheRange(
  ship = 'red_marlin',
  target = 'iron_swarm',
  open?: Parameters<typeof openGame>[0],
  seed?: number,
) {
  const p = await openGame(open),
    { game } = p;
  game.choose(PLAYER_1, ship);
  game.choose(PLAYER_2, target);
  game.setTarget();
  if (seed === undefined) p.press('Enter');
  else {
    game.startMatch({ seed });
    p.tick(); // (a heading is only put in its usual range by a step)
  }
  assert.deepEqual([game.state, game.practice.on], ['playing', true]);
  return p;
}

const who = (p: BareGame) => [pilots(p), lit(p)];
/** The menu, with a target picked for player 2. */
async function targetPicked(): Promise<BareGame> {
  const p = await openGame();
  p.game.setTarget();
  return p;
}

test('the menu starts out with the computer flying for player 2', async () => {
  assert.deepEqual(who(await openGame()), [['human', 'computer'], ['Computer']]);
});

test("player 2's key goes round human, target and computer", async () => {
  const p = await openGame();
  p.press('Quote');
  assert.deepEqual(who(p), [['human', 'human'], ['Human']]);
  p.press('Quote');
  assert.deepEqual(who(p), [['human', 'target'], ['Target']]);
  p.press('Quote');
  assert.deepEqual(who(p), [['human', 'computer'], ['Computer']]);
});

test('a target is announced', async () => {
  const p = await openGame();
  p.press('Quote');
  p.press('Quote');
  assert.match(p.text('announcer'), /Player 2: [^.]*, target\./);
});

test('choosing the target makes player 1 a person', async () => {
  const p = await openGame();
  p.game.choosePilot(PLAYER_1, 'computer');
  p.game.setTarget();
  assert.deepEqual(pilots(p), ['human', 'target']);
});

test('the target goes when the computer flies for player 1', async () => {
  const p = await targetPicked();
  p.press('KeyG');
  assert.deepEqual(pilots(p), ['computer', 'computer']);
});

test('a click on Computer takes the target away', async () => {
  const p = await targetPicked();
  p.game.choosePilot(PLAYER_2, 'computer');
  assert.deepEqual(pilots(p), ['human', 'computer']);
});

test("player 2's key leaves the target out while the computer flies for player 1, who stays one", async () => {
  const p = await openGame();
  p.press('KeyG');
  p.assertNeverSays('menu', 'CPU/target'); // (the hint does not promise one)
  p.press('Quote');
  assert.deepEqual(pilots(p), ['computer', 'human']);
  p.press('Quote');
  assert.deepEqual(pilots(p), ['computer', 'computer']);
});

const offersTarget = (p: BareGame, player: number) => /<button[^>]*>Target/.test(p.html(`data-player="${player}"`));
const skillShown = (p: BareGame) => /class="skill[^>]*visibility:visible/.test(p.html('data-player="1"'));

test('only player 2 is offered a target', async () => {
  const p = await openGame();
  assert.equal(offersTarget(p, 0), false);
  assert.equal(offersTarget(p, 1), true);
  assert.ok(words(p.html('data-player="1"')).includes('human/CPU/target'), words(p.html('data-player="1"')));
});

test('the computer has a skill to choose, and the target none', async () => {
  const p = await openGame();
  assert.equal(skillShown(p), true);
  p.game.setTarget();
  assert.equal(skillShown(p), false);
});

test('the menu says that a target never shoots back, once it is picked', async () => {
  const p = await openGame();
  p.assertNeverSays('menu', 'never shoots back');
  p.game.setTarget();
  p.assertSays('menu', 'never shoots back');
});

test('a match asked for by its ships is no practice', async () => {
  const { game } = await openGame(),
    { id } = game.config.ships[0];
  game.setTarget();
  game.startMatch({ ships: [id, id], humans: [false, true] });
  assert.deepEqual([game.practice.on, game.picks[1].target], [false, false]);
});

test('there is no target in the gauntlet: the computer flies against the player', async () => {
  const p = await targetPicked(),
    { game } = p;
  game.setMode('gauntlet');
  p.assertNeverSays('players', 'Target');
  assert.equal(game.practising, false);
  p.press('Enter');
  assert.deepEqual([game.practice.on, game.flyers.controllers.map((c) => Object.keys(c)[0])], [false, ['human', 'ai']]);
});

/** Online, as the host, with a target picked before. */
async function onlineAfterTarget(): Promise<BareGame> {
  const p = await targetPicked();
  p.game.goingOnline.connect(muteChannel(), PLAYER_1, 'ABCDE');
  return p;
}

test('there is no target in online play', async () => {
  const p = await onlineAfterTarget();
  assert.equal(p.game.practising, false);
  p.assertNeverSays('players', 'Target');
});

test('the target is back after online play', async () => {
  const p = await onlineAfterTarget();
  p.game.goingOnline.leave();
  assert.deepEqual(pilots(p), ['human', 'target']);
});

test('the target is remembered between visits', async () => {
  let p = await openGame();
  p.game.setTarget();
  const saved = p.page.localStorage.all();
  p = await openGame({ saved });
  assert.deepEqual(pilots(p), ['human', 'target']);
});

test('a saved target for the computer to fly against is not taken: a person flies', async () => {
  const p = await openGame({
    saved: {
      'starMelee.picks': JSON.stringify({ mode: 'duel', players: [{ human: false }, { human: true, target: true }] }),
    },
  });
  assert.deepEqual(pilots(p), ['human', 'target']);
});

// (a set field: on some, the drifting target is lost on its own too, and is one gate ahead)
const onASetField = () => onTheRange(undefined, undefined, undefined, 5);
/** On the range, after the target and then the player's ship were lost, twice each, and came back each time. */
async function afterLosses() {
  const p = await onASetField(),
    { game } = p,
    world = game.world!;
  for (let n = 1; n <= 2; n++)
    for (const i of [1, 0]) {
      p.strike(i);
      p.tick(60 * 5);
      assert.deepEqual([game.state, world.ships[i].alive, world.ships[i].nth], ['playing', true, n]);
    }
  return Object.assign(p, { world });
}

test("the target presses nothing: player 2's keys fly nobody", async () => {
  const p = await onASetField();
  for (const key of ['KeyI', 'KeyJ', 'Semicolon', 'Quote']) p.down(key);
  const world = p.game.world!,
    { angle } = world.ships[1];
  p.tick(120);
  assert.deepEqual([world.ships[1].angle, world.energyUsed[1] ?? 0], [angle, 0]);
});

test('whoever is lost on the range comes back, and no result comes up', async () => {
  const p = await afterLosses(); // (which checks each return)
  assert.equal(p.game.world, p.world, 'the same fight goes on');
});

test('practising is not recorded', async () => {
  const { game } = await afterLosses();
  assert.equal(game.recording, null);
  assert.equal(game.matchStats!.info.ships, undefined, 'the ships change');
});

test('the pause screen of the range has "You" and "Target", not "Player 2"', async () => {
  const p = await onASetField();
  p.press('Escape');
  p.assertSays('pause', 'You', 'Target');
  p.assertNeverSays('pause', 'Player 2');
});

test('quitting the range leaves no score, and counts as practice', async () => {
  const p = await afterLosses(),
    { game } = p;
  p.press('Escape');
  game.quitMatch();
  assert.deepEqual([game.state, game.practice.on, game.tally.wins.join()], ['menu', false, '']);
  assert.deepEqual(counted, ['match/duel/practice']);
});

test('a duel after practising is an ordinary one', async () => {
  const p = await onTheRange(),
    { game } = p;
  game.showMenu();
  game.choosePilot(PLAYER_2, 'computer');
  p.press('Enter');
  assert.equal(p.shows('practice-bar'), false);
  p.destroy(1);
  assert.equal(game.state, 'over');
  assert.ok(game.rewatch.possible);
});

/** On the range in the Red Marlin, with the menu's list filtered to "marlin" and sorted by name. `ids`: all ships in that order. */
async function sortedByName() {
  const p = await onTheRange(),
    { game } = p;
  game.showMenu();
  game.setSort(PLAYER_1, 'name');
  game.setFilter(PLAYER_1, 'marlin');
  p.press('Enter');
  const ids = game.duelChoices({ ...game.picks[0], filter: '' }).filter((id) => id !== RANDOM_SHIP);
  return { p, game, ids, at: ids.indexOf('red_marlin') };
}

test('the range has a button for the previous ship and one for the next', async () => {
  const { p } = await sortedByName();
  assert.deepEqual(p.buttons('practice-bar'), ['‹ Previous ship (B)', 'Next ship (N) ›']);
});

test('N takes the next ship as the menu sorts them, whatever its filter, and says which', async () => {
  const { p, game, ids, at } = await sortedByName();
  p.press('KeyN');
  assert.equal(flown(p), ids[at + 1]);
  p.assertSays('announcer', `You fly the ${game.ship(ids[at + 1]).name}.`);
  p.assertSays('hud', `You ${game.ship(ids[at + 1]).name}`);
});

test('B takes the previous ship', async () => {
  const { p, ids, at } = await sortedByName();
  p.press('KeyB');
  assert.equal(flown(p), ids[at - 1]);
});

test('B takes the previous ship also if player 2, who is not there, flies with it', async () => {
  const { p, game, ids, at } = await sortedByName(),
    { controls } = game.config,
    [one, two] = controls.players;
  Object.assign(controls, { players: [one, { ...two, primary: 'KeyB' }] });
  p.press('KeyB');
  assert.equal(flown(p), ids[at - 1]);
});

test('the button for the next ship does what N does', async () => {
  const { p, game } = await sortedByName();
  p.press('KeyB');
  game.practice.stepShip(1);
  assert.equal(flown(p), 'red_marlin');
});

test('stepping through every ship comes round to the first', async () => {
  const { p, ids } = await sortedByName();
  for (let i = 0; i < ids.length; i++) p.press('KeyN');
  assert.equal(flown(p), 'red_marlin');
});

/** Paused, after a step to the next ship. */
async function pausedAfterStep() {
  const range = await sortedByName();
  range.p.press('KeyN');
  range.p.press('Escape');
  return range;
}

test('N changes no ship while the range is paused, and the buttons are gone', async () => {
  const { p, ids, at } = await pausedAfterStep();
  p.press('KeyN');
  assert.equal(flown(p), ids[at + 1]);
  assert.equal(p.shows('practice-bar'), false);
});

test('the menu has the ship last flown on the range picked', async () => {
  const { game, ids, at } = await pausedAfterStep();
  game.quitMatch();
  assert.equal(game.picks[0].ship, ids[at + 1]);
  assert.equal(game.localChoices.players[0].ship, ids[at + 1]);
});

test('changing ships while the own one is lost brings the new one', async () => {
  const p = await onTheRange(),
    { game } = p;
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
  const p = await onTheRange(RANDOM_SHIP),
    { game } = p;
  const ids = game.duelChoices(game.picks[0]).filter((id) => id !== RANDOM_SHIP),
    at = ids.indexOf(flown(p));
  assert.ok(p.text('announcer').includes(`You fly the ${game.world!.ships[0].cfg.name}.`));
  p.press('KeyN');
  assert.equal(flown(p), ids[(at + 1) % ids.length]);
});

const {
  players: [ONE, TWO],
} = readJson('config/controls.json') as ControlsConfig;
for (const [does, controls] of [
  ['fires for player 1', { players: [{ ...ONE, primary: 'KeyN' }, TWO] }],
  ['switches modes', { mode: 'KeyN' }],
  ['pauses', { pause: 'KeyN' }],
  ['mutes the sound', { mute: 'KeyN' }],
] as const) {
  test(`where N ${does}, it changes no ships, and no button names it`, async () => {
    const p = await onTheRange('red_marlin', 'iron_swarm', { tweaks: { 'config/controls.json': controls as never } });
    assert.deepEqual(p.buttons('practice-bar'), ['‹ Previous ship (B)', 'Next ship ›'], JSON.stringify(controls));
    p.press('KeyN');
    assert.equal(flown(p), 'red_marlin');
  });
}

test('the new ship is drawn in place of the old, which leaves nothing behind', async () => {
  const p = await onTheRange(),
    { game } = p;
  game.setRendering(true);
  p.tick(3);
  const was = game.world!.ships[0].id;
  p.press('KeyN');
  p.tick(2);
  assert.equal(game.renderer.shipView(was), undefined);
  assert.ok(game.renderer.shipView(game.world!.ships[0].id));
});

test('under a special rule the next ship has it too', async () => {
  const p = await openGame(),
    { game } = p;
  game.setArena({ rule: 'slippery' });
  game.setTarget();
  p.press('Enter');
  p.press('KeyN');
  const [{ cfg }] = game.world!.ships;
  assert.equal(cfg.thrust, 2 * game.shipById(cfg.id)!.thrust);
});
