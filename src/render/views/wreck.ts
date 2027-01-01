// A wreck to tow away (src/sim/missions/tug.ts): a big dead ship, torn open amidships so that its ribs show, with a few lights
// that still flicker, and bits of it drifting along. Whoever has it on a line is tied to it by a cable, with lights in
// the colour of that player running along it.

import * as THREE from 'three';
import { FULL_TURN } from '../../maths/angles.ts';
import { lerp, wave } from '../../maths/curves.ts';
import { freeTree } from '../dispose.ts';
import { addJoined, bothSides, box } from '../joined.ts';
import { kit } from '../models/models.ts';
import { towerOf } from '../../sim/missions/tug.ts';
import { makeRng, type Rng } from '../../maths/util.ts';
import type { EntityView, ViewHost } from './view.ts';
import type { Color } from '../../config/types.ts';
import type { Wreck, World } from '../../sim/world/world.ts';
import { hot } from '../fx/shaders.ts';

/** The cable: how many pieces it is drawn in, how thick, how high it lies, and every how many of them has a light. */
const CABLE = { pieces: 36, width: 3.2, height: 8, lit: 6 };
/** Where an end of a piece of the cable is, from the middle of the wreck. */
type Place = [x: number, y: number];
type ReachRing = THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
/** How many bits drift along with it. */
const BITS = 14;
/** Where the cable is hooked on: this many radii ahead of its middle. And on the ship: this many behind its own. */
const EYE = 1.42,
  STERN = 0.8;

/** The dead ship itself, a unit in size, and the lights on it that flicker. */
export function wreckModel(color: Color): { body: THREE.Group; lamps: THREE.MeshBasicMaterial[] } {
  const body = new THREE.Group();
  addWreck(body);
  return { body, lamps: addLamps(body, color) };
}

/** The bow and the stern are whole. Between them only the keel, the ribs and scraps of plating are left. */
function addWreck(body: THREE.Group): void {
  const { hull, dark, lathe } = kit;
  addJoined(body, hull('#6f7683'), [
    lathe(
      [
        [0.42, 0.4],
        [0.62, 0.43],
        [0.95, 0.36],
        [1.25, 0.2],
        [1.38, 0.06],
        [1.4, 0],
      ],
      10,
    ).scale(1, 1, 0.75),
    lathe(
      [
        [-1.35, 0.3],
        [-1.2, 0.42],
        [-0.85, 0.47],
        [-0.5, 0.42],
        [-0.46, 0.3],
      ],
      10,
    ).scale(1, 1, 0.75),
    box([0.3, 0.3, 0.2], [-0.9, 0, 0.36]),
    box([0.34, 0.1, 0.03], [0.12, 0.38, 0.1]).rotateZ(0.12),
    box([0.26, 0.14, 0.03], [-0.16, -0.36, 0.05]).rotateZ(-0.2),
  ]);
  addJoined(body, dark({ color: '#4b515d' }), [
    box([1.1, 0.12, 0.1], [0, 0, -0.16]),
    box([0.9, 0.04, 0.05], [0.02, 0.3, 0.02]),
    box([0.5, 0.04, 0.05], [0.2, -0.3, 0.02]),
    ...[-0.34, -0.16, 0.02, 0.2, 0.36].map((x, i) =>
      new THREE.TorusGeometry(0.36, 0.028, 5, 14, Math.PI * (i === 2 ? 1.1 : 1.55))
        .rotateX(i * 0.7)
        .rotateY(Math.PI / 2)
        .translate(x, 0, 0),
    ),
    ...bothSides((y) => [
      box([0.5, 0.1, 0.12], [-1, y * 0.5]),
      lathe(
        [
          [-1.62, 0.13],
          [-1.36, 0.16],
          [-1.2, 0.1],
        ],
        10,
      ).translate(0, y * 0.24, 0),
    ]),
    box([0.12, 0.7, 0.05], [-1.05, 0, 0.2]),
  ]);
  addJoined(body, hull('#7a4a35'), [
    box([0.3, 0.2, 0.03], [0.72, 0.16, 0.31]),
    box([0.2, 0.26, 0.03], [-0.72, -0.12, 0.35]),
    box([0.16, 0.12, 0.03], [0.98, -0.1, 0.24]),
  ]);
}

/** Two sets of lights, which flicker apart. */
function addLamps(body: THREE.Group, color: Color): THREE.MeshBasicMaterial[] {
  return [0, 1].map((k) => {
    const m = new THREE.MeshBasicMaterial({ color: hot(color, 1.6), transparent: true });
    addJoined(
      body,
      m,
      k
        ? [
            box([0.05, 0.05, 0.04], [0.6, 0.3, 0.2]),
            box([0.05, 0.05, 0.04], [0.72, -0.28, 0.2]),
            box([0.05, 0.05, 0.04], [-0.62, 0.32, 0.2]),
          ]
        : [
            box([0.05, 0.05, 0.04], [-0.82, 0.3, 0.24]),
            box([0.05, 0.05, 0.04], [-1.0, 0.27, 0.24]),
            box([0.05, 0.05, 0.04], [-0.9, -0.3, 0.24]),
            box([0.16, 0.05, 0.04], [-0.78, 0, 0.44]),
          ],
    );
    return m;
  });
}

