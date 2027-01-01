// A convoy (src/sim/missions/convoy.ts): its transports, boxy freighters with a cab in front, two rows of containers and big
// engines, each with a small bar of how much it can still take; and the way they go, a line of arrows from one gate to
// the other, both of which stand open until the last of them is through.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { approach, clamp01, wave } from '../../maths/curves.ts';
import { freeTree } from '../dispose.ts';
import { BEAM_HEIGHT } from '../fx/beams.ts';
import { GatePortal } from '../fx/gate.ts';
import { kit } from '../models/models.ts';
import { underWay } from '../../sim/missions/convoy.ts';
import { SIZE } from '../../sim/gates/gates.ts';
import { hot, type EntityView, type ViewHost } from './view.ts';
import type { Convoy, Transport, World } from '../../sim/world/world.ts';

/** The bar, in radii of the transport: how wide and high it is, and how far below the middle. */
const BAR = { width: 1.7, height: 0.14, below: 1.15 };
/** It shows over the ships that pass. */
const ON_TOP = { depthTest: false },
  IN_FRONT = 10;
/** The arrows along the way: how far apart, how long and how wide they are, and how fast their light runs, in arena units. */
const ARROWS = { apart: 90, length: 20, width: 30, wave: 700, speed: 420 };
/** How long the way takes to fade once nobody is on it, in seconds. */
const FADE = 0.5;

const box = (length: number, width: number, height: number, x = 0, y = 0, z = 0) =>
  new THREE.BoxGeometry(length, width, height).translate(x, y, z);
/** One mesh of several shapes. */
function add(to: THREE.Object3D, material: THREE.Material, parts: THREE.BufferGeometry[]): THREE.Mesh {
  const mesh = new THREE.Mesh(mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p))), material);
  for (const p of parts) p.dispose();
  to.add(mesh);
  return mesh;
}

export class TransportView implements EntityView<Transport> {
  obj = new THREE.Group();
  hull = new THREE.Group();
  private readonly engines: THREE.MeshBasicMaterial;
  private readonly left: THREE.Mesh;

  constructor(host: ViewHost, e: Transport) {
    const { color } = e.spec,
      { hull, dark, glow, lathe } = kit,
      body = this.hull,
      both = (make: (side: number) => THREE.BufferGeometry[]) => [-1, 1].flatMap(make);
    const slots = [-0.62, -0.17, 0.28];
    add(body, hull('#8f8a7c'), [
      box(1.75, 0.2, 0.22, -0.15),
      box(0.42, 0.5, 0.36, 0.86, 0, 0.05),
      box(0.2, 0.36, 0.26, 1.13),
      ...both((y) => [box(0.36, 0.34, 0.34, -0.98, y * 0.3)]),
    ]);
    // (The containers are of two colours, as from two yards.)
    const load = (which: number) =>
      both((y) =>
        slots.flatMap((x, i) => ((i + (y > 0 ? 1 : 0)) % 2 === which ? [box(0.4, 0.42, 0.4, x, y * 0.33)] : [])),
      );
    add(body, hull(color, { color: new THREE.Color(color).multiplyScalar(0.55) }), load(0));
    add(body, hull('#6d7480'), load(1));
    add(body, dark({ color: '#343b48' }), [
      ...slots.map((x) => box(0.05, 1.14, 0.44, x + 0.225)),
      box(0.24, 0.94, 0.16, -0.86),
      ...both((y) => [
        lathe(
          [
            [-1.34, 0.17],
            [-1.14, 0.13],
            [-1.1, 0.02],
          ],
          12,
        ).translate(0, y * 0.3, 0),
      ]),
    ]);
    add(body, new THREE.MeshBasicMaterial({ color: '#bfe6ff' }), [box(0.06, 0.32, 0.08, 1.02, 0, 0.21)]);
    add(
      body,
      new THREE.MeshBasicMaterial({ color: hot(color, 1.8) }),
      both((y) => slots.map((x) => box(0.12, 0.05, 0.05, x, y * 0.33, 0.22))),
    );
    this.engines = glow('#ffcf8a', 2.4);
    add(
      body,
      this.engines,
      both((y) => [
        lathe(
          [
            [-1.95, 0],
            [-1.6, 0.07],
            [-1.36, 0.13],
            [-1.3, 0],
          ],
          12,
        ).translate(0, y * 0.3, 0),
      ]),
    );
    body.scale.setScalar(e.r);

    const { width, height, below } = BAR,
      bar = (material: THREE.Material) =>
        new THREE.Mesh(
          new THREE.PlaneGeometry(width * e.r, height * e.r).translate((width * e.r) / 2, 0, BEAM_HEIGHT),
          material,
        );
    const back = bar(new THREE.MeshBasicMaterial({ color: '#141c2d', transparent: true, opacity: 0.8, ...ON_TOP }));
    this.left = bar(new THREE.MeshBasicMaterial({ color, transparent: true, ...ON_TOP }));
    [back, this.left].forEach((m, i) => {
      m.renderOrder = IN_FRONT + i;
      m.position.set((-width / 2) * e.r, -below * e.r, 0);
    });
    this.obj.add(body, back, this.left);
    host.root.add(this.obj);
  }

