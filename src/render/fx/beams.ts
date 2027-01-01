// How beams, held beams, light walls and the Grabba Klaw's chain are drawn.
//
// Every beam is a ribbon: a flat strip that follows a path (straight, a jagged
// lightning bolt, or a whipping tendril), shaded by one shader that draws a hot
// core, a soft glow, and optional ripples, travelling bands, twisting strands
// and crackle. A look (`look` on a beam or channel ability) picks those knobs
// from LOOKS / HELD_LOOKS below, so a mod can give its beam any of them.

import * as THREE from 'three';
import type { Projectile, Ship, Wall } from '../../sim/world/entities.ts';
import type { ChannelAbility, Color } from '../../config/types.ts';
import { BEAM_GLOW, BOLT_TAPER, TENDRIL, tendrilRibbon, tendrilWave } from '../../sim/space/beam-shape.ts';
import { angleOf, normAngle, radians, turned, type Radians } from '../../maths/angles.ts';
import { freeMaterial, markShared } from '../dispose.ts';
import type { Arena } from '../../sim/space/arena.ts';
import { approach, flicker, lerp, wave } from '../../maths/curves.ts';
import { Emission } from '../emission.ts';
import type { SpawnParticles } from '../particle-pool.ts';
import type { Point } from '../../sim/space/motion.ts';
import { lookUp } from '../../maths/util.ts';
import { CLAW_EYE, CLAW_HEIGHT, CLAW_SCALE } from '../models/claw-shape.ts';

/** How an instant beam looks. Widths are in multiples of the beam's width. */
export interface BeamStyle {
  /** Half-width of the soft glow around the core. */
  glow: number;
  /** Share of the half-width that is bright core (0..1). */
  core: number;
  /** How far the core goes toward white (0..1). */
  white: number;
  /** The core snakes sideways: [wavelength, speed, amplitude in core widths]. */
  ripple?: [number, number, number];
  /** Bright bands running along it: [spacing, speed (negative runs back to the ship), strength 0..1]. */
  bands?: [number, number, number];
  /** Strands twisting around the core: [count, wavelength, spin speed]. */
  strands?: [number, number, number];
  /** Flickering, jittering core (0..1). */
  crackle?: number;
  /** The path: a straight line, a forking lightning bolt, or a whipping tendril. */
  shape?: 'straight' | 'lightning' | 'tendril';
  /** How long it lasts, in multiples of the ability's duration, and at least `minLife` seconds. */
  life: number;
  minLife?: number;
  /** Flare at the emitter and at the far end, in beam widths. */
  muzzle: number;
  impact: number;
  /** Specks of light shed along the beam. */
  dust?: number;
  dustColor?: Color;
  /** Brightness of the afterglow (below 1 for beams fired every frame, like a sweep, that stack up). */
  dim?: number;
}

/** Instant beams, by `look`. */
export const LOOKS: Record<string, BeamStyle> = {
  // Default: a crisp laser with a white-hot core.
  laser: { glow: BEAM_GLOW.laser, core: 0.22, white: 0.85, life: 2, muzzle: 6, impact: 5 },
  // Starfleet-style phaser: a rippling core inside a thick glowing sheath.
  phaser: {
    glow: BEAM_GLOW.phaser,
    core: 0.24,
    white: 0.7,
    ripple: [38, 900, 0.5],
    bands: [26, 700, 0.25],
    life: 2.2,
    muzzle: 8,
    impact: 6,
  },
  // A pulsed lance: bright beads racing out to the target.
  pulsar: { glow: BEAM_GLOW.pulsar, core: 0.26, white: 0.8, bands: [30, 1400, 0.85], life: 2.2, muzzle: 6, impact: 6 },
  // Ion cannon: a heavy beam wrapped in rings of charge.
  ion: {
    glow: BEAM_GLOW.ion,
    core: 0.24,
    white: 0.75,
    bands: [20, 900, 0.55],
    crackle: 0.25,
    life: 2.4,
    muzzle: 8,
    impact: 8,
    dust: 6,
  },
  // Flash rifle: an icy beam that sheds frost.
  frost: {
    glow: BEAM_GLOW.frost,
    core: 0.2,
    white: 0.95,
    crackle: 0.35,
    life: 2.2,
    muzzle: 6,
    impact: 7,
    dust: 10,
    dustColor: '#f0fbff',
  },
  // Point-of-View Gun: two strands twisting around a thin core.
  helix: {
    glow: BEAM_GLOW.helix,
    core: 0.14,
    white: 0.8,
    strands: [2, 46, 30],
    life: 2.4,
    muzzle: 6,
    impact: 7,
    dust: 4,
    dustColor: '#ffd0f0',
  },
  // Gauss flayer: crackling green energy, stripped matter flowing back to the ship.
  gauss: {
    glow: BEAM_GLOW.gauss,
    core: 0.2,
    white: 0.6,
    bands: [18, -700, 0.6],
    crackle: 0.7,
    life: 2.4,
    muzzle: 6,
    impact: 7,
    dust: 8,
  },
  // Point-defense: quick, thin tracers.
  tracer: { glow: BEAM_GLOW.tracer, core: 0.24, white: 0.9, life: 1.3, muzzle: 4, impact: 3 },
  // Psionic arc: a forking lightning bolt that flickers.
  lightning: {
    glow: BEAM_GLOW.lightning,
    core: 0.2,
    white: 0.9,
    crackle: 0.2,
    shape: 'lightning',
    life: 2.6,
    muzzle: 7,
    impact: 7,
  },
  // Siphon tendril: a living tendril that whips out and drinks crew back.
  tendril: {
    glow: TENDRIL.glow,
    core: 0.4,
    white: 0.25,
    bands: [22, -260, 0.7],
    strands: [1, 30, 14],
    shape: 'tendril',
    life: 3,
    minLife: 0.34,
    muzzle: 4,
    impact: 5,
  },
  // Slicing beam: a blade whose afterglow paints the arc it swept.
  slice: { glow: BEAM_GLOW.slice, core: 0.07, white: 0.9, life: 2, minLife: 0.3, muzzle: 4, impact: 4, dim: 0.13 },
};

