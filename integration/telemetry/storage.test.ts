// What the game reports of the browser's storage.
import { clearReports, errors, logs } from '../../unit/src/telemetry/fakes/reports.ts'; // (first: see there)
import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame } from '../support/bare-game.ts';
import { whenNotKept } from '../../src/browser/storage.ts';
import { reportNotKept } from '../../src/telemetry/telemetry.ts';

beforeEach(clearReports);
afterEach(() => whenNotKept(reportNotKept)); // (the next test is another visit. The first has what the game itself set up.)

/** Let what goes to the logs get there. */
const settle = () => new Promise(setImmediate);

test('nothing is reported while the browser saves everything', async () => {
  const { game } = await openGame();
  game.setMyName('Ann');
  await settle();
  assert.equal(localStorage.getItem('starMelee.name'), 'Ann');
  assert.deepEqual([errors, logs], [[], []]);
});
