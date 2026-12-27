// What the screens say when a duel, a team battle or one of its duels has ended, and watching the fight
// again from there. (How they look, and the replay's timeline: e2e/overlays.spec.ts and e2e/replay.spec.ts.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame, words, type BareGame } from './bare-game.ts';

const announced = (p: BareGame) => p.text('announcer');
/** The title of a screen. */
const heading = (p: BareGame, id: string) => words(p.html(`id="${id}"`).match(/<h1.*?<\/h1>/)![0]);
/** Start a duel between the first two ships. */
const duel = ({ game }: BareGame, humans: boolean[]) => game.startMatch({ ships: game.config.ships.slice(0, 2).map((s) => s.id), humans, seed: 1 });
const assertStarts = (text: string, start: string) => assert.ok(text.startsWith(start), `not "${start}..." but: ${text}`);
/** The roast on the result screen. */
const roastOn = (p: BareGame) => words(p.html('id="over"').match(/<p class="[^"]*\broast\b.*?<\/p>/)![0]);
/** The title of the result screen and the score on it. */
const result = (p: BareGame) => [heading(p, 'over'), p.text('tally')];

/** Player 1 has just won, as player 2's ship, down to its last crew member, was flung into the planet. */
async function crashed() {
  const p = await openGame(), { game } = p;
  duel(p, [true, false]);
  const world = game.world!, [, s] = world.ships, { centralBody } = world;
  Object.assign(s, { crew: 1, invuln: 0, shield: 0, x: centralBody.x - centralBody.r - s.r - 2, y: centralBody.y, vx: 500, vy: 0 });
  p.tickUntil(() => game.state === 'over', 200);
  return { p, game, world, s };
}

test('crashing to death at speed gets the loser roasted on the result screen', async () => {
  const { p, world, s } = await crashed(), roast = roastOn(p);
  assertStarts(p.text('over'), 'You win!');
  assert.doesNotMatch(roast, /[{}]/);
  assert.ok(roast.includes(s.cfg.name) || roast.includes(world.theme.centralBody.name), roast);
});

test('a screen reader hears the roast', async () => {
  const { p } = await crashed();
  p.assertSays('announcer', roastOn(p));
});

test('a ship that is shot down is not roasted, after one that was', async () => {
  const { p, game } = await crashed();
  game.startMatch();
  p.destroy(1);
  assertStarts(p.text('over'), 'You win!');
  assert.doesNotMatch(p.html('id="over"'), /\broast\b/);
});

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
  const p = await oneAllAndADraw(), { game } = p;
  game.showMenu();
  game.choose(1, game.config.ships[5].id);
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
  const p = await twoOneAndADraw(), { game } = p;
  game.watchReplay();
  p.tickUntil(() => { p.assertSays('announcer', SCORE); return game.overlay === 'replay'; }, 500); // it never goes away
  p.assertSays('announcer', SCORE);
  game.endReplay();
  assert.equal(p.text('tally'), 'You 2 – 1 The computer, 1 draw');
  p.assertSays('announcer', SCORE);
});

test('a friend in the computer\'s seat is someone else to play, with a score of their own', async () => {
  const p = await twoOneAndADraw(), { game } = p;
  game.showMenu();
  game.setHuman(1, true);
  game.startMatch();
  p.destroy(0);
  assert.deepEqual(result(p), ['Player 2 wins!', 'Player 1 0 – 1 Player 2']);
});

test('a team battle against the computer speaks to the only human as "you" too', async () => {
  const p = await openGame(), [a, b, c] = p.game.config.ships.map((s) => s.id);
  p.game.startMatch({ teams: [[a], [b, c]], humans: [true, false], seed: 1 });
  p.destroy(1);
  assert.equal(heading(p, 'between'), 'You won the duel');
  p.assertSays('between', 'Your team · 1 left', 'The computer\'s team · 1 left');
  p.game.nextDuelPressed();
  p.destroy(0);
  assert.equal(heading(p, 'over'), 'Your team lost');
  assert.equal(p.text('tally'), 'You 0 – 1 The computer');
});

