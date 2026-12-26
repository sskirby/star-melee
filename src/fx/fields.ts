// Field effects: things that fill an area of space rather than fly through it.
//
//  - wellView:  a gravity well (Singularity Charge). A black event horizon with a
//    white-hot photon ring, inside a spinning spiral accretion disc that fades
//    out into faint streaks of infalling matter.
//  - stormView: a psionic storm. Churning, domain-warped clouds with a crackling
//    rim, lit from inside by lightning that strikes somewhere new every moment.
//  - flakView:  a flak burst (Bastion Carrier's Flak Screen). A hot flash that
//    blooms into a ragged puff of grey smoke, glinting with shrapnel while it hangs.
//  - fireView:  a lick of the burning trail a hot exhaust leaves.
//  - tearView:  a tear in spacetime. A jagged slit of starlit dark with a bright rim,
//    in a ripple of bent space that shows how far it slows things.
//  - foldView:  the way back from a fold (Fold Navigator's signature). A dent in space, inside a
//    ring of light that runs out as the way closes.
//  - Pulses:    expanding area blasts (Deflector Pulse, Shutdown Field, Effector),
//    each with its own look: a hexagonal shield ripple, an EMP that throws arcs
//    of lightning, or rings of turning glyphs.
//
// All of these are flat, camera-facing planes with small shaders, drawn
// additively in over-bright colors so the bloom pass makes them glow. Each view
// has `update(time, life)`, where life runs 0..1 from creation to the end.

import * as THREE from 'three';
import { FBM_ROUND, SQ } from './glsl.ts';
import { makeRng, type Rng } from '../util.ts';
import { boltGeometry, boltMaterial } from './lightning.ts';
import { freeMaterial, freeTree } from '../dispose.ts';
import type { PulseLook } from '../types.ts';
import { FULL_TURN } from '../angles.ts';
import { rampUp, rampDown, drain, flicker } from '../curves.ts';
import { TEAR_CLOSES } from '../sim/fields.ts';
import { Emission } from '../emission.ts';

/** Value noise and fbm, shared by the shaders below. */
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
    for (int i = 0; i < 5; i++) { v += a * noise(p); p = p * 2.03 + 17.0; a *= 0.5; }
    return v;
  }
  ${FBM_ROUND}
`;

const VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() { vUv = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
`;

function shader(fragment: string, uniforms: Record<string, THREE.IUniform>, blending: THREE.Blending = THREE.AdditiveBlending): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms, vertexShader: VERTEX, fragmentShader: fragment,
    transparent: true, depthWrite: false, blending,
  });
}

export interface FieldView {
  obj: THREE.Object3D;
  /** time: seconds since the match began; life: 0 at creation, 1 at the end. */
  update: (time: number, life: number) => void;
  dispose: () => void;
}

// ------------------------------------------------------------------ well

/** How far out the well's glow reaches, as a share of its pull radius. */
const WELL_EXTENT = 0.48;
/** Event horizon radius of a well with no black hole to crash into, in world units. */
const HORIZON = 15;

const WELL_DISC = /* glsl */ `
  uniform vec3 color; uniform float time; uniform float horizon; uniform float fade;
  varying vec2 vUv;
  ${NOISE}
  void main() {
    float r = length(vUv);
    if (r > 1.0) discard;
    float th = atan(vUv.y, vUv.x);
    // Inner matter orbits faster (roughly Keplerian), so the arms wind up.
    float wound = time * 1.6 / (r + 0.12), swirl = th + wound;
    float arms = 0.5 + 0.5 * sin(3.0 * swirl + 4.0 * log(r + 0.02));
    float grain = fbmRound(th, 2.0, vec2(wound * 2.0, r * 14.0 - time * 0.8));
    float disc = smoothstep(horizon * 1.05, horizon * 1.6, r) * pow(1.0 - smoothstep(horizon, 0.62, r), 1.6);
    float streaks = smoothstep(0.55, 0.95, grain) * (1.0 - smoothstep(0.35, 1.0, r)) * 0.6;
    float lum = disc * (0.08 + 1.1 * arms * arms * grain) + streaks * 0.5;
    // The photon ring: a thin white-hot circle hugging the horizon, brighter on one side (Doppler beaming).
    float ring = exp(-sq((r - horizon * 1.15) / (horizon * 0.08))) * (1.1 + 0.6 * sin(th - time * 3.0));
    vec3 hotc = mix(color, vec3(1.0, 0.92, 1.0), 0.5 * smoothstep(0.4, 0.12, r));
    vec3 c = hotc * lum * 1.1 + vec3(1.0, 0.96, 1.0) * ring * 1.4;
    gl_FragColor = vec4(c * fade, 1.0);
  }
`;

