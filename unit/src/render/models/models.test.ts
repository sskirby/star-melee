// The ship models: what keeps detailed hulls cheap to draw (src/render/models/hull-merge.ts),
// and what every hull in src/render/models/hulls/ has to keep to.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import * as THREE from 'three';
import { fakeCanvas } from '../../../support/fakes/canvas.ts';
import { markLive, markMoving, mergeHull, partsOf } from '../../../../src/render/models/hull-merge.ts';
import { buildHull, buildShipModel, copyShipModel, layPlating } from '../../../../src/render/models/models.ts';
import { Explosions } from '../../../../src/render/explosions.ts';
import { Ground } from '../../../../src/render/fx/ground.ts';
import { Arena } from '../../../../src/sim/space/arena.ts';
import { ShipYard } from '../../../../src/render/models/ship-yard.ts';
import type { ShipConfig } from '../../../../src/config/types.ts';
import type { Ship } from '../../../../src/sim/world/world.ts';
import { game } from '../../sim/arena.ts';

fakeCanvas();

const DIR = new URL('../../../../config/ships/', import.meta.url);
const ships = readdirSync(DIR)
  .filter((f) => f !== 'index.json')
  .map((f) => JSON.parse(readFileSync(new URL(f, DIR), 'utf8')) as ShipConfig);

/** The most draw calls and triangles a hull may take, and the fewest triangles that still count as detailed. */
const MAX_MESHES = 45,
  MAX_TRIANGLES = 90_000,
  MIN_TRIANGLES = 6_000;
/** How far from its centre a hull may reach, in ship radii: the player ring is drawn just outside this. */
const MAX_REACH = 1.3;

const meshesIn = (o: THREE.Object3D) => {
  const out: THREE.Mesh[] = [];
  o.traverse((c) => {
    if (c instanceof THREE.Mesh) out.push(c);
  });
  return out;
};
const triangles = (m: THREE.Mesh) => (m.geometry.index?.count ?? m.geometry.attributes.position.count) / 3;

/** Every corner under `root`, where it is in the world, sorted so two builds compare. */
function corners(root: THREE.Object3D): string[] {
  root.updateMatrixWorld(true);
  const v = new THREE.Vector3(),
    out: string[] = [];
  for (const m of meshesIn(root)) {
    const p = m.geometry.attributes.position,
      index = m.geometry.index;
    for (let i = 0; i < (index?.count ?? p.count); i++)
      out.push(
        v
          .fromBufferAttribute(p, index ? index.getX(i) : i)
          .applyMatrix4(m.matrixWorld)
          .toArray()
          .map((n) => (n + 0).toFixed(3).replace('-0.000', '0.000'))
          .join(),
      );
  }
  return out.sort();
}

/** A small hull with one of everything the merge has to look out for. */
function sample() {
  const root = new THREE.Group(),
    box = new THREE.BoxGeometry(1, 2, 3);
  const red = () => new THREE.MeshStandardMaterial({ color: 'red' });
  const add = (parent: THREE.Object3D, material: THREE.Material, x: number) => {
    const m = new THREE.Mesh(box, material);
    m.position.x = x;
    parent.add(m);
    return m;
  };
  add(root, red(), 0);
  add(root, red(), 5).scale.y = -1;
  add(root, new THREE.MeshStandardMaterial({ color: 'blue' }), 10);
  const lamp = add(root, markLive(red()), 15);
  // A moving arm of two parts, inside a still part that is itself turned.
  const base = add(root, red(), 20);
  base.rotation.z = 0.7;
  const arm = markMoving(new THREE.Group());
  arm.position.y = 4;
  base.add(arm);
  add(arm, red(), 1);
  add(arm, red(), 3);
  return { root, arm, lamp };
}