/** Held beams (channel abilities), by `look`. */
export const HELD_LOOKS = ['tractor', 'web', 'projector', 'phaser'] as const;

// ---------------------------------------------------------------- the ribbon shader

const VERTEX = /* glsl */ `
attribute float aS;
attribute float aV;
uniform float uSScale, uWave, uWaveLen, uWaveSpeed, uTime, uLen;
varying float vS;
varying float vV;
void main() {
  vS = aS * uSScale;
  vV = aV;
  vec3 p = position;
  // A sideways wave that is pinned at both ends (tendrils).
  float env = sin(3.14159 * clamp(vS / uLen, 0.0, 1.0));
  p.y += uWave * env * sin(vS / uWaveLen * 6.2832 - uTime * uWaveSpeed);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}`;

const FRAGMENT = /* glsl */ `
uniform vec3 uColor;
uniform float uOpacity, uCoreK, uTime, uLen, uReach, uCore, uWhite, uCrackle, uSeed, uEnds, uGlow;
uniform vec3 uRipple, uBands, uStrands;
varying float vS;
varying float vV;
float hash(float n) { return fract(sin(n) * 43758.5453); }
float noise(float x) { float i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f); return mix(hash(i + uSeed), hash(i + 1.0 + uSeed), f); }
void main() {
  if (vS > uReach) discard;
  float s = vS;
  float center = 0.0;
  if (uRipple.z > 0.0) center += uRipple.z * uCore * sin(s / uRipple.x * 6.2832 - uTime * uRipple.y);
  if (uCrackle > 0.0) center += uCrackle * uCore * 2.0 * (noise(s * 0.09 + uTime * 37.0) - 0.5);
  float d = abs(vV - center);
  float core = smoothstep(uCore, uCore * 0.3, d) * uCoreK;
  float glow = exp(-d * d * 5.0) * uGlow;
  float strands = 0.0;
  for (int i = 0; i < 3; i++) {
    if (float(i) >= uStrands.x) break;
    float ph = s / uStrands.y * 6.2832 - uTime * uStrands.z + float(i) * 6.2832 / uStrands.x;
    strands += smoothstep(0.13, 0.0, abs(vV - 0.55 * sin(ph))) * (0.55 + 0.45 * cos(ph));
  }
  float bands = 1.0;
  if (uBands.z > 0.0) bands = 1.0 - uBands.z + uBands.z * 2.2 * pow(0.5 + 0.5 * sin((s - uTime * uBands.y) / uBands.x * 6.2832), 3.0);
  float flick = uCrackle > 0.0 ? 1.0 - uCrackle * 0.5 + uCrackle * noise(s * 0.04 - uTime * 50.0) : 1.0;
  float end = min(uLen, uReach);
  float ends = mix(1.0, smoothstep(0.0, 5.0, s) * smoothstep(end + 1.0, end - 8.0, s), uEnds);
  vec3 col = mix(uColor, vec3(1.0), clamp(core * uWhite, 0.0, 1.0)) * ((core * 2.4 + glow) * bands * flick + strands * 1.1 * uCoreK);
  gl_FragColor = vec4(col * uOpacity * ends, 1.0);
}`;

type Uniforms = Record<string, THREE.IUniform>;

