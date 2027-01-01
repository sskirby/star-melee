// The marks of the rocks that will hit the ship to protect (src/render/rock-marks.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { campaignRules } from '../../../src/config/campaign-rules.ts';
import { markHue, markSpot, markSpots, type Sides } from '../../../src/render/rock-marks.ts';
import { incoming } from '../../../src/sim/missions/ward.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { readJson, near } from '../../support/helpers.ts';
import { fight, asteroidAt } from '../sim/missions/ward.set-up.ts';

const loaded = loadConfig(readJson),
  campaign = campaignRules(loaded),
  spec = campaign.wards;
const NO_ASTEROIDS = { rocks: { ...spec.rocks, first: 999 } };
type Box = { left: number; top: number; width: number; height: number };

const WINDOW = { width: 1600, height: 900, taken: [] };

/** A rock flies at the ship from far off. `spot`: where its seconds go in a view this high (`h`), around the ship. */
function marked() {
  const w = fight({ change: NO_ASTEROIDS }),
    { arena } = w,
    [e] = w.wards,
    a = asteroidAt(w, 1000),
    [one] = incoming(w),
    view = (h: number, x = e.x, y = e.y) => ({ x, y, h });
  const spot = (h: number, taken: Box[] = []) => markSpot(arena, view(h), one, { ...WINDOW, taken })!;
  return { arena, e, a, one, view, spot };
}

/** Whether this is inside the window of 1600 x 900, less than 60 from one of its sides. */
const atTheEdge = ({ x, y }: { x: number; y: number }) =>
  x > 0 && x < 1600 && y > 0 && y < 900 && Math.min(x, 1600 - x, y, 900 - y) < 60;

test('the seconds stand over a rock in view', () => {
  const { arena, e, a, spot } = marked(),
    wide = spot(2700),
    scale = 900 / 2700;
  assert.equal(wide.way, null);
  assert.ok(
    Math.abs(wide.x - (800 + arena.dx(e, a) * scale)) < 1 && wide.y < 450 - arena.dy(e, a) * scale - a.r * scale,
  );
});

test("out of view, the seconds stand at the edge where the rock's path comes in, with an arrow along it", () => {
  const close = marked().spot(500),
    toEnd = Math.atan2(450 - close.y, 800 - close.x);
  assert.ok(atTheEdge(close), 'at the edge');
  near(close.way!, toEnd, 0.35, 'it points at the ship');
});

test('the seconds move further in if something is there on the page', () => {
  const { spot } = marked(),
    close = spot(500);
  const box = { left: close.x - 60, top: close.y - 60, width: 120, height: 120 },
    moved = spot(500, [box]);
  assert.ok(Math.hypot(moved.x - 800, moved.y - 450) < Math.hypot(close.x - 800, close.y - 450) - 30);
});

test('a rock of whose path nothing is in view has no seconds', () => {
  const { arena, e, a, one, view } = marked();
  assert.equal(
    markSpot(arena, view(400, e.x - arena.dx(e, a) * 1.2, e.y - arena.dy(e, a) * 1.2 + 600), one, WINDOW),
    null,
  );
});

test('the mark of a rock turns redder as its time runs out', () => {
  assert.deepEqual([12, 9, 4.5, 0].map(markHue), [42, 42, 21, 0]);
});

/** A window as wide as the arena units it shows: 1600 x 900 of them, with its top left at 0, 0. `mark`: where the seconds go for a path through these points. */
function screen() {
  const w = fight({ change: NO_ASTEROIDS }),
    { arena } = w,
    rock = asteroidAt(w, 1000);
  const view = { x: 0, y: 0, h: 900 },
    at = (x: number, y: number) => ({ x: x - 800, y: 450 - y });
  const mark = (points: [number, number][], taken: Box[] = [], sides?: Sides) =>
    markSpot(
      arena,
      view,
      { asteroid: rock, seconds: 5, path: points.map(([x, y]) => at(x, y)) },
      { ...WINDOW, taken },
      sides,
    );
  return { mark };
}
const PANEL: Box = { left: 700, top: 300, width: 200, height: 130 };
/** The path of a rock in the middle of the window, flying right. */
const MIDDLE: [number, number][] = [
  [800, 450],
  [900, 450],
];

test('the seconds stand just over the rock', () => {
  assert.deepEqual(screen().mark(MIDDLE), { x: 800, y: 450 - 30 - 14, way: null });
});

test('at the top of the window the seconds stand below the rock', () => {
  assert.deepEqual(
    screen().mark([
      [800, 20],
      [900, 450],
    ]),
    { x: 800, y: 64, way: null },
  );
});

test('the seconds stand under a panel rather than on it', () => {
  assert.deepEqual(screen().mark(MIDDLE, [PANEL]), { x: 800, y: 494, way: null });
});

test("the seconds don't hop back at once when a panel goes", () => {
  const { mark } = screen(),
    sides: Sides = new WeakMap(),
    kept = (taken: Box[]) => mark(MIDDLE, taken, sides)!.y;
  assert.deepEqual([kept([]), kept([PANEL]), kept([])], [406, 494, 494]);
});

