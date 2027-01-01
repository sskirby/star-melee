// Small shader kit for ability effects: flat effect planes (a fragment body
// drawn on a quad, in -1..1 coordinates) and materials for copies of a ship's
// hull (holograms, dissolves, glowing shells).

import * as THREE from 'three';
import { FBM_ROUND, SQ } from './glsl.ts';
import { markShared } from '../dispose.ts';
import type { ShipModel } from '../models/models.ts';
import type { Color } from '../../config/types.ts';

/** Value noise and fbm, shared by every effect shader. */
const NOISE = /* glsl */ `
${SQ}
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
}
float fbm(vec2 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) { v += a * noise(p); p *= 2.03; a *= 0.5; }
  return v;
}
${FBM_ROUND}
vec3 hue(float h) { return clamp(abs(mod(h * 6.0 + vec3(0, 4, 2), 6.0) - 3.0) - 1.0, 0.0, 1.0); }
`;

export interface FxUniforms {
  [name: string]: THREE.IUniform;
  uTime: THREE.IUniform<number>;
  uK: THREE.IUniform<number>;
  uAlpha: THREE.IUniform<number>;
  uColor: THREE.IUniform<THREE.Color>;
}

export type FxMaterial = THREE.ShaderMaterial & { uniforms: FxUniforms };
export type FxMesh = THREE.Mesh<THREE.BufferGeometry, FxMaterial>;

/** A color pushed above 1.0 so the bloom pass picks it up. */
export const hot = (c: THREE.ColorRepresentation, k = 2.5) => new THREE.Color(c).multiplyScalar(k);

function uniforms(color: Color, extra: Record<string, THREE.IUniform> = {}): FxUniforms {
  return { uTime: { value: 0 }, uK: { value: 0 }, uAlpha: { value: 1 }, uColor: { value: hot(color, 1) }, ...extra };
}

const quad = markShared(new THREE.PlaneGeometry(2, 2));

/**
 * A flat quad whose fragment `body` sets `vec4 c` (rgb, a) from `p` (-1..1),
 * uTime, uK (0..1 progress) and uColor. Drawn additively (or, with `covers`, over what is behind it); uAlpha scales it all.
 */
export function plane(
  body: string,
  color: Color,
  extra: Record<string, THREE.IUniform> = {},
  { covers = false }: { covers?: boolean } = {},
): FxMesh {
  const mat = new THREE.ShaderMaterial({
    uniforms: uniforms(color, extra),
    vertexShader: /* glsl */ `varying vec2 vP; void main() { vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform float uTime, uK, uAlpha; uniform vec3 uColor;
      ${Object.keys(extra)
        .map((k) => `uniform ${glslType(extra[k].value)} ${k};`)
        .join('\n')}
      varying vec2 vP;
      ${NOISE}
      void main() {
        vec2 p = vP; float r = length(p), a = atan(p.y, p.x);
        vec4 c = vec4(0.0);
        ${body}
        gl_FragColor = ${covers ? 'vec4(c.rgb, c.a * uAlpha)' : 'vec4(c.rgb * c.a * uAlpha, 1.0)'};
      }`,
    transparent: true,
    depthWrite: false,
    blending: covers ? THREE.NormalBlending : THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  }) as FxMaterial;
  return new THREE.Mesh(quad, mat);
}

function glslType(v: unknown): string {
  if (typeof v === 'number') return 'float';
  if (v instanceof THREE.Color || v instanceof THREE.Vector3) return 'vec3';
  if (v instanceof THREE.Vector2) return 'vec2';
  throw new Error('fx: unsupported uniform');
}

/**
 * Materials for copies of a hull. Every kind gets the view-space normal (`n`),
 * a fresnel term (`f`, 1 at the silhouette), the mesh-local position (`q`) and
 * the usual uniforms, and sets `vec4 c`.
 */
