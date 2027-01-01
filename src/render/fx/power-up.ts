// How a power-up looks: a dark medallion with an emblem in its colour that says what it does, and
// round it a ring that runs down with the time it has left. While it arrives, a wide ring closes in
// on it. And the ring round a ship that a power-up is still working for, which runs down the same way.
//
// The emblem comes from what the power-up does, so a modded one gets one too.

import * as THREE from 'three';
import { SQ } from './glsl.ts';
import { clamp01, quickening } from '../../maths/curves.ts';
import { shapedRing, type RingShape } from './ring-shape.ts';
import type { Color, PowerUpKind } from '../../config/types.ts';

const EMBLEMS = ['cross', 'bolt', 'shield', 'burst', 'chevrons'] as const;
export type Emblem = (typeof EMBLEMS)[number];

export function emblemOf(what: PowerUpKind): Emblem {
  if (what.crewShare) return 'cross';
  if (what.shieldSeconds) return 'shield';
  if ((what.damageMultiplier ?? 1) > 1) return 'burst';
  if (what.energyShare || (what.regenMultiplier ?? 1) > 1) return 'bolt';
  return 'chevrons';
}

/** How far the picture reaches, in power-up radii: the ring that closes in starts out here. */
const REACH = 4;
/** It blinks for its last few seconds: this many, and this many beats a second as that starts and as it goes. */
const LEAVING_SECONDS = 3;
const LEAVING_BEATS = { start: 1, end: 2.5 } as const;

const VERTEX = /* glsl */ `
varying vec2 vP;
void main() { vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;

/** How much of a ring that runs down clockwise from the top is lit at `p`, with `left` (0 to 1) of it to go. */
const RUNS_DOWN = /* glsl */ `
  float runsDown(vec2 p, float left) { return step(fract(atan(p.x, p.y) / 6.2831853), left); }