/** The clock along the bottom of the window, over a rock that comes from below: there is no room right beside it. */
const CLOCK: Box = { left: 600, top: 820, width: 400, height: 50 };

/** The seconds beside a rock at this spot, under that clock or by these other things. */
const beside = (x: number, y: number, taken: Box[] = [CLOCK], sides?: Sides) => {
  const { x: at, y: down } = screen().mark(
    [
      [x, y],
      [800, 100],
    ],
    taken,
    sides,
  )!;
  return [at, down];
};

test('the seconds stand still just over the clock as a rock comes up under it', () => {
  for (const y of [890, 881.5, 873, 864.5, 856, 847.5])
    assert.deepEqual(beside(800, y), [800, CLOCK.top - 18], `rock at ${y}`);
});

test('the seconds stand on the side of the rock where they have the least way to go', () => {
  assert.deepEqual(beside(640, 870), [CLOCK.left - 18, 870], 'left');
  assert.deepEqual(beside(960, 870), [CLOCK.left + CLOCK.width + 18, 870], 'right');
});

test('the seconds of a rock seen for the first time stand below it if there is room only there right beside it', () => {
  assert.deepEqual(beside(800, 440, [{ left: 700, top: 400, width: 200, height: 30 }]), [800, 484]);
});

/** Something wide at this height above a rock at 800, 450 whose seconds were over it, and as much in the way left, right and below, but that there is this much less far to go below. */
function between(less: number) {
  const sides: Sides = new WeakMap(),
    { mark } = screen(),
    at = (taken: Box[]) =>
      mark(
        [
          [800, 450],
          [800, 100],
        ],
        taken,
        sides,
      )!.y;
  at([]);
  return at([
    { left: 400, top: 326, width: 800, height: 100 },
    { left: 400, top: 450, width: 800, height: 124 - less },
  ]);
}
test('the seconds stay on their side of the rock while another is hardly nearer', () => assert.ok(between(10) < 450));
test('the seconds change sides when another is clearly nearer', () => assert.ok(between(40) > 450));

test('the seconds go only so far from the rock', () => {
  const tall = (height: number): Box => ({ left: 0, top: 450 - height, width: 1600, height: 450 + height });
  assert.equal(beside(800, 450, [tall(150)])[1], 450 - 150 - 18, 'as far as this they do');
  assert.equal(beside(800, 450, [tall(250)])[1], 450 - 44, 'but then they stand on it');
});

/** Where the seconds go for several rocks at once, each with a path through these points. */
function together(...paths: [number, number][][]) {
  const w = fight({ change: NO_ASTEROIDS }),
    rocks = paths.map((path) => ({
      asteroid: asteroidAt(w, 1000),
      seconds: 5,
      path: path.map(([x, y]) => ({ x: x - 800, y: 450 - y })),
    }));
  return markSpots(w.arena, { x: 0, y: 0, h: 900 }, rocks, { ...WINDOW, taken: [CLOCK] }, new WeakMap());
}

test('an arrow stays at the edge where its path comes in, whatever other seconds are on that path', () => {
  const coming = Array.from({ length: 60 }, (_, i): [number, number] => [i * 20 - 300, 450]);
  const [, arrow] = together(
    [
      [200, 494],
      [800, 100],
    ],
    coming,
  );
  assert.ok(arrow.way !== null && arrow.x < 60, `${arrow.x}`);
});

test('two rocks under the clock have their seconds clear of each other', () => {
  const [a, b] = together(
    [
      [800, 890],
      [800, 100],
    ],
    [
      [800, 830],
      [800, 100],
    ],
  );
  assert.ok(Math.hypot(a.x - b.x, a.y - b.y) >= 18, `${a.x}, ${a.y} and ${b.x}, ${b.y}`);
});

test('the seconds stand on what fills the window rather than nowhere', () => {
  const window: Box = { left: 0, top: 0, width: 1600, height: 900 };
  assert.deepEqual(screen().mark(MIDDLE, [window]), { x: 800, y: 406, way: null });
});

test('the seconds stay inside the window at its corner', () => {
  const corner = screen().mark([
    [-10, -10],
    [900, 450],
  ])!;
  assert.ok(corner.x >= 26 && corner.y >= 26, `${corner.x}, ${corner.y}`);
});

/** A path down into the window that ends at this height. */
const line = (to: number) =>
  Array.from({ length: 30 }, (_, i): [number, number] => [800, -200 + (i * (to + 200)) / 29]);
for (const [where, to, taken] of [
  ['off the edge', 895, []],
  ['under a panel', 860, [{ left: 700, top: 820, width: 200, height: 80 }]],
] as const) {
  test(`when only the middle of a path is in view and it ends ${where}, the seconds stand on it with an arrow`, () => {
    const spot = screen().mark(line(to), [...taken]);
    assert.ok(spot && spot.y > 26 && spot.y < 70, `${spot?.y}`);
    near(spot.way!, Math.PI / 2, 0.01);
  });
}
