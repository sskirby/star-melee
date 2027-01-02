// The list of runs that wait to be sent (src/leaderboard/kept-runs.ts).
import '../../support/chance.ts';
import { storageIs } from '../telemetry/storage.set-up.ts'; // (first: see unit/src/telemetry/fakes/reports.ts)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { KeptRuns } from '../../../src/leaderboard/kept-runs.ts';

test('a list can be emptied in a storage where nothing works', (t) => {
  const broken = () => {
    throw new Error('damaged');
  };
  storageIs(t, () => ({ getItem: broken, setItem: broken, removeItem: broken }));
  const list = new KeptRuns();
  list.write([]);
  assert.deepEqual(list.read(), []);
});