test('the result screen counts boarders still on their way home', async () => {
  const p = await openGame(), { game } = p;
  game.startMatch({ ships: ['ravager_hulk', 'dominion_wedge'], humans: [true, true], seed: 1 });
  const world = game.world!, [s] = world.ships;
  s.energy = s.cfg.energy.max;
  world.useAbility(s, 'secondary');
  // Too far away to be back before the result.
  for (const d of world.drones) Object.assign(d, { x: s.x, y: s.y + 1300, returning: true });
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
  assert.equal(heading(p, 'over'), 'Mutual destruction');
  p.assertSays('over', 'Nobody made it home.');
});

test('a team battle whose last two ships destroy each other ends in a draw', async () => {
  const p = await openGame(), [a, b] = p.game.config.ships.map((s) => s.id);
  p.game.startMatch({ teams: [[a], [b]], seed: 1 });
  p.destroy(0, 1);
  assert.equal(heading(p, 'over'), 'Both teams destroyed');
  p.assertSays('over', 'The last two ships took each other out.');
});

/** Between the duels of a team battle of two ships each, after player 1 won the first. `lost`: the ship that went. */
async function firstDuelWon() {
  const p = await openGame(), { game } = p, [a, b, c, d] = game.config.ships.map((s) => s.id);
  game.startMatch({ teams: [[a, b], [c, d]], seed: 1 });
  p.destroy(1);
  return { p, game, lost: c };
}

test('between the duels of a team battle the screen says who won', async () => {
  const { p } = await firstDuelWon();
  assert.equal(heading(p, 'between'), 'Player 1 won the duel');
});

test('the standings between duels mark the ship that was lost', async () => {
  const { p, game, lost } = await firstDuelWon();
  const marked = p.html('id="between"').match(/<li[^>]*\blost\b.*?<\/li>/g)!.map(words);
  assert.equal(marked.length, 1);
  assert.ok(marked[0].includes(game.ship(lost).name), marked[0]);
});

test('the button for the next duel counts down to it', async () => {
  const { p } = await firstDuelWon();
  assert.match(p.text('btn-next'), /\d+s\)/);
});

test('the next duel\'s panels name only the ships in it, as the screen before had the teams', async () => {
  const { p, game } = await firstDuelWon();
  game.nextDuelPressed();
  assert.equal(game.state, 'playing');
  assert.equal(p.text('hud'), game.world!.ships.map((s, i) => `P${i + 1} ${s.cfg.name} (CPU)`).join(''));
});

/** Between the duels of a team battle of two people, after player 1 won the first. */
async function betweenDuels() {
  const p = await openGame(), { game } = p;
  game.setMode('team');
  game.startMatch({ humans: [true, true], seed: 1 });
  p.destroy(1);
  return p;
}

test('between duels a screen reader hears who won, and what was lost', async () => {
  const p = await betweenDuels(), said = announced(p);
  assert.ok(said.includes(heading(p, 'between')), said);
  p.assertSays('announcer', 'is lost.');
});

test('between duels a screen reader hears who flies in the next one', async () => {
  const p = await betweenDuels(), { game } = p;
  p.assertSays('announcer', `Next: ${game.teamBattle.match!.nextDuel().map(({ id }) => game.ship(id).name).join(' vs ')}.`);
});

test('the countdown to the next duel is not read out', async () => {
  const p = await betweenDuels(), said = announced(p), button = p.text('btn-next');
  p.tick(90);
  assert.notEqual(p.text('btn-next'), button);
  assert.equal(announced(p), said);
});

test('a screen reader hears that the countdown is paused', async () => {
  const p = await betweenDuels();
  p.tick(90);
  p.press('Escape');
  p.assertSays('announcer', 'Countdown paused. Tap Esc to go on.');
});

/** A person fights the computer, with keys held, until the result shows. */
function fight(p: BareGame): void {
  p.game.startMatch({ ships: ['talon_interceptor', 'bastion_carrier'], humans: [true, false], skills: ['normal', 'hard'], seed: 5 });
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
  p.game.watchReplay();
  p.tickUntil(() => p.game.world === p.game.replay?.world, 200);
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
  p.game.watchReplay();
  p.press('Escape');
  assert.ok(p.shows('over'));
});

test('a rematch after a replay ends it', async () => {
  const p = await replaying(), { game } = p;
  p.press('Escape');
  p.press('Enter');
  assert.deepEqual([game.state, game.replay], ['playing', null]);
});

