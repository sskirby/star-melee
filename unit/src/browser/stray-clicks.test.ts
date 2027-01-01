// The click of a press that was held is not for what has come up under the finger (src/browser/stray-clicks.ts). That a HoldButton goes by
// it: e2e/gauntlet/gauntlet.spec.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keepClickOn } from '../../../src/browser/stray-clicks.ts';

const COUNTS = { heard: true, followed: true },
  DROPPED = { heard: false, followed: false };

const HOLDS = 1,
  ANOTHER = 2;

/** A page on which the finger `HOLDS` is on a button, which stays there or is gone by the time it lifts. `click` tells what comes of one (`detail` 0: by a key): is it heard, and would a link be followed? */
function held({ stays }: { stays: boolean }) {
  const page = new EventTarget() as Window;
  keepClickOn({ contains: () => stays }, HOLDS, page);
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
  const pointer = (type: 'pointerdown' | 'pointerup', pointerId: number) =>
    page.dispatchEvent(Object.assign(new Event(type), { pointerId }));
  return { click, pointer };
}

test('letting go of a held button that is gone by then clicks nothing else', () => {
  assert.deepEqual(held({ stays: false }).click(), DROPPED);
});

test('nor if the page hears that the finger lifts', () => {
  const { click, pointer } = held({ stays: false });
  pointer('pointerup', HOLDS);
  assert.deepEqual(click(), DROPPED);
});

test('a held button that stays hears of its own click', () => {
  assert.deepEqual(held({ stays: true }).click(), COUNTS);
});

test('only one click is dropped for each hold', () => {
  const { click } = held({ stays: false });
  click();
  assert.deepEqual(click(), COUNTS);
});

test('the click of the next press counts, though the hold gave none', () => {
  const { click, pointer } = held({ stays: false });
  pointer('pointerdown', HOLDS);
  assert.deepEqual(click(), COUNTS);
});

test('the click of another finger that lifts meanwhile counts', () => {
  const { click, pointer } = held({ stays: false });
  pointer('pointerup', ANOTHER);
  assert.deepEqual(click(), COUNTS);
});

test('a key still presses another button meanwhile', () => {
  assert.deepEqual(held({ stays: false }).click(0), COUNTS);
});

test('the click of the hold is dropped also after a key pressed something', () => {
  const { click } = held({ stays: false });
  click(0);
  assert.deepEqual(click(), DROPPED);
});
