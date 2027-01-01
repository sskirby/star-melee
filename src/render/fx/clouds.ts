// Flak bursts and the fire behind a hot exhaust: clouds of which there can be dozens at
// once. All those of one kind are one batch, so another costs no draw call. Whoever has one
// adds it afresh in every frame, between `begin` and `end`.
//
//  - flak: a burst (Bastion Carrier's Flak Screen). A hot flash that blooms into a ragged
//    puff of grey smoke, glinting with shrapnel while it hangs.
//  - fire: a lick of the burning trail a hot exhaust leaves.

import type { Point } from '../../sim/space/motion.ts';
import * as THREE from 'three';
import { NOISE } from './fields.ts';
import { sendFirst } from '../particle-pool.ts';
import { rampDown, rampUp } from '../../maths/curves.ts';
import type { Radians } from '../../maths/angles.ts';
import { radians } from '../../maths/angles.ts';

/** What makes one cloud unlike the next: which part of the noise it shows, and how it is turned. */
interface Look {
  color: THREE.Color;
  seed: number;
  turn: Radians;
}
/** Where a cloud is, and how large. */
interface Cloud extends Point {
  radius: number;
  /** Tells it from others. */
  id: number;
}
/** How it is now. `age`: in seconds, and not the match clock, so it looks the same at any point in a match. */
interface Moment {
  age: number;
  fade: number;
  bloom: number;
  heat: number;
}

/** How many a batch has room for at first. It grows when more are there. */
const ROOM = 64;

const VERTEX = /* glsl */ `
  attribute vec4 place, moment, look;
  varying vec2 vUv;
  flat varying vec3 color;
  flat varying float time, fade, bloom, heat, seed;
  void main() {
    vUv = position.xy;
    time = moment.x; fade = moment.y; bloom = moment.z; heat = moment.w;
    color = look.rgb; seed = look.a;
    float c = cos(place.w), s = sin(place.w);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(place.xy + mat2(c, s, -s, c) * position.xy * place.z, 0.0, 1.0);
  }
`;

/** The start of each cloud's fragment shader: what the batch says of the cloud. */
const CLOUD = /* glsl */ `
  varying vec2 vUv;
  flat varying vec3 color;
  flat varying float time, fade, bloom, heat, seed;
  ${NOISE}
`;

/** The smoke of a flak burst: grey, ragged, normally blended so it dims what is behind. */
const FLAK_SMOKE = /* glsl */ `
  ${CLOUD}
  void main() {
    float r = length(vUv);
    if (r > 1.0) discard;
    vec2 p = vUv * 2.6 + seed;
    // Billows roll outward and curl as the puff spreads.
    vec2 q = vec2(fbm(p - vUv * time * 0.6), fbm(p + vec2(3.1, 7.7) + time * 0.3));
    float n = fbm(p + 1.8 * q);
    // The puff grows from a knot to its full size, its edge torn up by the noise.
    float edge = bloom * (0.62 + 0.38 * n);
    float body = 1.0 - smoothstep(edge * 0.55, edge, r);
    float a = body * smoothstep(0.25, 0.6, n + 0.15) * fade;
    // Warm-lit grey, darker at the heart, the ability's colour on the rims.
    vec3 grey = mix(vec3(0.20, 0.18, 0.17), vec3(0.50, 0.46, 0.42), smoothstep(0.35, 0.8, n));
    vec3 c = mix(grey, color * 0.6, 0.25 * smoothstep(edge * 0.4, edge, r));
    gl_FragColor = vec4(c, a * 0.85);
  }
`;