const LEFT = 'Your opponent left the game.';
/** A replay during which the opponent left, once keys count again. */
async function leftDuringReplay() {
  const p = await replaying();
  p.game.stayBehind(LEFT); // as online play does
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

test('a team battle\'s result replays its last duel', async () => {
  const p = await openGame(), { game } = p, crews = () => game.world!.ships.map((s) => [s.cfg.id, s.crew]);
  game.startMatch({ teams: [['talon_interceptor', 'talon_interceptor'], ['bastion_carrier', 'bastion_carrier']], seed: 5 });
  p.tickUntil(() => game.state === 'over', 60 * 900);
  const before = crews();
  p.assertSays('btn-replay', 'Watch replay of the last duel');
  watch(p);
  assert.deepEqual(game.world!.ships.map((s) => s.alive), [true, true]);
  while (!game.replay!.over) game.replay!.advance();
  assert.deepEqual(crews(), before);
  p.tick(2);
  assert.ok(p.shows('over'));
  assert.deepEqual(crews(), before);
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
  p.tickUntil(() => p.game.world === p.game.replay?.world, 200);
  return p;
}

test('the replay button names its key', async () => {
  assert.equal((await resultOfFight()).text('btn-replay'), 'Watch replay (R)');
});

test('R on the result screen watches the replay', async () => {
  assert.ok((await watchingByKey()).shows('replay'));
});

test('R does not start over a replay that is on, and Esc still goes back to the result', async () => {
  const p = await watchingByKey(), started = p.game.replay;
  p.press('KeyR');
  assert.equal(p.game.replay, started);
  p.press('Escape');
  assert.ok(p.shows('over'));
});

// (As where tweaks saved before this key was one give R to something else.)
for (const [use, change] of [
  ['mute', (controls: BareGame['game']['config']['controls']) => { controls.mute = 'KeyR'; }],
  ['primary', (controls: BareGame['game']['config']['controls']) => { controls.players[1].primary = 'KeyR'; }],
] as const) {
  test(`where R is the ${use} key, it does not watch the replay, and the button does not name it`, async () => {
    const p = await resultOfFight();
    change(p.game.config.controls);
    p.game.render();
    assert.equal(p.text('btn-replay'), 'Watch replay');
    p.press('KeyR');
    assert.equal(p.game.replay, null);
  });
}

test('until it shows, a replay is not started over by another click, nor paused by its keys', async () => {
  const p = await openGame(), { game } = p;
  fight(p);
  game.watchReplay();
  const replay = game.replay!;
  replay.catchUp = () => {}; // as on a slow machine
  game.watchReplay();
  p.press('Space');
  p.press('KeyH');
  assert.equal(game.replay, replay);
  assert.deepEqual([replay.paused, replay.slow], [false, false]);
});

// Online, the other player's "ready" or the host's tweaks do these.
for (const [what, end] of [
  ['a match that starts', (game: BareGame['game']) => game.startMatch({ ships: ['talon_interceptor', 'bastion_carrier'], seed: 5 })],
  ['a change of the rules', (game: BareGame['game']) => game.useGameConfig({ ...game.config, game: { ...game.config.game } })],
] as const) {
  test(`${what} during a replay ends it`, async () => {
    const p = await replaying(), { game } = p, old = game.world;
    end(game);
    assert.deepEqual([game.replay, game.resultWorld, !!game.recording?.complete], [null, null, false]);
    assert.notEqual(game.world, old);
    if (what === 'a match that starts') assert.ok(!p.shows('replay'));
  });
}

test('a replay\'s sounds are told when it goes into slow motion and back', async () => {
  const p = await openGame(), { game } = p, paces = new Set<number | undefined>();
  fight(p);
  watch(p);
  game.sound.update = (_world, _view, _told, pace) => { paces.add(pace); };
  for (const pace of [1, 0.5, 1]) {
    const { time } = game.world!;
    p.tick(5);
    assert.deepEqual([...paces], [pace]);
    assert.ok(Math.abs(game.world!.time - time - 5 / 60 * pace) < 0.02, 'as fast as it is shown');
    paces.clear();
    p.press('KeyH');
    paces.clear();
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
