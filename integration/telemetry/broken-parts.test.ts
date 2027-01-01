// Each part of the game that can break while the rest goes on, broken on purpose: what of it reaches Sentry, and with what
// to mend it by. A new part that can fail this way gets a test here. What the page says before the game runs:
// unit/src/pages/shared/page-start.test.ts. That the pictures, the drawing and the other pages are really watched: e2e/telemetry/telemetry.spec.ts.
import {
  clearReports,
  device,
  errors,
  logs,
  options,
  PROTOCOL,
  trail,
} from '../../unit/src/telemetry/fakes/reports.ts'; // (first: see there)
import { beforeEach, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { openGame } from '../support/bare-game.ts';
import { reportShaders } from '../../src/telemetry/gpu-reports.ts';
import { reportSurvived, setOwnShips, tellOfGame } from '../../src/telemetry/telemetry.ts';
import type { TextureJob } from '../../src/render/textures/texgen.ts';
import type * as THREE from 'three';

test('an error from before there is a game is sent as it is', () => {
  const event = { tags: { where: 'config' } }; // (first, as no game has been opened yet)
  assert.deepEqual(options.beforeSend(event), event);
});

beforeEach(clearReports);
const quiet = (t: TestContext) => t.mock.method(console, 'error', () => {});

/** What an error thrown now says of the game. */
const said = () => options.beforeSend({ tags: { where: 'test' } });

test('every report says the balance version, the protocol version and the visit', () => {
  const { balance, protocol, visit } = device.tags;
  assert.deepEqual([balance, protocol, visit.length], ['unknown', String(PROTOCOL), 16]);
  assert.equal(device.attributes.visit, visit);
});

test('an error in a fight says what was played, by whom, and how far in', async () => {
  const p = await openGame(),
    { game } = p,
    [a, b] = game.config.ships.map((s) => s.id);
  setOwnShips([a, b]);
  game.startMatch({ ships: [a, b], humans: [true, false], seed: 1 });
  p.tickUntil(() => game.world!.time >= 2, 200);
  const {
    tags,
    contexts: { game: now },
  } = said();
  assert.deepEqual(tags, {
    mode: 'duel',
    state: 'playing',
    screen: 'none',
    online: 'no',
    tweaked: 'no',
    match: game.usage!.id,
    where: 'test',
  });
  assert.equal(now.in_fight, `${a}, ${b}`);
  assert.ok(Math.abs(Number(now.fight_seconds) - 2) < 0.1, String(now.fight_seconds));
});

test('an error in a fight says how the page was drawing it', async () => {
  const { game } = await openGame();
  game.startMatch({ seed: 1 });
  Object.assign(globalThis, { requestAnimationFrame() {} }); // (each frame is run by hand)
  const { played } = game;
  for (const at of [1000, 1040]) game.frame(at);
  const { game: now } = said().contexts;
  assert.deepEqual([now.last_frame_ms, now.frames_played], [40, played + 2]);
});

test('an error after a ship was destroyed says which', async () => {
  const p = await openGame(),
    [a, b] = p.game.config.ships.map((s) => s.id);
  setOwnShips([a, b]);
  p.game.startMatch({ ships: [a, b], humans: [true, false], seed: 1 });
  p.destroy(1);
  assert.equal(said().contexts.game.in_fight, `${a}, ${b} (destroyed)`);
});

test("the fight between computers behind the menu is not taken for the player's", async () => {
  await openGame();
  const { game: now } = said().contexts;
  assert.ok('in_background' in now && !('in_fight' in now) && !('fight_seconds' in now), JSON.stringify(now));
});

test("a fight that is over is still the player's, as in the result or between two of a gauntlet", async () => {
  const p = await openGame();
  p.game.startMatch({ humans: [true, false], seed: 1 });
  p.destroy(1);
  assert.ok('in_fight' in said().contexts.game);
});

test("a battle behind the menu that can't be set up is not taken for the player's either", async () => {
  const { game } = await openGame();
  game.startMatch({ seed: 1 });
  Object.assign(game, {
    fightReady() {
      throw new Error('broken');
    },
  });
  assert.throws(() => game.startDemo(), /broken/);
  assert.ok('in_background' in said().contexts.game);
});

test('an error in a gauntlet says which fight it was, at what stop, and with which upgrades', async () => {
  const { game } = await openGame();
  game.setMode('gauntlet');
  game.startMatch({ seed: 1 });
  const run = game.gauntlet.run!;
  game.gauntlet.fightOver({ crew: [run.ship.crew, 0] } as never);
  game.gauntlet.choose(0);
  game.gauntlet.choose(0); // (the way)
  const { gauntlet_fight, gauntlet_stop, upgrades } = said().contexts.game;
  assert.deepEqual([gauntlet_fight, gauntlet_stop, upgrades], ['2', run.stop.kind, run.upgrades[0].id]);
});

test('an error on the menu says which screen was up', async () => {
  const { game } = await openGame();
  game.toggleSettings();
  assert.equal(said().tags.screen, 'settings');
});

test('an error is sent even if the game can no longer say what it was doing', () => {
  tellOfGame(() => {
    throw new Error('broken');
  }); // (each game that opens has its own)
  const { tags, contexts } = said();
  assert.deepEqual([tags.where, tags.game, contexts.game.unreadable], ['test', 'unreadable', 'Error: broken']);
});

test('the trail to an error has the start of the match, the pauses and its end', async () => {
  const { game } = await openGame();
  game.startMatch({ seed: 1 });
  game.togglePause();
  game.togglePause();
  game.endTracking('quit');
  assert.deepEqual(trail, ['match/duel/vs-ai', 'paused', 'resumed', 'match quit']);
});

test('a match that begins while another is played ends that one on the trail', async () => {
  const { game } = await openGame();
  game.startMatch({ seed: 1 });
  game.trackMatch();
  assert.deepEqual(trail, ['match/duel/vs-ai', 'match quit', 'match/duel/vs-ai']);
});

test('the trail says when the player changes how finely to draw', async () => {
  const { game } = await openGame();
  game.changeSetting('detail', 'low');
  assert.ok(trail.includes('draw quality changed'), trail.join());
});

test("a picture that can't be made is one error a visit, with its cause", (t) => {
  const { mock } = quiet(t);
  const cause = new Error('out of memory');
  for (let i = 0; i < 3; i++) reportSurvived('Could not make the test texture', cause, 'picture-failed');
  assert.deepEqual(
    errors.map((e) => [e.err.message, e.fingerprint]),
    [['Could not make the test texture: out of memory', ['picture-failed']]],
  );
  assert.equal(errors[0].err.stack!.split('\n')[1], cause.stack!.split('\n')[1], 'where');
  assert.equal(errors[0].tags.survived, 'yes');
  assert.equal(mock.callCount(), 3, 'times on the console');
});

test('a piece of music that is broken is one error a visit, with its cause', async (t) => {
  quiet(t);
  const { game } = await openGame(),
    { sound } = game,
    cause = new Error('not a sound file');
  t.mock.method(globalThis, 'fetch', async () => new Response(new ArrayBuffer(8)));
  sound.ctx = { state: 'running', decodeAudioData: () => Promise.reject(cause) } as unknown as AudioContext;
  for (const place of ['menu', 'map', 'menu'] as const) {
    sound.setMusic(place);
    await new Promise(setImmediate);
  }
  assert.deepEqual(
    errors.map((e) => [e.err.message, e.tags.survived]),
    [['The music: not a sound file', 'yes']],
  );
});

/** A renderer whose driver says this of the fragment shader called `name`, on its second line of code. Returns what three.js calls as one fails. */
function failingShader(says: string, { name = 'glow', lost = false, report = reportShaders } = {}): () => void {
  const renderer = report({ debug: {} } as THREE.WebGLRenderer);
  const gl = {
    isContextLost: () => lost,
    RENDERER: 1,
    COMPILE_STATUS: 2,
    getParameter: (what: number) => (what === 1 ? 'WebKit WebGL' : 'Test GPU 3000'),
    getExtension: () => ({ UNMASKED_RENDERER_WEBGL: 3 }),
    getShaderParameter: (shader: string) => shader === 'vertex',
    getShaderInfoLog: (shader: string) => (shader === 'vertex' ? 'words of the vertex shader' : says),
    getShaderSource: () =>
      `#define SHADER_TYPE ShaderMaterial\n  gl_FragColor = nonsense;\n#define SHADER_NAME ${name}`,
    getProgramInfoLog: () => '',
  };
  return () => renderer.debug.onShaderError!(gl as never, {} as never, 'vertex' as never, 'fragment' as never);
}

test('a shader that does not compile is one error a visit: which it is, what the driver says and of what code', (t) => {
  const { mock } = quiet(t),
    fails = failingShader('ERROR: 0:2: no such thing');
  fails();
  fails();
  assert.deepEqual(
    errors.map((e) => e.err.message),
    ['A shader does not compile. ShaderMaterial glow: ERROR: 0:2: no such thing\nLine 2: gl_FragColor = nonsense;'],
  );
  assert.equal(errors[0].tags.gpu, 'Test GPU 3000');
  assert.equal(mock.callCount(), 2, 'times on the console');
});

for (const [browser, stack] of [
  ['Chrome', 'RangeError: too big\n    at paint (a.js:1:2)'],
  ['Safari', 'a.js:1:2\npaint@a.js:3:4'],
] as const) {
  test(`what a picture failed of says its kind and where, as ${browser} has it`, (t) => {
    quiet(t);
    reportSurvived(
      `Could not make the ${browser} texture`,
      Object.assign(new RangeError('too big'), { stack }),
      'picture-failed',
    );
    const { message, stack: told } = errors[0].err;
    assert.equal(message, `Could not make the ${browser} texture: RangeError: too big`);
    assert.equal(told, `Error: ${message}\n${stack.replace('RangeError: too big\n', '')}`);
  });
}

test('at most three broken shaders are reported in a visit', async (t) => {
  quiet(t);
  const another: string = '../../src/telemetry/gpu-reports.ts?another-visit',
    { reportShaders: report } = (await import(another)) as { reportShaders: typeof reportShaders };
  for (const name of ['a', 'b', 'c', 'd']) failingShader('ERROR: 0:2: no', { name, report })();
  assert.equal(errors.length, 3);
});

test('shaders that fail as the graphics card is gone are no error', () => {
  failingShader('lost', { lost: true })();
  assert.deepEqual(errors, []);
});

/** A game that the graphics card has dropped, on a page that nobody looks at if `hidden`. */
async function dropped(t: TestContext, { hidden = false } = {}) {
  const { game, page } = await openGame();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  clearReports();
  const { canvas, gl } = game.renderer as unknown as {
    canvas: { send(type: string): void };
    gl: { getContext(): object };
  };
  const show = (seen: boolean) => {
    Object.assign(page.document, { hidden: !seen });
    page.document.send('visibilitychange');
  };
  show(!hidden);
  gl.getContext = () => ({ isContextLost: () => true });
  canvas.send('webglcontextlost');
  return { game, canvas, show };
}

test('a graphics card that drops the page is logged, and no error if the picture comes back', async (t) => {
  const { canvas } = await dropped(t);
  assert.deepEqual(
    logs.map((l) => [l.line, l.attributes.hidden]),
    [['The graphics card dropped the page', 'no']],
  );
  canvas.send('webglcontextrestored');
  t.mock.timers.tick(60_000);
  assert.deepEqual(errors, []);
  assert.deepEqual(trail, ['graphics card dropped the page', 'graphics card is back']);
});

test('a picture that does not come back is an error', async (t) => {
  await dropped(t);
  t.mock.timers.tick(10_000);
  assert.deepEqual(
    errors.map((e) => e.fingerprint),
    [['picture-lost']],
  );
});

test('a picture that is gone as the rules change, which makes another renderer, is still waited for, once', async (t) => {
  const { game } = await dropped(t);
  game.rulesChanged();
  t.mock.timers.tick(10_000);
  assert.deepEqual(
    errors.map((e) => e.fingerprint),
    [['picture-lost']],
  );
});

test('a hidden page has 10 seconds from when it is seen again to get its picture back', async (t) => {
  const { show } = await dropped(t, { hidden: true });
  t.mock.timers.tick(19_900);
  show(true);
  t.mock.timers.tick(9_900);
  assert.deepEqual(errors, []);
  t.mock.timers.tick(100);
  assert.equal(errors.length, 1);
});

/** The texture jobs of a page whose workers are of this kind. */
async function jobsWith(
  t: TestContext,
  name: string,
  Worker: unknown,
): Promise<typeof import('../../src/render/textures/texture-jobs.ts')> {
  t.mock.method(console, 'warn', () => {});
  Object.assign(globalThis, { Worker });
  t.after(() => Reflect.deleteProperty(globalThis, 'Worker'));
  const copy: string = `../../src/render/textures/texture-jobs.ts?${name}`;
  return import(copy);
}
const JOB: TextureJob = { kind: 'planet', spec: { look: 'gas', clouds: 0 }, seed: 1, face: 0, size: 4 } as never;

/** A worker that fails with this as soon as it is given a job. */
const failingWorker = (failure: object) =>
  class {
    onerror?: (e: object) => void;
    terminate(): void {}
    postMessage(): void {
      this.onerror!({ ...failure, preventDefault() {} });
    }
  };

test('workers that do not start are logged once, and the page makes the pictures itself', async (t) => {
  const { runJob } = await jobsWith(t, 'no-start', failingWorker({}));
  await runJob(JOB);
  await runJob(JOB);
  assert.deepEqual(
    logs.map((l) => [l.line, l.attributes.cause]),
    [['The texture workers do not run, so pictures take longer', 'the file did not load']],
  );
});

test('workers whose code fails are an error that says where', async (t) => {
  const thrown = { message: 'Uncaught TypeError: no', filename: 'https://live.example/worker.js', lineno: 3, colno: 7 },
    { runJob } = await jobsWith(t, 'code-fails', failingWorker(thrown));
  await runJob(JOB);
  assert.deepEqual([errors[0].err.message, logs], ['Uncaught TypeError: no', []]);
  assert.ok(errors[0].err.stack!.includes('worker.js:3:7'));
});

test('a browser that allows no workers is logged too', async (t) => {
  const { runJob } = await jobsWith(
    t,
    'not-allowed',
    class {
      constructor() {
        throw new Error('not allowed');
      }
    },
  );
  await runJob(JOB);
  assert.equal(logs[0]?.attributes.cause, 'Error: not allowed');
});

/** A worker that runs the game's own worker code, in this thread. */
async function workerRunHere(t: TestContext) {
  let answer: object = {};
  const inside = {
    postMessage: (m: object) => {
      answer = m;
    },
  } as { onmessage?(e: object): void; postMessage(m: object): void };
  Object.assign(globalThis, { self: inside });
  t.after(() => Reflect.deleteProperty(globalThis, 'self'));
  await import('../../src/render/textures/texture-worker.ts');
  return class {
    onmessage?: (e: object) => void;
    postMessage(data: object): void {
      inside.onmessage!({ data });
      this.onmessage!({ data: answer });
    }
  };
}

test("a picture that fails in a worker says of what kind it is, and where in the worker's code", async (t) => {
  const { runJob } = await jobsWith(t, 'job-fails', await workerRunHere(t));
  await assert.rejects(
    runJob({ kind: 'no such kind' } as never),
    (err: Error) => err.name === 'TypeError' && err.stack!.includes('texgen.ts'),
  );
});
