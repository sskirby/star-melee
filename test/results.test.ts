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

test('crashing to death at speed gets roasted on the result screen', async () => {
  const p = await openGame(), { game } = p;
  duel(p, [true, false]);
  // Fling player 2's ship, down to its last crew member, into the planet.
  const world = game.world!, [, s] = world.ships, { centralBody } = world;
  Object.assign(s, { crew: 1, invuln: 0, shield: 0, x: centralBody.x - centralBody.r - s.r - 2, y: centralBody.y, vx: 500, vy: 0 });
  p.tickUntil(() => game.state === 'over', 200);
  assert.match(p.text('over'), /^You win!/);
  const roast = words(p.html('id="over"').match(/<p class="[^"]*\broast\b.*?<\/p>/)![0]);
  assert.ok(announced(p).includes(roast));
  assert.doesNotMatch(roast, /[{}]/);
  assert.ok(roast.includes(s.cfg.name) || roast.includes(world.theme.centralBody.name), roast);

  // Shot down: no roast.
  game.startMatch();
  p.destroy(1);
  assert.match(p.text('over'), /^You win!/);
  assert.doesNotMatch(p.html('id="over"'), /\broast\b/);
});

test('the result screen keeps score over rematches, and speaks to the only human as "you"', async () => {
  const p = await openGame(), { game } = p;
  const title = () => heading(p, 'over'), tally = () => p.text('tally');
  duel(p, [true, false]);
  p.destroy(0);
  assert.deepEqual([title(), tally()], ['You lose', 'You 0 – 1 The computer']);
  game.startMatch();
  p.destroy(1);
  assert.deepEqual([title(), tally()], ['You win!', 'You 1 – 1 The computer']);
  game.startMatch();
  p.destroy(0, 1);
  assert.equal(tally(), 'You 1 – 1 The computer, 1 draw');
  assert.ok(announced(p).includes('Score: You 1, The computer 1, 1 draw.'));

  // Another ship keeps the count.
  game.showMenu();
  game.choose(1, game.config.ships[5].id);
  game.startMatch();
  p.destroy(1);
  assert.equal(tally(), 'You 2 – 1 The computer, 1 draw');

  // Watching the replay is no reason to read the score out again.
  const score = /Score: You 2, The computer 1, 1 draw\./;
  assert.match(announced(p), score);
  game.watchReplay();
  p.tickUntil(() => { assert.match(announced(p), score, 'it never goes away'); return game.overlay === 'replay'; }, 500);
  assert.match(announced(p), score);
  game.endReplay();
  assert.equal(tally(), 'You 2 – 1 The computer, 1 draw');
  assert.match(announced(p), score);

  // A friend in the computer's seat is someone else to play.
  game.showMenu();
  game.setHuman(1, true);
  game.startMatch();
  p.destroy(0);
  assert.deepEqual([title(), tally()], ['Player 2 wins!', 'Player 1 0 – 1 Player 2']);
});

