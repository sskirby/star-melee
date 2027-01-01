// Closing the config editor (Game.closeEditor in src/app/main.ts): at once if all is saved, and else by holding Close or Esc, which drops the rest.
// The browser's own question on leaving the page: e2e/editor/editor.spec.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame } from '../support/bare-game.ts';

/** The editor is open, with nothing changed yet. */
async function editing() {
  const p = await openGame();
  p.game.openEditor();
  return { p, game: p.game, edits: p.game.editor!.edits };
}

/** The same with a change that is not saved. */
async function unsaved() {
  const m = await editing();
  m.edits.edit('{}');
  return m;
}

test('with nothing unsaved, Esc closes the editor at once', async () => {
  const { p, game } = await editing();
  p.press('Escape');
  assert.equal(game.overlay, 'menu');
});

test('with unsaved changes, a tap on Esc does not close the editor', async () => {
  const { p, game } = await unsaved();
  p.press('Escape');
  p.tick(70);
  assert.deepEqual([game.overlay, game.editsUnsaved], ['tweaks', true]);
});

test('with unsaved changes, holding Esc closes the editor', async () => {
  const { p, game } = await unsaved();
  p.holdFor('Escape', 70);
  assert.equal(game.overlay, 'menu');
});

test('with unsaved changes, holding Close closes the editor', async () => {
  const { p, game } = await unsaved();
  assert.ok(game.holdButton('closeEditor'));
  p.tick(70);
  assert.equal(game.overlay, 'menu');
});

test('Close let go too soon keeps the editor open, with the changes', async () => {
  const { p, game } = await unsaved();
  game.holdButton('closeEditor');
  p.tick(20);
  game.releaseButton('closeEditor');
  p.tick(70);
  assert.deepEqual([game.overlay, game.editsUnsaved], ['tweaks', true]);
});

test('changes that were not saved are gone once the editor is closed', async () => {
  const { game, edits } = await unsaved();
  game.closeEditor();
  game.openEditor();
  assert.deepEqual([edits.drafts.size, edits.text === '{}'], [0, false]);
});

test('a fight that begins all the same closes the editor, without the changes', async () => {
  const { game, edits } = await unsaved();
  game.startMatch({ ships: ['talon_interceptor', 'bastion_carrier'], humans: [true, true], seed: 1 });
  assert.deepEqual([game.overlay, edits.drafts.size], [null, 0]);
});