/** The flash at the heart of the burst and the shrapnel glinting in the cloud: drawn additively. */
const FLAK_FIRE = /* glsl */ `
  ${CLOUD}
  void main() {
    float r = length(vUv);
    if (r > 1.0) discard;
    vec2 p = vUv * 3.0 + seed;
    float n = fbm(p + time * 0.8);
    // A fireball that is white at first, then orange, and gone in a moment.
    float core = (1.0 - smoothstep(0.0, bloom * 0.45, r)) * smoothstep(0.3, 0.7, n);
    vec3 fire = mix(vec3(1.0, 0.35, 0.05), vec3(1.0, 0.8, 0.45), heat) * core * heat * 1.4;
    // Glinting shrapnel all through the cloud while it is dangerous.
    vec2 cell = floor((vUv + 1.0) * 14.0);
    float h = hash(cell + seed);
    vec2 inCell = fract((vUv + 1.0) * 14.0) - 0.5;
    float glint = step(0.88, h) * smoothstep(0.22, 0.0, length(inCell))
      * (0.5 + 0.5 * sin(time * (14.0 + 20.0 * h) + h * 40.0))
      * (1.0 - smoothstep(bloom * 0.6, bloom * 0.85, r));
    vec3 c = fire + mix(color, vec3(1.0), 0.4) * glint * 1.8;
    gl_FragColor = vec4(c * fade, 1.0);
  }
`;

const FIRE = /* glsl */ `
  ${CLOUD}
  void main() {
    float r = length(vUv);
    float lick = fbm(vUv * 2.6 + vec2(seed, seed * 1.7 - time * 1.6));
    float body = smoothstep(0.95, 0.15, r + (lick - 0.45) * 0.9);
    vec3 c = mix(color, vec3(1.0, 0.85, 0.5), heat * body * 0.7);
    gl_FragColor = vec4(c * (0.5 + 0.7 * lick + 0.6 * heat), body * fade);
  }`;

/** Flat clouds that are all drawn with one shader, in one draw call. */
export class CloudBatch {
  root: THREE.Object3D;
  /** Made when the first cloud comes. */
  mesh?: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  live = 0;
  private fragmentShader: string;
  private blending: THREE.Blending;
  private renderOrder: number;
  private z: number;
  /** x, y, half its width and its turn; its `Moment`; its colour and seed: four numbers each, for each cloud. */
  private numbers: Record<'place' | 'moment' | 'look', Float32Array> = {
    place: new Float32Array(ROOM * 4),
    moment: new Float32Array(ROOM * 4),
    look: new Float32Array(ROOM * 4),
  };
  private box = new THREE.Box2();
  private at = new THREE.Vector2();
  private widest = 0;

  constructor(root: THREE.Object3D, fragmentShader: string, blending: THREE.Blending, renderOrder = 0, z = 0) {
    this.root = root;
    this.fragmentShader = fragmentShader;
    this.blending = blending;
    this.renderOrder = renderOrder;
    this.z = z;
  }

  begin(): void {
    this.live = this.widest = 0;
    this.box.makeEmpty();
  }

  add(x: number, y: number, reach: number, { color, seed, turn }: Look, { age, fade, bloom, heat }: Moment): void {
    const i = this.live++ * 4;
    if (i === this.numbers.place.length)
      this.numbers = {
        place: twice(this.numbers.place),
        moment: twice(this.numbers.moment),
        look: twice(this.numbers.look),
      };
    const { place, moment, look } = this.numbers;
    place[i] = x;
    place[i + 1] = y;
    place[i + 2] = reach;
    place[i + 3] = turn;
    moment[i] = age;
    moment[i + 1] = fade;
    moment[i + 2] = bloom;
    moment[i + 3] = heat;
    look[i] = color.r;
    look[i + 1] = color.g;
    look[i + 2] = color.b;
    look[i + 3] = seed;
    this.box.expandByPoint(this.at.set(x, y));
    this.widest = Math.max(this.widest, reach);
  }

  end(): void {
    const { live } = this;
    if (this.mesh) this.mesh.visible = live > 0;
    if (!live) return;
    const { geometry } = (this.mesh ??= this.make());
    if (geometry.attributes.place.array !== this.numbers.place) this.hold(geometry); // it has grown
    geometry.instanceCount = live;
    for (const name of ['place', 'moment', 'look'])
      sendFirst(geometry.attributes[name] as THREE.InstancedBufferAttribute, live);
    const { min, max } = this.box,
      sphere = (geometry.boundingSphere ??= new THREE.Sphere());
    sphere.center.set((min.x + max.x) / 2, (min.y + max.y) / 2, 0);
    sphere.radius = min.distanceTo(max) / 2 + this.widest * Math.SQRT2; // (out to a square's corners)
  }

