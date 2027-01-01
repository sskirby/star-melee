// What a player who has no ship left in a melee is told, and how they get to the result. (Who has none left:
// unit/src/sim/gates/gates.test.ts.)
import { clearReports, counted } from '../../unit/src/telemetry/fakes/reports.ts'; // (first: see there)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { asInABrowser, openGame, type BareGame } from '../support/bare-game.ts';
import { hashWorld } from '../../src/sim/netstate.ts';

/** A free for all on, with this many people among the four. */
async function fighting(people = 1, options: Parameters<typeof openGame>[0] = {}, seed = 3): Promise<BareGame> {
  const p = await openGame(options),
    { game } = p;
  game.setMode('melee');
  while (game.seating.crowd.length < 4) game.seating.addSeat('computer');
  game.seating.crowd.forEach((pick, i) => {
    pick.human = i < people;
    pick.team = [game.config.ships[i].id, game.config.ships[i + 4].id]; // (or each game draws its own)
  });
  game.startMatch({ seed });
  return p;
}
/** The same, once player 1 has lost their last ship. */
async function out(people = 1, options: Parameters<typeof openGame>[0] = {}, seed = 3): Promise<BareGame> {
  const p = await fighting(people, options, seed);
  p.strikeOut(0);
  p.tick();
  return p;
}
const over = (p: BareGame) => p.tickUntil(() => p.game.state === 'over', 100_000);

test('nothing is said while the player still has a ship', async () => {
  const p = await fighting();
  p.tick();
  assert.equal(p.shows('out-note'), false);
});

test('a player with no ship left is told that they are out, and may see the result', async () => {
  const p = await out();
  p.assertSays('out-note', "You're out", 'See the result');
  p.assertSays('announcer', "You're out");
});

test('of two at one keyboard only the one who is out is named, and the other plays on', async () => {
  const p = await out(2);
  p.assertSays('out-note', 'Player 1 is out');
  p.assertNeverSays('out-note', 'See the result');
});

test('once both at one keyboard are out, they may see the result', async () => {
  const p = await out(2);
  p.strikeOut(1);
  p.tick();
  p.assertSays('out-note', 'Player 1 is out', 'Player 2 is out', 'See the result');
});

test('Enter goes to the result', async () => {
  const p = await out();
  p.press('Enter');
  over(p);
  assert.ok(p.shows('over'));
});

/** How the fight ended, down to the last detail of its world. */
function outcome(p: BareGame) {
  const world = p.game.world!;
  return { winner: world.winner, time: world.time, hash: hashWorld(world) };
}

test('skipping to the result comes to the same fight as watching it', async () => {
  const watched = await out();
  over(watched);
  const skipped = await out();
  skipped.game.melee.skip();
  over(skipped);
  assert.deepEqual(outcome(skipped), outcome(watched));
});

test('Enter pressed once too often starts no rematch', async () => {
  const p = await out();
  p.press('Enter');
  over(p);
  p.press('Enter');
  assert.equal(p.game.state, 'over');
});

test('Enter starts a rematch a moment after the result is up', async () => {
  const p = await out();
  p.press('Enter');
  over(p);
  p.tick(70);
  p.press('Enter');
  assert.equal(p.game.state, 'playing');
});

test('the last loss of a fight goes without a word, as the result says it', async () => {
  const p = await fighting();
  p.strikeOut(0, 1, 2);
  p.tick();
  assert.equal(p.shows('out-note'), false);
});

test('a skip takes several frames, so that the page stays responsive', async () => {
  const p = await out();
  p.press('Enter');
  assert.equal(p.game.state, 'playing');
});

test('a skip says what it is doing', async () => {
  const p = await out();
  p.press('Enter');
  p.assertSays('out-note', 'Working out the rest of the fight');
  p.assertSays('announcer', 'Working out the rest of the fight');
});

test('no highlights play by themselves after a skip, though the result offers them', async () => {
  const p = await out(1, { highlights: true }, 2); // (a fight with moments worth showing)
  p.press('Enter');
  over(p);
  assert.equal(p.game.overlay, 'over');
  assert.ok(p.shows('btn-highlights'));
});

test('a skip begins the sounds anew, so that none is of what went on unheard', async (t) => {
  const p = await out(),
    fresh = t.mock.method(p.game.sound, 'newFight');
  p.press('Enter');
  over(p);
  assert.equal(fresh.mock.callCount(), 1);
});