const WELL_SHADOW = /* glsl */ `
  uniform float horizon; uniform float fade;
  varying vec2 vUv;
  void main() {
    float r = length(vUv);
    // Pitch black inside the horizon, with a soft dark halo where light bends away.
    float a = 1.0 - smoothstep(horizon * 0.95, horizon * 2.6, r);
    a = max(a, (1.0 - smoothstep(horizon, horizon * 1.05, r)));
    gl_FragColor = vec4(0.0, 0.0, 0.0, a * 0.92 * fade);
  }
`;

export function wellView(color: THREE.ColorRepresentation, radius: number, core = 0): FieldView {
  const extent = radius * WELL_EXTENT;
  const horizon = { value: (core || HORIZON) / extent };
  const fade = { value: 0 };
  const time = { value: 0 };
  const g = new THREE.Group();
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), shader(WELL_SHADOW, { horizon, fade }, THREE.NormalBlending));
  const disc = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), shader(WELL_DISC, { color: { value: new THREE.Color(color) }, time, horizon, fade }));
  shadow.renderOrder = 1;
  disc.renderOrder = 2;
  g.add(shadow, disc);
  g.scale.setScalar(extent);
  g.position.z = 1;
  return {
    obj: g,
    update(t, life) {
      time.value = t;
      // Opens fast, holds, then the disc spins down and the hole shrinks away.
      const open = rampUp(life, 0.06), close = rampUp(1 - life, 0.08);
      fade.value = Math.min(open, close);
      const s = Math.min(1, 0.35 + 0.65 * open) * (0.4 + 0.6 * close);
      g.scale.setScalar(extent * s);
      horizon.value = (core || HORIZON) / (extent * (core ? s : 1)); // (a black hole is as big as what it stops, however small the glow)
    },
    dispose: () => freeTree(g),
  };
}

// ------------------------------------------------------------------ storm

const STORM = /* glsl */ `
  uniform vec3 color; uniform float time; uniform float fade; uniform float flash; uniform vec2 flashAt; uniform float seed;
  varying vec2 vUv;
  ${NOISE}
  void main() {
    float r = length(vUv);
    if (r > 1.0) discard;
    vec2 p = vUv * 2.2 + seed;
    // Domain warping makes the clouds roll and curl instead of sliding.
    vec2 q = vec2(fbm(p + time * 0.25), fbm(p + vec2(5.2, 1.3) - time * 0.2));
    float n = fbm(p + 2.5 * q + vec2(time * 0.15, -time * 0.1));
    float body = smoothstep(0.38, 0.85, n) * (1.0 - smoothstep(0.75, 1.0, r));
    // A crackling rim, broken up along its length.
    float th = atan(vUv.y, vUv.x);
    float crack = fbmRound(th, 6.0, vec2(0.0, time * 4.0));
    float rim = exp(-sq((r - 0.95) / 0.035)) * (0.35 + 1.2 * smoothstep(0.45, 0.75, crack));
    // Lightning lights up the clouds around where it struck.
    float lit = flash * exp(-dot(vUv - flashAt, vUv - flashAt) * 6.0);
    vec3 deep = color * 0.55;
    vec3 c = deep * (0.25 + body * 1.4) * (1.0 - smoothstep(0.85, 1.0, r))
           + mix(color, vec3(1.0), 0.5) * body * lit * 2.5
           + mix(color, vec3(1.0), 0.3) * rim * 2.2;
    gl_FragColor = vec4(c * fade, 1.0);
  }
`;

interface Bolt { mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>; t: number; life: number }

