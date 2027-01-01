// The second click of a double one is only for what was there at the first (src/browser/double-clicks.ts). That the page goes by it:
// e2e/ui/double-clicks.spec.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clickRule, guardClicks, type Click, type Target } from '../../../src/browser/double-clicks.ts';

const CONTINUE = { thing: 'Continue', use: '' },
  MAP = { thing: 'the map', use: '' },
  BESIDE = 10;

/** A page with `first` on it, and `beside` from `BESIDE` pixels on, clicked at (0, 0) after 1000 milliseconds. `click` tells whether another there counts, after `at` milliseconds in all. */
function clicked(first: Target, beside = first) {
  const page = { first, beside };
  const counts = clickRule({
    at: (x) => (x < BESIDE ? page.first : page.beside),
    all: () => new Map([page.first, page.beside].map(({ thing, use }) => [thing, use])),
  });
  const click = (more: Partial<Click> & { at: number }) => counts({ x: 0, y: 0, detail: 1, ...more });
  assert.ok(click({ at: 1000 }));
  return { page, click };
}
/** The first click led from the menu to the map. */
function onTheMap() {
  const { page, click } = clicked(CONTINUE);
  page.first = page.beside = MAP;
  return click;
}

test('the second click of a double one is not for what has come up under it', () => {
  assert.ok(!onTheMap()({ at: 1200 }));
});

test('nor is a third', () => {
  const click = onTheMap();
  click({ at: 1400 });
  assert.ok(!click({ at: 1800 }));
});

test('nor is a slow second one that the system still takes for a double click', () => {
  assert.ok(!onTheMap()({ at: 1700, detail: 2 }));
});

test('nor is one a little beside the first', () => {
  assert.ok(!onTheMap()({ at: 1200, x: 20, y: 20 }));
});

for (const [what, click] of [
  ['half a second later', { at: 1500 }],
  ['somewhere else', { at: 1200, x: 100 }],
  ['with a key', { at: 1200, detail: 0 }],
] as const) {
  test(`a click ${what} is meant`, () => {
    assert.ok(onTheMap()(click));
  });
}

test('after a click somewhere else, one at the first spot is meant too', () => {
  const click = onTheMap();
  click({ at: 1100, x: 100 });
  assert.ok(click({ at: 1300 }));
});

test('a button that stays takes every click, however quick', () => {
  const { click } = clicked({ thing: '+', use: '' });
  assert.deepEqual(
    [1100, 1200, 1300].map((at) => click({ at })),
    [true, true, true],
  );
});

test('a second click is not for a button that stays but is for something else now', () => {
  const { page, click } = clicked({ thing: 'Remove', use: 'computer 2' });
  page.first = page.beside = { thing: 'Remove', use: 'computer 3' };
  assert.ok(!click({ at: 1200 }));
});

test('a second click is not for what has come up beside a button that stays', () => {
  const { page, click } = clicked(CONTINUE);
  page.beside = MAP;
  assert.ok(!click({ at: 1200, x: BESIDE }));
});

test('nor for what has slid under it from beside, where the first was', () => {
  const { page, click } = clicked(CONTINUE, MAP);
  page.first = MAP;
  assert.ok(!click({ at: 1200 }));
});

test('a quick click on the next button counts, if both were there all along', () => {
  const { click } = clicked(CONTINUE, MAP);
  assert.ok(click({ at: 1200, x: BESIDE }));
});

/** What gets through to the page of an event of this type, after a click that did not count. */
function afterDropped(type: 'click' | 'dblclick') {
  const page = new EventTarget() as Window,
    event = new Event(type, { cancelable: true });
  let heard = false;
  guardClicks(
    () => false,
    page,
    () => false,
  );
  if (type === 'dblclick') page.dispatchEvent(new Event('click'));
  page.addEventListener(type, () => {
    heard = true;
  });
  page.dispatchEvent(event);
  return { heard, followed: !event.defaultPrevented };
}

test('nothing on the page hears of a click that does not count, and no link is followed', () => {
  assert.deepEqual(afterDropped('click'), { heard: false, followed: false });
});

test('nor of the double click that the browser makes of it', () => {
  assert.equal(afterDropped('dblclick').heard, false);
});
