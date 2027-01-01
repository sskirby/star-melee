// Which frames get a new picture of the arena (src/render/draw-pace.ts): in a pause, and for a player who saves battery.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { DrawPace, type Moment } from '../../src/render/draw-pace.ts';
import * as THREE from 'three';
import { openGame, type BareGame } from '../support/bare-game.ts';
import { browser, meet } from '../../unit/src/online/room.ts';
import { ShaderGate } from '../../src/render/shader-gate.ts';

const NO_KEYS = { thrust: false, left: false, right: false, primary: false, secondary: false };

/** For a test that calls `game.frame` itself: the browser has none to give. */
function framesByHand(t: TestContext): void {
  const page = globalThis as { requestAnimationFrame?: unknown };
  page.requestAnimationFrame = () => 0;
  t.after(() => {
    delete page.requestAnimationFrame;
  });
}

/** Frames of a screen of `hz` pictures a second, over `seconds`: what each picture drawn had to move on by. */
function pictures(
  hz: number,
  seconds: number,
  moment: Partial<Moment> = {},
  pace = new DrawPace(),
): { real: number; passed: number }[] {
  return Array.from({ length: Math.round(hz * seconds) }, () =>
    pace.due({ real: 1 / hz, passed: 1 / hz, most: Infinity, arriving: false, on: [], looks: [], ...moment }),
  ).filter((due) => due !== null);
}

for (const hz of [60, 144, 240])
  test(`without a limit every frame of a ${hz} Hz screen gets a picture`, () => {
    assert.equal(pictures(hz, 1).length, hz);
  });

for (const [hz, drawn] of [
  [30, 30],
  [60, 30],
  [90, 30],
  [120, 30],
  [144, 29],
  [50, 25],
])
  test(`with a limit of 30 a second a ${hz} Hz screen gets about ${drawn}, evenly spaced`, () => {
    const all = pictures(hz, 10, { most: 30 }).slice(1);
    assert.ok(Math.abs(all.length / 10 - drawn) <= 0.5, `${all.length / 10} a second`);
    assert.equal(new Set(all.map((p) => p.real.toFixed(6))).size, 1);
  });

test('a 60 Hz screen that keeps time badly still gets every other frame, not every third', () => {
  const pace = new DrawPace(),
    frames = Array.from({ length: 60 }, (_, i) => (i % 4 < 2 ? 0.0155 : 0.0178));
  const drawn = frames.map((real) => !!pace.due({ real, passed: real, most: 30, arriving: false, on: [], looks: [] }));
  assert.ok(
    drawn.every((one, i) => one !== drawn[i + 1]),
    drawn.map(Number).join(''),
  );
});

test('a wiped canvas or another arena gets its picture at once, whatever the limit', () => {
  const pace = new DrawPace(),
    moment = { real: 1 / 60, passed: 1 / 60, most: 30, arriving: false, looks: [] };
  assert.ok(pace.due({ ...moment, on: ['one'] }));
  assert.equal(pace.due({ ...moment, on: ['one'] }), null);
  assert.ok(pace.due({ ...moment, on: ['one'] }));
  assert.ok(pace.due({ ...moment, on: ['another'] }));
});

test('no time is lost in the frames without a picture', () => {
  const moved = pictures(60, 1, { most: 30 }).reduce((sum, p) => sum + p.passed, 0);
  assert.ok(Math.abs(moved - 1) < 1 / 30, `${moved}`);
});

/** The arena stands still, and its picture has been drawn. */
function standingStill(looks: readonly unknown[] = ['as it was']): DrawPace {
  const pace = new DrawPace();
  pictures(60, 0.1, { passed: 0, looks }, pace);
  return pace;
}
const still = { real: 1 / 60, passed: 0, most: Infinity, arriving: false, on: [], looks: ['as it was'] };

test('a picture that stands still is drawn twice, as the second shows that it does, and no more', () => {
  assert.equal(pictures(60, 0.9, { passed: 0, looks: ['as it was'] }).length, 2);
});

test('it is drawn again each second, in case something was missed', () => {
  assert.ok(Math.abs(pictures(60, 10, { passed: 0 }).length - 10) <= 1);
});

test('it is drawn again at once when something in it changes', () => {
  assert.ok(standingStill().due({ ...still, looks: ['another'] }));
});

test('it is drawn at every frame while something arrives, and once more after', () => {
  const pace = standingStill();
  assert.ok(pace.due({ ...still, arriving: true }));
  assert.ok(pace.due({ ...still, arriving: true }));
  assert.ok(pace.due(still));
  assert.equal(pace.due(still), null);
});

