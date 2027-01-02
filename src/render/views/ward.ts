// A ship to protect (src/sim/missions/ward.ts): the hull of an ordinary ship, a ring round it that closes as its jump drive powers up,
// a small bar of how much it can still take, and the path of every rock that will hit it: a dashed line, in a faint lane as
// wide as the rock, that ends in a circle where it will hit. How many seconds each takes is text on the page (src/render/rock-marks.ts).

import * as THREE from 'three';
import { clamp01 } from '../../maths/curves.ts';
import { FULL_TURN, QUARTER_TURN } from '../../maths/angles.ts';
import { freeTree } from '../dispose.ts';
import { BEAM_HEIGHT } from '../fx/beams.ts';
import { buildShipModel, type ShipModel } from '../models/models.ts';
import { markHue, nearness } from '../rock-marks.ts';
import { fromNow, type Incoming } from '../../sim/asteroid/forecast.ts';
import { incoming } from '../../sim/missions/ward.ts';
import { healthBar } from './health-bar.ts';
import type { EntityView, ViewHost } from './view.ts';
import type { Arena } from '../../sim/space/arena.ts';
import type { Point } from '../../sim/space/motion.ts';
import type { Ward, World } from '../../sim/world/world.ts';
import { hot } from '../fx/shaders.ts';

/** The bar, in radii of the ship: how wide and high it is, and how far below the middle. */
const BAR = { width: 1.9, height: 0.13, below: 1.75 };
/** The ring: how far out it is and how thick, in radii of the ship, and of how many pieces it is made. */
const RING = { out: 1.5, width: 0.05, pieces: 120 };
/** It shows over the ships that pass, and the marks do over everything there. */
const IN_FRONT = 10,
  MARKS_IN_FRONT = 9;
/** How long a forecast is used, in seconds. */
const FRESH = 0.1;
/** The most rocks marked at once, and the most points of each one's path that are drawn. */
const MOST = 12,
  POINTS = 64;
/** Two for each point, and the corners of the circle at the end. */
const VERTICES = MOST * (POINTS * 2 + 4);

/**
 * aAlong: how far it is from there to where the path ends, in arena units. aSide: how far off the line, from -1 to 1 lane.
 * aRock: the rock's radius, how near it is (0 to 1), and 1 for the circle at the end.
 */
