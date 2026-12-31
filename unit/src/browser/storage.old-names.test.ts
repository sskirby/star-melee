// What players saved while the game was called Kirby Melee is still theirs (takeOldNames, src/browser/storage.ts).
import '../../support/chance.ts';
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { forget, keep, takeOldNames, whenNotKept } from '../../../src/browser/storage.ts';
import { exportTweaks, parseTweaks } from '../../../src/config/tweaks.ts';

/** A browser's storage that holds this, with room for so many characters. */
function storage(holds: Record<string, string>, room = Infinity): Storage {
  const methods = {
    getItem(this: Record<string, string>, key: string) { return this[key] ?? null; },
    setItem(this: Record<string, string>, key: string, value: string) {
      const others = Object.entries(this).filter(([k]) => k !== key).reduce((sum, [k, v]) => sum + k.length + v.length, 0);
      if (others + key.length + value.length > room) throw new DOMException('Over the quota.', 'QuotaExceededError');
      this[key] = value;
    },
    removeItem(this: Record<string, string>, key: string) { delete this[key]; },
  };
  return Object.assign(Object.create(methods), holds);
}

const OLD = { 'kirbyMelee.campaign': '{"day":3}', 'kirby-melee.tweaks': '{"files":{}}' };
const NEW = { 'starMelee.campaign': '{"day":3}', 'starMelee.tweaks': '{"files":{}}' };

/** What is in it, but for the note of what was taken over. */
const held = (s: Storage): Record<string, string> => { const { 'starMelee.takenOver': _, ...rest } = s; return rest; };

/** A browser that this release has been opened in, with what the one before had saved. */
function visited(): Storage {
  const kept = storage(OLD);
  takeOldNames(kept, 'localStorage');
  return kept;
}

/** This is the browser's own storage until the test ends. */
function inBrowser(t: TestContext, kept: Storage): Storage {
  const before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')!;
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: kept });
  t.after(() => Object.defineProperty(globalThis, 'localStorage', before));
  return kept;
}

test('what was saved under the old name is there under the new one, and the old copies stay', () => {
  assert.deepEqual(held(visited()), { ...OLD, ...NEW });
});

test('what was cleared since does not come back from the old copies', () => {
  const kept = visited();
  kept.removeItem('starMelee.tweaks');
  takeOldNames(kept, 'localStorage');
  assert.equal(kept.getItem('starMelee.tweaks'), null);
});

test('what a tab still on the release before saved since is taken over too', () => {
  const kept = visited();
  kept.setItem('kirbyMelee.campaign', '{"day":4}');
  takeOldNames(kept, 'localStorage');
  assert.equal(kept.getItem('starMelee.campaign'), '{"day":4}');
});

test('what this release changed since is not replaced by what such a tab saved', () => {
  const kept = visited();
  kept.setItem('kirbyMelee.campaign', '{"day":4}');
  kept.setItem('starMelee.campaign', '{"day":9}');
  takeOldNames(kept, 'localStorage');
  assert.equal(kept.getItem('starMelee.campaign'), '{"day":9}');
});

test('a list that is emptied is gone under the old name too', (t) => {
  const kept = inBrowser(t, visited());
  forget('starMelee.campaign');
  assert.equal(kept.getItem('kirbyMelee.campaign'), null);
});

test('the old copies make room for a save that needs it', (t) => {
  const kept = visited(), full = Object.entries(kept).flat().join('').length;
  const tight = inBrowser(t, storage({ ...kept }, full));
  assert.equal(keep('starMelee.name', 'Ann'), true);
  assert.deepEqual(held(tight), { ...NEW, 'starMelee.name': 'Ann' });
});

test('an old copy that has not been taken over is never given up for room', (t) => {
  const kept = visited();
  kept.setItem('kirbyMelee.campaign', '{"day":4}');
  const tight = inBrowser(t, storage({ ...kept }, Object.entries(kept).flat().join('').length));
  keep('starMelee.name', 'Ann');
  assert.equal(tight.getItem('kirbyMelee.campaign'), '{"day":4}');
});

test('without room for the note of what was taken over, the old copies go', () => {
  const kept = storage(OLD, Object.entries({ ...OLD, ...NEW }).flat().join('').length);
  takeOldNames(kept, 'localStorage');
  assert.deepEqual(held(kept), NEW);
  kept.removeItem('starMelee.tweaks');
  takeOldNames(kept, 'localStorage');
  assert.equal(kept.getItem('starMelee.tweaks'), null, 'what is cleared stays so');
});

test('a list that a tab on the release before began afresh, as its copy was given up, does not replace the whole one', (t) => {
  const kept = visited();
  const tight = inBrowser(t, storage({ ...kept }, Object.entries(kept).flat().join('').length));
  keep('starMelee.name', 'Ann');
  const after = storage({ ...Object.fromEntries(Object.entries(tight)), 'kirbyMelee.campaign': '{"day":1}' });
  takeOldNames(after, 'localStorage');
  assert.equal(after.getItem('starMelee.campaign'), '{"day":3}');
});

test('a storage that refuses everything keeps what it has, and that is reported', (t) => {
  const kept = storage(OLD, 0), reported: string[] = [];
  kept.setItem = function (this: Record<string, string>, key: string, value: string) { // (it takes back what it had)
    if (!key.startsWith('kirby')) throw new DOMException('Over the quota.', 'QuotaExceededError');
    this[key] = value;
  };
  Object.defineProperty(kept, 'setItem', { enumerable: false });
  whenNotKept(({ key }) => reported.push(key));
  t.after(() => whenNotKept(() => {}));
  takeOldNames(kept, 'localStorage');
  assert.deepEqual({ ...kept }, OLD);
  assert.deepEqual(reported, ['starMelee.campaign', 'starMelee.tweaks']);
});

test('what other games at the same address saved is left alone', () => {
  const kept = storage({ 'another-game': '1', 'my.kirbyMelee.name': 'Ann' });
  takeOldNames(kept, 'localStorage');
  assert.deepEqual({ ...kept }, { 'another-game': '1', 'my.kirbyMelee.name': 'Ann' });
});

test('a storage without room for both has it all under the new name', () => {
  const kept = storage(OLD, Object.entries(OLD).flat().join('').length);
  takeOldNames(kept, 'localStorage');
  assert.deepEqual(held(kept), NEW);
});

test('what only has to outlast a reload is moved, so that it counts once', () => {
  const tab = storage({ 'kirbyMelee.room': '{"code":"ABCDE"}', 'starMelee.seat': '{}' });
  takeOldNames(tab, 'sessionStorage');
  assert.deepEqual({ ...tab }, { 'starMelee.room': '{"code":"ABCDE"}', 'starMelee.seat': '{}' });
});

test('a tweaks file exported under the old name can still be imported', () => {
  const files = { 'config/game.json': { arena: { width: 3000 } } };
  assert.deepEqual(parseTweaks(JSON.stringify({ ...exportTweaks(files), format: 'kirby-melee-tweaks' })).files, files);
});