const HULL_BODIES = {
  /** A flickering hologram: rim light, scan lines and a little static. */
  holo: `
    float scan = 0.55 + 0.45 * sin(gl_FragCoord.y * 1.4 - uTime * 30.0);
    float flick = 0.75 + 0.25 * noise(vec2(uTime * 40.0, q.x * 3.0));
    c = vec4(uColor * (0.8 + 1.6 * sq(f)), (0.6 + 0.4 * f) * scan * flick);`,
  /** Burns away (uK 0 -> 1) along noise, edges glowing. */
  dissolve: `
    float nz = fbm(q.xy * 7.0 + q.z * 3.0);
    float edge = nz - uK * 1.15 + 0.08;
    if (edge < 0.0) discard;
    float rim = 1.0 - smoothstep(0.0, 0.1, edge);
    c = vec4(uColor * (rim * 3.0 + 0.25 + f), rim + 0.15 + 0.4 * f);`,
  /** A plain rim-lit shell, brighter at the silhouette. */
  shell: `c = vec4(uColor * (0.5 + 2.5 * pow(f, 1.5)), 0.2 + 0.8 * f);`,
  /** Struck: the whole hull lit, a little brighter at the silhouette. */
  hit: `c = vec4(uColor * (0.5 + 0.6 * f), 1.0);`,
  /** A rim-lit shell with rainbow bands running over it. */
  rainbow: `c = vec4(hue(fract(q.x * 1.5 + q.y + uTime * 1.5)) * (0.6 + 2.4 * f), 0.3 + 0.7 * f);`,
  /** Frost creeping over the hull (uK 0 -> 1 = bare -> covered): pale facets, glinting. */
  frost: `
    float nz = fbm(q.xy * 9.0 + q.z * 4.0);
    float cover = smoothstep(0.0, 0.12, uK * 1.25 - nz);
    float facet = 1.0 - smoothstep(0.0, 0.12, abs(fract(nz * 7.0) - 0.5));
    float glint = pow(noise(q.xy * 45.0 + floor(uTime * 6.0) * 7.0), 14.0) * 5.0;
    vec3 ice = mix(uColor * 0.8, vec3(1.6), facet * 0.4 + glint * 0.4);
    c = vec4(ice * (0.35 + 1.1 * f), cover * (0.12 + 0.55 * facet + 0.35 * f + glint));`,
  /** Power out: the hull goes dark, covering what is under it. */
  dead: `c = vec4(uColor * (0.5 + 0.9 * f), 0.86);`,
} as const;
export type HullLook = keyof typeof HULL_BODIES;

export function hullMaterial(kind: HullLook, color: Color): FxMaterial {
  const covers = kind === 'dead'; // painted over the hull, not added to its light
  return new THREE.ShaderMaterial({
    uniforms: uniforms(color),
    vertexShader: /* glsl */ `
      varying vec3 vN, vV, vQ;
      void main() {
        vQ = position;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vN = normalize(normalMatrix * normal); vV = -mv.xyz;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime, uK, uAlpha; uniform vec3 uColor;
      varying vec3 vN, vV, vQ;
      ${NOISE}
      void main() {
        vec3 n = normalize(vN), q = vQ;
        float f = max(0.0, 1.0 - abs(dot(n, normalize(vV)))); // (rounding can put the dot above 1)
        vec4 c = vec4(0.0);
        ${HULL_BODIES[kind]}
        gl_FragColor = ${covers ? 'vec4(c.rgb, c.a * uAlpha)' : 'vec4(c.rgb * c.a * uAlpha, 1.0)'};
      }`,
    transparent: true,
    depthWrite: false,
    blending: covers ? THREE.NormalBlending : THREE.AdditiveBlending,
    polygonOffset: covers,
    polygonOffsetFactor: -1,
  }) as FxMaterial;
}

/** Mark the parts of a model that copies of its hull leave out (flames, the old shield). */
export function markUncopied(model: ShipModel): void {
  for (const f of model.flames) f.userData.fxSkip = true;
  model.shield.userData.fxSkip = true;
}

/** Lay `mat` over the hull itself: a slightly bigger copy of each of its meshes, on that mesh, so it follows the hull's animation. */
export function coverHull(model: ShipModel, mat: FxMaterial): THREE.Mesh[] {
  markUncopied(model);
  const targets: THREE.Mesh[] = [];
  model.body.traverse((o) => {
    if (o instanceof THREE.Mesh && !o.userData.fxSkip) targets.push(o);
  });
  return targets.map((t) => {
    const m = new THREE.Mesh(t.geometry, mat);
    m.userData.fxSkip = true;
    m.scale.setScalar(1.04);
    m.renderOrder = t.renderOrder + 0.5; // over its own mesh, and over dark paint on it (auras.ts)
    t.add(m);
    return m;
  });
}

/**
 * Hexes of one size all over a sphere: each corner of an icosahedron, and the points that cut each of its edges in five, is the
 * middle of one (at the twelve corners a pentagon). They get narrower towards the rim from wherever they are looked at, as they
 * would on a real ball.
 */