export class WreckView implements EntityView<Wreck> {
  obj = new THREE.Group();
  hull: THREE.Group;
  /** The cable, drawn where it is and not where the wreck is. */
  readonly cable: THREE.InstancedMesh;
  private readonly lamps: THREE.MeshBasicMaterial[];
  /** How close to come to hook it, while nobody has it. */
  private readonly reach: ReachRing;
  private readonly bits = new THREE.Group();
  private readonly host: ViewHost;
  private readonly piece = new THREE.Object3D();
  private readonly grey = new THREE.Color('#8d95a3');
  private readonly light = new THREE.Color();

  constructor(host: ViewHost, e: Wreck) {
    this.host = host;
    ({ body: this.hull, lamps: this.lamps } = wreckModel(e.spec.color));
    addBits(this.bits, makeRng(e.id));
    for (const one of [this.hull, this.bits]) one.scale.setScalar(e.r);
    this.reach = reachRing(e);
    this.cable = cableFor(e);
    this.obj.add(this.hull, this.bits, this.reach, this.cable);
    host.root.add(this.obj);
  }

  update(e: Wreck, world: World): void {
    this.hull.rotation.set(0.12 * wave(world.time, 0.7), 0, e.angle);
    this.bits.rotation.z = e.angle * 0.6 + world.time * 0.05;
    this.lamps.forEach((m, k) => {
      m.opacity = wave(world.time, 1.3 + k, k * 2) * wave(world.time, 23 + 9 * k, k) > 0.12 ? 1 : 0.15;
    });
    this.reach.visible = e.by === null && world.endTimer === null;
    this.reach.material.opacity = 0.25 + 0.35 * wave(world.time, 4);
    this.showCable(e, world);
  }

  /** From the eye at its bow to the stern of the ship that tows it: straight while it pulls, and hanging in a bow when it is slack. */
  private showCable(e: Wreck, world: World): void {
    const tower = towerOf(world, e);
    // (One to a cloaked ship would show where that is.)
    this.cable.visible = !!tower && (tower.cloak <= 0 || this.host.revealCloaked.has(tower.id));
    if (!tower || !this.cable.visible) return;
    const { arena } = this.host.fxHost,
      { pieces, lit } = CABLE;
    const x0 = Math.cos(e.angle) * e.r * EYE,
      y0 = Math.sin(e.angle) * e.r * EYE;
    const x1 = arena.dx(e, tower) - Math.cos(tower.angle) * tower.r * STERN,
      y1 = arena.dy(e, tower) - Math.sin(tower.angle) * tower.r * STERN;
    const dx = x1 - x0,
      dy = y1 - y0,
      d = Math.hypot(dx, dy) || 1,
      slack = Math.max(0, e.length - arena.distance(e, tower)),
      bow = Math.min(d * 0.35, Math.sqrt(slack * d) * 0.4);
    const at = (k: number): Place => {
      const off = bow * Math.sin(Math.PI * k);
      return [x0 + dx * k - (dy / d) * off, y0 + dy * k + (dx / d) * off];
    };
    this.light.set(this.host.colors[tower.player] ?? '#ffffff');
    for (let i = 0; i < pieces; i++) {
      const on = (i + Math.floor(world.time * 14)) % lit === 0;
      this.layPiece(i, at(i / pieces), at((i + 1) / pieces), on);
    }
    this.cable.instanceMatrix.needsUpdate = true;
    this.cable.instanceColor!.needsUpdate = true;
  }

  /** Piece `i` of the cable, from one place to another, thicker if a light is `on` it. */
  private layPiece(i: number, [ax, ay]: Place, [bx, by]: Place, on: boolean): void {
    const { piece } = this,
      { pieces, width, height } = CABLE;
    piece.position.set((ax + bx) / 2, (ay + by) / 2, lerp(height, height + 2, i / pieces));
    piece.rotation.z = Math.atan2(by - ay, bx - ax);
    piece.scale.set(Math.hypot(bx - ax, by - ay) + 0.6, on ? width * 1.7 : width, width);
    piece.updateMatrix();
    this.cable.setMatrixAt(i, piece.matrix);
    this.cable.setColorAt(i, on ? this.light : this.grey);
  }

  dispose(): void {
    this.cable.dispose();
    freeTree(this.obj);
  }
}

/** What drifts along, about the wreck. */
function addBits(bits: THREE.Group, rng: Rng): void {
  addJoined(
    bits,
    kit.dark({ color: '#5a606c' }),
    Array.from({ length: BITS }, () => {
      const way = rng.range(0, FULL_TURN),
        out = rng.range(0.55, 1.15),
        size = rng.range(0.03, 0.09);
      return box([size * rng.range(1, 2.4), size, size * 0.5])
        .rotateZ(rng.range(0, 3))
        .translate(Math.cos(way) * out * 0.8, Math.sin(way) * out, rng.range(-0.1, 0.3));
    }),
  );
}

/** The ring that says how close to come to hook it. */
function reachRing(e: Wreck): ReachRing {
  const out = e.r + e.spec.reach;
  return new THREE.Mesh(
    new THREE.RingGeometry(out - 2.5, out, 64),
    new THREE.MeshBasicMaterial({ color: hot(e.spec.color, 1.4), transparent: true, depthWrite: false }),
  );
}

/** The pieces of a cable, each to be laid where it goes (showCable). */
function cableFor(e: Wreck): THREE.InstancedMesh {
  const cable = new THREE.InstancedMesh(
    new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshBasicMaterial({ color: '#ffffff' }),
    CABLE.pieces,
  );
  cable.visible = false;
  // (A pull moves with neither end, and is never long: with a sphere this big it is drawn whenever either could be seen.)
  cable.boundingSphere = new THREE.Sphere(new THREE.Vector3(), e.spec.snaps + e.r * EYE);
  return cable;
}