test('a picture that brings the arena to where it stops is not yet one that stands still', () => {
  const pace = new DrawPace(),
    moving = { ...still, passed: 1 / 60, most: 30 };
  pace.due(moving);
  assert.equal(pace.due(moving), null);
  assert.deepEqual([!!pace.due({ ...still, most: 30 }), pace.still], [true, false]);
  pace.due({ ...still, most: 30 });
  assert.deepEqual([!!pace.due({ ...still, most: 30 }), pace.still], [true, true]);
});

test('it is drawn at once when the arena moves on', () => {
  assert.ok(standingStill().due({ ...still, passed: 1 / 60 }));
});

test('a picture is not finished while a shader for it is still being built', () => {
  let ready = false;
  const gpu = { compile() {}, properties: { get: () => ({ programs: new Map([['one', { isReady: () => ready }]]) }) } };
  const gate = new ShaderGate(gpu as unknown as THREE.WebGLRenderer),
    scene = new THREE.Scene().add(new THREE.Mesh());
  const draw = () => {
    gate.hold(scene, new THREE.Camera());
    gate.release();
    return gate.waiting;
  };
  assert.equal(draw(), true);
  ready = true;
  assert.equal(draw(), false);
});

// ---------------------------------------------------------------- the real game

/** A fight that has gone on for a moment, all of whose pictures have been made. `drawn()`: how many frames were drawn since the last time it was asked. `moved()`: the seconds that they moved on by in all. */
async function fighting(p?: BareGame) {
  p ??= await openGame();
  const { game } = p;
  game.startMatch({ ships: ['talon_interceptor', 'bastion_carrier'], humans: [true, true], seed: 3 });
  game.setRendering(true);
  const watch = () => {
    const r = game.renderer,
      render = r.render.bind(r);
    Object.defineProperty(r, 'arriving', { value: false }); // (they never arrive here)
    r.render = (world, passed, ...rest) => {
      frames++;
      moved += passed;
      render(world, passed, ...rest);
    };
  };
  let frames = 0,
    moved = 0;
  watch();
  p.tick(10);
  frames = moved = 0;
  return {
    p,
    game,
    watch,
    drawn: () => {
      const n = frames;
      frames = 0;
      return n;
    },
    moved: () => moved,
  };
}

test('a fight is drawn at every frame', async () => {
  const { p, drawn } = await fighting();
  p.tick(30);
  assert.equal(drawn(), 30);
});

/** One of How to play's little fights is on the page. How many pictures it has had. */
function littleFight(game: BareGame['game']): () => number {
  let pictures = 0;
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => ({
      drawImage() {
        pictures++;
      },
    }),
    getBoundingClientRect: () => ({ top: 10, bottom: 82 }),
  };
  game.addMiniature(canvas as unknown as HTMLCanvasElement, 'flare');
  return () => pictures;
}

/** That fight, paused, with the still picture drawn. */
async function paused(p?: BareGame) {
  const f = await fighting(p);
  f.game.togglePause();
  f.p.tick(4);
  f.drawn();
  return f;
}

test('a paused fight is not drawn again', async () => {
  const { p, drawn } = await paused();
  p.tick(30);
  assert.equal(drawn(), 0);
});

test('a paused fight is drawn again when the window changes size', async () => {
  const { p, game, drawn } = await paused();
  game.renderer.resize();
  p.tick(5);
  assert.ok(drawn() > 0);
});

/** A paused fight, a frame after its window got wider without saying so (as Safari's does on a phone with a notch, while the page loads). `inView`: how much of the page's width is, if not all. */
async function silentlyWider(t: TestContext, inView = 1) {
  framesByHand(t);
  const { p, game } = await paused(),
    before = window.innerWidth,
    aspect = game.renderer.aspect;
  Object.assign(window, { innerWidth: before + 124, visualViewport: { width: 1000 * inView } });
  Object.assign(document.documentElement, { clientWidth: 1000 });
  t.after(() => {
    Object.assign(window, { innerWidth: before, visualViewport: undefined });
  });
  game.frame(game.last + 1000 / 60);
  return { p, game, aspect };
}

test('the picture is made to fit a window that changed size without saying so', async (t) => {
  const { game } = await silentlyWider(t);
  assert.equal(game.renderer.aspect, window.innerWidth / window.innerHeight);
});

test('in a window that changed size without saying so, a pause leaves clear where the ships are now', async (t) => {
  const { p, game } = await silentlyWider(t),
    [spot] = game.renderer.shipSpots(game.world!),
    dimming = p.html('class="veil');
  assert.ok(
    dimming.includes(`circle at ${Math.round(spot.x)}px ${Math.round(spot.y)}px`),
    `${spot.x}, ${spot.y} in ${dimming}`,
  );
});

test('the picture keeps its size on a page that is zoomed in, of which Safari counts only what is in view', async (t) => {
  const { game, aspect } = await silentlyWider(t, 0.5);
  assert.equal(game.renderer.aspect, aspect);
});

