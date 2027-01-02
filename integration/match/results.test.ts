// What the screens say when a duel has ended, and watching the fight again from there. (The score of a melee is in
// integration/melee/score.test.ts. How they look, and the replay's timeline: e2e/ui/overlays.spec.ts and e2e/match/replay.spec.ts.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame, type BareGame } from '../support/bare-game.ts';
import { useAgain } from '../../unit/src/sim/arena.ts';
import type { Drone, Ship } from '../../src/sim/world/entities.ts';
import { PLAYER_2 } from '../../src/config/players.ts';
import { rulesetOf } from '../../src/match/ruleset.ts';

/** Start a duel between the first two ships. */
const duel = ({ game }: BareGame, humans: boolean[]) =>
  game.startMatch({ ships: game.config.ships.slice(0, 2).map((s) => s.id), humans, seed: 1 });
/** The title of the result screen and the score on it. */
const result = (p: BareGame) => [p.title('over'), p.text('tally')];

/** A duel against the computer that player 1 has lost. */
async function lostOne() {
  const p = await openGame();
  duel(p, [true, false]);
  p.destroy(0);
  return p;
}
/** The same after a rematch that they won. */
async function oneAll() {
  const p = await lostOne();
  p.game.startMatch();
  p.destroy(1);
  return p;
}
/** The same after a third one, in which both ships were destroyed. */
async function oneAllAndADraw() {
  const p = await oneAll();
  p.game.startMatch();
  p.destroy(0, 1);
  return p;
}
/** The same after a win with another ship. */
async function twoOneAndADraw() {
  const p = await oneAllAndADraw(),
    { game } = p;
  game.showMenu();
  game.choose(PLAYER_2, game.config.ships[5].id);
  game.startMatch();
  p.destroy(1);
  return p;
}
const SCORE = 'Score: You 2, The computer 1, 1 draw.';

test('a duel lost to the computer speaks to the only human as "you", and counts it', async () => {
  assert.deepEqual(result(await lostOne()), ['You lose', 'You 0 – 1 The computer']);
});

test('the score is kept over a rematch', async () => {
  assert.deepEqual(result(await oneAll()), ['You win!', 'You 1 – 1 The computer']);
});

test('a draw is counted apart, and read out with the score', async () => {
  const p = await oneAllAndADraw();
  assert.equal(p.text('tally'), 'You 1 – 1 The computer, 1 draw');
  p.assertSays('announcer', 'Score: You 1, The computer 1, 1 draw.');
});

test('a match with another ship keeps the score', async () => {
  const p = await twoOneAndADraw();
  assert.equal(p.text('tally'), 'You 2 – 1 The computer, 1 draw');
  p.assertSays('announcer', SCORE);
});

test('watching the replay is no reason to read the score out again, or to change it', async () => {
  const p = await twoOneAndADraw(),
    { game } = p;
  game.rewatch.watch();
  p.tickUntil(() => {
    p.assertSays('announcer', SCORE);
    return game.overlay === 'replay';
  }, 500); // it never goes away
  p.assertSays('announcer', SCORE);
  game.rewatch.end();
  assert.equal(p.text('tally'), 'You 2 – 1 The computer, 1 draw');
  p.assertSays('announcer', SCORE);
});

test("a friend in the computer's seat is someone else to play, with a score of their own", async () => {
  const p = await twoOneAndADraw(),
    { game } = p;
  game.showMenu();
  game.choosePilot(PLAYER_2, 'human');
  game.startMatch();
  p.destroy(0);
  assert.deepEqual(result(p), ['Player 2 wins!', 'Player 1 0 – 1 Player 2']);
});

/** These drones are on their way home to this ship, from too far away to be back before the result. */
function sendTooFarToBeBack(drones: readonly Drone[], s: Ship): void {
  for (const d of drones) Object.assign(d, { x: s.x, y: s.y + 1300, returning: true });
}

