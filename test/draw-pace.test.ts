// Which frames get a new picture of the arena (src/draw-pace.ts): in a pause, and for a player who saves battery.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DrawPace, type Moment } from '../src/draw-pace.ts';
import { openGame, type BareGame } from './bare-game.ts';

/** Frames of a screen of `hz` pictures a second, over `seconds`: what each picture drawn had to move on by. */
function pictures(hz: number, seconds: number, moment: Partial<Moment> = {}, pace = new DrawPace()): { real: number; passed: number }[] {
  return Array.from({ length: Math.round(hz * seconds) }, () => pace.due({ real: 1 / hz, passed: 1 / hz, most: Infinity, arriving: false, looks: [], ...moment })).filter((due) => due !== null);
}

for (const hz of [60, 144, 240]) test(`without a limit every frame of a ${hz} Hz screen gets a picture`, () => {
  assert.equal(pictures(hz, 1).length, hz);
});

for (const [hz, drawn] of [[30, 30], [60, 30], [90, 30], [120, 30], [144, 29], [50, 25]]) test(`with a limit of 30 a second a ${hz} Hz screen gets about ${drawn}, evenly spaced`, () => {
  const all = pictures(hz, 10, { most: 30 }).slice(1);
  assert.ok(Math.abs(all.length / 10 - drawn) <= 0.5, `${all.length / 10} a second`);
  assert.equal(new Set(all.map((p) => p.real.toFixed(6))).size, 1);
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
const still = { real: 1 / 60, passed: 0, most: Infinity, arriving: false, looks: ['as it was'] };

test('a picture that stands still is drawn once', () => {
  assert.equal(pictures(60, 0.9, { passed: 0 }).length, 1);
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

test('it is drawn at once when the arena moves on', () => {
  assert.ok(standingStill().due({ ...still, passed: 1 / 60 }));
});

// ---------------------------------------------------------------- the real game

/** A fight that has gone on for a moment, all of whose pictures have been made. `drawn()`: how many frames were drawn since the last time it was asked. */
async function fighting(p?: BareGame) {
  p ??= await openGame();
  const { game } = p;
  game.startMatch({ ships: ['talon_interceptor', 'bastion_carrier'], humans: [true, true], seed: 3 });
  game.setRendering(true);
  const watch = () => {
    const r = game.renderer, render = r.render.bind(r);
    Object.defineProperty(r, 'arriving', { value: false }); // (they never arrive here)
    r.render = (...args) => { frames++; render(...args); };
  };
  let frames = 0;
  watch();
  p.tick(10);
  frames = 0;
  return { p, game, watch, drawn: () => { const n = frames; frames = 0; return n; } };
}

test('a fight is drawn at every frame', async () => {
  const { p, drawn } = await fighting();
  p.tick(30);
  assert.equal(drawn(), 30);
});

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
  assert.equal(drawn(), 1);
});

test('a paused fight is drawn again when a setting changes', async () => {
  const { p, game, drawn } = await paused();
  game.changeSetting('gravityRings', false);
  p.tick(5);
  assert.equal(drawn(), 1);
});

test('a paused fight is drawn again by a new renderer', async () => {
  const { p, game, watch, drawn } = await paused();
  game.changeSetting('detail', 'low');
  watch();
  p.tick(5);
  assert.equal(drawn(), 1);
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
  p.game.changeSetting('saveBattery', true);
  return p;
}

test('saving battery, a fight is drawn at every other frame of a 60 Hz screen', async () => {
  const { p, drawn } = await fighting(await savingBattery());
  p.tick(60);
  assert.equal(drawn(), 30);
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
  const [spot] = game.renderer.shipSpots(game.world!), screen = p.html('id="pause"');
  assert.ok(screen.includes(`circle at ${Math.round(spot.x)}px ${Math.round(spot.y)}px`), `${spot.x}, ${spot.y} in ${screen.slice(0, 500)}`);
});

test('saving battery, fewer pixels are drawn on a dense screen, at once and until it is turned off', async () => {
  const p = await openGame(), { game } = p, ratio = () => game.renderer.gl.getPixelRatio();
  window.devicePixelRatio = 3;
  try {
    game.renderer.resize();
    assert.equal(ratio(), 2);
    game.changeSetting('saveBattery', true);
    assert.equal(ratio(), 1.5);
    game.changeSetting('saveBattery', false);
    assert.equal(ratio(), 2);
  } finally { window.devicePixelRatio = 1; }
});