test('parts that look alike become one mesh, and everything stays where it was', () => {
  const { root, arm, lamp } = sample();
  const before = corners(root);
  mergeHull(root);
  assert.deepEqual(corners(root), before);
  assert.equal(meshesIn(arm).length, 1, 'the arm is one mesh');
  assert.equal(meshesIn(root).length, 4, 'red parts, the blue one, the lamp and the arm');
  assert.ok(
    meshesIn(root).some((m) => m.material === lamp.material && triangles(m) === 12),
    'the lamp keeps its own material, on nothing else',
  );
});

test('a moving part still turns about its own place once merged', () => {
  const plain = sample(),
    merged = sample();
  mergeHull(merged.root);
  for (const { arm } of [plain, merged]) arm.rotation.z = 1.1;
  assert.deepEqual(corners(merged.root), corners(plain.root));
});

/** Each face of a shape points the way that its light says. */
function assertLitOutside(g: THREE.BufferGeometry) {
  const [a, b, c, n] = Array.from({ length: 4 }, () => new THREE.Vector3());
  for (let i = 0; i < g.index!.count; i += 3) {
    a.fromBufferAttribute(g.attributes.position, g.index!.getX(i));
    b.fromBufferAttribute(g.attributes.position, g.index!.getX(i + 1));
    c.fromBufferAttribute(g.attributes.position, g.index!.getX(i + 2));
    n.fromBufferAttribute(g.attributes.normal, g.index!.getX(i));
    assert.ok(b.sub(a).cross(c.sub(a)).dot(n) > 0, `face ${i / 3} points the way its light says`);
  }
}

test('a mirrored part is not turned inside out by the merge', () => {
  const root = new THREE.Group(),
    part = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial());
  part.scale.y = -1;
  root.add(part);
  mergeHull(root);
  assertLitOutside(meshesIn(root)[0].geometry);
});

test('a merged mesh remembers the parts it was made of, for the wreckage', () => {
  const { root } = sample();
  mergeHull(root);
  const red = meshesIn(root).find((m) => triangles(m) === 36)!;
  assert.deepEqual(
    partsOf(red)!.map((p) => Math.round(new THREE.Vector3().setFromMatrixPosition(p.matrix).x)),
    [0, 5, 20],
  );
});

/** A hull of a box with six materials, one whose material has a shader of its own and a plain one, once merged. */
function mergedWithOddOnes() {
  const root = new THREE.Group(),
    box = new THREE.BoxGeometry();
  const patched = new THREE.MeshStandardMaterial();
  patched.onBeforeCompile = () => {};
  const many = new THREE.Mesh(
    box,
    Array.from({ length: 6 }, () => new THREE.MeshStandardMaterial()),
  );
  root.add(many, new THREE.Mesh(box, patched), new THREE.Mesh(box, new THREE.MeshStandardMaterial()));
  mergeHull(root);
  return { root, many };
}

test('a mesh with several materials is left alone', () => {
  const { root, many } = mergedWithOddOnes();
  assert.ok(root.children.includes(many));
});

test('a material with a shader of its own is not merged with a plain one', () => {
  assert.equal(meshesIn(mergedWithOddOnes().root).length, 3);
});

/** Plating that lies across the centre line, once laid. */
function laidOnTheCentreLine() {
  const plated = new THREE.MeshStandardMaterial();
  plated.userData.boxUV = true;
  const root = new THREE.Group(),
    part = new THREE.Mesh(new THREE.BoxGeometry(2, 1, 0.5), plated);
  root.add(part);
  layPlating(root, 0.7);
  const { position: p, uv } = part.geometry.attributes;
  return { p, uv };
}
type Attribute = ReturnType<typeof laidOnTheCentreLine>['p'];

/** Which way the face that starts at corner `i` looks, port and starboard alike. */
function facing(p: Attribute, i: number): string {
  const [a, b, c] = [0, 1, 2].map((j) => new THREE.Vector3().fromBufferAttribute(p, i + j));
  const n = b.sub(a).cross(c.sub(a)).normalize();
  return `${Math.round(n.x)},${Math.abs(Math.round(n.y))},${Math.round(n.z)}`;
}
/** Where corner `i` of a face is, if it were at this `y`, and which way that face looks. */
const spot = (p: Attribute, i: number, y: number) =>
  `${[p.getX(i), y, p.getZ(i)].map((n) => n.toFixed(3)).join()} ${facing(p, i - (i % 3))}`;
