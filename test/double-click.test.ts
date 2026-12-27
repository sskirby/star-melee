// The second click of a double one on a button that leads to another screen (`leaveBy`, src/ui-kit.tsx), which is not for that
// screen. (In the game's own screens: e2e/online-join.spec.ts and e2e/campaign.spec.ts.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { MouseEvent } from 'react';
import './bare-game.ts'; // (has Node read .tsx files)

const { leaveBy, stopIfLeaving } = await import('../src/ui-kit.tsx');

/** A click at (x, 0) after `at` milliseconds, and whether the screen has it stopped. `detail`: 0 for a key. */
function stops({ at, x = 0, detail = 1 }: { at: number; x?: number; detail?: number }): boolean {
  let stopped = false;
  stopIfLeaving({ clientX: x, clientY: 0, timeStamp: at, detail, stopPropagation: () => { stopped = true; }, preventDefault: () => {} } as unknown as MouseEvent);
  return stopped;
}
/** A button that leads to another screen was clicked at (0, 0), after 1000 milliseconds. */
const left = () => leaveBy(() => {})({ clientX: 0, clientY: 0, timeStamp: 1000 } as MouseEvent);

test('the second click of a double one is not for the screen that comes up', () => {
  left();
  assert.ok(stops({ at: 1200 }));
});

test('nor is a third', () => {
  left();
  stops({ at: 1200 });
  assert.ok(stops({ at: 1400 }));
});

for (const [what, click] of [['later', { at: 1600 }], ['somewhere else', { at: 1200, x: 100 }], ['with a key', { at: 1200, detail: 0 }]] as const) {
  test(`a click ${what} is meant`, () => {
    left();
    assert.ok(!stops(click));
  });
}

test('after a click somewhere else, one at the first spot is meant too', () => {
  left();
  stops({ at: 1100, x: 100 });
  assert.ok(!stops({ at: 1300 }));
});