/** A fresh ribbon material (each beam fades on its own, so each has its own uniforms). */
export function beamMaterial(color: Color, style: Partial<BeamStyle> = {}): THREE.ShaderMaterial {
  const u: Uniforms = {
    uColor: { value: new THREE.Color(color) },
    uOpacity: { value: 1 },
    uCoreK: { value: 1 },
    uGlow: { value: 0.6 },
    uTime: { value: 0 },
    uLen: { value: 1 },
    uReach: { value: 1e9 },
    uSScale: { value: 1 },
    uCore: { value: style.core ?? 0.22 },
    uWhite: { value: style.white ?? 0.8 },
    uCrackle: { value: style.crackle ?? 0 },
    uSeed: { value: Math.random() * 100 },
    uEnds: { value: 1 },
    uRipple: { value: new THREE.Vector3(...(style.ripple ?? [1, 0, 0])) },
    uBands: { value: new THREE.Vector3(...(style.bands ?? [1, 0, 0])) },
    uStrands: { value: new THREE.Vector3(...(style.strands ?? [0, 1, 0])) },
    uWave: { value: 0 },
    uWaveLen: { value: 60 },
    uWaveSpeed: { value: 0 },
  };
  return new THREE.ShaderMaterial({
    uniforms: u,
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}

/** A strip of up to `n` points, laid along a path with layRibbon. */
export function ribbonGeometry(n: number): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 6), 3));
  g.setAttribute('aS', new THREE.BufferAttribute(new Float32Array(n * 2), 1));
  const v = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    v[i * 2] = -1;
    v[i * 2 + 1] = 1;
  }
  g.setAttribute('aV', new THREE.BufferAttribute(v, 1));
  const idx: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    const a = i * 2;
    idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  g.setIndex(idx);
  return g;
}

/** Lay a ribbon along points [x0, y0, x1, y1, ...]; hw(s, total) is its half-width s units along. */
export function layRibbon(g: THREE.BufferGeometry, pts: number[], hw: (s: number, total: number) => number): number {
  const n = pts.length / 2;
  const pos = g.attributes.position as THREE.BufferAttribute,
    sa = g.attributes.aS as THREE.BufferAttribute;
  let total = 0;
  for (let i = 1; i < n; i++) total += Math.hypot(pts[i * 2] - pts[i * 2 - 2], pts[i * 2 + 1] - pts[i * 2 - 1]);
  let s = 0;
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - 1),
      b = Math.min(n - 1, i + 1);
    let tx = pts[b * 2] - pts[a * 2],
      ty = pts[b * 2 + 1] - pts[a * 2 + 1];
    const tl = Math.hypot(tx, ty) || 1;
    tx /= tl;
    ty /= tl;
    if (i > 0) s += Math.hypot(pts[i * 2] - pts[i * 2 - 2], pts[i * 2 + 1] - pts[i * 2 - 1]);
    const w = hw(s, total);
    pos.setXYZ(i * 2, pts[i * 2] + ty * w, pts[i * 2 + 1] - tx * w, 0);
    pos.setXYZ(i * 2 + 1, pts[i * 2] - ty * w, pts[i * 2 + 1] + tx * w, 0);
    sa.setX(i * 2, s);
    sa.setX(i * 2 + 1, s);
  }
  g.setDrawRange(0, (n - 1) * 6);
  pos.needsUpdate = sa.needsUpdate = true;
  // So that a copy of the arena that the ribbon isn't in view of doesn't draw it.
  g.computeBoundingSphere();
  return total;
}

/** A straight ribbon from (0, 0) to (len, 0) in `segs` steps, `hw` wide. */
function straight(len: number, segs: number): number[] {
  const p: number[] = [];
  for (let i = 0; i <= segs; i++) p.push((len * i) / segs, 0);
  return p;
}

/** A jagged bolt from one point to another by midpoint displacement: x and y of each corner in turn. */
export function boltPath(
  ends: readonly [x0: number, y0: number, x1: number, y1: number],
  rng: () => number,
  rough = 0.32,
  levels = 5,
): number[] {
  let pts: number[] = [...ends];
  for (let l = 0; l < levels; l++) {
    const next: number[] = [];
    for (let i = 0; i < pts.length - 2; i += 2) {
      const ax = pts[i],
        ay = pts[i + 1],
        bx = pts[i + 2],
        by = pts[i + 3];
      const dx = bx - ax,
        dy = by - ay,
        len = Math.hypot(dx, dy) || 1;
      const off = (rng() - 0.5) * len * rough;
      next.push(ax, ay, (ax + bx) / 2 - (dy / len) * off, (ay + by) / 2 + (dx / len) * off);
    }
    next.push(pts[pts.length - 2], pts[pts.length - 1]);
    pts = next;
  }
  return pts;
}

// ---------------------------------------------------------------- the effects

/** What the renderer needs from its owner. */
export interface FxHost {
  root: THREE.Object3D;
  sprite: THREE.Texture;
  rng: () => number;
  particles: SpawnParticles;
  arena: Arena;
  /** How long to draw a beam that the simulation ended after `length`, at the edge of the thing with the id `on`, so that it reaches it. */
  toHull: (on: number | null | undefined, x: number, y: number, angle: number, length: number) => number;
}