/** Which spot of its picture a corner shows. */
const shows = (uv: Attribute, i: number) => `${uv.getX(i).toFixed(3)},${uv.getY(i).toFixed(3)}`;

test('plating on the centre line is cut down the middle', () => {
  const { p } = laidOnTheCentreLine();
  for (let i = 0; i < p.count; i += 3) {
    const ys = [p.getY(i), p.getY(i + 1), p.getY(i + 2)];
    assert.ok(Math.min(...ys) > -1e-6 || Math.max(...ys) < 1e-6, 'no face lies on both sides');
  }
});

test('plating on the centre line shows the same picture on both sides, mirrored', () => {
  const { p, uv } = laidOnTheCentreLine(),
    port = new Map<string, string>();
  for (let i = 0; i < p.count; i++) if (p.getY(i) >= 0) port.set(spot(p, i, p.getY(i)), shows(uv, i));
  let starboard = 0;
  for (let i = 0; i < p.count; i++)
    if (p.getY(i) < 0) {
      starboard++;
      assert.equal(shows(uv, i), port.get(spot(p, i, -p.getY(i))));
    }
  assert.ok(starboard > 0);
});

/** A yard that has built these ships ahead, as ordered. */
function builtAhead(...order: ShipConfig[]) {
  const yard = new ShipYard();
  yard.order(order);
  while (yard.buildNext());
  return yard;
}

test('ships ordered ahead are ready to take, once each', () => {
  const [a, b] = ships,
    yard = builtAhead(a, a, b),
    built = yard.ready.map((r) => r.model);
  assert.equal(built.length, 3);
  assert.deepEqual([yard.take(a), yard.take(a), yard.take(b)], built, 'two of the same ship are two models');
  assert.equal(yard.ready.length, 0);
  yard.stop();
});

test('a new order keeps what still fits of the last one, and lets the rest go', () => {
  const [a, b, c] = ships,
    yard = builtAhead(a, b),
    kept = yard.ready[1].model;
  yard.order([c, b]);
  assert.deepEqual(
    yard.ready.map((r) => r.model),
    [kept],
  );
  yard.stop();
});

test('a tweaked ship is another ship than the one built ahead', () => {
  const [, b] = ships,
    yard = builtAhead(b),
    kept = yard.ready[0].model;
  assert.notEqual(yard.take({ ...b, radius: b.radius + 5 }), kept);
  assert.equal(yard.take(b), kept);
  yard.stop();
});

test('a ship that is not ready is built on the spot', () => {
  const [, , c] = ships,
    yard = new ShipYard();
  yard.order([c]);
  assert.ok(yard.take(c));
  yard.stop();
});

test('a ship of an order that is taken can be ordered again', () => {
  const yard = new ShipYard(),
    [a] = ships;
  yard.order([a]);
  while (yard.buildNext());
  yard.take(a);
  yard.order([a]);
  assert.equal(yard.waiting.length, 1);
  yard.stop();
});

test('a ship of an order that had to be built on the spot is not built a second time', () => {
  const yard = new ShipYard(),
    [a] = ships;
  yard.order([a]);
  yard.order([a]);
  yard.take(a);
  assert.equal(yard.waiting.length, 0);
  yard.stop();
});

/** The Kraken as it is launching, with effects hung on it, and a decoy of it in paint of its own. */
function krakenAndDecoy() {
  const ship = buildShipModel(ships.find((s) => s.id === 'hive_kraken')!);
  const count = meshesIn(ship.root).length;
  ship.body.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial()));
  meshesIn(ship.body)[0].add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial()));
  ship.body.rotation.x = 0.5; // banking as it launches
  return { ship, count, decoy: copyShipModel(ship, (m) => m.clone()) };
}

