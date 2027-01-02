// How the map of a campaign lies on the screen (src/campaign/ui/campaign-map.ts): where its hexes are, which one is under the pointer and which way the ark points.
// Also the pictures of the ships on it (src/render/models/portraits.ts). What it says: integration/campaign/places.test.ts. How it looks: e2e/campaign/campaign.map.spec.ts.
import '../../../support/chance.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  fontOf,
  frameTime,
  headingTo,
  hexAt,
  mapSize,
  placeOf,
  linesOver,
} from '../../../../src/campaign/ui/campaign-map.ts';
import { asPicture } from '../../../../src/render/models/portraits.ts';
import { hexesOf } from '../../../../src/maths/hex.ts';
import { toDegrees, radians } from '../../../../src/maths/angles.ts';
import { clamp } from '../../../../src/maths/util.ts';

test('nothing on the map moves away from where it is going when a frame began before the last change', () => {
  assert.deepEqual([frameTime(500, 200), frameTime(500, 516), frameTime(500, 9000)], [0, 0.016, 0.1]);
});

const ROOMS = [
  { width: 940, height: 620 },
  { width: 400, height: 900 },
  { width: 300, height: 200 },
];

test('the map fills its room, with every hex on it', () => {
  const map = { width: 14, height: 9 };
  for (const room of ROOMS) {
    const size = mapSize(map, room);
    assert.ok(size.width >= room.width && size.height >= room.height);
    for (const h of hexesOf(map)) {
      const { x, y, hex, flat } = placeOf(h, size);
      assert.ok(x - hex * 0.8 > 0 && x + hex * 0.8 < size.width && y - hex * flat > 0 && y + hex * flat < size.height);
    }
  }
});

test('the hex under the pointer is the one drawn there', () => {
  const map = { width: 14, height: 9 };
  for (const room of ROOMS) {
    const size = mapSize(map, room);
    for (const h of hexesOf(map)) {
      const { x, y, hex, flat } = placeOf(h, size);
      for (const [dx, dy] of [
        [0, 0],
        [0.4, -0.4],
        [-0.7, 0],
        [0, 0.8],
      ])
        assert.deepEqual(hexAt(map, size, x + dx * hex, y + dy * hex * flat), h);
    }
    assert.equal(hexAt(map, size, -size.hex, 0), null);
  }
});

test('a click on the fact over a place is a click on the place, also where it stands out over the hex behind', () => {
  const map = { width: 14, height: 9 },
    size = mapSize(map, { width: 940, height: 620 }),
    places = [
      { row: 0, col: 3 },
      { row: 4, col: 6 },
      { row: 8, col: 2 },
    ];
  for (const p of places) {
    const { x, y, hex } = placeOf(p, size);
    for (const dx of [-0.5, 0, 0.5]) assert.deepEqual(hexAt(map, size, x + dx * hex, y - 0.8 * hex, places), p);
  }
  for (const h of hexesOf(map)) {
    const { x, y } = placeOf(h, size);
    assert.deepEqual(hexAt(map, size, x, y, places), h);
  }
});

test('the map lies tilted: its far side is smaller and flatter, its rows closer together and level', () => {
  const size = mapSize({ width: 14, height: 9 }, { width: 940, height: 620 }),
    at = (row: number, col = 0) => placeOf({ row, col }, size);
  for (let row = 1; row < 9; row++)
    assert.ok(at(row).hex > at(row - 1).hex && at(row).flat > at(row - 1).flat && at(row).flat < 1);
  for (let row = 2; row < 9; row++) assert.ok(at(row).y - at(row - 1).y > at(row - 1).y - at(row - 2).y);
  assert.equal(at(4, 0).y, at(4, 13).y);
  // What is in line on the map is in line on screen.
  const [a, b, c] = [at(0, 2), at(4, 2), at(8, 2)];
  assert.ok(Math.abs((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y)) < 1e-6);
});

test('the ark points where it goes on the map, straight up too', () => {
  const from = { x: 3, y: 3 },
    way = (x: number, y: number) => headingTo(from, { x: 3 + x, y: 3 + y });
  assert.equal(way(0, 0), null);
  assert.deepEqual(
    [way(0, -2), way(2, 0), way(0, 2)].map((a) => Math.round(toDegrees(radians(Number(a))))),
    [0, 90, 180],
  );
});

test('a picture of what the GPU drew: the right way up, and as bright at its soft edges as inside', () => {
  const dim = Math.round(255 * 0.5 ** (1 / 2.2)); // half a white pixel over nothing
  const drawn = new Uint8Array([255, 0, 0, 255, 0, 0, 0, 0, dim, dim, dim, 128, 0, 0, 0, 0]); // two rows of two, the bottom one first
  assert.deepEqual([...asPicture(drawn, 2)], [255, 255, 255, dim, 0, 0, 0, 0, 255, 0, 0, 255, 0, 0, 0, 0]);
});

test('the words on the map are in the font of the page', () => {
  assert.equal(fontOf('Ark', 14, true), '700 14px "Inter Variable", system-ui, sans-serif');
});

test('words on the map are no larger than they need to be', () => {
  assert.ok(fontOf('Ark', 30, false).startsWith('500 18px'));
});

test('the "?" over a noticed place grows with the map', () => {
  assert.ok(fontOf('?', 30, true).startsWith('700 30px'));
});

test("on a map of any size, a faction's name stands clear above what is written over its homeworld", () => {
  for (const hex of [20, 28, 40, 64, 90]) {
    const { fact, faction } = linesOver(100, hex);
    assert.ok(fact - faction >= clamp(hex * 0.28, 10.5, 18), `hexes of ${hex}`);
  }
});
