// Tweaks as a browser keeps them (TweakStore), and as a file that is exported and imported (src/config/tweaks.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { TestContext } from 'node:test';
import { TweakStore, exportTweaks, parseTweaks } from '../../../src/config/tweaks.ts';
import { CONFIG_VERSION, FIRST_VERSION } from '../../../src/config/migrations.ts';
import { memoryStorage } from '../../support/helpers.ts';
import { assertFails, TEST_MIGRATIONS } from './tweaks.set-up.ts';

/** A browser in which a tweak of the arena has been saved. */
function savedTweaks() {
  const mem = new Map<string, string>(),
    storage = memoryStorage(mem),
    store = new TweakStore(storage);
  store.save({ 'config/game.json': { arena: { width: 5 } } });
  return { mem, storage, store };
}

test('a browser where nothing was saved has no tweaks', () => {
  assert.deepEqual(new TweakStore(memoryStorage(new Map())).load(), {});
});

test('saved tweaks are loaded again', () => {
  assert.deepEqual(savedTweaks().store.load(), { 'config/game.json': { arena: { width: 5 } } });
});

test('exported tweaks can be imported as they were', () => {
  const { store } = savedTweaks();
  assert.deepEqual(parseTweaks(JSON.stringify(exportTweaks(store.load()))), { files: store.load(), warnings: [] });
});

test('saved tweaks say which version of the config format they are of', () => {
  assert.equal(JSON.parse(savedTweaks().mem.get('starMelee.tweaks')!).configVersion, CONFIG_VERSION);
});

test('saving no tweaks removes what was saved', () => {
  const { mem, store } = savedTweaks();
  store.save({});
  assert.equal(mem.size, 0);
});

test('saved tweaks that are broken are ignored', () => {
  const { storage, store } = savedTweaks();
  storage.setItem('starMelee.tweaks', '{broken');
  assert.deepEqual(store.load(), {});
});

for (const [what, text, says] of [
  ['that is not JSON', 'nope', 'not valid JSON'],
  ['of something else', '{"a":1}', 'not a Star Melee tweaks export'],
  [
    'from when the game had another name',
    '{"format":"kirby-melee-tweaks","files":{}}',
    'much older version of the game',
  ],
  ['with a file outside the config', JSON.stringify(exportTweaks({ '../evil.json': {} })), 'Unexpected file'],
  [
    'too old to update',
    JSON.stringify(exportTweaks({ 'config/game.json': {} }, FIRST_VERSION - 1)),
    'much older version of the game',
  ],
  ['of a newer export format', JSON.stringify({ ...exportTweaks({}), version: 99 }), 'newer version'],
  [
    'of a newer export format, laid out another way',
    '{"format":"star-melee-tweaks","version":99,"tweaks":[]}',
    'newer version',
  ],
  [
    'of a newer config format',
    JSON.stringify(exportTweaks({ 'config/game.json': {} }, CONFIG_VERSION + 1)),
    'newer version',
  ],
] as const) {
  test(`a file ${what} is not imported as tweaks`, () => assertFails(() => parseTweaks(text), says));
}

/** Old saved tweaks that TEST_MIGRATIONS has an update for. */
const OLD_TWEAKS = JSON.stringify({
  format: 'star-melee-tweaks',
  version: 1,
  configVersion: FIRST_VERSION,
  files: { 'config/ships/old.json': { crew: 5 } },
});

test('TweakStore migrates old saved tweaks once and saves them back', () => {
  const mem = new Map([['starMelee.tweaks', OLD_TWEAKS]]);
  const storage = memoryStorage(mem);
  const store = new TweakStore(storage, undefined, TEST_MIGRATIONS);
  assert.deepEqual(store.load(), { 'config/ships/new.json': { crew: 5 } });
  assert.equal(JSON.parse(mem.get('starMelee.tweaks')!).configVersion, FIRST_VERSION + 2);
  assert.deepEqual(parseTweaks(mem.get('starMelee.tweaks')!, TEST_MIGRATIONS).files, {
    'config/ships/new.json': { crew: 5 },
  });
});

test('saved tweaks that are too old to update are cleared, and the player is told once', () => {
  const old = exportTweaks({ 'config/game.json': { arena: { width: 5 } } }, FIRST_VERSION - 1),
    mem = new Map([['starMelee.tweaks', JSON.stringify(old)]]),
    store = new TweakStore(memoryStorage(mem));
  assert.deepEqual([store.load(), store.warnings.length, mem.size], [{}, 1, 0]);
  assert.deepEqual([store.load(), store.warnings], [{}, []]);
});

/** A browser with `mem` saved, and no room to save anything more. */
const fullStorage = (mem: Map<string, string>) => ({
  ...memoryStorage(mem),
  setItem: () => {
    throw new Error('The quota has been exceeded.');
  },
});

test('old tweaks are updated even when the browser has no room to save them back', () => {
  const mem = new Map([['starMelee.tweaks', OLD_TWEAKS]]);
  const store = new TweakStore(fullStorage(mem), undefined, TEST_MIGRATIONS);
  assert.deepEqual(store.load(), { 'config/ships/new.json': { crew: 5 } });
  assert.equal(mem.get('starMelee.tweaks'), OLD_TWEAKS, 'still there for next time');
  assertFails(() => store.save({ 'config/game.json': {} }), 'would not save your tweaks: The quota');
});

/** The browser refuses the page its saved data, until the test is over. */
function blockSavedData(t: TestContext): void {
  const before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    get: () => {
      throw new Error('Access is denied for this document.');
    },
  });
  t.after(() => {
    if (before) Object.defineProperty(globalThis, 'localStorage', before);
    else delete (globalThis as { localStorage?: unknown }).localStorage;
  });
}

test('a browser that blocks saved data has no tweaks, and says so when asked to save some', (t) => {
  blockSavedData(t);
  const store = new TweakStore();
  assert.deepEqual(store.load(), {});
  assert.throws(() => store.save({ 'config/game.json': {} }), /Allow it for this site/);
  store.save({});
  store.clear();
});

const ARENA = { 'config/game.json': { arena: { width: 5 } } };
for (const [what, saved] of [
  ['of a newer config format', exportTweaks(ARENA, CONFIG_VERSION + 1)],
  ['of a newer export format', { ...exportTweaks(ARENA), version: 2 }],
  ['of a newer export format, laid out another way', { format: 'star-melee-tweaks', version: 2, tweaks: [] }],
] as const) {
  test(`looking at saved tweaks ${what} leaves them as they are`, () => {
    const newer = JSON.stringify(saved);
    const mem = new Map([['starMelee.tweaks', newer]]);
    const store = new TweakStore(memoryStorage(mem));
    assert.deepEqual(store.load(), {});
    assert.equal(store.newer, true);
    assert.ok(store.warnings[0].includes('newer version'), store.warnings[0]);
    assert.equal(mem.get('starMelee.tweaks'), newer);
  });
}

test('a store that held tweaks from a newer build can be saved to once they are gone', () => {
  const newer = exportTweaks({ 'config/game.json': {} }, CONFIG_VERSION + 1);
  const mem = new Map([['starMelee.tweaks', JSON.stringify(newer)]]);
  const store = new TweakStore(memoryStorage(mem));
  store.load();
  assert.equal(store.newer, true);
  mem.clear(); // reset in another tab
  store.load();
  assert.equal(store.newer, false);
});
