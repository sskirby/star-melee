// How many messages the other browser may send (src/online/flood.ts).
import '../../support/chance.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FloodGuard, WorkBudget } from '../../../src/online/flood.ts';
import type { NetMessage } from '../../../src/online/protocol.ts';

/** Which message of `total`, sent `gap` milliseconds apart, is the first refused (null: none). */
function firstRefused(type: NetMessage['type'], gap: number, total = 5000): number | null {
  const guard = new FloodGuard();
  for (let i = 0; i < total; i++) if (!guard.allows(type, 1000 + i * gap)) return i;
  return null;
}

test('nothing a game sends is ever refused', () => {
  for (const type of ['in', 'feed'] as const)
    assert.equal(firstRefused(type, 0), null, `${type}, all at once after a freeze`);
  assert.equal(firstRefused('ping', 1000), null);
  assert.equal(firstRefused('resync', 250), null, 'worlds that drift again after every comparison, four a second');
  assert.equal(firstRefused('pick', 1000 / 60), null, 'a key held down in the picker, repeating every frame');
  assert.equal(firstRefused('view', 1000 / 120), null, 'both players doing that, as a spectator is told');
});

test('a flood is refused, and sooner the more work each message is', () => {
  assert.equal(firstRefused('mode', 0), 200);
  assert.equal(firstRefused('start', 0), 20);
  assert.equal(firstRefused('resync', 0), 100);
});

test('work the other browser makes for this one may take three seconds at once, and three quarters of the time', (t) => {
  let clock = 0;
  t.mock.method(performance, 'now', () => clock);
  const takes = (work: WorkBudget, ms: number) =>
    work.run(() => {
      clock += ms;
    });
  const slow = new WorkBudget();
  for (let i = 0; i < 10_000; i++) {
    takes(slow, 11);
    clock += 5;
  } // a slow computer, busy for 11 of every 16 ms
  assert.throws(() => takes(new WorkBudget(), 3100), /too much time/);
  const flooded = new WorkBudget();
  assert.throws(
    () => {
      for (let i = 0; i < 2000; i++) takes(flooded, 7);
    },
    /too much time/,
    'short parts, one after another',
  );
  const long = new WorkBudget();
  let steps = 0;
  assert.throws(
    () =>
      long.run(() => {
        for (; steps < 30; steps++) {
          clock += 900;
          long.check();
        }
      }),
    /too much time/,
  );
  assert.equal(steps, 3, 'noticed in the middle of a long part');
});
