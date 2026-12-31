// What happens when the browser refuses to save something (src/browser/storage.ts): the game goes on, and we hear of it
// (reportNotKept, src/telemetry/telemetry.ts).
import { clearReports, errors, logs } from '../telemetry/fakes/reports.ts'; // (first: see there)
import { afterEach, beforeEach, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { openGame } from '../../../integration/support/bare-game.ts';
import { firstVisit } from '../../../src/match/choices.ts';
import { HeldRuns } from '../../../src/leaderboard/held-runs.ts';
import { CampaignStore } from '../../../src/campaign/saved-campaign.ts';
import { keep, whenNotKept, type Where } from '../../../src/browser/storage.ts';
import { reportNotKept } from '../../../src/telemetry/telemetry.ts';
import { TweakStore } from '../../../src/config/tweaks.ts';
import type { Campaign } from '../../../src/campaign/campaign.ts';

beforeEach(clearReports);
afterEach(() => whenNotKept(reportNotKept)); // (the next test is another visit. The first has what the game itself set up.)

/** Let what goes to the logs get there. */
const settle = () => new Promise(setImmediate);

/** The browser's storage is this, or can't even be looked at. */
function storageIs(t: TestContext, get: () => unknown, where: Where = 'localStorage'): void {
  const before = Object.getOwnPropertyDescriptor(globalThis, where);
  Object.defineProperty(globalThis, where, { configurable: true, get });
  t.after(() => { if (before) Object.defineProperty(globalThis, where, before); else Reflect.deleteProperty(globalThis, where); });
}

/** The browser's storage holds this and has no room for more. */
function full(t: TestContext, holds: Record<string, string> = {}, where?: Where): void {
  const storage = Object.create({ getItem: () => null, setItem() { throw new DOMException('Over the quota.', 'QuotaExceededError'); }, removeItem() {} });
  storageIs(t, () => Object.assign(storage, holds), where);
}

const blocked = (t: TestContext) => storageIs(t, () => { throw new DOMException('Access is denied.', 'SecurityError'); });

test('a save that a full storage refuses is an error that says what was lost', (t) => {
  full(t);
  assert.equal(keep('starMelee.name', 'Ann'), false);
  assert.deepEqual(errors.map(({ err }) => err.message), ['The browser refused to save something']);
  assert.equal(errors[0].tags.key, 'starMelee.name');
  assert.equal(errors[0].tags.why, 'QuotaExceededError');
});

test('the error says how much of the storage is ours', (t) => {
  full(t, { 'starMelee.a': '12345678', 'kirby-melee.b': '1234567', other: '12345' });
  keep('starMelee.name', 'Ann');
  assert.deepEqual([errors[0].tags.ours, errors[0].tags.held], ['39', '49']);
});

test('a thing that is refused again and again is reported once', (t) => {
  full(t);
  for (const name of ['Ann', 'Bob', 'Cid']) keep('starMelee.name', name);
  assert.equal(errors.length, 1);
});

test('a campaign that is lost is reported even after something small was', (t) => {
  full(t);
  keep('starMelee.visited', 'yes');
  keep('starMelee.campaign', '{}');
  assert.deepEqual(errors.map(({ tags }) => tags.key), ['starMelee.visited', 'starMelee.campaign']);
});

test('all refusals are one issue in Sentry, whatever was being saved', (t) => {
  full(t);
  keep('starMelee.name', 'Ann');
  keep('starMelee.volume', '1');
  assert.deepEqual(errors.map((e) => e.fingerprint), [['storage-refused'], ['storage-refused']]);
});

test('the error says which storage refused', (t) => {
  full(t, {}, 'sessionStorage');
  keep('starMelee.seat', '{}', 'sessionStorage');
  assert.equal(errors[0].tags.where, 'sessionStorage');
});

test('a list can be emptied in a storage where nothing works', (t) => {
  const broken = () => { throw new Error('damaged'); };
  storageIs(t, () => ({ getItem: broken, setItem: broken, removeItem: broken }));
  const list = new HeldRuns();
  list.write([]);
  assert.deepEqual(list.read(), []);
});

test('it is no first visit if the browser can\'t remember it, as then every visit would be', (t) => {
  full(t);
  assert.equal(firstVisit(), false);
});

test('a browser that is set to block saved data goes to the logs, not to the errors', async (t) => {
  blocked(t);
  assert.equal(keep('starMelee.name', 'Ann'), false);
  await settle();
  assert.deepEqual(logs, [{ line: 'The browser is set to block saved data', attributes: { key: 'starMelee.name', where: 'localStorage' } }]);
  assert.deepEqual(errors, []);
});

test('a browser that is set to block saved data is logged once', async (t) => {
  blocked(t);
  keep('starMelee.name', 'Ann');
  keep('starMelee.volume', '1');
  await settle();
  assert.equal(logs.length, 1);
});

test('a campaign that can\'t be saved is reported', (t) => {
  full(t);
  new CampaignStore().save({ state: {} } as Campaign);
  assert.deepEqual(errors.map(({ tags }) => tags.key), ['starMelee.campaign']);
});

test('tweaks that can\'t be saved are reported, and the player is told', (t) => {
  full(t);
  assert.throws(() => new TweakStore().save({ 'config/game.json': {} }), /would not save your tweaks/);
  assert.equal(errors[0]?.tags.key, 'starMelee.tweaks');
});

test('nothing is reported while the browser saves everything', async () => {
  const { game } = await openGame();
  game.setMyName('Ann');
  await settle();
  assert.equal(localStorage.getItem('starMelee.name'), 'Ann');
  assert.deepEqual([errors, logs], [[], []]);
});

test('all that the game saves goes through src/browser/storage.ts, which reports what is refused', async () => {
  const src = new URL('../../../src/', import.meta.url), files = (await readdir(src, { recursive: true })).filter((f) => /\.tsx?$/.test(f));
  const saving = await Promise.all(files.map(async (f) => ((await readFile(new URL(f, src), 'utf8')).includes('.setItem(') ? [f] : [])));
  assert.deepEqual(saving.flat(), ['browser/storage.ts']);
});