const HEX_BALL = /* glsl */ `
const float GOLD = 1.6180340;
/** How much of each corner it takes to get to q, for the face (0, 1, GOLD), (0, -1, GOLD), (GOLD, 0, 1). */
vec3 acrossEdge(vec3 q) {
  float c = q.x / GOLD, both = (q.z - c) / GOLD;
  return vec3(both + q.y, both - q.y, 2.0 * c) * 0.5;
}
/** For a point n on a ball of radius 1. x: how far it is from the middle of its hex, 0 to 0.5 on its edge. y: a number from 0 to 1 of that hex's own. */
vec2 hexBall(vec3 n) {
  const float CUTS = 5.0, LONG = 1.9021130, EDGE = 1.1071487; // (how far out those corners are, and the angle between two)
  vec3 way = vec3(n.x < 0.0 ? -1.0 : 1.0, n.y < 0.0 ? -1.0 : 1.0, n.z < 0.0 ? -1.0 : 1.0), q = n * way;
  // The face in the middle of this eighth of the ball, or the one across one of its three edges.
  mat3 corners = mat3(0.0, 1.0, GOLD, 1.0, GOLD, 0.0, GOLD, 0.0, 1.0);
  vec3 w = (q.yxz + GOLD * GOLD * q.zyx - GOLD * q.xzy) / (1.0 + GOLD * GOLD * GOLD);
  if (w.y < 0.0) { w = acrossEdge(q); corners = mat3(0.0, 1.0, GOLD, 0.0, -1.0, GOLD, GOLD, 0.0, 1.0); }
  else if (w.x < 0.0) { w = acrossEdge(q.yzx); corners = mat3(GOLD, 0.0, 1.0, GOLD, 0.0, -1.0, 1.0, GOLD, 0.0); }
  else if (w.z < 0.0) { w = acrossEdge(q.zxy); corners = mat3(1.0, GOLD, 0.0, -1.0, GOLD, 0.0, 0.0, 1.0, GOLD); }
  // Even steps along the ball rather than along the flat face.
  w = max(w * LONG, 0.0);
  w = asin(min(w * (0.8944272 - 0.466 * w.x * w.y * w.z), 1.0)) / EDGE;
  w *= CUTS / (w.x + w.y + w.z);
  // The three middles round the point, and how near it is to each (together 1).
  vec3 low = floor(w + 1e-4), near = w - low; // (so that a hair under a whole number counts as whole)
  if (near.x + near.y + near.z < 0.5) { near.x = 1.0; low.x -= 1.0; } // (right on one: it is all of its own)
  float up = 1.0;
  if (near.x + near.y + near.z > 1.5) { near = 1.0 - near; low += 1.0; up = -1.0; }
  float most = max(near.x, max(near.y, near.z)), least = min(near.x, min(near.y, near.z));
  vec3 middle = low + up * (near.x == most ? vec3(1, 0, 0) : near.y == most ? vec3(0, 1, 0) : vec3(0, 0, 1));
  vec3 at = floor((corners * middle) * way * 64.0 + 0.5);
  return vec2((1.0 - most + (1.0 - most - least)) * 0.5, hash(vec2(at.x + 0.37 * at.z, at.y - 0.71 * at.z)));
}
`;

/** A shield sphere: a hex lattice, a bright rim and a sweeping pulse. */
export function shieldMaterial(color: Color): FxMaterial {
  return new THREE.ShaderMaterial({
    uniforms: uniforms(color, { uHit: { value: 0 } }),
    vertexShader: /* glsl */ `
      varying vec3 vN, vV, vQ;
      void main() {
        vQ = position;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vN = normalize(normalMatrix * normal); vV = -mv.xyz;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime, uK, uAlpha, uHit; uniform vec3 uColor;
      varying vec3 vN, vV, vQ;
      ${NOISE}
      ${HEX_BALL}
      void main() {
        float f = max(0.0, 1.0 - abs(dot(normalize(vN), normalize(vV))));
        vec2 hex = hexBall(normalize(vQ));
        float line = smoothstep(0.43, 0.49, hex.x);
        float sweep = pow(0.5 + 0.5 * sin(length(vQ.xy) * 7.0 - uTime * 6.0), 8.0);
        // Now and then a cell lights up, like a glyph flaring on the barrier.
        float cell = step(0.9, hash(vec2(hex.y * 97.0, floor(uTime * 5.0))));
        float a = 0.025 + line * (0.12 + 0.55 * sweep) + 0.8 * pow(f, 3.0) + 0.05 * cell * (1.0 - line) + uHit * 0.5;
        gl_FragColor = vec4(uColor * a * uAlpha * (1.0 + uHit), 1.0);
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  }) as FxMaterial;
}