test('a decoy draws its ship’s own shapes in paint of its own, and leaves out effects hung on it', () => {
  const { ship, count, decoy } = krakenAndDecoy(),
    theirs = new Set(meshesIn(ship.root).map((m) => m.geometry)),
    painted = new Set(meshesIn(ship.root).map((m) => m.material));
  // (The ship has the two effects hung on it by now, and `count` is from before.)
  assert.equal(meshesIn(decoy.root).length, count);
  assert.ok(meshesIn(decoy.root).every((m) => theirs.has(m.geometry) && !painted.has(m.material)));
});

test('a decoy flies level, though its ship banks as it launches', () => {
  assert.equal(krakenAndDecoy().decoy.body.rotation.x, 0);
});

test('a decoy moves as its ship does', () => {
  const { ship, decoy } = krakenAndDecoy();
  ship.update(1.3);
  decoy.update(1.3);
  assert.ok(ship.moving.length > 10);
  assert.deepEqual(
    decoy.moving.map((o) => [...o.quaternion.toArray(), o.visible]),
    ship.moving.map((o) => [...o.quaternion.toArray(), o.visible]),
  );
});

/** Makes a thing when it is first asked for, and then gives the same one. */
const once = <T>(make: () => T) => {
  let made: { it: T } | undefined;
  return () => (made ??= { it: make() }).it;
};

/** How far from the middle of `model` the corners of these meshes reach. */
function reachOf(model: THREE.Object3D, meshes: THREE.Mesh[]): number {
  model.updateMatrixWorld(true);
  const v = new THREE.Vector3();
  let reach = 0;
  for (const m of meshes) {
    const p = m.geometry.attributes.position;
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld);
      assert.ok(!Number.isNaN(v.x + v.y + v.z), 'a corner is nowhere');
      reach = Math.max(reach, Math.hypot(v.x, v.y));
    }
  }
  return reach;
}

/** The number of each corner of a shape, by index: corners in the same place have the same one. */
function cornersByPlace(p: THREE.BufferGeometry['attributes'][string]): number[] {
  const numbers = new Map<string, number>();
  return Array.from({ length: p.count }, (_, i) => {
    const place = `${Math.round(p.getX(i) * 1e5)},${Math.round(p.getY(i) * 1e5)},${Math.round(p.getZ(i) * 1e5)}`;
    let n = numbers.get(place);
    if (n === undefined) numbers.set(place, (n = numbers.size));
    return n;
  });
}

/** What a mesh holds, below 0 if it is inside out. Null if it is not closed, and so holds nothing. */
function volumeHeld(m: THREE.Mesh): number | null {
  const v = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()],
    cross = new THREE.Vector3(),
    p = m.geometry.attributes.position,
    index = m.geometry.index,
    at = cornersByPlace(p),
    edges = new Map<number, number>();
  let volume = 0;
  for (let i = 0; i < (index?.count ?? p.count); i += 3) {
    const corners = [0, 1, 2].map((j) => (index ? index.getX(i + j) : i + j));
    v.forEach((c, j) => c.fromBufferAttribute(p, corners[j]));
    volume += v[0].dot(cross.crossVectors(v[1], v[2])) / 6;
    for (let j = 0; j < 3; j++) {
      const a = at[corners[j]],
        b = at[corners[(j + 1) % 3]],
        edge = Math.min(a, b) * p.count + Math.max(a, b);
      if (a !== b) edges.set(edge, (edges.get(edge) ?? 0) + (a < b ? 1 : -1));
    }
  }
  // (Every edge of a closed shape is walked once each way.)
  return [...edges.values()].some((n) => n !== 0) ? null : volume;
}

/** How far the nearest corner of a hull is from where a flame starts, in radii of the flame. */
function fromItsEngine(hull: THREE.Object3D, [x, y, z = 0, r = 0.1]: number[]): number {
  hull.updateMatrixWorld(true);
  const flame = new THREE.Vector3(x, y, z),
    v = new THREE.Vector3();
  let nearest = Infinity;
  for (const m of meshesIn(hull)) {
    const p = m.geometry.attributes.position;
    for (let i = 0; i < p.count; i++)
      nearest = Math.min(nearest, flame.distanceTo(v.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld)));
  }
  return nearest / r;
}

