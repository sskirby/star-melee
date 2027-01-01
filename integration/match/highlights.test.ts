// The highlights of a fight, played before its result: when, what is on the screen meanwhile, and how to get past them.
// Which moments they are: unit/src/replay/highlights.test.ts. How they look: e2e/match/highlights.spec.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clearReports, counted } from '../../unit/src/telemetry/fakes/reports.ts'; // (first: see there)
import { openGame, type BareGame } from '../support/bare-game.ts';

/**
 * A duel that nobody flies has just ended: one of them fell onto the planet and was lost, or player 2's was just shot down before that.
 * `set`: something to do to the game first.
 */
async function over(lost: 'crash' | 'shot' = 'crash', set: (p: BareGame) => void = () => {}) {
  const p = await openGame({ highlights: true }),
    { game } = p,
    rules = game.config.game;
  Object.assign(rules.match, { startOrbiting: false });
  Object.assign(rules.centralBody, { damagePerSpeed: 10 });
  Object.assign(rules.asteroids, { count: [0, 0] });
  rules.jokes.topSpeedFraction = 0.1;
  set(p);
  game.startMatch({ ships: ['bastion_carrier', 'talon_interceptor'], humans: [true, true], seed: 1 });
  if (lost === 'shot') {
    p.tick(60);
    p.strike(1);
  }
  p.tickUntil(() => game.state === 'over', 60 * 60);
  return p;
}

/** What is said of the moments of the highlight that is on. */
const jokes = ({ game }: BareGame) => game.rewatch.highlight!.moments.map((m) => m.line);

/** The first highlight is on screen, before its ship is lost. */
async function watching() {
  const p = await over();
  p.tickUntil(() => p.game.world === p.game.rewatch.replay?.world, 200);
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
  const p = await watching(),
    [joke] = jokes(p);
  p.assertNeverSays('highlights', joke, 'Crash');
  p.tickUntil(() => !!p.game.rewatch.toldMoment, 300);
  p.assertSays('highlights', 'Crash', '1 of 1', joke);
});

test('the result follows by itself', async () => {
  const p = await watching(),
    fought = p.game.resultWorld;
  p.tickUntil(() => p.shows('over'), 600);
  assert.equal(p.game.world, fought);
  assert.equal(p.game.rewatch.replay, null);
});

test('the result does not tell the joke again', async () => {
  const p = await watching(),
    [joke] = jokes(p);
  p.tickUntil(() => p.shows('over'), 600);
  p.assertNeverSays('over', joke);
});

/** The highlights have been skipped, and the result is up. */
async function skipped(set?: (p: BareGame) => void) {
  const p = await over('crash', set);
  p.game.rewatch.skip();
  return p;
}

test('the result has a button for the highlights, which names its key', async () => {
  assert.equal((await skipped()).text('btn-highlights'), 'Watch highlights (H)');
});

test('H on the result plays the highlights again from the first', async () => {
  const p = await skipped();
  p.press('KeyH');
  assert.ok(p.shows('highlights'));
  p.tickUntil(() => !!p.game.rewatch.toldMoment, 600);
  p.assertSays('highlights', 'Crash', '1 of 1');
});

test('after them the result is back as it was, and is not heard or counted again', async () => {
  const heard: string[] = [],
    p = await skipped(({ game }) => {
      game.playResult = (cue) => {
        heard.push(cue);
      };
    }),
    { tally } = p.game,
    before = p.text('over');
  p.game.rewatch.watchHighlights();
  p.tickUntil(() => p.shows('over'), 900);
  assert.equal(p.text('over'), before);
  assert.equal(p.game.tally, tally);
  assert.equal(heard.length, 1);
});

test('only skipping them the first time counts as skipped', async () => {
  const p = await over();
  clearReports();
  p.game.rewatch.skip();
  assert.deepEqual(counted, ['highlights/skipped']);
  p.game.rewatch.watchHighlights();
  p.game.rewatch.skip();
  assert.deepEqual(counted, ['highlights/skipped', 'highlights/again']);
});

test('highlights that play by themselves are counted', async () => {
  clearReports();
  await over();
  assert.ok(counted.includes('highlights'), counted.join());
});

test('a screen reader does not hear the running score again after them', async () => {
  const p = await skipped();
  p.assertSays('announcer', 'Score:');
  p.game.rewatch.watchHighlights();
  p.assertSays('announcer', 'Score:'); // (still there: only what is new is read)
});

test('a screen reader does not hear the score before the highlights are over', async () => {
  (await over()).assertNeverSays('announcer', 'Score:');
});

