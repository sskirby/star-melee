// Each copy of the arena (for wraparound) draws only what is in its view, by three.js's bounding
// shapes: one that leaves a part out makes it vanish at an edge of the screen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { HeldBeam, instantBeam, KlawChain, LOOKS, WallSegment, type FxHost } from '../../../../src/render/fx/beams.ts';
import { loadConfig } from '../../../../src/config/config.ts';
import { readJson } from '../../../support/helpers.ts';
import { makeRng } from '../../../../src/maths/util.ts';
import { World } from '../../../../src/sim/sim.ts';
import { radians } from '../../../../src/maths/angles.ts';
import type { ChannelAbility } from '../../../../src/config/types.ts';
import type { Projectile, Wall } from '../../../../src/sim/entities.ts';

const { game, ships } = loadConfig(readJson);

function setUp() {
  const world = new World(game, [ships[0], ships[1]], { seed: 1 });
  const host: FxHost = {
    root: new THREE.Object3D(),
    sprite: new THREE.Texture(),
    rng: makeRng(1), // (a new bolt at every strike)
    particles: () => {},
    arena: world.arena,
    toHull: (_on, _x, _y, _angle, length) => length,
  };
  const [ship, other] = world.ships;
  ship.x = ship.y = 0;
  ship.angle = radians(0);
  return { host, ship, other };
}

/** What three.js does on the first frame that something is drawn: it works out its bounding shape, and keeps it. */
function drawOnce(mesh: THREE.Mesh): void {
  new THREE.Frustum().intersectsObject(mesh);
}

/** How far the worst point of a shape sticks out of the sphere that it is culled by. `swing`: how far the shader moves a point sideways. */
function outside(points: THREE.BufferAttribute, sphere: THREE.Sphere, swing = 0, at = new THREE.Matrix4()): number {
  const p = new THREE.Vector3();
  let worst = 0;
  for (let i = 0; i < points.count; i++)
    for (const side of [-swing, swing]) {
      p.fromBufferAttribute(points, i);
      p.y += side;
      worst = Math.max(worst, p.applyMatrix4(at).distanceTo(sphere.center) - sphere.radius);
    }
  return worst;
}

function assertEnclosed(mesh: THREE.Mesh, what: string): void {
  assert.ok(mesh.frustumCulled, `${what} is drawn by every copy of the arena`);
  drawOnce(mesh);
  const swing = (mesh.material as THREE.ShaderMaterial).uniforms.uWave.value as number;
  const points = mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
  const out = outside(points, mesh.geometry.boundingSphere!, swing);
  assert.ok(out < 1e-3, `${what} sticks ${out} out of its bounds`);
}

const meshes = (o: THREE.Object3D) => o.children.filter((c): c is THREE.Mesh => c instanceof THREE.Mesh);

for (const look of Object.keys(LOOKS))
  test(`a ${look} beam is inside what it is culled by, all its life`, () => {
    const { host } = setUp();
    const fx = instantBeam(host, {
      x: 0,
      y: 0,
      angle: 0,
      length: 600,
      color: '#ff0000',
      width: 6,
      duration: 1,
      look,
    });
    for (const k of [0, 0.3, 0.6, 0.9]) {
      fx.update(k); // (lightning is struck anew as it goes)
      const ribbons = meshes(fx.obj);
      assert.equal(ribbons.length, LOOKS[look].shape === 'lightning' ? 3 : 1, 'a bolt has two forks');
      for (const m of ribbons) assertEnclosed(m, `${look} at ${k}`);
      const first = ribbons[0].geometry.getAttribute('position') as THREE.BufferAttribute;
      const far = Math.max(...Array.from({ length: first.count }, (_, i) => first.getX(i)));
      assert.ok(far > 599, `the ${look} at ${k} is laid only ${far} of its 600 long`);
    }
  });

test('the bounds of a held beam follow it as it grows and bends', () => {
  const { host, ship, other } = setUp();
  const beam = new HeldBeam(host);
  const mesh = meshes(beam.group)[0];
  ship.channel = { type: 'channel', color: '#ff0000', damagePerSecond: 10, range: 900 } as ChannelAbility;
  ship.channelLength = 40;
  beam.update(ship, 0, 1 / 60);
  assertEnclosed(mesh, 'a short one');
  ship.channelLength = 500;
  ship.channelBounce = { on: other.id, angle: radians(2), length: 400 };
  beam.update(ship, 0.1, 10);
  assertEnclosed(mesh, 'a long one, bounced');
});

test("the bounds of the klaw's chain follow its links", () => {
  const { host, ship } = setUp();
  const chain = new KlawChain(host);
  const claw = (x: number, y: number) => ({ x, y, r: 8, angle: radians(0), returning: false }) as Projectile;
  const enclosed = (what: string) => {
    assert.ok(chain.mesh.frustumCulled, 'it is drawn by every copy of the arena');
    drawOnce(chain.mesh);
    const points = chain.mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
    const link = new THREE.Matrix4();
    for (let i = 0; i < chain.mesh.count; i++) {
      chain.mesh.getMatrixAt(i, link);
      const out = outside(points, chain.mesh.boundingSphere!, 0, link);
      assert.ok(out < 1e-3, `${what}: link ${i} sticks ${out} out of the bounds`);
    }
  };
  chain.update(ship, claw(60, 0), 0);
  enclosed('just out');
  chain.update(ship, claw(-300, 450), 1);
  enclosed('far out the other way');
});

test('a stretch of light wall is culled by a shape around all of it', () => {
  const { host } = setUp();
  const wall = new WallSegment(host, { id: 1, dx: 30, dy: 40, color: '#00ffff' } as Wall);
  assertEnclosed(wall.mesh, 'the wall');
});
