// What happens when the browser refuses to save something (src/browser/storage.ts): the game goes on, and we hear of it
// (reportNotKept, src/telemetry/telemetry.ts).
import '../../support/chance.ts';
import { storageIs, full } from './storage.set-up.ts'; // (first: see unit/src/telemetry/fakes/reports.ts)
import { errors, logs } from './fakes/reports.ts'; // (first: see there)
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { keep } from '../../../src/browser/storage.ts';
import { TweakStore } from '../../../src/config/tweaks.ts';

/** Let what goes to the logs get there. */
const settle = () => new Promise(setImmediate);

const blocked = (t: TestContext) =>
  storageIs(t, () => {
    throw new DOMException('Access is denied.', 'SecurityError');
  });

test('a save that a full storage refuses is an error that says what was lost', (t) => {
  full(t);
  assert.equal(keep('starMelee.name', 'Ann'), false);
  assert.deepEqual(
    errors.map(({ err }) => err.message),
    ['The browser refused to save something'],
  );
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
  assert.deepEqual(
    errors.map(({ tags }) => tags.key),
    ['starMelee.visited', 'starMelee.campaign'],
  );
});

test('all refusals are one issue in Sentry, whatever was being saved', (t) => {
  full(t);
  keep('starMelee.name', 'Ann');
  keep('starMelee.volume', '1');
  assert.deepEqual(
    errors.map((e) => e.fingerprint),
    [['storage-refused'], ['storage-refused']],
  );
});

test('the error says which storage refused', (t) => {
  full(t, {}, 'sessionStorage');
  keep('starMelee.seat', '{}', 'sessionStorage');
  assert.equal(errors[0].tags.where, 'sessionStorage');
});

test('a browser that is set to block saved data goes to the logs, not to the errors', async (t) => {
  blocked(t);
  assert.equal(keep('starMelee.name', 'Ann'), false);
  await settle();
  assert.deepEqual(logs, [
    { line: 'The browser is set to block saved data', attributes: { key: 'starMelee.name', where: 'localStorage' } },
  ]);
  assert.deepEqual(errors, []);
});

test('a browser that is set to block saved data is logged once', async (t) => {
  blocked(t);
  keep('starMelee.name', 'Ann');
  keep('starMelee.volume', '1');
  await settle();
  assert.equal(logs.length, 1);
});

test("tweaks that can't be saved are reported, and the player is told", (t) => {
  full(t);
  assert.throws(() => new TweakStore().save({ 'config/game.json': {} }), /would not save your tweaks/);
  assert.equal(errors[0]?.tags.key, 'starMelee.tweaks');
});
