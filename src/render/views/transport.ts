// A convoy (src/sim/missions/convoy.ts): its transports, boxy freighters with a cab in front, two rows of containers and big
// engines, each with a small bar of how much it can still take; and the way they go, a line of arrows from one gate to
// the other, both of which stand open until the last of them is through.

import * as THREE from 'three';
import { approach, clamp01, wave } from '../../maths/curves.ts';
import { freeTree } from '../dispose.ts';
import { addJoined, bothSides, box } from '../joined.ts';
import { GatePortal } from '../fx/gate.ts';
import { kit } from '../models/models.ts';
import { underWay } from '../../sim/missions/convoy.ts';
import { SIZE } from '../../sim/gates/gates.ts';
import { healthBar } from './health-bar.ts';
import type { EntityView, ViewHost } from './view.ts';
import type { Color } from '../../config/types.ts';
import type { Convoy, Transport, World } from '../../sim/world/world.ts';
import { hot } from '../fx/shaders.ts';

/** The bar, in radii of the transport: how wide and high it is, and how far below the middle. */
const BAR = { width: 1.7, height: 0.14, below: 1.15 };
/** It shows over the ships that pass. */
const IN_FRONT = 10;
/** The arrows along the way: how far apart, how long and how wide they are, and how fast their light runs, in arena units. */
const ARROWS = { apart: 90, length: 20, width: 30, wave: 700, speed: 420 };
/** How long the way takes to fade once nobody is on it, in seconds. */
const FADE = 0.5;

/** Where along it each row of containers is. */
const ROWS = [-0.62, -0.17, 0.28];

/** Its backbone, its cab and what the engines are in. */
function addBackbone(body: THREE.Group): void {
  addJoined(body, kit.hull('#8f8a7c'), [
    box([1.75, 0.2, 0.22], [-0.15]),
    box([0.42, 0.5, 0.36], [0.86, 0, 0.05]),
    box([0.2, 0.36, 0.26], [1.13]),
    ...bothSides((y) => [box([0.36, 0.34, 0.34], [-0.98, y * 0.3])]),
  ]);
}

/** The containers, of two colours, as from two yards. */
function addContainers(body: THREE.Group, color: Color): void {
  const load = (which: number) =>
    bothSides((y) =>
      ROWS.flatMap((x, i) => ((i + (y > 0 ? 1 : 0)) % 2 === which ? [box([0.4, 0.42, 0.4], [x, y * 0.33])] : [])),
    );
  addJoined(body, kit.hull(color, { color: new THREE.Color(color).multiplyScalar(0.55) }), load(0));
  addJoined(body, kit.hull('#6d7480'), load(1));
}

/** What holds the containers, and the engines' bells. */
function addFrame(body: THREE.Group): void {
  addJoined(body, kit.dark({ color: '#343b48' }), [
    ...ROWS.map((x) => box([0.05, 1.14, 0.44], [x + 0.225])),
    box([0.24, 0.94, 0.16], [-0.86]),
    ...bothSides((y) => [
      kit
        .lathe(
          [
            [-1.34, 0.17],
            [-1.14, 0.13],
            [-1.1, 0.02],
          ],
          12,
        )
        .translate(0, y * 0.3, 0),
    ]),
  ]);
}

/** The cab's window, and a light on every container. */
function addLights(body: THREE.Group, color: Color): void {
  addJoined(body, new THREE.MeshBasicMaterial({ color: '#bfe6ff' }), [box([0.06, 0.32, 0.08], [1.02, 0, 0.21])]);
  addJoined(
    body,
    new THREE.MeshBasicMaterial({ color: hot(color, 1.8) }),
    bothSides((y) => ROWS.map((x) => box([0.12, 0.05, 0.05], [x, y * 0.33, 0.22]))),
  );
}

/** Returns what the engines burn with. */
function addEngines(body: THREE.Group): THREE.MeshBasicMaterial {
  const fire = kit.glow('#ffcf8a', 2.4);
  addJoined(
    body,
    fire,
    bothSides((y) => [
      kit
        .lathe(
          [
            [-1.95, 0],
            [-1.6, 0.07],
            [-1.36, 0.13],
            [-1.3, 0],
          ],
          12,
        )
        .translate(0, y * 0.3, 0),
    ]),
  );
  return fire;
}

/** The transport itself, a unit in size, and what its engines burn with. */
export function transportModel(color: Color): { body: THREE.Group; engines: THREE.MeshBasicMaterial } {
  const body = new THREE.Group();
  addBackbone(body);
  addContainers(body, color);
  addFrame(body);
  addLights(body, color);
  return { body, engines: addEngines(body) };
}

export class TransportView implements EntityView<Transport> {
  obj = new THREE.Group();
  hull: THREE.Group;
  private readonly engines: THREE.MeshBasicMaterial;
  private readonly left: THREE.Mesh;

  constructor(host: ViewHost, e: Transport) {
    const { color } = e.spec;
    ({ body: this.hull, engines: this.engines } = transportModel(color));
    this.hull.scale.setScalar(e.r);

    const { back, left } = healthBar(BAR, e.r, color, IN_FRONT);
    this.left = left;
    this.obj.add(this.hull, back, left);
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

/** One arrow along the way, with its point at `x`. */
function arrowAt(x: number): THREE.BufferGeometry {
  const { length, width } = ARROWS,
    thick = length * 0.45;
  return new THREE.ShapeGeometry(
    new THREE.Shape(
      [
        [-length, width / 2],
        [0, 0],
        [-length, -width / 2],
        [-length - thick, -width / 2],
        [-thick, 0],
        [-length - thick, width / 2],
      ].map(([px, py]) => new THREE.Vector2(px, py)),
    ),
  ).translate(x, 0, 0);
}

/** What the arrows are drawn with: a light that runs along them. */
const runningLight = (color: string) =>
  new THREE.ShaderMaterial({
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

export class ConvoyView implements EntityView<Convoy> {
  obj = new THREE.Group();
  private readonly gates: GatePortal[];
  private readonly arrows: THREE.ShaderMaterial;
  private shown = 0;

  constructor(host: ViewHost, e: Convoy) {
    const { color, radius } = e.spec,
      way = new THREE.Group(),
      r = radius * SIZE,
      { apart } = ARROWS;
    // (The far gate is where the convoy is: the way lies behind it, along its x.)
    const count = Math.max(1, Math.floor((e.length - 2 * r) / apart));
    this.arrows = runningLight(color);
    addJoined(
      way,
      this.arrows,
      Array.from({ length: count }, (_, i) => arrowAt(-r - (i + 0.5) * apart)),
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
