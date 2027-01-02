// The first time the config editor is opened, when its code is still to be fetched (Game.openEditor in src/app/main.ts).
// And its "Reset all tweaks", which the game times. The editor from then on: integration/online/tweaks.test.ts, e2e/editor/editor.spec.ts.
import { clearReports, errors, logs } from '../../unit/src/telemetry/fakes/reports.ts'; // (first: see there)
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame } from '../support/bare-game.ts';
import { browser, meet } from '../../unit/src/online/room.ts';
import { fakeEditor } from '../support/fakes/editor.ts';
import { notDownloaded } from '../../src/maths/util.ts';
import type { ConfigEditorOptions } from '../../src/editor/editor.ts';

beforeEach(clearReports);

/** What browsers say of a file that did not come. */
const OFFLINE = new TypeError('Failed to fetch dynamically imported module: https://example.com/assets/editor-abc.js');

const TWEAKED = { 'config/ships/talon_interceptor.json': { crew: 7 } };

/** A moment in which what has come, or failed to, is acted on. */
const answered = () => new Promise<void>((r) => setImmediate(r));

/** A game that has not opened the editor yet. Each time it asks for the code, `come` or `fail` answers the last time. */
async function unopened() {
  const p = await openGame(),
    { game } = p,
    asked: { come(): Promise<void>; fail(err: Error): Promise<void> }[] = [],
    made: ConfigEditorOptions[] = [];
  game.editor = undefined;
  const code = {
    ConfigEditor: function (options: ConfigEditorOptions) {
      made.push(options);
      return fakeEditor(options);
    },
  } as never;
  game.loadEditor = () =>
    new Promise((resolve, reject) =>
      asked.push({
        come: () => {
          resolve(code);
          return answered();
        },
        fail: (err) => {
          reject(err);
          return answered();
        },
      }),
    );
  return { p, game, asked, made };
}

/** The editor was asked for, and its code is on the way. */
async function opening() {
  const all = await unopened();
  all.game.openEditor();
  return all;
}

test('until the editor has come, the page says so, to screen readers too, with a way out', async () => {
  const { p } = await opening();
  p.assertSays('tweaks-loading', 'Loading the tweaks editor');
  p.assertSays('announcer', 'Loading the tweaks editor');
  assert.equal(p.buttons('tweaks-loading').length, 1);
});

test('the editor takes the place of the loading page once it has come', async () => {
  const { p, game, asked } = await opening();
  await asked[0].come();
  assert.ok(!p.shows('tweaks-loading'));
  assert.equal(game.editor!.edits.current, 'config/game.json');
});

test("the editor's code is fetched once", async () => {
  const { game, asked } = await opening();
  await asked[0].come();
  game.closeEditor();
  assert.equal(game.overlay, 'menu');
  game.openEditor();
  assert.equal(asked.length, 1);
});

for (const leave of ['Esc', 'Close']) {
  test(`the player need not wait for the editor: ${leave} goes back, and it does not open once it has come`, async () => {
    const { p, game, asked, made } = await unopened();
    const goBack = () => (leave === 'Esc' ? p.press('Escape') : game.closeEditor());
    game.openEditor();
    goBack();
    assert.equal(game.overlay, 'menu');
    game.openEditor();
    goBack();
    for (const a of asked) await a.come();
    assert.deepEqual([game.overlay, game.editor!.edits.current], ['menu', null]);
    assert.equal(made.length, 1, 'one editor, however often it was asked for');
  });
}

test('an editor that never comes is told on the menu, with a Reload button', async () => {
  const { p, game, asked } = await opening();
  await asked[0].fail(OFFLINE);
  assert.equal(game.overlay, 'menu');
  p.assertSays('toast', 'Could not load the tweaks editor. ', 'Reload');
});

test('an editor that never comes is not an error of ours', async () => {
  const { asked } = await opening();
  await asked[0].fail(OFFLINE);
  assert.deepEqual([errors.length, logs.map((l) => l.line)], [0, ['The config editor did not load']]);
});