export function stormView(color: THREE.ColorRepresentation, radius: number, seed: number): FieldView {
  const rng: Rng = makeRng(seed * 977 + 3);
  const u = {
    color: { value: new THREE.Color(color) }, time: { value: 0 }, fade: { value: 0 },
    flash: { value: 0 }, flashAt: { value: new THREE.Vector2() }, seed: { value: (seed % 97) * 1.37 },
  };
  const g = new THREE.Group();
  const cloud = new THREE.Mesh(new THREE.PlaneGeometry(2 * radius, 2 * radius), shader(STORM, u));
  g.add(cloud);
  const boltColor = new THREE.Color(color).lerp(new THREE.Color('#ffffff'), 0.55);
  const bolts: Bolt[] = [];
  let last = 0, flash = 0;
  g.position.z = 1;

  function strike(): void {
    // From somewhere in the storm to somewhere else, sometimes out to the rim.
    const a0 = rng() * FULL_TURN, d0 = radius * Math.sqrt(rng()) * 0.8;
    const a1 = a0 + (rng() - 0.5) * 2.5, d1 = radius * (0.3 + 0.65 * rng());
    const from: [number, number] = [Math.cos(a0) * d0, Math.sin(a0) * d0];
    const to: [number, number] = [Math.cos(a1) * d1, Math.sin(a1) * d1];
    const mesh = new THREE.Mesh(boltGeometry(rng, from, to, { width: 3 + rng() * 2, branch: 0.2 }), boltMaterial(boltColor, 3.2));
    mesh.position.z = 2;
    g.add(mesh);
    bolts.push({ mesh, t: 0, life: 0.07 + rng() * 0.1 });
    flash = 1;
    u.flashAt.value.set((from[0] + to[0]) / (2 * radius), (from[1] + to[1]) / (2 * radius));
  }

  return {
    obj: g,
    update(t, life) {
      const dt = Math.max(0, Math.min(0.1, t - last));
      last = t;
      u.time.value = t;
      const open = rampUp(life, 0.08), close = rampUp(1 - life, 0.12);
      u.fade.value = Math.min(open, close);
      g.scale.setScalar(0.5 + 0.5 * Math.min(open, 1) * (0.6 + 0.4 * close));
      if (close > 0.3 && rng() < dt * 18) strike();
      flash = drain(flash, dt * 9);
      u.flash.value = flash * u.fade.value;
      for (let i = bolts.length - 1; i >= 0; i--) {
        const b = bolts[i];
        b.t += dt;
        b.mesh.material.opacity = rampDown(b.t, b.life) * (0.6 + 0.4 * flicker(t, b.life));
        if (b.t >= b.life) { g.remove(b.mesh); b.mesh.geometry.dispose(); freeMaterial(b.mesh.material); bolts.splice(i, 1); }
      }
    },
    dispose: () => freeTree(g),
  };
}

// ------------------------------------------------------------------ flak

/** How far the flak cloud's picture reaches past its hit radius (ragged edges). */
const FLAK_EXTENT = 1.25;

