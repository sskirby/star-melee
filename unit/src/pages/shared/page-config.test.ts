// The config that the hull gallery and the sound board show (src/pages/shared/page-config.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../../../support/chance.ts';
import { pageConfig } from '../../../../src/pages/shared/page-config.ts';
import { exportTweaks, TweakStore } from '../../../../src/config/tweaks.ts';
import type { TweakFiles } from '../../../../src/config/types.ts';

const TALON = 'config/ships/talon_interceptor.json';

/** A browser's storage with these tweaks saved. */
function saved(files: TweakFiles, configVersion?: number) {
  const items = new Map<string, string>();
  const storage = {
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => {
      items.set(k, v);
    },
    removeItem: (k: string) => {
      items.delete(k);
    },
  };
  storage.setItem(new TweakStore(storage).key, JSON.stringify(exportTweaks(files, configVersion)));
  return { storage, items };
}

const talon = (search: string, files: TweakFiles) =>
  pageConfig(search, saved(files).storage).config.ships.find((s) => s.id === 'talon_interceptor')!;

test('a saved tweak shows on the pages beside the game', () => {
  assert.equal(talon('', { [TALON]: { model: { type: 'saucer' } } }).model.type, 'saucer');
});

test('the pages say that saved tweaks are on', () => {
  assert.equal(pageConfig('', saved({ [TALON]: { crew: 31 } }).storage).tweaked, true);
});

test('tweaks saved by a newer version of the game are not left out without a word', () => {
  assert.ok(pageConfig('', saved({ [TALON]: { crew: 31 } }, 99999).storage).problem);
});

test('?notweaks leaves the saved tweaks out of them', () => {
  assert.notEqual(talon('?notweaks', { [TALON]: { model: { type: 'saucer' } } }).model.type, 'saucer');
});

test('tweaks that will not load are left out, and the page says so', () => {
  const page = pageConfig('', saved({ [TALON]: { crew: 'lots' } }).storage);
  assert.equal(page.tweaked, false);
  assert.ok(page.problem?.startsWith('Your saved tweaks are left out:'), page.problem);
});

test('old tweaks are left as saved, for the game to update and tell the player about', () => {
  const { storage, items } = saved({ 'config/game.json': { arena: { width: 4700 } } }, 1);
  const before = [...items.values()];
  pageConfig('', storage);
  assert.deepEqual([...items.values()], before);
});

test("a browser that blocks saved data gets the game's own files", () => {
  assert.equal(pageConfig('', null).tweaked, false);
});
