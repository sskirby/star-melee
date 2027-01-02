// A frame of the game that throws (Game.frame and goesOn in src/app/main.ts): one does no harm, too many stop the game.
// What the page shows when the game has stopped is in e2e/pages/startup.spec.ts.
import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { openGame, type BareGame } from '../support/bare-game.ts';
import type { Channel } from '../../src/online/net.ts';
import { PLAYER_1, PLAYER_2, type PlayerNumber } from '../../src/config/players.ts';

/** What was reported to the browser as an uncaught error. */
let reports: string[] = [];
/** Whether the last frame asked for another, as the loop does while it runs. */
let goesOn = true;
beforeEach(() => {
  reports = [];
  goesOn = true;
});
Object.assign(globalThis, {
  reportError: (err: Error) => {
    reports.push(err.message);
  },
  requestAnimationFrame: () => {
    goesOn = true;
  }, // (each frame is run by hand)
});

/** The game's own loop runs this many frames, `ms` apart, or stops before. */
function loop({ game }: BareGame, frames: number, ms = 1000 / 60): void {
  game.manual = false;
  for (let i = 0; i < frames && goesOn; i++) {
    goesOn = false;
    game.frame(game.last + ms);
  }
}
const fails =
  (what = 'frame test error') =>
  () => {
    throw new Error(what);
  };

/** A game whose loop has not stopped yet; `stopped` holds what stopped it. */
async function running() {
  const p = await openGame(),
    stopped: unknown[] = [];
  p.game.onStopped = (err) => {
    stopped.push((err as Error).message);
  };
  return { p, k: p.game, stopped };
}
/** Someone to play online with who never answers. Returns the kinds of message they are sent. */
function connect({ game }: BareGame, me: PlayerNumber): string[] {
  const sent: string[] = [];
  game.goingOnline.connect(
    {
      send: (m: { type: string }) => {
        sent.push(m.type);
      },
      close() {},
    } as unknown as Channel as never,
    me,
    'TEST',
  );
  return sent;
}

/** The next `count` steps of this fight fail, and those after them go as ever. */
function failTheNextSteps(world: NonNullable<BareGame['game']['world']>, count: number): void {
  const { step } = world;
  let left = count;
  world.step = function (inputs) {
    if (left-- > 0) fails()();
    step.call(this, inputs);
  };
}

test('a few failed frames do not stop a local match, and each error is reported once', async () => {
  const { p, k, stopped } = await running();
  k.startMatch({ ships: ['talon_interceptor', 'bastion_carrier'], humans: [true, true], seed: 1 });
  k.startsIn = 0; // (past the countdown)
  const world = k.world!;
  failTheNextSteps(world, 3);
  loop(p, 60);
  assert.ok(world.time > 0.5);
  assert.deepEqual([reports, stopped, k.state], [['frame test error'], [], 'playing']);
  // The keys still work.
  p.down('Escape');
  loop(p, 1);
  assert.ok(p.shows('pause'));
});

test('the music ends with a game that has stopped', async () => {
  const { p, k } = await running();
  const places: unknown[] = [];
  k.sound.setMusic = (place) => void places.push(place);
  k.tick = fails();
  loop(p, 1000);
  assert.equal(goesOn, false);
  assert.equal(places.at(-1), null);
});

test('an error in every frame stops the game, and is reported though five other kinds were before', async () => {
  const { p, k, stopped } = await running();
  let n = 0;
  k.tick = () => fails(`frame test error ${Math.min(++n, 7)}`)();
  loop(p, 1000);
  assert.equal(goesOn, false);
  assert.deepEqual(stopped, ['frame test error 7']);
  assert.deepEqual(
    reports.map((m) => m.at(-1)),
    ['1', '2', '3', '4', '5', '7'],
  );
});

test('a frame that fails now and then does not stop the game, and neither does a key whose action fails', async () => {
  const { p, k, stopped } = await running(),
    { tick } = k;
  let n = 0;
  k.tick = () => {
    if (n++ % 15 === 0) fails()();
  };
  loop(p, 15 * 12, 100); // a second and more of good ones between two that fail
  assert.deepEqual(stopped, []);
  // The key is dropped with the frame, or every frame would try it again.
  k.tick = tick;
  k.setMode = fails();
  p.down('KeyT');
  loop(p, 1);
  assert.equal(k.failedFrames, 1);
  loop(p, 30);
  assert.deepEqual([k.failedFrames, k.steady > 0.3, stopped], [1, true, []]);
  assert.ok(p.shows('menu'));
});

test('a frame that fails at the end of a match does not count it twice', async () => {
  const { p, k } = await running();
  k.startMatch({ humans: [false, false], seed: 1 });
  const { result } = k.sound;
  k.sound.result = () => {
    k.sound.result = result;
    fails()();
  };
  Object.assign(k.world!, { over: true, winner: 0 });
  loop(p, 9);
  assert.deepEqual(reports, ['frame test error']);
  assert.deepEqual(k.tally.wins, [1, 0]);
  assert.ok(p.shows('over'));
});

test('a game that stops in an online room tells the other side goodbye', async () => {
  const { p, k, stopped } = await running(),
    sent = connect(p, PLAYER_1);
  assert.ok(!sent.includes('bye'));
  k.tick = fails();
  loop(p, 1000);
  assert.deepEqual(stopped, ['frame test error']);
  assert.ok(sent.includes('bye'));
});