  update(e: Transport, world: World): void {
    this.hull.rotation.z = e.angle;
    this.left.scale.x = clamp01(e.hp / e.maxHp) || 0.001;
    this.engines.opacity = 0.7 + 0.25 * wave(world.time, 9, e.id);
  }

  dispose(): void {
    freeTree(this.obj);
  }
}

export class ConvoyView implements EntityView<Convoy> {
  obj = new THREE.Group();
  private readonly gates: GatePortal[];
  private readonly arrows: THREE.ShaderMaterial;
  private shown = 0;

  constructor(host: ViewHost, e: Convoy) {
    const { color, radius } = e.spec,
      way = new THREE.Group(),
      r = radius * SIZE,
      { apart, length, width } = ARROWS;
    // (The far gate is where the convoy is: the way lies behind it, along its x.)
    const bent = (x: number) => {
      const s = new THREE.Shape(),
        thick = length * 0.45;
      for (const [i, [px, py]] of [
        [-length, width / 2],
        [0, 0],
        [-length, -width / 2],
        [-length - thick, -width / 2],
        [-thick, 0],
        [-length - thick, width / 2],
      ].entries())
        if (i) s.lineTo(px, py);
        else s.moveTo(px, py);
      return new THREE.ShapeGeometry(s).translate(x, 0, 0);
    };
    const count = Math.max(1, Math.floor((e.length - 2 * r) / apart));
    this.arrows = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uAlpha: { value: 0 }, uColor: { value: new THREE.Color(color) } },
      vertexShader:
        'varying float vX; void main() { vX = position.x; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: /* glsl */ `
        uniform float uTime, uAlpha; uniform vec3 uColor; varying float vX;
        void main() {
          float light = pow(0.5 + 0.5 * cos(6.2831853 * (vX - uTime * ${ARROWS.speed.toFixed(1)}) / ${ARROWS.wave.toFixed(1)}), 4.0);
          gl_FragColor = vec4(uColor * (0.22 + 0.5 * light) * uAlpha, 1.0);
        }`,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    add(
      way,
      this.arrows,
      Array.from({ length: count }, (_, i) => bent(-r - (i + 0.5) * apart)),
    );
    this.gates = [0, -e.length].map((x) => {
      const gate = new GatePortal(color, r, 0);
      gate.mesh.position.x = x;
      way.add(gate.mesh);
      return gate;
    });
    way.rotation.z = e.angle;
    this.obj.add(way);
    host.root.add(this.obj);
  }

  update(e: Convoy, world: World, frameDt: number): void {
    this.shown = approach(this.shown, underWay(e) > 0 ? 1 : 0, 1 / FADE, frameDt);
    this.arrows.uniforms.uTime.value = world.time;
    this.arrows.uniforms.uAlpha.value = this.shown;
    // (No more come in through the first once they are all on their way.)
    const [far, near] = this.gates;
    far.stand(this.shown, world.time);
    near.stand(e.sent < e.count ? this.shown : 0, world.time);
  }

  dispose(): void {
    freeTree(this.obj);
  }
}