/** A short-lived effect, run by the renderer's effect list. */
export interface BeamEffect {
  obj: THREE.Object3D;
  duration: number;
  update: (k: number) => void;
  dispose: () => void;
}

/** How high above the arena a beam is drawn. */
export const BEAM_HEIGHT = 6;
/** And a held one that pulls or holds its target. */
const PULL_HEIGHT = 2;

/** The fields of a 'beam' event this needs. */
export interface BeamShot {
  x: number;
  y: number;
  angle: number;
  length: number;
  color: Color;
  width: number;
  duration: number;
  look?: string;
  arc?: boolean;
  flash?: boolean;
}

function flare(host: FxHost, color: Color, size: number): THREE.Sprite {
  const s = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: host.sprite,
      color: new THREE.Color(color).multiplyScalar(2.2),
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  s.scale.setScalar(size);
  return s;
}

/** An instant beam (or a chain arc) from a 'beam' event, drawn in the shot's look. */
export function instantBeam(host: FxHost, e: BeamShot): BeamEffect {
  const style = lookUp(LOOKS, e.look ?? 'laser') ?? LOOKS.laser;
  const g = new THREE.Group();
  g.position.set(e.x, e.y, BEAM_HEIGHT);
  g.rotation.z = e.angle;
  const mat = beamMaterial(e.color, style);
  const u = mat.uniforms;
  const len = Math.max(1, e.length);
  const hw = e.width * style.glow;
  u.uLen.value = len;
  const geos: THREE.BufferGeometry[] = [];
  const ribbon = (n: number) => {
    const geo = ribbonGeometry(n);
    geos.push(geo);
    g.add(new THREE.Mesh(geo, mat));
    return geo;
  };
  const tendril = style.shape === 'tendril',
    relay = style.shape === 'lightning' ? boltStriker(ribbon, len, hw, host.rng) : null;
  if (tendril) layTendril(ribbon(48), u, len, e.width);
  else if (style.shape !== 'lightning') {
    const steps = e.look === 'slice' || style.ripple || style.bands ? 23 : 1;
    layRibbon(ribbon(steps + 1), straight(len, steps), () => hw);
  }

  const muzzleSize = e.width * style.muzzle,
    impactSize = e.width * style.impact;
  const muzzle = e.arc && !e.flash ? null : flare(host, e.color, muzzleSize);
  const impact = flare(host, e.color, impactSize);
  impact.position.x = len;
  if (muzzle) g.add(muzzle);
  g.add(impact);
  host.root.add(g);

  const duration = Math.max(style.minLife ?? 0, e.duration * style.life);
  shedDust(host, e, style, len);
  const dim = style.dim ?? 1,
    bright = Math.sqrt(dim); // the flares'
  const phase = host.rng();
  return {
    obj: g,
    duration,
    update: (k) => {
      const t = k * duration;
      u.uTime.value = t;
      relay?.(t);
      // The core burns out fast; the glow lingers as an afterimage.
      u.uCoreK.value = (1 - k) ** (dim < 1 ? 24 : 2.5);
      u.uOpacity.value = (1 - k) * dim;
      if (tendril) whipOut(u, impact, len, k);
      fadeImpact(impact, impactSize, bright, k, flicker(t, phase));
      if (muzzle) fadeMuzzle(muzzle, muzzleSize, bright, k);
    },
    dispose: () => {
      for (const geo of geos) geo.dispose();
      freeMaterial(mat);
      if (muzzle) freeMaterial(muzzle.material);
      freeMaterial(impact.material);
    },
  };
}

/**
 * Makes the ribbons of a forking bolt `len` long, a main one and two forks, and returns what strikes it. They are empty
 * until that is first called with the time, and from then on it gives them a new shape every few hundredths of a second.
 */
function boltStriker(
  ribbon: (points: number) => THREE.BufferGeometry,
  len: number,
  hw: number,
  rng: () => number,
): (time: number) => void {
  const main = ribbon(33),
    forks = [ribbon(17), ribbon(17)];
  let next = 0;
  return (t) => {
    if (t < next) return;
    next = t + 0.045;
    const p = boltPath([0, 0, len, 0], rng);
    layRibbon(main, p, (s, total) => hw * (1 - (BOLT_TAPER * s) / total));
    forks.forEach((f, i) => {
      const at = Math.floor((0.25 + 0.45 * rng()) * 32) * 2;
      const fx = p[at],
        fy = p[at + 1];
      const fl = (len - fx) * (0.3 + 0.3 * rng()) + 20;
      const fa = (i ? 1 : -1) * (0.35 + 0.45 * rng());
      layRibbon(
        f,
        boltPath([fx, fy, fx + Math.cos(fa) * fl, fy + Math.sin(fa) * fl], rng, 0.4, 4),
        (s, total) => hw * 0.6 * (1 - s / total),
      );
    });
  };
}