/** The host's word that a duel begins, as it comes to a guest. */
function beginDuel({ online }: BareGame['game']): void {
  online!.beginMatch({
    seed: 1,
    mode: 'duel',
    ships: ['talon_interceptor', 'bastion_carrier'],
    arena: { hazards: 'normal', rule: null },
    delayTicks: 3,
    hashEvery: 60,
    countdown: 0,
  } as Parameters<NonNullable<typeof online>['beginMatch']>[0]);
}

test('one failed frame ends an online match, with a message', async (t) => {
  t.mock.method(console, 'error', () => {}); // (the error is told there too)
  const { p, k, stopped } = await running(),
    sent = connect(p, PLAYER_2);
  beginDuel(k);
  assert.equal(k.state, 'playing');
  assert.ok(sent.includes('hello'));
  k.holdOn = () => {
    delete (k as Partial<typeof k>).holdOn;
    fails()();
  }; // part of a frame that no other check covers
  loop(p, 1);
  assert.equal(p.text('toast'), 'Something went wrong in the online game, so it ended.');
  assert.ok(p.shows('menu'));
  assert.deepEqual([k.online, stopped], [null, []]);
});

/** The game has stopped for good while the config editor was open. `answer` plays a frame of what still goes on, `ms` after the last. */
async function stoppedBehindEditor() {
  const { p, k, stopped } = await running(),
    frames = globalThis.requestAnimationFrame;
  let next: FrameRequestCallback = () => {},
    now = performance.now();
  k.openEditor();
  k.editor!.edits.edit('{}');
  k.manual = false;
  k.tick = fails();
  globalThis.requestAnimationFrame = (f) => {
    next = f;
    return 0;
  };
  after(() => {
    globalThis.requestAnimationFrame = frames;
  });
  for (let i = 0; i < 100 && !k.stoppedBehindEditor; i++) k.frame(k.last + 16);
  const answer = (times = 1, ms = 100) => {
    for (let i = 0; i < times; i++) next((now += ms));
  };
  return { p, k, stopped, answer };
}

test('a game that stops behind the config editor says so only once that closes', async () => {
  const { k, stopped, answer } = await stoppedBehindEditor();
  answer(20);
  assert.deepEqual(stopped, []);
  k.closeEditor();
  assert.deepEqual(stopped, ['frame test error']);
});

test('once the editor of a stopped game is closed, no unsaved change is left to ask about', async () => {
  const { k } = await stoppedBehindEditor();
  k.closeEditor();
  assert.equal(k.editor!.edits.unsaved, false);
});

test('a game that stopped behind the config editor still says so if it goes to the menu meanwhile', async () => {
  const { k, stopped } = await stoppedBehindEditor();
  k.editor!.edits.discard(); // (so that no unsaved change keeps the editor open)
  k.showMenu(); // (as when an online session ends)
  assert.equal(k.overlay, 'tweaks');
  k.closeEditor();
  assert.deepEqual(stopped, ['frame test error']);
});

test('the editor of a stopped game still closes by holding Close', async () => {
  const { k, stopped, answer } = await stoppedBehindEditor();
  k.holdButton('closeEditor');
  answer(5);
  assert.deepEqual(stopped, []);
  answer(10);
  assert.deepEqual(stopped, ['frame test error']);
});

test('the editor of a stopped game closes even if the UI can no longer be drawn', async () => {
  const { k, stopped, answer } = await stoppedBehindEditor();
  k.ui.render = fails('drawing test error');
  k.holdButton('closeEditor');
  answer(15);
  assert.deepEqual(stopped, ['frame test error']);
  assert.deepEqual(reports, ['frame test error', 'drawing test error']);
});

/** The config editor is not loaded yet, as on a first visit to it. Returns what has it arrive. */
function editorStillLoading(k: BareGame['game']): () => void {
  const editor = k.editor!;
  let arrive!: () => void;
  k.editor = undefined;
  k.loadEditor = () =>
    new Promise((resolve) => {
      arrive = () =>
        resolve({
          ConfigEditor: function () {
            return editor;
          },
        } as never);
    });
  return () => arrive();
}

test('a game that stops while the config editor is on its way says so at once, and the editor stays away', async () => {
  const { p, k, stopped } = await running(),
    editor = k.editor!,
    arrive = editorStillLoading(k);
  k.openEditor();
  k.tick = k.ui.render = fails(); // (drawing the UI, too)
  loop(p, 1000);
  assert.deepEqual([goesOn, stopped], [false, ['frame test error']]);
  arrive();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual([k.editor, k.overlay, editor.edits.current], [editor, 'menu', null]);
});

test('a frame that began before the game last looked at the clock does no harm to the camera', async () => {
  // (As the first one often does: the browser gives the time the frame began, and the game's clock starts while it runs.)
  const { p, k } = await running();
  k.setRendering(true);
  loop(p, 1, -5);
  loop(p, 10);
  const { x, y, h } = k.renderer.view;
  assert.ok([x, y, h].every(Number.isFinite), `the camera is at ${x}, ${y}, ${h} high`);
  assert.deepEqual(reports, []);
});