const whereIs = (o: THREE.Object3D) =>
  o
    .getWorldPosition(new THREE.Vector3())
    .toArray()
    .map((n) => n.toFixed(2));

/** How every part and material under `group` looks now, as text. */
function looksOf(group: THREE.Object3D) {
  const out = new Map<THREE.Object3D | THREE.Material, string>();
  group.traverse((o) => {
    o.updateMatrix();
    out.set(o, [...o.matrix.elements, o.visible].join());
    if (o instanceof THREE.Mesh)
      out.set(o.material, [o.material.opacity, o.material.color.getHex(), o.material.emissiveIntensity].join());
  });
  return out;
}

for (const cfg of ships) {
  // Shared, as building a ship takes longer than looking at it. So the last test of each is the one that changes it.
  const wholeShip = once(() => buildShipModel(cfg)),
    hullAlone = once(() => buildHull(cfg));

  test(`${cfg.name}: its hull is detailed, cheap to draw and inside its ring`, () => {
    const model = wholeShip();
    // The hull alone, without the flames and the shield bubble every ship gets.
    const hull = meshesIn(model.body).filter((m) => !model.flames.includes(m) && m !== model.shield);
    const total = hull.reduce((sum, m) => sum + triangles(m), 0);
    assert.ok(hull.length <= MAX_MESHES, `${hull.length} draw calls`);
    assert.ok(total >= MIN_TRIANGLES && total <= MAX_TRIANGLES, `${total} triangles`);
    const reach = reachOf(model.root, hull);
    assert.ok(reach / cfg.radius <= MAX_REACH, `reaches ${(reach / cfg.radius).toFixed(2)} radii`);
  });

  test(`${cfg.name}: no closed part is inside out`, () => {
    for (const m of meshesIn(hullAlone().group)) {
      const volume = volumeHeld(m);
      if (volume !== null) assert.ok(volume > -1e-7, `a part at ${whereIs(m)} is inside out`);
    }
  });

  test(`${cfg.name}: its flames come out of its engines`, () => {
    const { group, engines } = hullAlone();
    assert.ok(engines.length > 0);
    for (const engine of engines) assert.ok(fromItsEngine(group, engine) < 0.75, `a flame at ${engine} has no engine`);
  });

  test(`${cfg.name}: everything its animation changes is marked as moving or live`, () => {
    const { group, update } = hullAlone();
    update?.(0);
    const before = looksOf(group);
    for (let t = 0.1; t < 2; t += 0.1) {
      update?.(t, { mode: 1 } as Ship);
      // (Checked at every step: a part may be back where it began by the last.)
      const after = looksOf(group);
      for (const [o, was] of before) {
        if (after.get(o) !== was)
          assert.ok(
            o.userData.moving || o.userData.live,
            `a ${o instanceof THREE.Material ? 'material is changed but not marked with k.live' : 'part is moved but not marked with k.moving'}`,
          );
      }
    }
  });

  test(`${cfg.name}: destroyed, it comes apart into the parts it was built from, none of them black`, () => {
    const ship = wholeShip(),
      scene = new THREE.Group();
    const parts = new Set(
      meshesIn(ship.root)
        .flatMap((m) => partsOf(m) ?? [])
        .map((p) => p.geometry),
    );
    const ex = new Explosions(scene, game, () => {}, new Ground(new Arena(4800, 2700), game.centralBody));
    ex.breakApart(ship.root, { x: 0, y: 0 }, 40, { vx: 0, vy: 0 });
    const wreckage = ex.debris.map((d) => d.obj),
      own = wreckage.filter((m) => parts.has(m.geometry)).length;
    assert.ok(own > 5, `only ${own} of its parts`);
    // (A material that asks for corner colours draws a shape without any in black.)
    for (const m of wreckage)
      assert.ok(!m.material.vertexColors || m.geometry.attributes.color, 'a piece is drawn black');
  });
}