`;

/** Distances are in power-up radii: the medallion is 1 across the middle to its edge. */
const FRAGMENT = /* glsl */ `
uniform vec3 color;
uniform float emblem, here, left, dim;
varying vec2 vP;
${SQ}
${RUNS_DOWN}
float triangle(vec2 p, vec2 a, vec2 b, vec2 c) {
  vec2 ab = b - a, bc = c - b, ca = a - c;
  return max(max(dot(p - a, normalize(vec2(ab.y, -ab.x))), dot(p - b, normalize(vec2(bc.y, -bc.x)))), dot(p - c, normalize(vec2(ca.y, -ca.x))));
}
// How far outside the emblem p is (negative inside).
float outsideEmblem(vec2 p) {
  vec2 q = abs(p);
  if (emblem < 0.5) return min(max(q.x - 0.17, q.y - 0.52), max(q.x - 0.52, q.y - 0.17));
  if (emblem < 1.5) return min(triangle(p, vec2(0.16, 0.66), vec2(-0.36, -0.1), vec2(0.1, -0.1)), triangle(p, vec2(-0.16, -0.66), vec2(0.36, 0.1), vec2(-0.1, 0.1)));
  if (emblem < 2.5) return p.y > 0.1 ? max(q.x - 0.45, p.y - 0.48) : length(vec2(q.x + 0.25, p.y - 0.1)) - 0.7;
  if (emblem < 3.5) return (length(p) - 0.42 - 0.2 * cos(8.0 * atan(p.y, p.x))) * 0.6;
  float row = min(abs(p.y + q.x * 0.8 - 0.42), abs(p.y + q.x * 0.8 + 0.08));
  return max(row - 0.13, q.x - 0.46);
}
void main() {
  float r = length(vP);
  float size = max(here, 0.001);
  vec2 p = vP / size;                       // it grows as it arrives
  float at = length(p), soft = 0.05 / size;
  float disc = 1.0 - smoothstep(1.0 - soft, 1.0, at);
  float rim = exp(-sq((at - 0.93) / 0.07));
  float mark = 1.0 - smoothstep(-0.03, 0.04, outsideEmblem(p));
  float glow = exp(-sq(max(at - 1.0, 0.0) / 0.55)) * (1.0 - disc) * 0.45;
  float clock = exp(-sq((at - 1.35) / 0.06)) * runsDown(vP, left);
  // Arriving: a ring closes in from far out.
  float ring = here < 1.0 ? exp(-sq((r - mix(${(REACH - 0.2).toFixed(1)}, 1.35, here)) / 0.09)) * (0.35 + 0.65 * here) : 0.0;
  float light = max(max(rim, mark * 1.25), max(glow, max(clock, ring))) * dim;
  float solid = max(disc * 0.8, max(clock, ring));
  vec3 c = color * light * 1.5 + vec3(0.02, 0.03, 0.07) * disc;
  gl_FragColor = vec4(c, clamp(max(solid, light), 0.0, 1.0) * dim);
}`;

export class PowerUpMedallion {
  mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;

  constructor(what: PowerUpKind, radius: number) {
    this.mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(REACH * 2, REACH * 2),
      new THREE.ShaderMaterial({
        uniforms: {
          color: { value: new THREE.Color(what.color) },
          emblem: { value: EMBLEMS.indexOf(emblemOf(what)) },
          here: { value: 0 },
          left: { value: 1 },
          dim: { value: 1 },
        },
        vertexShader: VERTEX,
        fragmentShader: FRAGMENT,
        transparent: true,
        depthWrite: false,
      }),
    );
    this.mesh.scale.setScalar(radius);
    this.mesh.renderOrder = 4; // over a hazard's marked area
  }

  /** `here`: how much of it has arrived. `t` of its `duration` seconds are left. */
  update(here: number, t: number, duration: number): void {
    const u = this.mesh.material.uniforms;
    u.here.value = here;
    u.left.value = clamp01(t / duration);
    const leaving = Math.min(LEAVING_SECONDS, duration);
    u.dim.value =
      t < leaving ? 0.7 + 0.3 * Math.cos(quickening(leaving - t, leaving, LEAVING_BEATS.start, LEAVING_BEATS.end)) : 1;
  }
}

/** How much brighter than its colour the ring round a ship is. */
export const BOOST_GLOW = 1.4;

const RING_FRAGMENT = /* glsl */ `
uniform vec3 color;
uniform float left, opacity;
varying vec2 vP;
${RUNS_DOWN}
void main() { gl_FragColor = vec4(color * ${BOOST_GLOW.toFixed(1)}, (runsDown(vP, left) * 0.9 + 0.08) * opacity); }`;

/** Round a ship, outside its gauges: how much longer a power-up works for it. */
export class BoostRing {
  mesh: THREE.Mesh<THREE.RingGeometry, THREE.ShaderMaterial>;

  /** `from` and `width` are in arena units, as the shape takes them. */
  constructor(shape: RingShape, from: number, width: number) {
    this.mesh = new THREE.Mesh(
      shapedRing(shape, from, width),
      new THREE.ShaderMaterial({
        uniforms: { color: { value: new THREE.Color() }, left: { value: 1 }, opacity: { value: 1 } },
        vertexShader: VERTEX,
        fragmentShader: RING_FRAGMENT,
        transparent: true,
        depthWrite: false,
      }),
    );
    this.mesh.position.z = -0.5;
    this.mesh.visible = false;
  }

  /** `left` is the share of its time to go, or null when nothing is at work. `angle` is the ship's. */
  update(left: number | null, color: Color, opacity: number, angle: number): void {
    this.mesh.visible = left !== null;
    if (left === null) return;
    this.mesh.rotation.z = -angle; // undo the ship's turn, so it runs down from the top of the screen
    const u = this.mesh.material.uniforms;
    u.color.value.set(color);
    u.left.value = clamp01(left);
    u.opacity.value = opacity;
  }
}