test('a paused fight is drawn again when a setting changes', async () => {
  const { p, game, drawn } = await paused();
  game.changeSetting('gravityRings', false);
  p.tick(5);
  assert.ok(drawn() > 0);
});

test('a paused fight is drawn again by a new renderer', async () => {
  const { p, game, watch, drawn } = await paused();
  game.changeSetting('detail', 'low');
  watch();
  p.tick(5);
  assert.ok(drawn() > 0);
});

test('a blast in the last moment before a pause does not leave the paused picture shaken', async () => {
  const { p, game } = await fighting();
  game.togglePause();
  const shaken: number[] = [],
    r = game.renderer;
  r.render = () => {
    shaken.push(r.shake);
    if (shaken.length === 1) r.shakeAtLeast(14);
  }; // (the first picture plays the blast)
  p.tick(10);
  assert.equal(shaken.at(-1), 0);
  assert.ok(shaken.length > 1, 'drawn again without the shake');
});

test('a paused fight is drawn again as the countdown after it moves on', async () => {
  const { p, game, drawn } = await paused();
  for (let i = 1; i <= 5; i++) {
    game.waited -= 1 / 60;
    p.tick();
  }
  assert.equal(drawn(), 5);
});

test('a fight paused again in the countdown after a pause is drawn again, as that shows a player their cloaked ship', async () => {
  const { p, game, drawn } = await fighting(await openGame({ countdown: true }));
  game.startsIn = 0;
  p.tick(5);
  game.togglePause();
  p.tick(5);
  game.togglePause();
  p.tick(5);
  const { waited } = game;
  drawn();
  game.togglePause();
  game.waited = waited;
  p.tick(5);
  assert.equal(game.renderer.revealCloaked.size, 2);
  assert.ok(drawn() > 0);
});

test('ships that a guest saw in the wrong place glide all the way to the right one in a pause by the host', async () => {
  const p = await openGame(),
    { game } = p,
    r = await meet(await browser(), game);
  r.ready();
  r.run(20);
  game.setRendering(true);
  Object.defineProperty(game.renderer, 'arriving', { value: false });
  r.host.keys.player = () => ({ ...NO_KEYS, thrust: true });
  r.play(3, 60, 0.05);
  r.host.togglePause();
  while (!game.onlinePaused) r.play(1 / 60, 60, 0.05);
  const at = () => game.renderer.shipView(game.shown!.ships[0].id)!.obj.position.clone(),
    start = at();
  r.play(0.8, 60, 0.05); // (less than the second after which any picture is drawn again)
  const soon = at();
  r.play(2, 60, 0.05);
  assert.ok(start.distanceTo(at()) > 5, `they had somewhere to go: ${start.distanceTo(at())}`);
  assert.ok(soon.distanceTo(at()) < 1, `${soon.distanceTo(at())} from there`);
});

test('the little fights of How to play go on when it is opened from a pause', async () => {
  const { p, game } = await paused();
  const pictures = littleFight(game);
  p.tick(60);
  assert.ok(Math.abs(pictures() - 30) <= 1, `${pictures()}`);
});

test('a fight goes on being drawn after a pause', async () => {
  const { p, game, drawn } = await paused();
  game.togglePause();
  p.tick(30);
  assert.equal(drawn(), 30);
});

/** A game whose player saves battery. */
async function savingBattery(): Promise<BareGame> {
  const p = await openGame();
  p.game.changeSetting('detail', 'battery');
  return p;
}

test('saving battery, a fight is drawn at every other frame of a 60 Hz screen', async () => {
  const { p, drawn } = await fighting(await savingBattery());
  p.tick(60);
  assert.equal(drawn(), 30);
});

test('saving battery, what is drawn moves on by all the time that goes by', async () => {
  const { p, moved } = await fighting(await savingBattery());
  p.tick(60);
  assert.ok(Math.abs(moved() - 1) < 0.02, `${moved()}`);
});

for (const hz of [60, 65, 165])
  test(`saving battery, the little fights of How to play keep their pace on a ${hz} Hz screen`, async () => {
    const { game } = await fighting(await savingBattery());
    const pictures = littleFight(game);
    for (let i = 0; i < hz; i++) game.tick(1 / hz);
    assert.ok(pictures() >= 28 && pictures() <= 34, `${pictures()}`);
  });

/** The replay of a fight that ended after some 3 seconds. `drawn()`: as in `fighting`. */
async function replaying(p: BareGame) {
  const { game } = p;
  game.startMatch({ ships: ['tomb_scythe', 'bastion_carrier'], humans: [false, false], seed: 5 });
  p.tick(200);
  Object.assign(game.world!.ships[0], { alive: false }); // (which ends the fight: the replay needs only its first seconds)
  p.tickUntil(() => game.state === 'over', 600);
  game.rewatch.watch();
  p.tickUntil(() => !!game.rewatch.replay && game.world === game.rewatch.replay.world, 200);
  game.setRendering(true);
  const r = game.renderer,
    render = r.render.bind(r);
  Object.defineProperty(r, 'arriving', { value: false });
  let frames = 0;
  r.render = (...args) => {
    frames++;
    render(...args);
  };
  return {
    p,
    game,
    drawn: () => {
      const n = frames;
      frames = 0;
      return n;
    },
  };
}

