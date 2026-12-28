// The highlights of a fight, played before its result: when, what is on the screen meanwhile, and how to get past them.
// Which moments they are: test/highlights.test.ts. How they look: e2e/highlights.spec.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame, type BareGame } from './bare-game.ts';

/**
 * A duel that nobody flies has just ended: one of them fell onto the planet and was lost, or player 2's was just shot down before that.
 * `set`: something to do to the game first.
 */
async function over(lost: 'crash' | 'shot' = 'crash', set: (p: BareGame) => void = () => {}) {
  const p = await openGame({ highlights: true }), { game } = p, rules = game.config.game;
  Object.assign(rules.match, { startOrbiting: false });
  Object.assign(rules.centralBody, { damagePerSpeed: 10 });
  Object.assign(rules.asteroids, { count: [0, 0] });
  rules.roasts.topSpeedFraction = 0.1;
  set(p);
  game.startMatch({ ships: ['bastion_carrier', 'talon_interceptor'], humans: [true, true], seed: 1 });
  if (lost === 'shot') { p.tick(60); p.strike(1); }
  p.tickUntil(() => game.state === 'over', 60 * 60);
  return p;
}

/** What is said of the moments of the highlight that is on. */
const jokes = ({ game }: BareGame) => game.highlight!.moments.map((m) => m.line);

/** The first highlight is on screen, before its ship is lost. */
async function watching() {
  const p = await over();
  p.tickUntil(() => p.game.world === p.game.replay?.world, 200);
  return p;
}

test('the highlights of a fight come before its result', async () => {
  const p = await over();
  assert.ok(p.shows('highlights'));
  assert.ok(!p.shows('over'));
});

test('a fight with nothing special goes straight to its result', async () => {
  assert.ok((await over('shot')).shows('over'));
});

test('the joke is told once the ship is lost, not before', async () => {
  const p = await watching(), [joke] = jokes(p);
  p.assertNeverSays('highlights', joke, 'Crash');
  p.tickUntil(() => !!p.game.toldMoment, 300);
  p.assertSays('highlights', 'Crash', '1 of 1', joke);
});

test('the result follows by itself', async () => {
  const p = await watching(), fought = p.game.resultWorld;
  p.tickUntil(() => p.shows('over'), 600);
  assert.equal(p.game.world, fought);
  assert.equal(p.game.replay, null);
});

test('the result has the joke too', async () => {
  const p = await watching(), [joke] = jokes(p);
  p.tickUntil(() => p.shows('over'), 600);
  p.assertSays('over', joke);
});

for (const key of ['Enter', 'Escape']) {
  test(`${key} skips to the result, and does nothing else`, async () => {
    const p = await watching();
    p.press(key);
    assert.ok(p.shows('over'));
    assert.equal(p.game.state, 'over');
  });
}

test('they can be skipped while the replay is still getting ready', async () => {
  const p = await over();
  p.game.skipHighlights();
  assert.ok(p.shows('over'));
});

test('the result is heard as it comes, not over the highlights', async () => {
  const heard: string[] = [];
  const p = await over('crash', ({ game }) => { game.playResult = (cue) => { heard.push(cue); }; });
  assert.deepEqual(heard, []);
  p.game.skipHighlights();
  assert.equal(heard.length, 1);
});

test('who looked away meanwhile finds the result', async () => {
  const p = await watching();
  p.blur();
  p.tickUntil(() => p.shows('over'), 600);
});

test('a player can switch them off', async () => {
  assert.ok((await over('crash', ({ game }) => game.changeSetting('highlights', false))).shows('over'));
});

test('without jokes, the highlights are only named', async () => {
  const p = await over('crash', ({ game }) => game.changeSetting('roasts', false)), [joke] = jokes(p);
  p.tickUntil(() => !!p.game.toldMoment, 600);
  p.assertSays('highlights', 'Crash');
  p.assertNeverSays('highlights', joke);
});

test('the replay can be watched after them', async () => {
  const p = await over();
  p.game.skipHighlights();
  p.game.watchReplay();
  p.tickUntil(() => p.shows('replay'), 200);
  assert.equal(p.game.highlight, null);
});

const CRASH = { what: 'centralBody', speed: 9999 } as const;

/** A melee with three computers in which these seats' ships crash one after another, `apart` frames apart, and which computer 1 has then won. (By hand, so not in the replay.) */
async function crashes(seats: number[], apart: number) {
  const p = await openGame({ highlights: true }), { game } = p;
  game.setMode('melee');
  game.startMatch({ seed: 4 });
  const w = game.world!;
  const crash = (seat: number) => {
    Object.assign(w.ships[seat], { arriving: 0, shield: 0, invuln: 0 });
    w.damageShip(w.ships[seat], 999, 0, 0, CRASH);
  };
  for (const seat of seats) {
    p.tickUntil(() => w.ships[seat].alive, 900);
    crash(seat);
    p.tick(apart);
  }
  for (const seat of [1, 2]) { w.ships[seat].nth = w.fleets[seat].length - 1; if (w.ships[seat].alive) crash(seat); }
  p.tickUntil(() => game.state === 'over', 900);
  return p;
}
/** Two highlights, of a crash and of the two that ended the melee. */
const twoHighlights = () => crashes([1], 400);