test('the result screen counts boarders still on their way home', async () => {
  const p = await openGame(),
    { game } = p;
  game.startMatch({ ships: ['ravager_hulk', 'dominion_wedge'], humans: [true, true], seed: 1 });
  const world = game.world!,
    [s] = world.ships;
  useAgain(world, s, 'secondary');
  sendTooFarToBeBack(world.drones, s);
  p.destroy(1);
  const all = new RegExp(`with ${s.cfg.crew} crew left`);
  assert.match(p.text('over'), all);
  assert.ok(world.drones.length > 0);
  // The fight goes on behind the screen, but what happens there doesn't change the result.
  for (const d of world.drones) world.damage(d, 99);
  game.render();
  p.tick(2);
  assert.equal(world.drones.length, 0);
  assert.match(p.text('over'), all);
});

test('ships that destroy each other end a duel in a draw', async () => {
  const p = await openGame();
  duel(p, [false, false]);
  p.destroy(0, 1);
  assert.equal(p.title('over'), 'Mutual destruction');
  p.assertSays('over', 'Nobody made it home.');
});

/** A person fights the computer, with keys held, until the result shows. */
function fight(p: BareGame): void {
  p.game.startMatch({
    ships: ['talon_interceptor', 'bastion_carrier'],
    humans: [true, false],
    skills: ['normal', 'hard'],
    seed: 5,
  });
  p.down('KeyF');
  p.down('KeyA');
  p.tick(40);
  p.up('KeyA');
  p.tickUntil(() => p.game.state === 'over', 60 * 300);
  p.up('KeyF');
  assert.ok(p.shows('over'));
}

/** Press the result screen's replay button and play on until the replay shows. */
function watch(p: BareGame): void {
  p.game.rewatch.watch();
  p.tickUntil(() => p.game.world === p.game.rewatch.replay?.world, 200);
}

/** A replay of a fight against the computer, as it plays. */
async function replaying() {
  const p = await openGame();
  fight(p);
  watch(p);
  return p;
}
/** The same after looking away, twice. */
async function lookedAway() {
  const p = await replaying();
  for (let i = 0; i < 2; i++) p.blur();
  return p;
}

test('looking away pauses a replay', async () => {
  (await lookedAway()).assertSays('btn-replay-pause', 'Play');
});

test('Esc goes from a paused replay back to the result', async () => {
  const p = await lookedAway();
  p.press('Escape');
  assert.ok(p.shows('over'));
  assert.equal(p.game.world!.over, true);
});

test('Esc stops a replay that may still be getting ready', async () => {
  const p = await replaying();
  p.press('Escape');
  p.game.rewatch.watch();
  p.press('Escape');
  assert.ok(p.shows('over'));
});

test('a rematch after a replay ends it', async () => {
  const p = await replaying(),
    { game } = p;
  p.press('Escape');
  p.press('Enter');
  assert.deepEqual([game.state, game.rewatch.replay], ['playing', null]);
});

const LEFT = 'Your opponent left the game.';
/** A replay during which the opponent left, once keys count again. */
async function leftDuringReplay() {
  const p = await replaying();
  p.game.goingOnline.stayBehind(LEFT); // as online play does
  p.tick(90); // past the moment in which keys do nothing
  return p;
}

test('a replay plays on when the opponent leaves, and says that they did', async () => {
  (await leftDuringReplay()).assertSays('replay', LEFT);
});

test('Esc then goes back to the result first, which says so too and still has the replay', async () => {
  const p = await leftDuringReplay();
  p.press('Escape');
  p.assertSays('over', LEFT);
  assert.ok(p.shows('btn-replay'));
});

test('a second Esc then leaves for the menu', async () => {
  const p = await leftDuringReplay();
  p.press('Escape');
  p.tick(90);
  p.press('Escape');
  assert.equal(p.game.state, 'menu');
});

/** The opponent left during a replay, which then ended. */
async function leftDuringReplayThatEnded() {
  const p = await leftDuringReplay();
  p.game.rewatch.end();
  return p;
}

test('a key pressed as that replay ends does not leave yet', async () => {
  const p = await leftDuringReplayThatEnded();
  p.press('Escape');
  p.assertSays('over', LEFT);
});

/** The result of a fight against the computer. */
async function resultOfFight() {
  const p = await openGame();
  p.press('KeyR'); // nothing to watch yet
  fight(p);
  return p;
}
/** The same once R has started the replay. */
async function watchingByKey() {
  const p = await resultOfFight();
  p.press('KeyR');
  p.tickUntil(() => p.game.world === p.game.rewatch.replay?.world, 200);
  return p;
}

