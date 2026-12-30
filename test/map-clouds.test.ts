// The clouds and the lightning on the campaign's map (src/map-clouds.ts). How they look: e2e/campaign.spec.ts and /verify.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './chance.ts';
import { CLOUD_REACH, cloudOver, lightning, type CloudLook, type MapSpot } from '../src/map-clouds.ts';
import { hexCentre, hexesOf } from '../src/hex.ts';
import { makeRng } from '../src/util.ts';

const LOOKS: CloudLook[] = ['cyclone', 'nebula', 'dust'];
/** A hex with the six around it. */
const HEAP = [[1, 1], [1, 2], [2, 1], [2, 2], [2, 3], [3, 1], [3, 2]].map(([row, col]) => hexCentre({ row, col }));
/** Spots all over a map that is larger than the heap. */
const SPOTS = hexesOf({ width: 6, height: 6 }).map(hexCentre).flatMap(({ x, y }) => [{ x, y }, { x: x + 0.5, y: y - 0.3 }]);
const near = (hexes: readonly MapSpot[], s: MapSpot) => hexes.some((h) => Math.hypot(h.x - s.x, h.y - s.y) < CLOUD_REACH);
/** How much cloud there is, on average, within half a hex of a spot. */
function around(cloud: ReturnType<typeof cloudOver>, { x, y }: MapSpot): number {
  const steps = [-0.4, -0.2, 0, 0.2, 0.4], covers = steps.flatMap((dx) => steps.map((dy) => cloud(x + dx, y + dy)[3]));
  return covers.reduce((a, b) => a + b, 0) / covers.length;
}

for (const look of LOOKS) {
  test(`a ${look} covers every hex it lies in`, () => {
    for (let seed = 0; seed < 20; seed++) {
      const cloud = cloudOver(look, HEAP, HEAP, seed);
      for (const h of HEAP) assert.ok(around(cloud, h) > 0.1, `seed ${seed}: ${around(cloud, h)} at ${JSON.stringify(h)}`);
    }
  });

  test(`a ${look} shows nothing where the player can't see`, () => {
    const inSight = HEAP.slice(0, 2), cloud = cloudOver(look, HEAP, inSight, 3);
    for (const s of SPOTS.filter((one) => !near(inSight, one))) assert.equal(cloud(s.x, s.y)[3], 0);
  });

  test(`a ${look} has colours that can be painted everywhere, at its very middle too`, () => {
    const cloud = cloudOver(look, HEAP, HEAP, 3);
    for (const { x, y } of [...SPOTS, ...HEAP]) {
      const [r, g, b, cover] = cloud(x, y);
      assert.ok([r, g, b].every((v) => v >= 0 && v <= 255) && cover >= 0 && cover <= 1, `${[r, g, b, cover]}`);
    }
  });
}

test('a storm stays the same storm as more of it comes in sight', () => {
  const [some, all] = [HEAP.slice(0, 4), HEAP].map((inSight) => cloudOver('cyclone', HEAP, inSight, 3)), { x, y } = HEAP[0];
  assert.deepEqual(some(x, y).slice(0, 3), all(x, y).slice(0, 3));
});

test('a bolt of lightning goes all the way from one spot to the other', () => {
  const from = { x: 0, y: 0 }, to = { x: 40, y: 10 }, [bolt] = lightning(makeRng(4), from, to);
  assert.deepEqual([bolt.points[0], bolt.points.at(-1)], [from, to]);
});

test('lightning is forked, and its branches are weaker than the bolt', () => {
  const [bolt, ...branches] = lightning(makeRng(4), { x: 0, y: 0 }, { x: 40, y: 10 });
  assert.ok(branches.length > 0);
  for (const b of branches) assert.ok(b.strength < bolt.strength);
});