test('nothing that happens on the way to a skipped result is heard', async (t) => {
  const p = await out(),
    heard = t.mock.method(p.game.sound, 'onEvent');
  p.press('Enter');
  over(p);
  assert.equal(heard.mock.callCount(), 0);
});

test('the engines are silent during a skip', async (t) => {
  const p = await out(),
    engines = t.mock.method(p.game.sound, 'update');
  p.press('Enter');
  p.tick();
  assert.equal(p.game.skipping, true);
  assert.equal(engines.mock.callCount(), 0);
});

test('a skip is counted', async () => {
  const p = await out();
  clearReports();
  p.press('Enter');
  assert.deepEqual(counted, ['melee/skipped']);
});

test('the frames of a skip, each as slow as it may be, are no part of the frame rate that is reported', async (t) => {
  asInABrowser(t);
  const p = await out(),
    { frames } = p.game.matchStats!;
  p.press('Enter');
  p.game.frame(p.game.last + 1000 / 60);
  assert.equal(p.game.skipping, true);
  assert.equal(p.game.matchStats!.frames, frames);
});

test('looking away does not pause a skip', async () => {
  const p = await out();
  p.press('Enter');
  p.blur();
  assert.equal(p.game.state, 'playing');
});

test('a skip left half-way leaves the next fight to be played as usual', async () => {
  const p = await out();
  p.press('Enter');
  p.press('Escape');
  p.game.quitMatch();
  assert.equal(p.game.skipping, false);
});

test('a skip is not held up by the countdown after a pause', async () => {
  const p = await fighting(1, { countdown: true });
  p.tickUntil(() => p.game.startsIn <= 0, 300);
  p.strikeOut(0);
  p.press('Escape');
  p.press('Escape');
  const { time } = p.game.world!;
  p.press('Enter');
  assert.ok(p.game.world!.time > time);
});

test('the button to the result says that Enter does it too', async () => {
  const p = await out();
  assert.deepEqual(p.buttons('out-note'), ['See the result (Enter)']);
});

/** Player 1 fires with Enter. */
const ENTER_FIRES = {
  'config/controls.json': {
    players: [
      { thrust: 'KeyW', down: 'KeyS', left: 'KeyA', right: 'KeyD', primary: 'Enter', secondary: 'KeyG' },
      { thrust: 'KeyI', down: 'KeyK', left: 'KeyJ', right: 'KeyL', primary: 'Semicolon', secondary: 'Quote' },
    ],
  },
};

test('a player who fires with Enter is not taken to the result by it', async () => {
  const p = await out(1, { tweaks: ENTER_FIRES });
  p.press('Enter');
  assert.equal(p.game.skipping, false);
  p.assertNeverSays('out-note', '(Enter)');
});

test('an Enter meant for the skip starts no rematch on a fight that has just ended by itself', async () => {
  const p = await out();
  over(p);
  p.press('Enter');
  assert.equal(p.game.state, 'over');
});

test('Enter starts a rematch at once for a player who still had a ship', async () => {
  const p = await fighting();
  p.strikeOut(1, 2, 3);
  over(p);
  p.press('Enter');
  assert.equal(p.game.state, 'playing');
});

test('a skip that is paused still draws its picture, as any pause does', async (t) => {
  const p = await out();
  p.press('Enter');
  p.press('Escape');
  p.game.setRendering(true);
  const drawn = t.mock.method(p.game.renderer, 'render');
  p.tick(3);
  assert.ok(drawn.mock.callCount() > 0);
});

test('by touch the flight controls are there while the player has a ship', async () => {
  const p = await fighting(1, { touch: true });
  p.tick();
  assert.ok(p.shows('touch-controls'));
});

test('by touch the flight controls make way for the button to the result', async () => {
  const p = await out(1, { touch: true });
  assert.ok(p.shows('btn-skip-fight'));
  assert.equal(p.shows('touch-controls'), false);
  assert.ok(p.shows('touch-pause'));
});

test('nothing is skipped while a player at the keyboard still flies', async () => {
  const p = await out(2);
  p.game.melee.skip();
  assert.equal(p.game.skipping, false);
});

test('by touch the controls do not come back once the others have decided the fight', async () => {
  const p = await out(1, { touch: true });
  p.strikeOut(1, 2);
  p.tick();
  assert.equal(p.game.state, 'playing');
  assert.equal(p.shows('touch-controls'), false);
});