/** The smoke of a flak burst: grey, ragged, normally blended so it dims what is behind. */
const FLAK_SMOKE = /* glsl */ `
  uniform vec3 color; uniform float time; uniform float fade; uniform float bloom; uniform float seed;
  varying vec2 vUv;
  ${NOISE}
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
  uniform vec3 color; uniform float time; uniform float fade; uniform float bloom; uniform float heat; uniform float seed;
  varying vec2 vUv;
  ${NOISE}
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

/**
 * A flak cloud. Its `update` takes the cloud's own age as `time`, not the
 * match clock: the smoke's billows spread with it, so the puff looks the same
 * at any point in a match.
 */
export function flakView(color: THREE.ColorRepresentation, radius: number, seed: number): FieldView {
  const u = {
    color: { value: new THREE.Color(color) }, time: { value: 0 }, fade: { value: 0 },
    bloom: { value: 0 }, heat: { value: 1 }, seed: { value: (seed % 89) * 1.71 },
  };
  const g = new THREE.Group();
  const size = 2 * radius * FLAK_EXTENT;
  const smoke = new THREE.Mesh(new THREE.PlaneGeometry(size, size), shader(FLAK_SMOKE, u, THREE.NormalBlending));
  const fire = new THREE.Mesh(new THREE.PlaneGeometry(size, size), shader(FLAK_FIRE, u));
  // The smoke goes down before every other see-through thing (sparks, flashes,
  // shot glows), so it dims the space behind it but never the burst in it.
  smoke.renderOrder = -1;
  fire.renderOrder = 2;
  g.add(smoke, fire);
  g.rotation.z = (seed % 13) * 0.48;
  return {
    obj: g,
    update(age, life) {
      u.time.value = age;
      // Bursts to full size almost at once, then thins out and fades.
      u.bloom.value = 0.45 + 0.55 * rampUp(life, 0.1);
      u.heat.value = rampDown(life, 0.12);
      u.fade.value = rampUp(1 - life, 0.45);
    },
    dispose: () => freeTree(g),
  };
}

// ------------------------------------------------------------------ fire

/** How much wider than the fire that burns its picture is, as its edge is ragged and fades out. */
const FIRE_EXTENT = 1.7;

const FIRE = /* glsl */ `
  uniform vec3 color; uniform float time, fade, heat, seed;
  varying vec2 vUv;
  ${NOISE}
  void main() {
    float r = length(vUv);
    float lick = fbm(vUv * 2.6 + vec2(seed, seed * 1.7 - time * 1.6));
    float body = smoothstep(0.95, 0.15, r + (lick - 0.45) * 0.9);
    vec3 c = mix(color, vec3(1.0, 0.85, 0.5), heat * body * 0.7);
    gl_FragColor = vec4(c * (0.5 + 0.7 * lick + 0.6 * heat), body * fade);
  }`;

export function fireView(color: THREE.ColorRepresentation, radius: number, seed: number): FieldView {
  const u = { color: { value: new THREE.Color(color) }, time: { value: 0 }, fade: { value: 0 }, heat: { value: 1 }, seed: { value: (seed % 97) * 1.37 } };
  const size = 2 * radius * FIRE_EXTENT;
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(size, size), shader(FIRE, u));
  return {
    obj: mesh,
    update(age, life) {
      u.time.value = age;
      u.heat.value = rampDown(life, 0.35);
      u.fade.value = 0.75 * rampUp(1 - life, 0.6);
    },
    dispose: () => freeTree(mesh),
  };
}

// ------------------------------------------------------------------ tear

/** Seconds a tear takes to rip open. */
const TEAR_OPENS = 0.35;

const TEAR = /* glsl */ `
  uniform vec3 color; uniform float time, open, seed;
  varying vec2 vUv;
  ${NOISE}
  void main() {
    float r = length(vUv);
    if (r > 1.0) discard;
    float th = atan(vUv.y, vUv.x);
    // Slow rings creep inward out to where it slows things, bent by the noise like light round a lens.
    float bent = r + 0.10 * (fbmRound(th, 3.0, vec2(seed, time * 0.25)) - 0.5);
    float rings = pow(0.5 + 0.5 * sin(bent * 26.0 + time * 1.5), 6.0) * smoothstep(0.15, 0.5, r) * (1.0 - smoothstep(0.8, 1.0, r));
    float edge = exp(-sq((bent - 0.93) / 0.022));
    // The slit: ragged along its length, and pointed at both ends.
    float along = vUv.x / 0.74, jag = 0.16 * (fbm(vec2(vUv.x * 5.0 + seed, seed)) - 0.5) + 0.05 * (noise(vec2(vUv.x * 19.0, seed + time * 0.4)) - 0.5);
    float halfWidth = 0.15 * open * max(0.0, 1.0 - along * along) * (0.75 + 0.5 * noise(vec2(vUv.x * 8.0 + seed, 3.0)));
    float off = abs(vUv.y - jag) - halfWidth;
    float inside = smoothstep(0.012, -0.012, off) * step(abs(along), 1.0);
    float rim = exp(-max(0.0, off) * 26.0) * smoothstep(1.05, 0.7, abs(along)) * (1.0 - inside);
    // Another sky shows through it.
    vec2 cell = floor(vUv * 26.0), at = fract(vUv * 26.0) - 0.5;
    float star = step(0.86, hash(cell + seed)) * smoothstep(0.35, 0.0, length(at)) * (0.6 + 0.4 * sin(time * 5.0 + hash(cell) * 40.0));
    vec3 beyond = color * 0.30 * fbm(vUv * 5.0 + time * 0.15 + seed) + vec3(1.0) * star;
    vec3 c = beyond * inside * 1.4 + mix(color, vec3(1.0), 0.55) * rim * 1.9 + color * (rings * 0.16 + edge * 0.55);
    gl_FragColor = vec4(c * open, 1.0);
  }`;

/** `duration`: how long the whole of its life is, as it opens and closes in the same time however long that is. */
export function tearView(color: THREE.ColorRepresentation, radius: number, seed: number, duration: number): FieldView {
  const u = { color: { value: new THREE.Color(color) }, time: { value: 0 }, open: { value: 0 }, seed: { value: (seed % 97) * 1.37 } };
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2 * radius, 2 * radius), shader(TEAR, u));
  mesh.rotation.z = (seed % 13) * 0.48;
  mesh.position.z = 1;
  return {
    obj: mesh,
    update(time, life) {
      u.time.value = time;
      u.open.value = Math.min(rampUp(life * duration, TEAR_OPENS), rampUp((1 - life) * duration, TEAR_CLOSES));
    },
    dispose: () => freeTree(mesh),
  };
}

// ------------------------------------------------------------------ way back

const FOLD = /* glsl */ `
  uniform vec3 color; uniform float time, left;
  varying vec2 vUv;
  ${SQ}
  void main() {
    float r = length(vUv);
    if (r > 1.0) discard;
    float th = atan(vUv.x, vUv.y);
    // Creases that turn as they sink into the middle.
    float crease = pow(0.5 + 0.5 * sin(th * 6.0 + log(max(r, 0.02)) * 7.0 + time * 4.0), 8.0) * smoothstep(0.05, 0.3, r) * (1.0 - smoothstep(0.55, 0.8, r));
    float core = exp(-sq(r / 0.09));
    // The ring runs out clockwise from the top.
    float turn = fract(th / 6.2831853);
    float ring = exp(-sq((r - 0.88) / 0.035)) * (turn < left ? 1.0 : 0.10);
    float tip = exp(-sq((r - 0.88) / 0.07)) * exp(-sq((turn - left) / 0.012));
    vec3 c = color * (crease * 0.55 + ring * 1.5) + vec3(1.0) * (core * 0.9 + tip * 1.2);
    gl_FragColor = vec4(c, 1.0);
  }`;

export function foldView(color: THREE.ColorRepresentation, radius: number): FieldView {
  const u = { color: { value: new THREE.Color(color) }, time: { value: 0 }, left: { value: 1 } };
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2 * radius, 2 * radius), shader(FOLD, u));
  mesh.position.z = 1;
  return {
    obj: mesh,
    update(time, life) {
      u.time.value = time;
      u.left.value = 1 - life;
    },
    dispose: () => freeTree(mesh),
  };
}

// ------------------------------------------------------------------ pulses

const PULSE = /* glsl */ `
  uniform vec3 color; uniform float k; uniform float time; uniform int look;
  varying vec2 vUv;
  ${NOISE}
  float hexDist(vec2 p) {
    p = abs(p);
    return max(dot(p, normalize(vec2(1.0, 1.7320508))), p.x);
  }
  float hexEdge(vec2 p) {
    // Distance to the nearest edge of a hexagonal tiling.
    vec2 r = vec2(1.0, 1.7320508), h = r * 0.5;
    vec2 a = mod(p, r) - h, b = mod(p - h, r) - h;
    vec2 g = dot(a, a) < dot(b, b) ? a : b;
    return 0.5 - hexDist(g);
  }
  void main() {
    float r = length(vUv);
    if (r > 1.0) discard;
    float th = atan(vUv.y, vUv.x);
    float front = k;                       // where the wave has reached
    float fadeOut = 1.0 - smoothstep(0.55, 1.0, k);
    float edge = exp(-sq((r - front) / 0.03));
    float wake = smoothstep(front - 0.35, front, r) * step(r, front);   // the band just behind the front
    vec3 c = vec3(0.0);
    if (look == 0) {
      // Deflector: a ripple of hexagonal shield cells riding behind the front.
      float cells = smoothstep(0.08, 0.0, hexEdge(vUv * 9.0));
      c = color * (edge * 2.6 + wake * (0.12 + cells * 1.3));
    } else if (look == 1) {
      // EMP: a ragged, flickering front with static crawling behind it.
      float jitter = (fbmRound(th, 8.0, vec2(0.0, time * 20.0)) - 0.5) * 0.06;
      float e2 = exp(-sq((r - front - jitter) / 0.025));
      float stat = smoothstep(0.62, 0.9, noise(vec2(th * 40.0, r * 40.0 - time * 30.0)));
      c = mix(color, vec3(1.0), 0.25) * (e2 * 2.2 + wake * (0.05 + stat * 0.7));
    } else if (look == 2) {
      // Glyphs: three ripples of dashed, counter-turning rings.
      float sum = 0.0;
      for (int i = 0; i < 3; i++) {
        float fi = float(i);
        float rr = front - fi * 0.14;
        float band = exp(-sq((r - rr) / 0.022)) * step(0.0, rr);
        float dir = mod(fi, 2.0) < 0.5 ? 1.0 : -1.0;
        float dash = step(0.45, fract(th * (10.0 + fi * 4.0) / 6.2831853 + dir * time * 0.6));
        sum += band * (0.4 + dash) * (1.0 - fi * 0.25);
      }
      c = color * (sum * 2.2 + wake * 0.12);
    } else {
      c = color * (edge * 2.4 + wake * 0.15);
    }
    // A brief flash of light at the source as it fires.
    c += mix(color, vec3(1.0), 0.6) * exp(-r * r * 30.0) * (1.0 - smoothstep(0.0, 0.2, k)) * 0.9;
    gl_FragColor = vec4(c * fadeOut, 1.0);
  }
