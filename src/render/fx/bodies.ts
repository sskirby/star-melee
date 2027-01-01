// The central bodies that aren't planets (those are in src/render/fx/planet.ts):
//
//  - starView:      a star. A sphere of boiling, granulated plasma with dark
//    sunspots and a darker limb, in over-bright colours so the bloom makes it
//    blaze, inside a flickering corona of rays.
//  - blackHoleView: a black hole. A pitch-black event horizon ringed by a
//    white-hot photon ring, inside a spinning accretion disc whose inner
//    matter orbits faster, so its arms wind up.
//
// Each returns its meshes (`obj`, centred on the body), the part that view
// spins (`spin`) and `update(time)`, called every drawn frame.

import * as THREE from 'three';
import { FBM_ROUND, SQ } from './glsl.ts';
import type { CentralBodyKind } from '../../config/types.ts';
import type { Theme } from '../../sim/world/theme.ts';

export interface BodyView {
  obj: THREE.Group;
  /** Turned at the body's rotationSpeed. */
  spin: THREE.Object3D;
  /** time: seconds since the renderer started. */
  update(time: number): void;
}

/** 3D value noise and fbm (a sphere's surface has no seam this way). */
const NOISE3 = /* glsl */ `
  float hash3(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
  float noise3(vec3 p) {
    vec3 i = floor(p), f = fract(p);
    vec3 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(mix(hash3(i), hash3(i + vec3(1, 0, 0)), u.x), mix(hash3(i + vec3(0, 1, 0)), hash3(i + vec3(1, 1, 0)), u.x), u.y),
      mix(mix(hash3(i + vec3(0, 0, 1)), hash3(i + vec3(1, 0, 1)), u.x), mix(hash3(i + vec3(0, 1, 1)), hash3(i + vec3(1, 1, 1)), u.x), u.y),
      u.z);
  }
  float fbm3(vec3 p) {
    float v = 0.0, a = 0.5;
    for (int i = 0; i < 5; i++) { v += a * noise3(p); p = p * 2.03 + 11.0; a *= 0.5; }
    return v;
  }
`;

const NOISE2 = /* glsl */ `
  ${SQ}
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
  }
  float fbm(vec2 p) {
    float v = 0.0, a = 0.5;
    for (int i = 0; i < 5; i++) { v += a * noise(p); p = p * 2.03 + 17.0; a *= 0.5; }
    return v;
  }
  ${FBM_ROUND}
`;

