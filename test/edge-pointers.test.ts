// Where the pointers to what is out of view go, at the edge of the window (src/edge-pointers.ts). What is out of view, and which
// way, is in test/framing.test.ts and test/scene.test.ts, and the real page in e2e/power-ups.spec.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EDGE_GAP, placePointers, type Pointer } from '../src/edge-pointers.ts';
import type { Box } from '../src/ui-layout.ts';

const box = (left: number, top: number, width: number, height: number): Box => ({ left, top, width, height });
const label = (x: number, y: number, width = 100, height = 20): Pointer => ({ way: { x, y }, width, height });
const WINDOW = { width: 1600, height: 800 };
const place = (pointers: Pointer[], taken: Box[] = [], window = WINDOW) => placePointers(pointers, window, taken).map(({ x, y }) => [x, y]);

test('a pointer is right at the edge on every side, whatever its size, on the line to what it points to', () => {
  assert.deepEqual(place([label(5, 0)]), [[1600 - 10 - 50, 400]]);
  assert.deepEqual(place([label(-5, 0, 200)]), [[10 + 100, 400]]);
  assert.deepEqual(place([label(0, -5)]), [[800, 10 + 10]]);
  assert.deepEqual(place([label(0, 5, 100, 30)]), [[800, 800 - 10 - 15]]);
  assert.deepEqual(place([label(74, 38)]), [[1540, 780]], 'and into a corner');
});

test('it is further in only where something is in its way', () => {
  const panel = box(10, 10, 260, 150);
  assert.deepEqual(place([label(0, -5)], [panel]), [[800, 20]], 'nothing is there');
  const [[x, y]] = place([label(-780, -390)], [panel]);
  assert.ok(x - 50 > 270 || y - 10 > 160, `${x}, ${y}`);
  assert.ok(x - 50 < 280 || y - 10 < 170, 'just clear of it');
  assert.deepEqual(place([label(0, 5)], [box(500, 740, 600, 50)]), [[800, 740 - 4 - 10]], 'above a bar at the foot');
  assert.deepEqual(place([label(0, 5)], [box(500, 690, 600, 60)]), [[800, 780]], 'or under it, where there is room');
  assert.deepEqual(place([label(0, 5)], [box(500, 690, 600, 50), box(700, 760, 200, 30)]), [[800, 676]], 'above both of two bars');
  assert.deepEqual(place([label(0, 5)], [box(750, 380, 100, 40)]), [[800, 780]], 'what lies over the middle of the window is no reason to stay there');
});

test('all the way round, on big and small windows, a pointer lies over nothing, is all on the screen, and is at the edge or up against something', () => {
  for (const [window, taken] of [
    [{ width: 1400, height: 900 }, [box(10, 10, 260, 150), box(1130, 10, 260, 150), box(1290, 856, 98, 32)]],
    [{ width: 1280, height: 720 }, [box(10, 10, 260, 150), ...[0, 1, 2].map((i) => box(1040, 10 + i * 60, 230, 54)), box(1170, 676, 98, 32)]],
    [{ width: 667, height: 375 }, [box(10, 10, 150, 41), box(507, 10, 150, 41), box(312, 10, 44, 44), box(557, 331, 98, 32)]],
    [{ width: 568, height: 320 }, [box(10, 10, 248, 75), box(310, 10, 248, 75), box(262, 10, 44, 44), box(8, 220, 552, 52)]],
  ] as const) for (const [width, height] of [[118, 22], [36, 22], [200, 22]]) for (let turn = 0; turn < 360; turn += 0.5) {
    const a = turn / 180 * Math.PI, way = { x: 2000 * Math.cos(a), y: 2000 * Math.sin(a) };
    const [{ x, y }] = placePointers([{ way, width, height }], window, [...taken]), when = `${turn} degrees, ${width} wide, at ${window.width} x ${window.height}: ${x}, ${y}`;
    const gapTo = (b: Box) => Math.max(Math.abs(x - b.left - b.width / 2) - (width + b.width) / 2, Math.abs(y - b.top - b.height / 2) - (height + b.height) / 2);
    const gapToEdge = Math.min(x - width / 2, window.width - x - width / 2, y - height / 2, window.height - y - height / 2);
    assert.ok(gapToEdge > EDGE_GAP - 0.01, when);
    const nearest = Math.min(...taken.map(gapTo));
    assert.ok(nearest > 3.99, when);
    assert.ok(gapToEdge < EDGE_GAP + 0.01 || nearest < 4.01, when);
    assert.ok(Math.abs((x - window.width / 2) * way.y - (y - window.height / 2) * way.x) < 1, when);
  }
});

test('pointers that would lie over each other are moved apart, the nearer way that is clear of what is there', () => {
  const ys = (pointers: Pointer[], taken: Box[] = []) => place(pointers, taken).map(([, y]) => y);
  assert.deepEqual(ys([label(5, 0), label(5, 0), label(5, 0)]), [400, 421, 379]);
  assert.deepEqual(ys([label(0, 5), label(0, 5)]), [780, 759]);
  assert.deepEqual(place([label(0, -5, 30), label(200, -780, 30)]).map(([, y]) => y), [20, 20], 'side by side, where they fit');
  assert.deepEqual(ys([label(5, 0), label(5, 0)], [box(1500, 415, 90, 50)]), [400, 379], 'up: that box is below');
  assert.deepEqual(ys([label(5, 0), label(5, 0)], [box(1500, 415, 90, 50), box(1500, 200, 90, 185)]).map(Math.round), [400, 479], 'past it, and as clear of it as the first would be');
  assert.deepEqual(ys([label(5, 0), label(5, 0)], [box(1500, 415, 90, 385), box(1500, 0, 90, 385)]), [400, 400], 'nowhere to go');
  assert.deepEqual(ys([label(5, 0), label(-5, 0)]), [400, 400]);
});