test('where H flies a ship, it does not play them, and the button does not name it', async () => {
  const p = await skipped(({ game }) => {
    game.config.controls.players[1].primary = 'KeyH';
  });
  assert.equal(p.text('btn-highlights'), 'Watch highlights');
  p.press('KeyH');
  assert.equal(p.game.rewatch.reel, null);
});

test('where H mutes the sound, it does not play them, and the button does not name it', async () => {
  const p = await skipped(({ game }) => {
    game.config.controls.mute = 'KeyH';
  });
  assert.equal(p.text('btn-highlights'), 'Watch highlights');
  p.press('KeyH');
  assert.equal(p.game.rewatch.reel, null);
});

test('a fight without highlights has no button for them', async () => {
  assert.ok(!(await over('shot')).shows('btn-highlights'));
});

for (const key of ['Enter', 'Escape']) {
  test(`${key} skips to the result, and does nothing else`, async () => {
    const p = await watching();
    p.press(key);
    assert.ok(p.shows('over'));
    assert.equal(p.game.state, 'over');
  });

  test(`${key} counts as skipping them`, async () => {
    const p = await watching();
    clearReports();
    p.press(key);
    assert.deepEqual(counted, ['highlights/skipped']);
  });
}

test('they can be skipped while the replay is still getting ready', async () => {
  const p = await over();
  p.game.rewatch.skip();
  assert.ok(p.shows('over'));
});