const FLAT_VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() { vUv = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
`;

// ------------------------------------------------------------------ star

const STAR_SURFACE = /* glsl */ `
  uniform vec3 deep, mid, bright, spot; uniform float time;
  varying vec3 vPos; varying vec3 vNormal; varying vec3 vView;
  ${NOISE3}
  void main() {
    vec3 p = normalize(vPos);
    // Granules: small cells that churn; a slow, larger warp makes them flow.
    vec3 warp = vec3(fbm3(p * 2.0 + time * 0.05), fbm3(p * 2.0 + 7.0 - time * 0.04), 0.0);
    float gran = fbm3(p * 9.0 + warp * 1.5 + vec3(0.0, 0.0, time * 0.18));
    float cells = smoothstep(0.35, 0.75, gran);
    // Sunspots: a few dark blotches where a slow, coarse noise runs high.
    float spots = smoothstep(0.66, 0.74, fbm3(p * 2.4 + 31.0));
    // Limb darkening: the edge of the disc is cooler and dimmer than its middle.
    float mu = clamp(dot(normalize(vNormal), normalize(vView)), 0.0, 1.0);
    vec3 c = mix(deep, mid, cells);
    c = mix(c, bright, pow(mu, 1.5) * 0.7 * (0.5 + 0.5 * cells));
    c = mix(c, spot * 0.4, spots * 0.85);
    float glow = 0.55 + 0.9 * pow(mu, 0.6);
    gl_FragColor = vec4(c * glow * 0.75, 1.0);
  }
`;

const STAR_VERTEX = /* glsl */ `
  varying vec3 vPos; varying vec3 vNormal; varying vec3 vView;
  void main() {
    vPos = position;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vNormal = normalize(normalMatrix * normal);
    vView = normalize(-mv.xyz);
    gl_Position = projectionMatrix * mv;
  }
`;

/** How far the corona reaches, in star radii. */
export const CORONA = 2.6;

const STAR_CORONA = /* glsl */ `
  uniform vec3 color; uniform float time; uniform float inner;
  varying vec2 vUv;
  ${NOISE2}
  void main() {
    float r = length(vUv);
    if (r > 1.0 || r < inner * 0.98) discard;
    float a = atan(vUv.y, vUv.x);
    // A GPU may round this to just over 1 at the rim. The power below would then be of a negative number, which some
    // cards make NaN, and the bloom spreads one such pixel into a black screen.
    float out_ = min((r - inner) / (1.0 - inner), 1.0);
    // Streamers: bright rays that waver and slowly turn.
    float rays = fbmRound(a, 5.0, vec2(time * 0.05, out_ * 2.0 - time * 0.3));
    float fall = pow(1.0 - out_, 2.4);
    float lum = fall * (0.35 + 1.3 * smoothstep(0.35, 0.8, rays)) + exp(-out_ * 9.0) * 1.2;
    gl_FragColor = vec4(color * lum, 1.0);
  }
`;

function starView(p: Theme['centralBody']): BodyView {
  const [deep, mid, bright, spot] = p.colors.map((c) => new THREE.Color(c));
  const time = { value: 0 };
  const surface = new THREE.Mesh(
    new THREE.SphereGeometry(p.radius, 96, 64),
    new THREE.ShaderMaterial({
      uniforms: {
        deep: { value: deep },
        mid: { value: mid },
        bright: { value: bright ?? mid },
        spot: { value: spot ?? deep },
        time,
      },
      vertexShader: STAR_VERTEX,
      fragmentShader: STAR_SURFACE,
    }),
  );
  const tilt = new THREE.Group();
  tilt.rotation.x = 0.45;
  tilt.rotation.y = 0.2;
  tilt.add(surface);
  const corona = new THREE.Mesh(
    new THREE.PlaneGeometry(2, 2),
    new THREE.ShaderMaterial({
      uniforms: {
        color: { value: new THREE.Color(p.atmosphereColor).multiplyScalar(0.6) },
        time,
        inner: { value: 1 / CORONA },
      },
      vertexShader: FLAT_VERTEX,
      fragmentShader: STAR_CORONA,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  );
  corona.scale.setScalar(p.radius * CORONA);
  const obj = new THREE.Group();
  obj.add(corona, tilt);
  return {
    obj,
    spin: surface,
    update: (t) => {
      time.value = t;
    },
  };
}

// ------------------------------------------------------------------ black hole

/** How far the accretion disc reaches, in horizon radii. */
export const DISC = 2.8;

const HOLE_DISC = /* glsl */ `
  uniform vec3 inner, outer, ring; uniform float time; uniform float horizon;
  varying vec2 vUv;
  ${NOISE2}
  void main() {
    float r = length(vUv);
    if (r > 1.0) discard;
    float th = atan(vUv.y, vUv.x);
    // Inner matter orbits faster (roughly Keplerian), so the arms wind up.
    float wound = time * 0.9 / (r + 0.15), swirl = th + wound;
    float arms = 0.5 + 0.5 * sin(2.0 * swirl + 5.0 * log(r + 0.02));
    float grain = fbmRound(th, 2.5, vec2(wound * 2.5, r * 16.0 - time * 0.6));
    float disc = smoothstep(horizon * 1.1, horizon * 1.5, r) * pow(1.0 - smoothstep(horizon * 1.3, 1.0, r), 1.3);
    float lum = disc * (0.1 + 0.9 * arms * grain);
    vec3 c = mix(outer, inner, 1.0 - smoothstep(horizon * 1.2, 0.85, r)) * lum;
    // The photon ring: a thin white-hot circle hugging the horizon, brighter on one side (Doppler beaming).
    float photon = exp(-sq((r - horizon * 1.08) / (horizon * 0.05))) * (1.3 + 0.7 * sin(th - time * 1.5));
    c += ring * photon;
    gl_FragColor = vec4(c, 1.0);
  }
`;

const HOLE_SHADOW = /* glsl */ `
  uniform float horizon;
  varying vec2 vUv;
  void main() {
    float r = length(vUv);
    // A soft dark halo where light bends away round the horizon.
    float a = 1.0 - smoothstep(horizon, horizon * 2.2, r);
    gl_FragColor = vec4(0.0, 0.0, 0.0, a * 0.85);
  }
`;

const HOLE = /* glsl */ `void main() { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); }`;

function blackHoleView(p: Theme['centralBody']): BodyView {
  const [hot, warm, cool, ring] = p.colors.map((c) => new THREE.Color(c));
  const time = { value: 0 };
  const horizon = { value: 1 / DISC };
  const shadow = new THREE.Mesh(
    new THREE.PlaneGeometry(2, 2),
    new THREE.ShaderMaterial({
      uniforms: { horizon },
      vertexShader: FLAT_VERTEX,
      fragmentShader: HOLE_SHADOW,
      transparent: true,
      depthWrite: false,
    }),
  );
  const disc = new THREE.Mesh(
    new THREE.PlaneGeometry(2, 2),
    new THREE.ShaderMaterial({
      uniforms: {
        inner: { value: hot.clone().lerp(warm, 0.3).multiplyScalar(0.9) },
        outer: { value: (cool ?? warm).clone().multiplyScalar(0.6) },
        ring: { value: (ring ?? hot).clone().multiplyScalar(1.2) },
        time,
        horizon,
      },
      vertexShader: FLAT_VERTEX,
      fragmentShader: HOLE_DISC,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  );
  shadow.renderOrder = 1;
  disc.renderOrder = 2;
  const flat = new THREE.Group();
  flat.add(shadow, disc);
  flat.scale.setScalar(p.radius * DISC);
  // The horizon itself: black, and solid, so it hides the disc behind it.
  const hole = new THREE.Mesh(
    new THREE.SphereGeometry(p.radius, 64, 48),
    new THREE.ShaderMaterial({ vertexShader: FLAT_VERTEX, fragmentShader: HOLE }),
  );
  const obj = new THREE.Group();
  obj.add(flat, hole);
  return {
    obj,
    spin: hole,
    update: (t) => {
      time.value = t;
    },
  };
}

/** What makes the view of each kind of body but a planet (PlanetLook). */
export const BODY_VIEWS: Readonly<Record<Exclude<CentralBodyKind, 'planet'>, (p: Theme['centralBody']) => BodyView>> = {
  star: starView,
  blackHole: blackHoleView,
};
