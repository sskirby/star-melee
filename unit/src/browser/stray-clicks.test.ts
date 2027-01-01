// The click of a press that was held is not for what has come up under the finger (src/browser/stray-clicks.ts). That every HoldButton goes by
// it: e2e/gauntlet/gauntlet.spec.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keepClickOn } from '../../../src/browser/stray-clicks.ts';

/** A page on which a button is being held. `click` tells whether the page hears of one (`detail` 0: by a key), and `press` is the next press. */
function holding({ stays }: { stays: boolean }) {
  const page = new EventTarget() as Window;
  keepClickOn({ contains: () => stays }, page);
  let heard = false;
  page.addEventListener('click', () => {
    heard = true;
  });
  const click = (detail = 1) => {
    heard = false;
    page.dispatchEvent(Object.assign(new Event('click', { cancelable: true }), { detail }));
    return heard;
  };
  return { click, press: () => page.dispatchEvent(new Event('pointerdown')) };
}

test('letting go of a held button that is gone by then clicks nothing else', () => {
  assert.ok(!holding({ stays: false }).click());
});

test('a held button that stays hears of its own click', () => {
  assert.ok(holding({ stays: true }).click());
});

test('only one click is dropped for each hold', () => {
  const { click } = holding({ stays: false });
  click();
  assert.ok(click());
});

test('the next press counts, though the hold gave no click', () => {
  const { click, press } = holding({ stays: false });
  press();
  assert.ok(click());
});

test('a key still presses a button while another is held', () => {
  assert.ok(holding({ stays: false }).click(0));
});