`;

const LOOKS: Record<PulseLook, number> = { deflector: 0, emp: 1, glyphs: 2, plain: 3 };

interface Pulse { obj: THREE.Group; u: { k: THREE.IUniform<number>; time: THREE.IUniform<number> }; t: number; duration: number; arcs: Emission; bolts: Bolt[]; look: PulseLook; x: number; y: number; radius: number; color: THREE.Color }

/** How many arcs of lightning an EMP throws out per second, while it spreads. */
const EMP_ARC_RATE = 45;

/** Expanding area blasts. Add `root` to the scene; call update(dt) every frame. */
export class Pulses {
  root: THREE.Group;
  list: Pulse[] = [];
  rng: Rng = makeRng(4242);
  time = 0;

  constructor(parent: THREE.Object3D) {
    this.root = new THREE.Group();
    parent.add(this.root);
  }

  spawn(x: number, y: number, radius: number, color: THREE.ColorRepresentation, look: PulseLook): void {
    const c = new THREE.Color(color);
    const u = { color: { value: c }, k: { value: 0 }, time: { value: this.time }, look: { value: LOOKS[look] } };
    const obj = new THREE.Group();
    obj.add(new THREE.Mesh(new THREE.PlaneGeometry(2 * radius, 2 * radius), shader(PULSE, u)));
    obj.position.set(x, y, 4);
    this.root.add(obj);
    this.list.push({ obj, u, t: 0, duration: look === 'glyphs' ? 0.7 : 0.5, arcs: new Emission(), bolts: [], look, x, y, radius, color: c });
  }

  update(dt: number): void {
    this.time += dt;
    for (let i = this.list.length - 1; i >= 0; i--) {
      const p = this.list[i];
      p.t += dt;
      const k = rampUp(p.t, p.duration);
      // Fast at first, easing out as it spreads.
      p.u.k.value = 1 - Math.pow(1 - k, 2.2);
      p.u.time.value = this.time;
      if (p.look === 'emp' && k < 0.6) for (let n = p.arcs.due(EMP_ARC_RATE, dt); n > 0; n--) this.arc(p);
      for (let j = p.bolts.length - 1; j >= 0; j--) {
        const b = p.bolts[j];
        b.t += dt;
        b.mesh.material.opacity = rampDown(b.t, b.life);
        if (b.t >= b.life) { p.obj.remove(b.mesh); b.mesh.geometry.dispose(); freeMaterial(b.mesh.material); p.bolts.splice(j, 1); }
      }
      if (k >= 1) { this.root.remove(p.obj); freeTree(p.obj); this.list.splice(i, 1); }
    }
  }

  /** An EMP arc from near the center out to the wave front. */
  arc(p: Pulse): void {
    const a = this.rng() * FULL_TURN;
    const reach = p.radius * Math.max(0.15, p.u.k.value);
    const from: [number, number] = [Math.cos(a) * reach * 0.1, Math.sin(a) * reach * 0.1];
    const to: [number, number] = [Math.cos(a + (this.rng() - 0.5) * 0.6) * reach, Math.sin(a + (this.rng() - 0.5) * 0.6) * reach];
    const mesh = new THREE.Mesh(boltGeometry(this.rng, from, to, { width: 2.4, jag: 0.28, branch: 0.2 }), boltMaterial(p.color.clone().lerp(new THREE.Color('#ffffff'), 0.5), 3));
    mesh.position.z = 1;
    p.obj.add(mesh);
    p.bolts.push({ mesh, t: 0, life: 0.08 + this.rng() * 0.06 });
  }

  clear(): void {
    for (const p of this.list) { this.root.remove(p.obj); freeTree(p.obj); }
    this.list = [];
  }
}