const BUG = new TypeError("Cannot read properties of null (reading 'boom')");

test('an editor that comes with a bug is reported as an error, and the player is not told to mend it', async () => {
  const { p, game, asked } = await opening();
  await asked[0].fail(BUG);
  assert.equal(game.overlay, 'menu');
  p.assertSays('toast', 'Something went wrong in the tweaks editor');
  p.assertNeverSays('toast', 'connection', 'Reload');
  assert.deepEqual([errors.map((e) => e.err), logs.length], [[BUG], 0]);
});

test('an editor that fails as it is built is reported as an error', async () => {
  const { game } = await unopened();
  game.loadEditor = async () =>
    ({
      ConfigEditor: function () {
        throw BUG;
      },
    }) as never;
  game.openEditor();
  await answered();
  assert.deepEqual([game.overlay, errors.map((e) => e.err)], ['menu', [BUG]]);
});

test('an editor that fails to come after the player went on to a fight leaves the fight alone', async () => {
  const { p, game, asked } = await unopened();
  game.openEditor();
  p.press('Escape');
  game.startMatch({ ships: ['talon_interceptor', 'bastion_carrier'], humans: [true, true], seed: 1 });
  await asked[0].fail(OFFLINE);
  assert.deepEqual([game.state, game.overlay, p.shows('toast')], ['playing', null, false]);
});

test('an online host whose editor does not come keeps the room: no Reload button', async () => {
  const { p, game, asked } = await unopened();
  await meet(game, await browser());
  game.openEditor();
  assert.equal(game.overlay, 'tweaks');
  await asked[0].fail(OFFLINE);
  assert.ok(game.online);
  p.assertSays('toast', 'after this room, reload the page');
  p.assertNeverSays('toast', 'Reload');
});

test("an editor that comes once the player is in another host's game lists the player's own ships", async () => {
  const { p, game, asked, made } = await unopened();
  game.openEditor();
  p.press('Escape');
  await meet(await browser({ 'config/ships/talon_interceptor.json': { crew: 7 } }), game);
  await asked[0].come();
  assert.notEqual(game.ruleset, game.ownRuleset);
  assert.equal(made[0].ships, game.ownRuleset.rules.ships);
});

/** The editor is open, over a saved tweak, and "Reset all tweaks" is being held. */
async function resetting() {
  const p = await openGame(),
    { game } = p;
  game.editor!.edits.store.save(TWEAKED);
  game.openEditor();
  assert.ok(game.holdButton('resetTweaks'));
  return { p, game };
}

test('"Reset all tweaks", held long enough, drops them all', async () => {
  const { p, game } = await resetting();
  p.tick(70);
  assert.deepEqual(game.editor!.edits.store.load(), {});
});

test('"Reset all tweaks" let go too soon drops none', async () => {
  const { p, game } = await resetting();
  p.tick(20);
  game.releaseButton('resetTweaks');
  p.tick(70);
  assert.deepEqual(game.editor!.edits.store.load(), TWEAKED);
});

test('"Reset all tweaks" drops none if the editor closes while it is held', async () => {
  const { p, game } = await resetting();
  p.tick(20);
  p.press('Escape');
  p.tick(70);
  assert.deepEqual([game.overlay, game.editor!.edits.store.load()], ['menu', TWEAKED]);
});

test('a file that did not come is told apart from a bug in it, in each browser', () => {
  for (const words of [
    OFFLINE.message,
    'error loading dynamically imported module: https://example.com/a.js',
    'Importing a module script failed.',
    "'text/html' is not a valid JavaScript MIME type.",
  ])
    assert.ok(notDownloaded(new TypeError(words)), words);
  for (const err of [new TypeError('x is not a function'), new Error('Failed to fetch'), undefined])
    assert.ok(!notDownloaded(err));
});