/** Lay a tendril `len` long, of a beam `width` wide, and have the shader whip it about. Its shape comes from beam-shape.ts, which also sets what the tendril hits. */
function layTendril(geo: THREE.BufferGeometry, u: Uniforms, len: number, width: number): void {
  layRibbon(geo, straight(len, 47), (s, total) => tendrilRibbon(width, s, total) * (0.85 + 0.15 * Math.sin(s * 0.45)));
  u.uWave.value = tendrilWave(len);
  // The shader swings it that far to either side of where it was laid.
  geo.boundingSphere!.radius += u.uWave.value;
  u.uWaveLen.value = Math.max(50, len * 0.55);
  u.uWaveSpeed.value = 22;
}

/** Specks of light come off a beam, all along its `len`. */
function shedDust(host: FxHost, e: BeamShot, style: BeamStyle, len: number): void {
  const c = Math.cos(e.angle),
    sn = Math.sin(e.angle);
  for (let i = 0; i < (style.dust ?? 0); i++) {
    const d = len * host.rng();
    host.particles({ x: e.x + c * d, y: e.y + sn * d }, 1, style.dustColor ?? e.color, 40, 0.45);
  }
}

/** Show as much of a tendril `len` long as is out, `k` of the way through its life, with its `tip` there. */
function whipOut(u: Uniforms, tip: THREE.Sprite, len: number, k: number): void {
  const reach = tendrilReach(k);
  u.uReach.value = len * reach;
  u.uOpacity.value = 1;
  tip.position.x = len * reach;
  tip.visible = reach > 0.95;
}

/** How much of a tendril is out, `k` of the way through its life: it whips out in the first fifth, writhes and drinks, and snaps back to the ship in the last third. */
function tendrilReach(k: number): number {
  if (k < 0.2) return k / 0.2;
  return k > 0.66 ? 1 - (k - 0.66) / 0.34 : 1;
}

/** The flare where a beam hits, `size` across at first, swells and flickers as it fades, `k` of the way through its life. */
function fadeImpact(impact: THREE.Sprite, size: number, bright: number, k: number, flickering: number): void {
  impact.material.opacity = (1 - k) ** 1.5 * bright;
  impact.scale.setScalar(size * (1 + 0.6 * k) * (0.85 + 0.3 * flickering));
}

/** The flare where a beam leaves the ship shrinks as it fades. */
function fadeMuzzle(muzzle: THREE.Sprite, size: number, bright: number, k: number): void {
  muzzle.material.opacity = (1 - k) ** 2 * bright;
  muzzle.scale.setScalar(size * (1 - 0.5 * k));
}

/** How quickly the end of a held beam follows the hull it is on, so that a tentacle that crosses it doesn't make it jump. */
const FOLLOW_RATE = 15;

/** What sets the held looks apart, as the ribbon shader takes them. */
const HELD_KNOBS: Record<
  string,
  [core: number, white: number, crackle: number, ripple: number[], bands: number[], strands: number[], glow: number]
> = {
  // Pulses of force running back toward the ship, inside a widening cone.
  tractor: [0.22, 0.1, 0, [1, 0, 0], [40, -240, 0.45], [0, 1, 0], 0.55],
  // Three slowly turning strands of web, slow ripples running out along them.
  web: [0.06, 0.6, 0, [1, 0, 0], [60, 120, 0.35], [3, 90, 3], 0.22],
  // A burning beam: a hot rippling core with two strands spiralling round it.
  projector: [0.16, 0.7, 0.2, [44, 700, 0.35], [24, 900, 0.3], [2, 40, 40], 0.45],
  // A phaser held on: a rippling core inside a thick sheath, like the instant one (LOOKS.phaser).
  phaser: [0.24, 0.7, 0, [38, 900, 0.5], [26, 700, 0.25], [0, 1, 0], 0.55],
};

/** How many sparks a burning beam throws off what it hits, per second. */
const BURN_SPARK_RATE = 30;

/** The held beam a ship draws while it channels: tractor, stasis web or a burning projector. */
export class HeldBeam {
  host: FxHost;
  group = new THREE.Group();
  geo = ribbonGeometry(32);
  mat = beamMaterial('#ffffff');
  muzzle: THREE.Sprite;
  tip: THREE.Sprite;
  /** Where it bounces off something. */
  corner: THREE.Sprite;
  look: string | null = null;
  sparks = new Emission();
  /** What it was last drawn onto (and whether by a bounce), and how much further than the simulation had it end. */
  private onto?: string;
  private extra = 0;
  /** Where it goes in this frame: from (x, y) for `length`, and then, if it `bounces`, turned by `bend` for `onward`. A burning one ends at (endX, endY). Its half-width goes from `near` to `far`. */
  private readonly leg = {
    x: 0,
    y: 0,
    angle: radians(0),
    length: 0,
    bounces: false,
    bend: radians(0),
    onward: 0,
    endX: 0,
    endY: 0,
    near: 0,
    far: 0,
  };

