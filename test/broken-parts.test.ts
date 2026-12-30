// Each part of the game that can break while the rest goes on, broken on purpose: what of it reaches Sentry, and with what
// to mend it by. A new part that can fail this way gets a test here. What the page says before the game runs: test/page-start.test.ts.
import { clearReports, device, errors, logs, options, trail } from './fakes/reports.ts'; // (first: see there)
import { beforeEach, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { openGame } from './bare-game.ts';
import { PROTOCOL_VERSION } from '../src/protocol.ts';
import { GpuWatch, reportShaders } from '../src/gpu-reports.ts';
import { reportSurvived, setOwnShips, tellOfGame } from '../src/telemetry.ts';
import type { TextureJob } from '../src/texgen.ts';
import type * as THREE from 'three';

beforeEach(clearReports);
const quiet = (t: TestContext) => t.mock.method(console, 'error', () => {});

/** What an error thrown now says of the game. */
const said = () => options.beforeSend({ tags: { where: 'test' } });

test('every report says the balance version, the protocol version and the visit', () => {
  const { balance, protocol, visit } = device.tags;
  assert.deepEqual([balance, protocol, visit.length], ['unknown', String(PROTOCOL_VERSION), 16]);
  assert.equal(device.attributes.visit, visit);
});

test('an error in a fight says what was played, by whom, and how far in', async () => {
  const { game } = await openGame(), [a, b] = game.config.ships.map((s) => s.id);
  setOwnShips([a, b]);
  game.startMatch({ ships: [a, b], humans: [true, false], seed: 1 });
  while (game.world!.time < 2) game.tick(1 / 60);
  const { tags, contexts: { game: now } } = said();
  assert.deepEqual(tags, { mode: 'duel', state: 'playing', screen: 'none', online: 'no', tweaked: 'no', where: 'test' });
  assert.equal(now.in_fight, `${a}, ${b}`);
  assert.ok(Math.abs(Number(now.fight_seconds) - 2) < 0.1, String(now.fight_seconds));
});

test('an error on the menu says which screen was up', async () => {
  const { game } = await openGame();
  game.toggleSettings();
  assert.equal(said().tags.screen, 'settings');
});

test('an error is sent even if the game can no longer say what it was doing', () => {
  tellOfGame(() => { throw new Error('broken'); }); // (each game that opens has its own)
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

test('a picture that can\'t be made is one error a visit, with its cause', (t) => {
  quiet(t);
  const cause = new Error('out of memory');
  for (let i = 0; i < 3; i++) reportSurvived('Could not make the test texture', cause, 'picture-failed');
  assert.deepEqual(errors.map((e) => [e.err.message, e.err.cause, e.fingerprint]), [['Could not make the test texture', cause, ['picture-failed']]]);
});

/** A renderer whose driver says this of a shader. Returns what three.js calls as one fails. */
function failingShader(says: string, lost = false): () => void {
  const renderer = reportShaders({ debug: {} } as THREE.WebGLRenderer);
  const gl = { isContextLost: () => lost, getShaderInfoLog: () => says, getProgramInfoLog: () => '', getParameter: () => 'Test GPU', RENDERER: 1 };
  return () => renderer.debug.onShaderError!(gl as never, {} as never, {} as never, {} as never);
}

test('a shader that does not compile is one error a visit, with the driver\'s words and the graphics card', (t) => {
  quiet(t);
  const fails = failingShader('ERROR: 0:12: no such thing');
  fails(); fails();
  assert.equal(errors.length, 1);
  assert.ok(errors[0].err.message.includes('ERROR: 0:12: no such thing'));
  assert.equal(errors[0].tags.gpu, 'Test GPU');
});

test('shaders that fail as the graphics card is gone are no error', () => {
  failingShader('lost', true)();
  assert.deepEqual(errors, []);
});

/** A page that the graphics card has dropped. */
function dropped(t: TestContext, { hidden = false } = {}) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const canvas = new EventTarget(), page = { hidden }, before = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', { configurable: true, value: page });
  t.after(() => { if (before) Object.defineProperty(globalThis, 'document', before); else Reflect.deleteProperty(globalThis, 'document'); });
  const watch = new GpuWatch(canvas as HTMLCanvasElement);
  canvas.dispatchEvent(new Event('webglcontextlost'));
  return { canvas, page, watch };
}

test('a graphics card that drops the page is logged, and no error if the picture comes back', (t) => {
  const { canvas } = dropped(t);
  assert.deepEqual(logs.map((l) => l.line), ['The graphics card dropped the page']);
  canvas.dispatchEvent(new Event('webglcontextrestored'));
  t.mock.timers.tick(60_000);
  assert.deepEqual(errors, []);
});

test('a picture that does not come back is an error', (t) => {
  dropped(t);
  t.mock.timers.tick(10_000);
  assert.deepEqual(errors.map((e) => e.fingerprint), [['picture-lost']]);
});

test('a hidden page has until it is seen again to get its picture back', (t) => {
  const { page } = dropped(t, { hidden: true });
  t.mock.timers.tick(10_000);
  assert.deepEqual(errors, []);
  page.hidden = false;
  t.mock.timers.tick(10_000);
  assert.equal(errors.length, 1);
});

test('a renderer that is no longer used waits for no picture', (t) => {
  dropped(t).watch.stop();
  t.mock.timers.tick(10_000);
  assert.deepEqual(errors, []);
});

/** The texture jobs of a page whose workers are of this kind. */
async function jobsWith(t: TestContext, name: string, Worker: unknown): Promise<typeof import('../src/texture-jobs.ts')> {
  t.mock.method(console, 'warn', () => {});
  Object.assign(globalThis, { Worker });
  t.after(() => Reflect.deleteProperty(globalThis, 'Worker'));
  const copy: string = `../src/texture-jobs.ts?${name}`;
  return import(copy);
}
const JOB: TextureJob = { kind: 'planet', spec: { look: 'gas', clouds: 0 }, seed: 1, face: 0, size: 4 } as never;

test('workers that do not start are logged once, and the page makes the pictures itself', async (t) => {
  const { runJob } = await jobsWith(t, 'no-start', class {
    onerror?: (e: object) => void;
    terminate(): void {}
    postMessage(): void { this.onerror!({ message: 'no such file', preventDefault() {} }); }
  });
  await runJob(JOB);
  await runJob(JOB);
  assert.deepEqual(logs.map((l) => [l.line, l.attributes.cause]), [['The texture workers do not run, so pictures take longer', 'no such file']]);
});

test('a browser that allows no workers is logged too', async (t) => {
  const { runJob } = await jobsWith(t, 'not-allowed', class { constructor() { throw new Error('not allowed'); } });
  await runJob(JOB);
  assert.equal(logs[0]?.attributes.cause, 'Error: not allowed');
});

test('a picture that fails in a worker says where in the worker\'s code', async (t) => {
  const { runJob } = await jobsWith(t, 'job-fails', class {
    onmessage?: (e: object) => void;
    postMessage({ id }: { id: number }): void { this.onmessage!({ data: { id, error: 'bad seed', stack: 'Error: bad seed\n    at paint (texgen.ts:1:1)' } }); }
  });
  await assert.rejects(runJob(JOB), (err: Error) => err.message === 'bad seed' && err.stack!.includes('at paint'));
});
