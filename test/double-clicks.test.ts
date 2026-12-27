// The second click of a double one is only for what was there at the first (src/double-clicks.ts). That the page goes by it:
// e2e/double-clicks.spec.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clickRule, type Click, type Target } from '../src/double-clicks.ts';

const CONTINUE = { thing: 'Continue' }, MAP = { thing: 'the map' };

/** A page with `first` all over it, clicked at (0, 0) after 1000 milliseconds. `click` tells whether another there counts, after `at` milliseconds in all. */
function clicked(first: Target) {
  const page = { shows: first };
  const counts = clickRule((x) => x < 1000 ? page.shows : { thing: 'the edge' });
  const click = (more: Partial<Click> & { at: number }) => counts({ x: 0, y: 0, detail: 1, ...more });
  assert.ok(click({ at: 1000 }));
  return { page, click };
}
/** The first click led from the menu to the map. */
function onTheMap() {
  const { page, click } = clicked(CONTINUE);
  page.shows = MAP;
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

for (const [what, click] of [['half a second later', { at: 1500 }], ['somewhere else', { at: 1200, x: 100 }], ['with a key', { at: 1200, detail: 0 }]] as const) {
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
  const { click } = clicked({ thing: '+' });
  assert.deepEqual([1100, 1200, 1300].map((at) => click({ at })), [true, true, true]);
});

test('a second click is not for a button that has become another', () => {
  const { page, click } = clicked({ thing: 'a button', id: 'move' });
  page.shows = { thing: 'a button', id: 'end' };
  assert.ok(!click({ at: 1200 }));
});

test('what has changed at the first spot counts, not what is beside it', () => {
  const { click } = clicked(CONTINUE);
  assert.ok(click({ at: 1200, x: 1000 }));
});