const VERTEX = /* glsl */ `
attribute float aAlong, aSide; attribute vec3 aRock, aColor;
varying float vAlong, vSide; varying vec3 vRock, vColor;
void main() {
  vAlong = aAlong; vSide = aSide * aRock.x; vRock = aRock; vColor = aColor;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

/** Lines keep their thickness on the screen, and the lane is as wide as the rock. */
const FRAGMENT = /* glsl */ `
uniform float uTime;
varying float vAlong, vSide; varying vec3 vRock, vColor;
void main() {
  float r = vRock.x, soon = vRock.y, alpha;
  if (vRock.z > 0.5) {
    float from = length(vec2(vAlong, vSide)), px = fwidth(from);
    alpha = 1.0 - smoothstep(1.0, 2.2, abs(from - r + 2.5 * px) / px);
  } else {
    float px = max(fwidth(vSide), 1e-4), side = abs(vSide);
    float lane = 0.08 + 0.12 * soon;
    float edge = (0.35 + 0.4 * soon) * smoothstep(2.2, 1.2, (r - side) / px);
    float dash = step(mod(vAlong / px + uTime * 60.0, 24.0), 14.0);
    float line = (0.55 + 0.45 * soon) * dash * (1.0 - smoothstep(1.0 + soon, 2.0 + soon, side / px));
    alpha = max(max(lane, edge), line);
  }
  if (alpha < 0.004) discard;
  gl_FragColor = vec4(vColor, alpha);
}`;

/** The paths of all the rocks, as one mesh. */
class Lanes {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly data = {
    position: new Float32Array(VERTICES * 3),
    aAlong: new Float32Array(VERTICES),
    aSide: new Float32Array(VERTICES),
    aRock: new Float32Array(VERTICES * 3),
    aColor: new Float32Array(VERTICES * 3),
  };
  private readonly index = new Uint16Array(MOST * (POINTS * 6 + 6));
  private readonly color = new THREE.Color();
  private vertices = 0;
  private corners = 0;

  constructor(reach: number) {
    const shape = new THREE.BufferGeometry();
    for (const [name, array] of Object.entries(this.data))
      shape.setAttribute(
        name,
        new THREE.BufferAttribute(array, array.length / VERTICES).setUsage(THREE.DynamicDrawUsage),
      );
    shape.setIndex(new THREE.BufferAttribute(this.index, 1).setUsage(THREE.DynamicDrawUsage));
    shape.boundingSphere = new THREE.Sphere(new THREE.Vector3(), reach);
    this.mesh = new THREE.Mesh(
      shape,
      new THREE.ShaderMaterial({
        uniforms: { uTime: { value: 0 } },
        vertexShader: VERTEX,
        fragmentShader: FRAGMENT,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        depthTest: false,
      }),
    );
    this.mesh.renderOrder = MARKS_IN_FRONT;
    this.mesh.visible = false;
  }

  /** Draw these, seen from the ship at `e`. */
  show(rocks: readonly Incoming[], e: Point, world: World): void {
    this.vertices = this.corners = 0;
    let reach = 0;
    for (const one of rocks) reach = Math.max(reach, this.addLane(one, e, world));
    const { geometry } = this.mesh;
    for (const name of Object.keys(this.data)) geometry.getAttribute(name).needsUpdate = true;
    geometry.index!.needsUpdate = true;
    geometry.setDrawRange(0, this.corners);
    geometry.boundingSphere!.radius = reach;
    this.mesh.visible = rocks.length > 0;
  }

  /** Returns how far from the ship it goes. */
  private addLane({ asteroid: rock, seconds, path }: Incoming, e: Point, { arena }: World): number {
    const at = traceBack(arena, e, path);
    const soon = nearness(seconds),
      { r } = rock;
    this.color.setHSL(markHue(seconds) / 360, 1, 0.6);
    let along = 0,
      reach = 0;
    at.forEach((p, i) => {
      const a = at[Math.max(0, i - 1)],
        b = at[Math.min(at.length - 1, i + 1)],
        d = Math.hypot(b.x - a.x, b.y - a.y) || 1,
        nx = -(b.y - a.y) / d,
        ny = (b.x - a.x) / d;
      if (i) along += Math.hypot(p.x - a.x, p.y - a.y);
      reach = Math.max(reach, Math.hypot(p.x, p.y) + r);
      for (const side of [-1, 1]) this.corner(p.x + nx * r * side, p.y + ny * r * side, along, side, [r, soon, 0]);
      if (i) this.quad(this.vertices - 4);
    });
    this.addCircle(at[0], r, soon);
    return reach;
  }

  /** Where the rock will hit. */
  private addCircle(end: Point, r: number, soon: number): void {
    for (const [dx, dy] of [
      [-1, -1],
      [-1, 1],
      [1, -1],
      [1, 1],
    ])
      this.corner(end.x + dx * r, end.y + dy * r, dx * r, dy, [r, soon, 1]);
    this.quad(this.vertices - 4);
  }

  /** One corner of a stretch of the path, or of the circle at its end: where it is, how far along and to which side of the middle, and what the shader is told of the rock. */
  private corner(
    x: number,
    y: number,
    along: number,
    side: number,
    rock: readonly [r: number, soon: number, inCircle: 0 | 1],
  ): void {
    const { position, aAlong, aSide, aRock, aColor } = this.data,
      i = this.vertices++;
    position.set([x, y, BEAM_HEIGHT], i * 3);
    aAlong[i] = along;
    aSide[i] = side;
    aRock.set(rock, i * 3);
    this.color.toArray(aColor, i * 3);
  }

  /** The four corners from this one on. */
  private quad(from: number): void {
    this.index.set([from, from + 1, from + 2, from + 2, from + 1, from + 3], this.corners);
    this.corners += 6;
  }

  tick(time: number): void {
    this.mesh.material.uniforms.uTime.value = time;
  }
}

/** A path from where it ends back to the rock, in no more points than are drawn, as seen from `e`: each the short way from the one before. */
function traceBack(arena: Arena, e: Point, path: readonly Point[]): Point[] {
  const step = Math.max(1, Math.ceil(path.length / (POINTS - 1))),
    at: Point[] = [];
  let last = path[path.length - 1],
    x = arena.dx(e, last),
    y = arena.dy(e, last);
  for (let i = path.length - 1; ; i = Math.max(0, i - step)) {
    x += arena.dx(last, path[i]);
    y += arena.dy(last, path[i]);
    last = path[i];
    at.push({ x, y });
    if (!i) return at;
  }
}

export class WardView implements EntityView<Ward> {
  obj = new THREE.Group();
  hull = new THREE.Group();
  /** What will hit it, as last forecast, and when that was (World.time). */
  rocks: Incoming[] = [];
  private seen = -Infinity;
  private readonly model: ShipModel;
  private readonly left: THREE.Mesh;
  private readonly ring: THREE.Mesh<THREE.RingGeometry>;
  readonly lanes: Lanes;

  constructor(host: ViewHost, e: Ward) {
    this.model = buildShipModel({ ...e.look, radius: e.r, secondary: undefined });
    this.hull.add(this.model.root);
    for (const f of this.model.flames) f.visible = false; // (it doesn't go anywhere)
    const { color } = e.spec,
      { back, left } = healthBar(BAR, e.r, color, IN_FRONT),
      track = ringRound(e.r, { color, opacity: 0.15 });
    this.left = left;
    this.ring = ringRound(e.r, { color: hot(color, 1.6), opacity: 0.9 });
    this.lanes = new Lanes(e.r);
    this.obj.add(this.hull, track, this.ring, back, left, this.lanes.mesh);
    host.root.add(this.obj);
  }

  /** The replay jumps: the same ship, with another forecast. */
  cut(): void {
    this.seen = -Infinity;
  }

  update(e: Ward, world: World): void {
    this.hull.rotation.z = e.angle;
    this.model.update(world.time);
    this.left.scale.x = clamp01(e.hp / e.maxHp) || 0.001;
    this.closeRing(world);
    if (this.isStale(world)) this.forecast(world);
    this.lanes.show(this.marked(world), e, world);
    this.lanes.tick(world.time);
  }

  /** The ring closes as the jump drive powers up. */
  private closeRing(world: World): void {
    const done = world.decided || !world.holdOut ? 1 : clamp01(world.time / world.holdOut.seconds);
    this.ring.geometry.setDrawRange(0, Math.round(RING.pieces * done) * 6);
  }

  private isStale({ time, endTimer }: World): boolean {
    return time < this.seen || time - this.seen >= FRESH || endTimer !== null;
  }

  private forecast(world: World): void {
    this.seen = world.time;
    this.rocks = incoming(world).slice(0, MOST);
  }

  /** What will hit it, from where each rock is now. */
  marked(world: World): Incoming[] {
    return this.rocks
      .filter(({ asteroid: rock }) => rock.alive)
      .map((one) => fromNow(world, one, world.time - this.seen));
  }

  dispose(): void {
    freeTree(this.obj);
  }
}

/** A ring round a ship with radius `r`, drawn clockwise from the top. */
const ringRound = (r: number, look: THREE.MeshBasicMaterialParameters) =>
  new THREE.Mesh(
    new THREE.RingGeometry(r * RING.out, r * (RING.out + RING.width), RING.pieces, 1, QUARTER_TURN, -FULL_TURN),
    new THREE.MeshBasicMaterial({ ...look, transparent: true, depthWrite: false, side: THREE.BackSide }),
  );
