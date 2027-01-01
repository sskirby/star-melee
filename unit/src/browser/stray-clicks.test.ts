// The click of a press that was held is not for what has come up under the finger (src/browser/stray-clicks.ts). That a HoldButton goes by
// it: e2e/gauntlet/gauntlet.spec.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keepClickOn } from '../../../src/browser/stray-clicks.ts';

const COUNTS = { heard: true, followed: true },
  DROPPED = { heard: false, followed: false };

/** A page on which a button was held, and has just been let go. `click` tells what comes of one (`detail` 0: by a key): is it heard, and would a link be followed? */
function letGo({ stays }: { stays: boolean }) {
  const page = new EventTarget() as Window;
  keepClickOn({ contains: () => stays }, page);
  let heard = false;
  page.addEventListener('click', () => {
    heard = true;
  });
  const click = (detail = 1) => {
    heard = false;
    const event = Object.assign(new Event('click', { cancelable: true }), { detail });
    page.dispatchEvent(event);
    return { heard, followed: !event.defaultPrevented };
  };
  return { click, pointer: (type: 'pointerdown' | 'pointerup') => page.dispatchEvent(new Event(type)) };
}

test('letting go of a held button that is gone by then clicks nothing else', () => {
  assert.deepEqual(letGo({ stays: false }).click(), DROPPED);
});

test('a held button that stays hears of its own click', () => {
  assert.deepEqual(letGo({ stays: true }).click(), COUNTS);
});

test('only one click is dropped for each hold', () => {
  const { click } = letGo({ stays: false });
  click();
  assert.deepEqual(click(), COUNTS);
});

for (const [what, type] of [
  ['the next press', 'pointerdown'],
  ['another finger that lifts after it', 'pointerup'],
] as const) {
  test(`the click of ${what} counts, though the hold gave none`, () => {
    const { click, pointer } = letGo({ stays: false });
    pointer(type);
    assert.deepEqual(click(), COUNTS);
  });
}

test('a key still presses a button just after a hold', () => {
  assert.deepEqual(letGo({ stays: false }).click(0), COUNTS);
});