test('the result is heard as it comes, not over the highlights', async () => {
  const heard: string[] = [];
  const p = await over('crash', ({ game }) => {
    game.playResult = (cue) => {
      heard.push(cue);
    };
  });
  assert.deepEqual(heard, []);
  p.game.rewatch.skip();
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

test('who has switched them off can still watch them', async () => {
  const p = await over('crash', ({ game }) => game.changeSetting('highlights', false));
  p.press('KeyH');
  assert.ok(p.shows('highlights'));
});

test('without jokes, the highlights are only named', async () => {
  const p = await over('crash', ({ game }) => game.changeSetting('jokes', false)),
    [joke] = jokes(p);
  p.tickUntil(() => !!p.game.rewatch.toldMoment, 600);
  p.assertSays('highlights', 'Crash');
  p.assertNeverSays('highlights', joke);
});

test('a player who switches the jokes off meanwhile no longer hears or sees this one', async () => {
  const p = await watching(),
    [joke] = jokes(p);
  p.tickUntil(() => !!p.game.rewatch.toldMoment, 300);
  p.game.changeSetting('jokes', false);
  p.assertNeverSays('announcer', joke);
  p.assertNeverSays('highlights', joke);
});

test('the replay can be watched after them', async () => {
  const p = await over();
  p.game.rewatch.skip();
  p.game.rewatch.watch();
  p.tickUntil(() => p.shows('replay'), 200);
  assert.equal(p.game.rewatch.highlight, null);
});

const CRASH = { what: 'centralBody', speed: 9999 } as const;

/** A melee with three computers in which these seats' ships crash one after another, `apart` frames apart, and which computer 1 has then won. (By hand, so not in the replay.) */
async function crashes(seats: number[], apart: number, set: (p: BareGame) => void = () => {}) {
  const p = await openGame({ highlights: true }),
    { game } = p;
  set(p);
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
  for (const seat of [1, 2]) {
    w.ships[seat].nth = w.fleets[seat].length - 1;
    if (w.ships[seat].alive) crash(seat);
  }
  p.tickUntil(() => game.state === 'over', 900);
  return p;
}
/** Two highlights, of a crash and of the two that ended the melee. */
const twoHighlights = () => crashes([1], 400);

test('one highlight follows another', async () => {
  const p = await twoHighlights(),
    { game } = p;
  assert.equal(game.rewatch.reel?.clips.length, 2);
  p.tickUntil(() => game.rewatch.reel?.at === 1, 900);
  assert.ok(p.shows('highlights'));
  p.tickUntil(() => p.shows('over'), 900);
});

test('the next highlight comes once the one before it has played to its end', async () => {
  const p = await twoHighlights(),
    { game } = p,
    { end } = game.rewatch.highlight!;
  p.tickUntil(() => game.world === game.rewatch.replay?.world, 600);
  p.assertSays('highlights', '1 of 2');
  let last = 0;
  p.tickUntil(() => {
    if (game.rewatch.reel!.at === 0) last = game.rewatch.replay!.at;
    return game.rewatch.reel!.at === 1;
  }, 900);
  assert.ok(last >= end - 2, `${last} of ${end}`);
  p.assertSays('highlights', 'Highlights 2 of 2');
});

test('the camera stays with the ship that is about to be lost', async () => {
  const p = await twoHighlights();
  p.tickUntil(() => p.game.world === p.game.rewatch.replay?.world, 600);
  assert.equal(p.game.renderer.followed, 1);
});

test("the camera is still with that ship after a change of the picture's detail", async () => {
  const p = await twoHighlights();
  p.tickUntil(() => p.game.world === p.game.rewatch.replay?.world, 600);
  p.game.changeSetting('detail', 'low');
  assert.equal(p.game.renderer.followed, 1);
});

test("the camera is back with the player's own ship on the result", async () => {
  const p = await twoHighlights();
  p.tickUntil(() => p.game.world === p.game.rewatch.replay?.world, 600);
  p.game.rewatch.skip();
  assert.equal(p.game.renderer.followed, 0);
});

test('while the replay gets to the first highlight, the wrecks of the fight drift on', async () => {
  const p = await over(),
    { game } = p,
    { world } = game,
    at = world!.time;
  Object.defineProperty(game.rewatch.replay!, 'ready', { value: false });
  p.tick(30);
  assert.equal(game.world, world);
  assert.ok(world!.time > at + 0.4);
});

test('the wrecks are drawn as they drift', async () => {
  const p = await over(),
    { game } = p;
  game.setRendering(true);
  Object.defineProperty(game.rewatch.replay!, 'ready', { value: false });
  let drawn = 0;
  const { render } = game.renderer;
  game.renderer.render = (...of) => {
    drawn++;
    render.apply(game.renderer, of);
  };
  p.tick(5);
  assert.ok(drawn > 0);
});

test('the picture stays as it is while the replay goes on to the next highlight', async () => {
  const p = await twoHighlights(),
    { game } = p;
  p.tickUntil(() => game.world === game.rewatch.replay?.world, 600);
  game.setRendering(true);
  p.tick();
  const { x, y } = game.renderer.view;
  game.rewatch.replay!.seek(0.9);
  Object.defineProperty(game.rewatch.replay!, 'ready', { value: false });
  p.tick(5);
  assert.deepEqual([game.renderer.view.x, game.renderer.view.y], [x, y]);
});

test('the next highlight is of the fight as it was, however long the replay takes to get there', async () => {
  const p = await twoHighlights(),
    { game } = p,
    replay = game.rewatch.replay!;
  p.tickUntil(() => game.world === replay.world, 600);
  replay.seek(0.9);
  Object.defineProperty(replay, 'ready', { value: false });
  replay.catchUp = () => {}; // as on a slow machine
  const { time } = replay.world;
  p.tick(5);
  assert.equal(replay.world.time, time);
});

test('the result follows the last highlight, and not the rest of the fight', async () => {
  // Of an early crash and of what ended the melee, only the first is shown.
  const p = await crashes([1], 400, ({ game }) => {
      game.config.game.highlights.most = 1;
    }),
    { game } = p,
    { end } = game.rewatch.highlight!,
    replay = game.rewatch.replay!;
  assert.ok(end < game.recording!.steps - 60, `${end} of ${game.recording!.steps}`);
  p.tickUntil(() => p.shows('over'), 900);
  assert.ok(replay.at <= end + 2, `${replay.at} of ${end}`);
});

/** Two crashes that are close together, and so in one highlight. */
async function crashAfterCrash() {
  const p = await crashes([1], 180);
  p.tickUntil(() => p.game.world === p.game.rewatch.replay?.world, 600);
  assert.ok(p.game.rewatch.highlight!.moments.length > 1);
  return p;
}

test('the camera stays with a lost ship for a moment, and then goes on to the next one', async () => {
  const p = await crashAfterCrash(),
    { game } = p,
    [first, next] = game.rewatch.highlight!.moments;
  p.tickUntil(() => game.rewatch.toldMoment === first, 900);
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
  const p = await watching(),
    [joke] = jokes(p);
  p.assertSays('announcer', 'Highlights of the fight.');
  p.tickUntil(() => !!p.game.rewatch.toldMoment, 300);
  p.assertSays('announcer', 'Crash.', joke);
});

test('a ship is lost in the replay just as its joke is told', async () => {
  const p = await watching(),
    [{ seat }] = p.game.rewatch.highlight!.moments,
    ship = () => p.game.world!.ships[seat];
  assert.equal(ship().alive, true);
  p.tickUntil(() => !!p.game.rewatch.toldMoment, 300);
  assert.equal(ship().alive, false);
});

test('no highlights are played once the opponent has left', async () => {
  const p = await openGame({ highlights: true }),
    { game } = p;
  game.startMatch({ seed: 1 });
  p.tick(200);
  game.world!.damageShip(game.world!.ships[1], 999, 0, 0, CRASH);
  game.parted = { reason: 'They left.' };
  p.tickUntil(() => game.state === 'over', 600);
  assert.ok(p.shows('over'));
});