  constructor(host: FxHost) {
    this.host = host;
    const m = new THREE.Mesh(this.geo, this.mat);
    this.muzzle = flare(host, '#ffffff', 10);
    this.tip = flare(host, '#ffffff', 10);
    this.corner = flare(host, '#ffffff', 10);
    this.group.add(m, this.muzzle, this.tip, this.corner);
    this.group.visible = false;
    host.root.add(this.group);
  }

  /** Set the knobs for a look once, when the ship starts channelling it. */
  setLook(ab: ChannelAbility): void {
    const look = ab.look ?? (ab.damagePerSecond > 0 ? 'projector' : 'tractor');
    const key = `${look}:${ab.color}`;
    if (key === this.look) return;
    this.look = key;
    const u = this.mat.uniforms;
    u.uColor.value.set(ab.color);
    const [core, white, crackle, ripple, bands, strands, glow] = lookUp(HELD_KNOBS, look) ?? HELD_KNOBS.tractor;
    u.uCore.value = core;
    u.uWhite.value = white;
    u.uCrackle.value = crackle;
    u.uGlow.value = glow;
    u.uRipple.value.set(ripple[0], ripple[1], ripple[2]);
    u.uBands.value.set(bands[0], bands[1], bands[2]);
    u.uStrands.value.set(strands[0], strands[1], strands[2]);
  }

  /** How long to draw its last leg, which the simulation ended after `length` on the thing `on`. */
  private follow(
    from: Point,
    { on, angle, length }: { on: number | null; angle: number; length: number },
    dt: number,
  ): number {
    const extra = this.host.toHull(on, from.x, from.y, angle, length) - length,
      onto = `${on}:${this.leg.bounces}`;
    this.extra = onto === this.onto ? approach(this.extra, extra, FOLLOW_RATE, dt) : extra;
    this.onto = onto;
    return Math.max(0, length + this.extra);
  }

  update(s: Ship, time: number, dt: number): void {
    const ch = s.alive ? s.channel : null;
    this.group.visible = !!ch && !ch.trail;
    if (!ch || ch.trail) {
      this.onto = undefined;
      return;
    }
    this.setLook(ch);
    this.mat.uniforms.uTime.value = time;
    if (ch.damagePerSecond > 0) this.aimBurn(s, ch, time, dt);
    else this.aimPull(s, ch, time);
    this.layAlongLeg();
    for (const f of [this.muzzle, this.tip, this.corner])
      f.material.color.set(ch.color).multiplyScalar(ch.damagePerSecond > 0 ? 1.4 : 0.8);
  }

  /** The look it was last set to, without its colour. */
  private get lookName(): string {
    return this.look!.split(':')[0];
  }

  /** It burns: out from the hull to whatever it hits, where it throws off sparks. One that bounces turns where it met the edge. */
  private aimBurn(s: Ship, ch: ChannelAbility, time: number, dt: number): void {
    const { leg } = this,
      bounce = s.channelBounce,
      width = ch.width ?? 4;
    this.leaveHull(s, dt);
    if (bounce) this.turnOff(bounce, dt);
    leg.near = leg.far = width * (lookUp(BEAM_GLOW, this.lookName) ?? BEAM_GLOW.projector);
    this.host.particles({ x: leg.endX, y: leg.endY }, this.sparks.due(BURN_SPARK_RATE, dt), ch.color, 80, 0.3);

    this.group.position.z = BEAM_HEIGHT;
    this.tip.visible = true;
    this.mat.uniforms.uOpacity.value = 0.6 + 0.08 * wave(time, 60);
    this.muzzle.scale.setScalar(width * (3.5 + 0.7 * wave(time, 47)));
    this.tip.scale.setScalar(width * (4 + 2 * flicker(time, s.id)));
  }

  /** The way of a burning beam from the edge of its ship: to the hull it is on, or to where it bounces. */
  private leaveHull(s: Ship, dt: number): void {
    const { leg } = this;
    leg.angle = turned(s.angle, s.channelAim);
    leg.x = s.x + Math.cos(leg.angle) * s.r;
    leg.y = s.y + Math.sin(leg.angle) * s.r;
    leg.bounces = !!s.channelBounce;
    const straight = { on: s.channelOn, angle: leg.angle, length: s.channelLength };
    leg.length = Math.max(1, leg.bounces ? s.channelLength : this.follow(leg, straight, dt));
    leg.bend = radians(0);
    leg.onward = 0;
    leg.endX = leg.x + Math.cos(leg.angle) * leg.length;
    leg.endY = leg.y + Math.sin(leg.angle) * leg.length;
  }

  /** And on from there, after a `bounce`. */
  private turnOff(bounce: NonNullable<Ship['channelBounce']>, dt: number): void {
    const { leg } = this;
    leg.bend = normAngle(bounce.angle - leg.angle);
    leg.onward = this.follow({ x: leg.endX, y: leg.endY }, bounce, dt);
    leg.endX += Math.cos(bounce.angle) * leg.onward;
    leg.endY += Math.sin(bounce.angle) * leg.onward;
  }