test('the replay button names its key', async () => {
  assert.equal((await resultOfFight()).text('btn-replay'), 'Watch replay (R)');
});

test('R on the result screen watches the replay', async () => {
  assert.ok((await watchingByKey()).shows('replay'));
});

test('the keys stay on the buttons while the replay gets ready', async () => {
  const p = await resultOfFight();
  p.game.rewatch.watch();
  p.game.render();
  p.assertSays('over', 'Rematch (Enter)');
  p.assertSays('over', 'Watch replay (R)');
});

test('R does not start over a replay that is on, and Esc still goes back to the result', async () => {
  const p = await watchingByKey(),
    started = p.game.rewatch.replay;
  p.press('KeyR');
  assert.equal(p.game.rewatch.replay, started);
  p.press('Escape');
  assert.ok(p.shows('over'));
});

// (As where tweaks saved before this key was one give R to something else.)
for (const [use, change] of [
  [
    'mute',
    (controls: BareGame['game']['config']['controls']) => {
      controls.mute = 'KeyR';
    },
  ],
  [
    'primary',
    (controls: BareGame['game']['config']['controls']) => {
      controls.players[1].primary = 'KeyR';
    },
  ],
] as const) {
  test(`where R is the ${use} key, it does not watch the replay, and the button does not name it`, async () => {
    const p = await resultOfFight();
    change(p.game.config.controls);
    p.game.render();
    assert.equal(p.text('btn-replay'), 'Watch replay');
    p.press('KeyR');
    assert.equal(p.game.rewatch.replay, null);
  });
}

test('until it shows, a replay is not started over by another click, nor paused by its keys', async () => {
  const p = await openGame(),
    { game } = p;
  fight(p);
  game.rewatch.watch();
  const replay = game.rewatch.replay!;
  replay.catchUp = () => {}; // as on a slow machine
  game.rewatch.watch();
  p.press('Space');
  p.press('KeyH');
  assert.equal(game.rewatch.replay, replay);
  assert.deepEqual([replay.paused, replay.slow], [false, false]);
});

// Online, the other player's "ready" or the host's tweaks do these.
for (const [what, end] of [
  [
    'a match that starts',
    (game: BareGame['game']) => game.startMatch({ ships: ['talon_interceptor', 'bastion_carrier'], seed: 5 }),
  ],
  ['a change of the rules', (game: BareGame['game']) => game.useRuleset(rulesetOf(game.config))],
] as const) {
  test(`${what} during a replay ends it`, async () => {
    const p = await replaying(),
      { game } = p,
      old = game.world;
    end(game);
    assert.deepEqual([game.rewatch.replay, game.resultWorld, !!game.recording?.complete], [null, null, false]);
    assert.notEqual(game.world, old);
    if (what === 'a match that starts') assert.ok(!p.shows('replay'));
  });
}

test("a replay's sounds are told when it goes into slow motion and back", async (t) => {
  const p = await openGame(),
    { game } = p;
  fight(p);
  watch(p);
  const { mock } = t.mock.method(game.sound, 'update', () => {});
  /** The paces that the sound has been told of since `mock` was last reset. */
  const paces = () => [...new Set(mock.calls.map((call) => call.arguments[3]))];
  for (const pace of [1, 0.5, 1]) {
    const { time } = game.world!;
    mock.resetCalls(); // (H plays a frame at the pace before)
    p.tick(5);
    assert.deepEqual(paces(), [pace]);
    assert.ok(Math.abs(game.world!.time - time - (5 / 60) * pace) < 0.02, 'as fast as it is shown');
    p.press('KeyH');
  }
});

test('the replay keys do as its buttons say, whatever pauses a fight', async () => {
  const p = await openGame({ tweaks: { 'config/controls.json': { pause: 'Space' } } });
  fight(p);
  watch(p);
  p.press('Space');
  assert.match(p.text('btn-replay-pause'), /Play/);
  p.press('Escape');
  assert.ok(p.shows('over'));
});
