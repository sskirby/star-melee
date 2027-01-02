// The clouds and the lightning on the campaign's map (src/campaign/ui/map-clouds.ts). How they look: e2e/campaign/campaign.map.spec.ts and /verify.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../../../support/chance.ts';
import {
  CLOUD_REACH,
  cloudOver,
  lightning,
  type CloudLook,
  type MapSpot,
} from '../../../../src/campaign/ui/map-clouds.ts';
import { hexCentre, hexesOf } from '../../../../src/maths/hex.ts';
import { makeRng } from '../../../../src/maths/util.ts';
import { FULL_TURN } from '../../../../src/maths/angles.ts';

const LOOKS: CloudLook[] = ['cyclone', 'nebula', 'dust'];
/** A hex with the six around it. */
const HEAP = [
  [1, 1],
  [1, 2],
  [2, 1],
  [2, 2],
  [2, 3],
  [3, 1],
  [3, 2],
].map(([row, col]) => hexCentre({ row, col }));
/** Spots all over a map that is larger than the heap. */
const SPOTS = hexesOf({ width: 6, height: 6 })
  .map(hexCentre)
  .flatMap(({ x, y }) => [
    { x, y },
    { x: x + 0.5, y: y - 0.3 },
  ]);
const near = (hexes: readonly MapSpot[], s: MapSpot) =>
  hexes.some((h) => Math.hypot(h.x - s.x, h.y - s.y) < CLOUD_REACH);
/** How much cloud there is, on average, within half a hex of a spot. */
function around(cloud: ReturnType<typeof cloudOver>, { x, y }: MapSpot): number {
  const steps = [-0.4, -0.2, 0, 0.2, 0.4],
    covers = steps.flatMap((dx) => steps.map((dy) => cloud(x + dx, y + dy)[3]));
  return covers.reduce((a, b) => a + b, 0) / covers.length;
}

for (const look of LOOKS) {
  test(`a ${look} covers every hex it lies in`, () => {
    for (let seed = 0; seed < 20; seed++) {
      const cloud = cloudOver(look, HEAP, HEAP, seed);
      for (const h of HEAP)
        assert.ok(around(cloud, h) > 0.1, `seed ${seed}: ${around(cloud, h)} at ${JSON.stringify(h)}`);
    }
  });

  test(`a ${look} shows nothing where the player can't see`, () => {
    const inSight = HEAP.slice(0, 2),
      cloud = cloudOver(look, HEAP, inSight, 3);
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
  const [some, all] = [HEAP.slice(0, 4), HEAP].map((inSight) => cloudOver('cyclone', HEAP, inSight, 3)),
    { x, y } = HEAP[0];
  assert.deepEqual(some(x, y).slice(0, 3), all(x, y).slice(0, 3));
});

test('a bolt of lightning goes all the way from one spot to the other', () => {
  const from = { x: 0, y: 0 },
    to = { x: 40, y: 10 },
    [bolt] = lightning(makeRng(4), from, to);
  assert.deepEqual([bolt.points[0], bolt.points.at(-1)], [from, to]);
});

test('lightning is forked, and its branches are weaker than the bolt', () => {
  const [bolt, ...branches] = lightning(makeRng(4), { x: 0, y: 0 }, { x: 40, y: 10 });
  assert.ok(branches.length > 0);
  for (const b of branches) assert.ok(b.strength < bolt.strength);
});

test('a bolt of lightning goes on from spot to spot without a gap', () => {
  const [bolt] = lightning(makeRng(4), { x: 0, y: 0 }, { x: 40, y: 0 });
  assert.equal(bolt.points.length, 33);
  bolt.points
    .slice(1)
    .forEach((p, i) =>
      assert.ok(
        Math.hypot(p.x - bolt.points[i].x, p.y - bolt.points[i].y) < 10,
        `${JSON.stringify(p)} after ${JSON.stringify(bolt.points[i])}`,
      ),
    );
});

test('the branches of lightning start on the bolt, or on a branch of it', () => {
  const lines = lightning(makeRng(4), { x: 0, y: 0 }, { x: 40, y: 10 });
  lines.slice(1).forEach(({ points: [start] }, i) =>
    assert.ok(
      lines.slice(0, i + 1).some((l) => l.points.includes(start)),
      JSON.stringify(start),
    ),
  );
});

/** The middle of the heap, which a storm turns round. */
const EYE = HEAP.reduce((sum, h) => ({ x: sum.x + h.x / HEAP.length, y: sum.y + h.y / HEAP.length }), { x: 0, y: 0 });
/** How bright the storm is this many hexes from its eye, in 72 directions. */
const ring = (far: number) =>
  Array.from({ length: 72 }, (_, i) => {
    const a = (i / 72) * FULL_TURN;
    return cloudOver('cyclone', HEAP, HEAP, 3)(EYE.x + Math.cos(a) * far, EYE.y + Math.sin(a) * far);
  }).map(([r, g, b]) => (r + g + b) / 3);
const mean = (list: number[]) => list.reduce((a, b) => a + b, 0) / list.length;

test('an ion storm has a dark eye in a bright wall', () => {
  assert.ok(mean(ring(0.05)) < mean(ring(0.5)) / 2, `${mean(ring(0.05))} in ${mean(ring(0.5))}`);
});

test('an ion storm has three arms', () => {
  const bright = ring(1.3),
    swing = (arms: number) =>
      Math.hypot(...[Math.cos, Math.sin].map((f) => mean(bright.map((v, i) => v * f((i / 72) * FULL_TURN * arms)))));
  for (const other of [1, 2, 4, 5])
    assert.ok(swing(3) > swing(other), `${swing(3)} against ${swing(other)} for ${other} arms`);
});