  clear(): void {
    this.begin();
    this.end();
  }

  private make(): NonNullable<CloudBatch['mesh']> {
    const geometry = new THREE.InstancedBufferGeometry(),
      square = new THREE.PlaneGeometry(2, 2);
    geometry.setIndex(square.index);
    geometry.setAttribute('position', square.attributes.position);
    this.hold(geometry);
    const { fragmentShader, blending } = this;
    const mesh = new THREE.Mesh(
      geometry,
      new THREE.ShaderMaterial({
        vertexShader: VERTEX,
        fragmentShader,
        transparent: true,
        depthWrite: false,
        blending,
      }),
    );
    mesh.renderOrder = this.renderOrder;
    mesh.position.z = this.z;
    this.root.add(mesh);
    return mesh;
  }

  /** Let the shape read the numbers there are now, in place of any it had. */
  private hold(geometry: THREE.InstancedBufferGeometry): void {
    geometry.dispose(); // (or three.js goes on with its copies of the old ones, and draws no more than they had)
    for (const [name, array] of Object.entries(this.numbers))
      geometry.setAttribute(name, new THREE.InstancedBufferAttribute(array, 4).setUsage(THREE.DynamicDrawUsage));
  }
}

function twice(old: Float32Array): Float32Array {
  const more = new Float32Array(old.length * 2);
  more.set(old);
  return more;
}

/** How far the flak cloud's picture reaches past its hit radius (ragged edges). */
const FLAK_EXTENT = 1.25;
/** How much wider than the fire that burns its picture is, as its edge is ragged and fades out. */
const FIRE_EXTENT = 1.7;

/** A hair nearer than the plane the ships are in, so that the fire goes over what glass they have. */
const OVER_SHIPS = 0.01;

/** Every such cloud in the arena. */
export class Clouds {
  smoke: CloudBatch;
  flash: CloudBatch;
  flames: CloudBatch;

  constructor(root: THREE.Object3D) {
    // The smoke goes down before every other see-through thing (sparks, flashes,
    // shot glows), so it dims the space behind it but never the burst in it.
    this.smoke = new CloudBatch(root, FLAK_SMOKE, THREE.NormalBlending, -1);
    this.flash = new CloudBatch(root, FLAK_FIRE, THREE.AdditiveBlending, 2);
    this.flames = new CloudBatch(root, FIRE, THREE.AdditiveBlending, 0, OVER_SHIPS);
  }

  private get all(): CloudBatch[] {
    return [this.smoke, this.flash, this.flames];
  }

  /** A new frame: none are there until they are added. */
  begin(): void {
    for (const b of this.all) b.begin();
  }

  /** All of this frame's have been added. */
  end(): void {
    for (const b of this.all) b.end();
  }

  clear(): void {
    for (const b of this.all) b.clear();
  }

  /** `age`: seconds since it burst. `life`: 0 then, 1 at its end. */
  flak({ x, y, radius, id }: Cloud, color: THREE.Color, age: number, life: number): void {
    const look = { color, seed: (id % 89) * 1.71, turn: radians((id % 13) * 0.48) },
      reach = radius * FLAK_EXTENT;
    // Bursts to full size almost at once, then thins out and fades.
    const moment = {
      age,
      fade: rampUp(1 - life, 0.45),
      bloom: 0.45 + 0.55 * rampUp(life, 0.1),
      heat: rampDown(life, 0.12),
    };
    this.smoke.add(x, y, reach, look, moment);
    this.flash.add(x, y, reach, look, moment);
  }

  /** As with `flak`. */
  fire({ x, y, radius, id }: Cloud, color: THREE.Color, age: number, life: number): void {
    this.flames.add(
      x,
      y,
      radius * FIRE_EXTENT,
      { color, seed: (id % 97) * 1.37, turn: radians(0) },
      { age, fade: 0.75 * rampUp(1 - life, 0.6), bloom: 1, heat: rampDown(life, 0.35) },
    );
  }
}