  /** It pulls or holds: from the middle of the ship to that of its target, or as far as it reaches if it has none. */
  private aimPull(s: Ship, ch: ChannelAbility, time: number): void {
    const t = s.tractorTarget,
      web = this.lookName === 'web';
    this.reachFor(s, t, ch.range);
    this.leg.near = web ? 10 : 6;
    this.leg.far = web ? 16 : coneAt(t);

    this.group.position.z = PULL_HEIGHT;
    this.tip.visible = !!t;
    this.mat.uniforms.uOpacity.value = (t ? 0.8 + 0.15 * wave(time, 9) : 0.3) * (web ? 1 : 0.32);
    this.muzzle.scale.setScalar(s.r * (web ? 1.1 : 0.9));
    this.tip.scale.setScalar((t?.r ?? 20) * (web ? 3 : 2.6) * (1 + 0.08 * wave(time, 12)));
  }

  /** The way of a beam that pulls: to its target `t`, or with none, `range` straight ahead. */
  private reachFor(s: Ship, t: Ship['tractorTarget'], range: number): void {
    const { leg } = this,
      { arena } = this.host;
    const dx = t ? arena.dx(s, t) : 0,
      dy = t ? arena.dy(s, t) : 0;
    leg.x = s.x;
    leg.y = s.y;
    leg.angle = t ? angleOf(dx, dy) : s.angle;
    leg.length = t ? Math.hypot(dx, dy) : range;
    leg.bounces = false;
    leg.bend = radians(0);
    leg.onward = 0;
  }

  /** Lay the ribbon where it goes, one all the way, bent where it bounces, with its flares at its ends and its corner. */
  private layAlongLeg(): void {
    const { x, y, angle, length, bounces, bend, onward, near, far } = this.leg,
      path = bounces ? bent(length, bend, onward, 15) : straight(length, 31);
    this.group.position.x = x;
    this.group.position.y = y;
    this.group.rotation.z = angle;
    this.tip.position.set(path[path.length - 2], path[path.length - 1], 0);
    this.corner.visible = bounces;
    this.corner.position.x = length;
    this.corner.scale.copy(this.muzzle.scale);
    this.mat.uniforms.uLen.value = length + onward;
    layRibbon(this.geo, path, (along, total) => lerp(near, far, along / Math.max(1, total)));
  }

  dispose(): void {
    this.host.root.remove(this.group);
    this.geo.dispose();
    freeMaterial(this.mat);
    freeMaterial(this.muzzle.material);
    freeMaterial(this.tip.material);
    freeMaterial(this.corner.material);
  }
}

/** Half the width of a tractor beam's cone where it meets its target: wide enough to take it in. */
const coneAt = (t: Ship['tractorTarget']): number => (t ? Math.max(24, t.r * 1.8) : 22);

/** A straight ribbon of `len`, then another of `len2` that turns off by `turn`, each in `segs` steps. The corner is there twice, so that both keep their width up to it. */
function bent(len: number, turn: Radians, len2: number, segs: number): number[] {
  const p = straight(len, segs),
    dx = Math.cos(turn),
    dy = Math.sin(turn);
  for (let i = 0; i <= segs; i++) p.push(len + (dx * len2 * i) / segs, (dy * len2 * i) / segs);
  return p;
}

/** The Grabba Klaw's chain, from the ship's crane to its claw: heavy links that snake as it runs out, sag when slack and hum when taut. */
export class KlawChain {
  static LINK = 7.4;
  static MAX = 160;
  /** Where it leaves the ship: this far ahead of its middle, in radii, and this high. */
  static CRANE = 0.55;
  static HEIGHT = 13;
  host: FxHost;
  mesh: THREE.InstancedMesh;
  dummy = new THREE.Object3D();

  constructor(host: FxHost) {
    this.host = host;
    // An oval link, long along x.
    const link = new THREE.TorusGeometry(1, 0.3, 6, 14);
    link.scale(4.3, 2.5, 2.5);
    this.mesh = new THREE.InstancedMesh(
      link,
      new THREE.MeshStandardMaterial({ color: '#ffffff', emissive: '#2c241c', roughness: 0.4, metalness: 0.75 }),
      KlawChain.MAX,
    );
    for (let i = 0; i < KlawChain.MAX; i++) this.mesh.setColorAt(i, new THREE.Color(linkColor(i)));
    this.mesh.visible = false;
    host.root.add(this.mesh);
  }