test('one highlight follows another', async () => {
  const p = await twoHighlights(), { game } = p;
  assert.equal(game.reel?.clips.length, 2);
  p.tickUntil(() => game.reel?.at === 1, 900);
  assert.ok(p.shows('highlights'));
  p.tickUntil(() => p.shows('over'), 900);
});

test('the result of a melee has the jokes of ships that others took the place of', async () => {
  const p = await twoHighlights(), [first] = jokes(p);
  p.game.skipHighlights();
  p.assertSays('over', first);
});

test('the result has three jokes at most', async () => {
  const p = await crashes([1, 2, 1], 200);
  p.game.skipHighlights();
  assert.equal(p.html('id="over"').match(/\broast\b/g)!.length, 3);
});

test('the camera stays with the ship that is about to be lost', async () => {
  const p = await twoHighlights();
  p.tickUntil(() => p.game.world === p.game.replay?.world, 600);
  assert.equal(p.game.renderer.followed, 1);
});

test('the camera is still with that ship after a change of the picture\'s detail', async () => {
  const p = await twoHighlights();
  p.tickUntil(() => p.game.world === p.game.replay?.world, 600);
  p.game.changeSetting('detail', 'low');
  assert.equal(p.game.renderer.followed, 1);
});

test('the camera is back with the player\'s own ship on the result', async () => {
  const p = await twoHighlights();
  p.tickUntil(() => p.game.world === p.game.replay?.world, 600);
  p.game.skipHighlights();
  assert.equal(p.game.renderer.followed, 0);
});

test('while the replay gets to the first highlight, the wrecks of the fight drift on', async () => {
  const p = await over(), { game } = p, { world } = game, at = world!.time;
  Object.defineProperty(game.replay!, 'ready', { value: false });
  p.tick(30);
  assert.equal(game.world, world);
  assert.ok(world!.time > at + 0.4);
});

test('the wrecks are drawn as they drift', async () => {
  const p = await over(), { game } = p;
  game.setRendering(true);
  Object.defineProperty(game.replay!, 'ready', { value: false });
  let drawn = 0;
  const { render } = game.renderer;
  game.renderer.render = (...of) => { drawn++; render.apply(game.renderer, of); };
  p.tick(5);
  assert.ok(drawn > 0);
});

test('the picture stays as it is while the replay goes on to the next highlight', async () => {
  const p = await twoHighlights(), { game } = p;
  p.tickUntil(() => game.world === game.replay?.world, 600);
  game.setRendering(true);
  p.tick();
  const { x, y } = game.renderer.view;
  game.replay!.seek(0.9);
  Object.defineProperty(game.replay!, 'ready', { value: false });
  p.tick(5);
  assert.deepEqual([game.renderer.view.x, game.renderer.view.y], [x, y]);
});

/** Two crashes that are close together, and so in one highlight. */
async function crashAfterCrash() {
  const p = await crashes([1], 180);
  p.tickUntil(() => p.game.world === p.game.replay?.world, 600);
  assert.ok(p.game.highlight!.moments.length > 1);
  return p;
}

test('the camera stays with a lost ship for a moment, and then goes on to the next one', async () => {
  const p = await crashAfterCrash(), { game } = p, [first, next] = game.highlight!.moments;
  p.tickUntil(() => game.toldMoment === first, 900);
  p.tick(5);
  assert.equal(game.renderer.followed, first.seat);
  p.tick(60);
  assert.equal(game.renderer.followed, next.seat);
});

test('a screen reader hears that the opponent has left during the highlights', async () => {
  const p = await watching();
  p.game.stayBehind('They left.');
  p.assertSays('announcer', 'They left.');
});

test('a screen reader hears each highlight as it is told', async () => {
  const p = await watching(), [joke] = jokes(p);
  p.assertSays('announcer', 'Highlights of the fight.');
  p.tickUntil(() => !!p.game.toldMoment, 300);
  p.assertSays('announcer', 'Crash.', joke);
});

test('a ship is lost in the replay just as its joke is told', async () => {
  const p = await watching(), [{ seat }] = p.game.highlight!.moments, ship = () => p.game.world!.ships[seat];
  assert.equal(ship().alive, true);
  p.tickUntil(() => !!p.game.toldMoment, 300);
  assert.equal(ship().alive, false);
});

test('no highlights are played once the opponent has left', async () => {
  const p = await openGame({ highlights: true }), { game } = p;
  game.startMatch({ seed: 1 });
  p.tick(200);
  game.world!.damageShip(game.world!.ships[1], 999, 0, 0, CRASH);
  game.parted = { reason: 'They left.' };
  p.tickUntil(() => game.state === 'over', 600);
  assert.ok(p.shows('over'));
});