for (const slow of [false, true])
  test(`saving battery, a replay ${slow ? 'in slow motion' : 'at full speed'} is drawn 30 times a second`, async () => {
    const { p, drawn } = await replaying(await savingBattery());
    if (slow) p.press('KeyH');
    drawn();
    p.tick(60);
    assert.ok(Math.abs(drawn() - 30) <= 1);
  });

test('a replay that is stopped is drawn again when it goes to another moment', async () => {
  const { p, game, drawn } = await replaying(await openGame());
  p.press('Space');
  p.tick(5);
  drawn();
  p.tick(5);
  assert.equal(drawn(), 0);
  game.rewatch.seek(0.2);
  p.tickUntil(() => !game.rewatch.replay!.jumped, 200);
  p.tick(3);
  assert.ok(drawn() > 0);
});

for (const frames of [10, 11])
  test(`saving battery, the countdown's first number flies out of the ship after ${frames} frames of the menu`, async () => {
    const p = await openGame({ countdown: true }),
      { game } = p;
    game.changeSetting('detail', 'battery');
    game.setRendering(true);
    p.tick(frames);
    game.startMatch({ ships: ['talon_interceptor', 'bastion_carrier'], humans: [true, true], seed: 3 });
    p.tick(3);
    assert.ok(p.html('id="countdown"').includes('launched'), p.html('id="countdown"').slice(0, 500));
  });

for (const how of ['moving', 'paused'])
  test(`saving battery, the frame rate says 30 while the fight is ${how}`, async (t) => {
    framesByHand(t);
    const { game } = await fighting(await savingBattery());
    if (how === 'paused') game.togglePause();
    game.setManual(false);
    for (let i = 0, at = performance.now(); i < 120; i++) game.frame((at += 1000 / 60));
    assert.equal(game.fps.text, '30 fps');
  });

test('saving battery, the fight itself goes as it does otherwise', async () => {
  const after = async (p: BareGame) => {
    const { game } = await fighting(p);
    p.down('KeyW');
    p.tick(120);
    return game.world!.ships.map((s) => [s.x, s.y, s.angle]);
  };
  assert.deepEqual(await after(await savingBattery()), await after(await openGame()));
});

test('saving battery, the pause screen leaves clear where the ships are drawn, though the last frame before it was not', async () => {
  const { p, game, drawn } = await fighting(await savingBattery());
  Object.assign(game.world!.ships[0], { vx: 400, vy: 0 });
  p.tickUntil(() => drawn() === 0, 5);
  game.togglePause();
  p.tick(10);
  const [spot] = game.renderer.shipSpots(game.world!),
    dimming = p.html('class="veil');
  assert.ok(
    dimming.includes(`circle at ${Math.round(spot.x)}px ${Math.round(spot.y)}px`),
    `${spot.x}, ${spot.y} in ${dimming}`,
  );
});

for (const frames of [30, 31])
  test(`saving battery, an online pause ${frames} frames into a fight leaves clear where the ships are drawn`, async () => {
    const p = await savingBattery(),
      { game } = p,
      r = await meet(game, await browser());
    r.ready();
    r.run(20);
    game.setRendering(true);
    Object.defineProperty(game.renderer, 'arriving', { value: false });
    for (const g of [game, r.guest]) Object.assign(g.world!.ships[0], { vx: 400, vy: 0 });
    r.run(frames - 20);
    r.guest.togglePause();
    r.run(20);
    assert.ok(game.onlinePaused);
    const [spot] = game.renderer.shipSpots(game.world!),
      dimming = p.html('class="veil');
    assert.ok(
      dimming.includes(`circle at ${Math.round(spot.x)}px ${Math.round(spot.y)}px`),
      `${spot.x}, ${spot.y} in ${dimming}`,
    );
  });

test('saving battery, fewer pixels are drawn on a dense screen, at once and until another detail is picked', async () => {
  const p = await openGame(),
    { game } = p,
    ratio = () => game.renderer.gl.getPixelRatio();
  window.devicePixelRatio = 3;
  try {
    game.renderer.resize();
    game.changeSetting('detail', 'low'); // (Save battery then needs no new renderer)
    assert.equal(ratio(), 2);
    game.changeSetting('detail', 'battery');
    assert.equal(ratio(), 1.5);
    game.changeSetting('detail', 'low');
    assert.equal(ratio(), 2);
  } finally {
    window.devicePixelRatio = 1;
  }
});