  /** `claw`: the ship's claw, while it is out. */
  update(s: Ship, claw: Projectile | undefined, time: number): void {
    const tether = s.alive ? s.tether : null,
      end = claw ?? tether?.target;
    this.mesh.visible = s.alive && !!end;
    if (!this.mesh.visible || !end) return;
    const from = this.host.arena.pointFrom(s, s.angle, s.r * KlawChain.CRANE);
    let dx = this.host.arena.dx(from, end),
      dy = this.host.arena.dy(from, end);
    if (claw) {
      // up to the eye at its back
      const eye = claw.r * CLAW_SCALE * CLAW_EYE;
      dx += Math.cos(claw.angle) * eye;
      dy += Math.sin(claw.angle) * eye;
    }
    const d = Math.hypot(dx, dy) || 1;
    const ux = dx / d,
      uy = dy / d;
    const slack = tether ? Math.max(0, tether.length - this.host.arena.distance(s, tether.target)) : 0;
    const bow = bowOf(slack, d, time);
    const snake = claw && !claw.returning ? Math.min(9, d * 0.04) : 0;
    const n = Math.min(KlawChain.MAX, Math.max(1, Math.round((d + slack * 0.5) / KlawChain.LINK)));
    let px = from.x,
      py = from.y;
    for (let i = 0; i < n; i++) {
      const k = (i + 0.5) / n;
      const side = bow * Math.sin(Math.PI * k) + snake * Math.sin(Math.PI * k) * wave(time, 26, -k * d * 0.03);
      const x = from.x + dx * k - uy * side,
        y = from.y + dy * k + ux * side;
      const a = i === 0 ? Math.atan2(dy, dx) : Math.atan2(y - py, x - px);
      px = x;
      py = y;
      this.layLink(i, x, y, lerp(KlawChain.HEIGHT, claw ? CLAW_HEIGHT : 1.5, k), a);
    }
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.computeBoundingSphere(); // (three.js would keep the one it worked out for where the links were first)
  }

  /** Link `i`, along the chain's `angle` there. Every other one is turned on edge, like a real chain's. */
  private layLink(i: number, x: number, y: number, height: number, angle: number): void {
    const { dummy } = this;
    dummy.position.set(x, y, height);
    // ('ZYX' turns the link about its own long axis first, then points it along the chain.)
    dummy.rotation.set(i % 2 ? Math.PI / 2 : 0, 0, angle, 'ZYX');
    dummy.updateMatrix();
    this.mesh.setMatrixAt(i, dummy.matrix);
  }

  dispose(): void {
    this.host.root.remove(this.mesh);
    this.mesh.geometry.dispose();
    freeMaterial(this.mesh.material as THREE.Material);
  }
}

/** The colour of the chain's link `i`: every other one is darker, and rust has got into some. */
function linkColor(i: number): Color {
  if (i % 7 === 3 || i % 11 === 5) return '#a8623a';
  return i % 2 ? '#a9a294' : '#cfc7b6';
}

/** How far the middle of the chain bows out to one side: as much as its extra length allows if it is slack. A taut one thrums. */
function bowOf(slack: number, d: number, time: number): number {
  return slack > 1 ? Math.min(d * 0.35, Math.sqrt(slack * d) * 0.45) : wave(time, 55) * 1.2;
}

/** One stretch of a light wall: a white-hot line in a sheet of glow that gutters out. */
export class WallSegment {
  static geo: THREE.BufferGeometry | null = null;
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;

  constructor(host: FxHost, w: Wall) {
    // One unit strip shared by every segment, stretched to fit.
    if (!WallSegment.geo) {
      WallSegment.geo = markShared(ribbonGeometry(2));
      layRibbon(WallSegment.geo, [0, 0, 1, 0], () => 1);
    }
    const mat = beamMaterial(w.color, { core: 0.14, white: 0.45, crackle: 0 });
    mat.uniforms.uEnds.value = 0;
    mat.uniforms.uGlow.value = 0.35;
    this.mesh = new THREE.Mesh(WallSegment.geo, mat);
    const len = Math.hypot(w.dx, w.dy);
    this.mesh.rotation.z = Math.atan2(w.dy, w.dx);
    this.mesh.scale.set(len, 13, 1);
    mat.uniforms.uSScale.value = len;
    mat.uniforms.uLen.value = len;
    host.root.add(this.mesh);
  }

  update(w: Wall, time: number): void {
    const k = w.t / w.duration; // 1 when laid, 0 when gone
    this.mesh.position.set(w.x, w.y, 2);
    const u = this.mesh.material.uniforms;
    // Fresh wall flares, then settles; it gutters and flickers out at the end.
    const fresh = Math.max(0, (k - 0.9) / 0.1);
    const dying = k < 0.25 ? k / 0.25 : 1;
    const flicker = k < 0.25 ? 0.6 + 0.4 * wave(time, 70, w.id * 1.7) : 1;
    u.uOpacity.value = (0.38 + 0.06 * wave(time, 9, w.id * 0.37) + fresh * 0.4) * dying * flicker;
    u.uCoreK.value = 1;
    this.mesh.scale.y = 13 * (0.5 + 0.5 * dying);
  }

  dispose(): void {
    freeMaterial(this.mesh.material);
  }
}
