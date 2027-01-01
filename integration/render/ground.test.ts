// Sparks, smoke and wreckage bounce off the central body (src/render/fx/ground.ts), in the real renderer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { openGame } from '../support/bare-game.ts';
import { fakeCanvas } from '../../unit/support/fakes/canvas.ts';

/** The renderer of a match with its central body built, and a spot just clear of the body for a rock `size` across to break up at. */
async function atTheBody(size: number) {
  const { game } = await openGame();
  fakeCanvas();
  const { renderer } = game;
  renderer.buildTheme();
  const { x, y } = game.config.game.centralBody,
    r = renderer.theme.centralBody.radius;
  const deep = (p: { x: number; y: number }) => r - Math.hypot(p.x - x, p.y - y);
  return { renderer, deep, x: x - r - size * 0.7, y };
}

test('nothing left of a rock that hits the central body goes through it', async () => {
  const { renderer, deep, x, y } = await atTheBody(60);
  const { rockChunks, explosions, pool } = renderer;
  // Flying straight at the middle, fast enough to come out of the far side before it all fades.
  renderer.explode({ type: 'explosion', x, y, size: 60, color: '#c8b8a0', debris: true, what: 'asteroid' }, null!);
  assert.equal(rockChunks.pool.live, 14);
  const rush = (all: { vx: number; vy: number }[]) => {
    for (const p of all) p.vx += 600;
  };
  rush(rockChunks.pool.items.slice(0, rockChunks.pool.live));
  rush(explosions.sprites);
  rush(pool.items.slice(0, pool.live));
  let bounced = 0;
  for (let i = 0; i < 90; i++) {
    renderer.updateParticles(1 / 60);
    renderer.updateEffects(1 / 60);
    const chunks = rockChunks.pool.items.slice(0, rockChunks.pool.live);
    for (const c of chunks) assert.ok(deep(c) <= 1e-6 - c.size, 'a chunk is in the body');
    for (const p of explosions.sprites) assert.ok(deep(p.obj.position) <= 1e-6, 'a puff of dust is in the body');
    for (const p of pool.items.slice(0, pool.live)) assert.ok(deep(p) <= 1e-6, 'a spark is in the body');
    bounced = Math.max(bounced, chunks.filter((c) => c.vx < 0).length);
  }
  assert.ok(bounced > 5, `${bounced} chunks bounced back`);
});

test('nor does the wreckage of a ship', async () => {
  const { renderer, deep, x, y } = await atTheBody(80);
  const { explosions } = renderer;
  const hull = new THREE.Mesh(new THREE.BoxGeometry(20, 20, 20), new THREE.MeshStandardMaterial());
  hull.position.set(x, y, 0);
  explosions.ship(x, y, 80, '#ffffff', hull, 600, 0);
  assert.ok(explosions.debris.length > 5 && explosions.pending.length > 0 && explosions.sparks.live > 0);
  for (let i = 0; i < 90; i++) {
    explosions.update(1 / 60);
    const { debris, pending, sprites, sparks, smoke } = explosions;
    const all = {
      hull: debris.map((d) => d.obj.position),
      blast: pending,
      puff: sprites.map((p) => p.obj.position),
      spark: sparks.items.slice(0, sparks.live),
      smoke: smoke.items.slice(0, smoke.live),
    };
    for (const [what, at] of Object.entries(all))
      for (const p of at) assert.ok(deep(p) <= 1e-6, `a ${what} is in the body`);
  }
});

test('a big slab of hull bounces by its middle, wherever its shape is drawn, and sinks in no further than half its size', async () => {
  const { renderer, deep, x, y } = await atTheBody(80);
  const { explosions } = renderer;
  // A merged hull's parts are drawn away from the point they are placed and turned at.
  const shape = new THREE.BoxGeometry(60, 60, 10).translate(50, 0, 0),
    hull = new THREE.Mesh(shape, new THREE.MeshStandardMaterial());
  hull.position.set(x - 50, y, 0);
  explosions.ship(x, y, 80, '#ffffff', hull, 600, 0);
  const slab = explosions.debris.find((d) => d.obj.geometry === shape)!,
    middle = new THREE.Vector3(),
    { radius } = shape.boundingSphere!;
  let deepest = -Infinity;
  for (let i = 0; i < 60 && slab.t < slab.life * 0.8; i++) {
    explosions.update(1 / 60);
    slab.obj.updateMatrixWorld();
    deepest = Math.max(deepest, deep(middle.copy(shape.boundingSphere!.center).applyMatrix4(slab.obj.matrixWorld)));
  }
  assert.ok(deepest > -radius, 'it reached the body');
  assert.ok(deepest <= -radius / 2 + 1e-6, `its middle came within ${-deepest} of the surface`);
});
