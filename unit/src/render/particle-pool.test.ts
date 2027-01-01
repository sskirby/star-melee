// The particle batches keep their live particles packed in front, so only
// those are stepped, uploaded and drawn.
import '../../support/no-network.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { ParticlePool, type Particle } from '../../../src/render/particle-pool.ts';

interface Dot extends Particle {
  name: string;
}

function pool(max: number, lives: number[]): ParticlePool<Dot> {
  const p = new ParticlePool<Dot>(max, () => ({ life: 0, x: 0, y: 0, name: '' }));
  lives.forEach((life, n) => Object.assign(p.add(), { life, x: n * 10, y: -n * 10, name: `p${n}` }));
  return p;
}

/** Step the pool and return the names written, by place. */
function step(p: ParticlePool<Dot>, dt: number): string[] {
  const written: string[] = [];
  p.step(dt, (d, i) => {
    written[i] = d.name;
  });
  return written;
}

/** Six particles, half of which have just died. `written`: the names of the rest, by place. */
function halfDied() {
  const p = pool(8, [1, 0.1, 1, 0.1, 0.1, 1]);
  const written = step(p, 0.5);
  return { p, written };
}

test('the particles still alive are written to the first places, with no gaps', () => {
  const { p, written } = halfDied();
  assert.equal(p.live, 3);
  assert.deepEqual([...written].sort(), ['p0', 'p2', 'p5']);
  assert.equal(Object.keys(written).length, 3, 'every survivor is in one of the first three places');
});

test('the places of dead particles are free again, and nothing alive is lost to make room', () => {
  const { p } = halfDied();
  Object.assign(p.add(), { life: 1, name: 'new' });
  assert.deepEqual([...step(p, 0.1)].sort(), ['new', 'p0', 'p2', 'p5']);
});

test('a full pool reuses a place rather than growing', () => {
  const p = pool(3, [1, 1, 1]);
  Object.assign(p.add(), { life: 1, name: 'extra' });
  assert.equal(p.live, 3);
  assert.ok(step(p, 0.1).includes('extra'));
});

test('clearing forgets every particle', () => {
  const p = pool(4, [1, 1]);
  p.clear();
  assert.equal(p.live, 0);
  assert.deepEqual(step(p, 0.1), []);
});

/** A batch of points that shows a pool, one of whose four particles has just died. */
function shownBatch() {
  const p = pool(100, [1, 1, 0.1, 1]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(300), 3));
  geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(400), 4));
  const batch = new THREE.Points(geo, new THREE.PointsMaterial());
  step(p, 0.5);
  p.show(batch, 1, 5);
  return { p, geo, batch };
}

test('a batch draws only its live particles', () => {
  const { geo, batch } = shownBatch();
  assert.equal(batch.visible, true);
  assert.deepEqual(geo.drawRange, { start: 0, count: 3 });
});

test('a batch uploads only its live particles', () => {
  const { geo } = shownBatch();
  const ranges = (name: string) => (geo.attributes[name] as THREE.BufferAttribute).updateRanges;
  assert.deepEqual(ranges('position'), [{ start: 0, count: 9 }]);
  assert.deepEqual(ranges('color'), [{ start: 0, count: 12 }]);
});

test('a batch is culled by where its particles are', () => {
  const { geo, batch } = shownBatch(),
    s = geo.boundingSphere!;
  assert.equal(batch.frustumCulled, true);
  // Survivors are at (0, 0), (10, -10) and (30, -30): the sphere holds them and their reach.
  for (const [x, y] of [
    [0, 0],
    [10, -10],
    [30, -30],
  ])
    assert.ok(Math.hypot(x - s.center.x, y - s.center.y) + 5 <= s.radius + 1e-9);
  assert.ok(s.radius < 30, 'and is no bigger than it needs to be');
});

test('a batch with nothing left alive is not drawn', () => {
  const { p, batch } = shownBatch();
  step(p, 5);
  p.show(batch, 1, 5);
  assert.equal(batch.visible, false);
});