test('a team battle against the computer speaks to the only human as "you" too', async () => {
  const p = await openGame(), [a, b, c] = p.game.config.ships.map((s) => s.id);
  p.game.startMatch({ teams: [[a], [b, c]], humans: [true, false], seed: 1 });
  p.destroy(1);
  assert.equal(heading(p, 'between'), 'You won the duel');
  assert.match(p.text('between'), /Your team · 1 left.*The computer's team · 1 left/);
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

test('ships that destroy each other end a duel, and a team battle on its last ships, in a draw', async () => {
  const p = await openGame(), [a, b] = p.game.config.ships.map((s) => s.id);
  duel(p, [false, false]);
  p.destroy(0, 1);
  assert.equal(heading(p, 'over'), 'Mutual destruction');
  assert.match(p.text('over'), /Nobody made it home\./);
  p.game.startMatch({ teams: [[a], [b]], seed: 1 });
  p.destroy(0, 1);
  assert.equal(heading(p, 'over'), 'Both teams destroyed');
  assert.match(p.text('over'), /The last two ships took each other out\./);
});

test('a team battle shows the standings between duels', async () => {
  const p = await openGame(), { game } = p, [a, b, c, d] = game.config.ships.map((s) => s.id);
  game.startMatch({ teams: [[a, b], [c, d]], seed: 1 });
  p.destroy(1);
  assert.equal(heading(p, 'between'), 'Player 1 won the duel');
  const lost = p.html('id="between"').match(/<li[^>]*\blost\b.*?<\/li>/g)!.map(words);
  assert.equal(lost.length, 1);
  assert.ok(lost[0].includes(game.ship(c).name), lost[0]);
  assert.match(p.text('btn-next'), /\d+s\)/);
  game.nextDuelPressed();
  assert.equal(game.state, 'playing');
  // That screen has the teams: the fight's panels name only the ships in it.
  assert.equal(p.text('hud'), game.world!.ships.map((s, i) => `P${i + 1} ${s.cfg.name} (CPU)`).join(''));
});

test('between the duels of a team battle a screen reader hears who won, but not the countdown', async () => {
  const p = await openGame(), { game } = p;
  game.setMode('team');
  game.startMatch({ humans: [true, true], seed: 1 });
  p.destroy(1);
  const said = announced(p), button = p.text('btn-next');
  assert.ok(said.includes(heading(p, 'between')), said);
  assert.match(said, /is lost\./);
  assert.ok(said.includes(`Next: ${game.teamBattle.match!.nextDuel().map(({ id }) => game.ship(id).name).join(' vs ')}.`), said);
  p.tick(90);
  assert.notEqual(p.text('btn-next'), button);
  assert.equal(announced(p), said);
  p.press('Escape');
  assert.match(announced(p), /Countdown paused\. Tap Esc to go on\./);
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

test('looking away, Esc and a rematch stop a replay', async () => {
  const p = await openGame(), { game } = p;
  fight(p);
  watch(p);
  // Looking away pauses it.
  for (let i = 0; i < 2; i++) p.blur();
  assert.match(p.text('btn-replay-pause'), /Play/);
  p.press('Escape');
  assert.ok(p.shows('over'));
  assert.equal(game.world!.over, true);

  game.watchReplay();
  p.press('Escape'); // (it may still be getting ready)
  assert.ok(p.shows('over'));
  p.press('Enter');
  assert.deepEqual([game.state, game.replay], ['playing', null]);
});

test('when the opponent leaves during a replay it plays on, and Esc still goes back to the result first', async () => {
  const p = await openGame(), { game } = p, left = /Your opponent left the game\./;
  fight(p);
  watch(p);
  game.stayBehind('Your opponent left the game.'); // as online play does
  p.tick(90); // past the moment in which keys do nothing
  assert.match(p.text('replay'), left);
  p.press('Escape');
  assert.match(p.text('over'), left);
  assert.ok(p.shows('btn-replay'));
  p.tick(90);
  p.press('Escape');
  assert.equal(game.state, 'menu');
});

test('a team battle\'s result replays its last duel', async () => {
  const p = await openGame(), { game } = p, crews = () => game.world!.ships.map((s) => [s.cfg.id, s.crew]);
  game.startMatch({ teams: [['talon_interceptor', 'talon_interceptor'], ['bastion_carrier', 'bastion_carrier']], seed: 5 });
  p.tickUntil(() => game.state === 'over', 60 * 900);
  const before = crews();
  assert.match(p.text('btn-replay'), /Watch replay of the last duel/);
  watch(p);
  assert.deepEqual(game.world!.ships.map((s) => s.alive), [true, true]);
  while (!game.replay!.over) game.replay!.advance();
  assert.deepEqual(crews(), before);
  p.tick(2);
  assert.ok(p.shows('over'));
  assert.deepEqual(crews(), before);
});

test('R on the result screen watches the replay, unless it has another use', async () => {
  const p = await openGame(), { game } = p, { controls } = game.config;
  p.press('KeyR'); // nothing to watch yet
  fight(p);
  assert.equal(p.text('btn-replay'), 'Watch replay (R)');
  p.press('KeyR');
  p.tickUntil(() => game.world === game.replay?.world, 200);
  assert.ok(p.shows('replay'));
  const started = game.replay;
  p.press('KeyR'); // it is on already
  assert.equal(game.replay, started);
  p.press('Escape');
  assert.ok(p.shows('over'));
  // (Also where tweaks saved before this key was one give R to something else.)
  for (const [use, change] of [['mute', () => { controls.mute = 'KeyR'; }], ['primary', () => { controls.mute = 'KeyM'; controls.players[1].primary = 'KeyR'; }]] as const) {
    change();
    game.render();
    assert.equal(p.text('btn-replay'), 'Watch replay', use);
    p.press('KeyR');
    assert.equal(game.replay, null, use);
  }
});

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

test('a match that starts, or rules that change, during a replay end it', async () => {
  const p = await openGame(), { game } = p;
  // Online, the other player's "ready" or the host's tweaks do these.
  const ends = {
    match: () => game.startMatch({ ships: ['talon_interceptor', 'bastion_carrier'], seed: 5 }),
    rules: () => game.useGameConfig({ ...game.config, game: { ...game.config.game } }),
  };
  for (const [what, end] of Object.entries(ends)) {
    fight(p);
    watch(p);
    const old = game.world;
    end();
    assert.deepEqual([game.replay, game.resultWorld, !!game.recording?.complete], [null, null, false], what);
    assert.notEqual(game.world, old, what);
    if (what === 'match') assert.ok(!p.shows('replay'));
  }
});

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
