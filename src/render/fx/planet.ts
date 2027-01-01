// How a planet is lit and drawn. Its pictures are made by src/render/textures/planetgen.ts; this puts them on
// a ball, under a low sun of its own so that some of the night side shows:
//
//  - the ground, with its hills catching the light, seas that glint, and city lights or
//    lava that show in the dark;
//  - clouds that drift over it, stand a little above it and cast shadows;
//  - air that glows along the lit edge and reddens where the sun is setting;
//  - on some gas giants, rings, which the planet shades and which shade the planet.
//
// The ground, clouds, inner air and the near side of the rings are one draw: they are worked out together for
// each pixel, which costs less than laying see-through balls over each other. The rest of the rings is drawn as if
// far behind everything, so rings never cover a ship.
//
// The shaders work in the planet's own space, as it turns, with the planet's radius as the unit.

import * as THREE from 'three';
import { times, type Radians } from '../../maths/angles.ts';
import { freeTree } from '../dispose.ts';
import { planetTextures, type PlanetTextures } from '../textures/textures.ts';
import { workersRun } from '../textures/texture-jobs.ts';
import type { Theme } from '../../sim/world/theme.ts';
import { makeRng } from '../../maths/util.ts';
import { reportSurvived } from '../../telemetry/telemetry.ts';

/** Which way the sun is: as in src/render/render.ts, but lower, so more of the night side shows. */
const SUN = new THREE.Vector3(-1, 1.15, 1.05).normalize();
/** Where the rings start and end, in planet radii. */
const RING_INNER = 1.32,
  RING_OUTER = 2.2;
/** How far the glow of the air reaches, in planet radii. */
const AIR = 1.14;
/** Pixels across the rings' picture, from the inner edge to the outer. */
const RING_PIXELS = 512;
/** Pixels along each face of the cube maps. On a phone the planet is small, and making a quarter of the pixels is quicker. */
const FACE_SIZE = { low: 256, high: 512 };
/** The first pictures shown have this share of the pixels each way: they are ready at once, and the full ones replace them within a second or two. */
const SKETCH = 1 / 4;

const VERTEX = /* glsl */ `
  uniform vec3 sun; uniform float radius;
  varying vec3 vAt; varying vec3 vSun; varying vec3 vEye;
  void main() {
    // (The planet is turned, moved and made bigger or smaller, but never stretched one way.)
    mat3 back = transpose(mat3(modelMatrix)) / dot(modelMatrix[0].xyz, modelMatrix[0].xyz);
    vAt = position / radius;
    vSun = back * sun;
    vEye = back * (cameraPosition - modelMatrix[3].xyz) / radius;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

/** The rings at a spot on their plane: their colour in full sun, and how much they hide. */
const RINGS = /* glsl */ `
  uniform sampler2D rings;
  vec4 ringAt(vec3 q) {
    float r = (length(q.xz) - ${RING_INNER.toFixed(3)}) / ${(RING_OUTER - RING_INNER).toFixed(3)};
    if (r <= 0.0 || r >= 1.0) return vec4(0.0);
    return textureLod(rings, vec2(r, 0.5), 0.0);
  }
  /** How much sun reaches a spot on the rings, past the planet. */
  float ringSun(vec3 q, vec3 s) {
    float along = dot(q, s);
    return along > 0.0 ? 1.0 : smoothstep(0.96, 1.03, length(q - s * along));
  }
`;

const SURFACE = /* glsl */ `
  uniform samplerCube surface, relief, clouds;
  uniform vec3 air, cloudColor, glowFaint, glowBright;
  uniform float time, drift, glow, lava, cloudy, ringed;
  varying vec3 vAt; varying vec3 vSun; varying vec3 vEye;
  ${RINGS}
  /** The clouds over a spot. They drift round the poles on their own. */
  float cloudAt(vec3 p) {
    float c = cos(drift), s = sin(drift);
    return textureCube(clouds, vec3(p.x * c - p.z * s, p.y, p.x * s + p.z * c)).r;
  }
  void main() {
    vec3 at = normalize(vAt), s = normalize(vSun), v = normalize(vEye - at);
    vec4 ground = textureCube(surface, at), lie = textureCube(relief, at);
    vec3 n = normalize(lie.xyz * 2.0 - 1.0);
    float up = dot(at, s), facing = clamp(dot(at, v), 0.0, 1.0);

    // Clouds are looked up where the eye meets a layer above the ground, and their shadows where the sun does.
    float cover = 0.0, shadow = 0.0, puff = 1.0;
    if (cloudy > 0.0) {
      vec3 high = at + v * 0.014 / max(facing, 0.25);
      cover = cloudAt(high);
      shadow = cloudAt(at + s * 0.022 / max(up, 0.3));
      puff = clamp(1.0 + (cover - cloudAt(high + s * 0.014)) * 1.3, 0.35, 1.12);
    }

    // The sun reddens as it sets.
    vec3 light = mix(vec3(1.0, 0.36, 0.13), vec3(1.0, 0.96, 0.9), smoothstep(-0.05, 0.42, up)) * 1.12;
    float day = smoothstep(-0.1, 0.14, up);
    if (ringed > 0.0 && s.y * at.y < 0.0) light *= 1.0 - ringAt(at - s * (at.y / s.y)).a * 0.8;
    // What little reaches the night side: starlight, and a cool gleam from the far side, as on the ships.
    vec3 dim = vec3(0.03, 0.04, 0.07) + vec3(0.05, 0.08, 0.13) * clamp(-up * 0.7 + 0.35, 0.0, 1.0);

    vec3 color = ground.rgb * (light * clamp(dot(n, s), 0.0, 1.0) * day * (1.0 - shadow * 0.6) + dim);
    float mirror = clamp(dot(at, normalize(s + v)), 0.0, 1.0);
    color += light * ground.a * day * (1.0 - shadow * 0.7) * (pow(mirror, 140.0) * 0.45 + pow(mirror, 16.0) * 0.1);
    // Lava shows by day too, and stirs.
    float shine = lie.a * mix(1.0 - smoothstep(-0.12, 0.12, up), 0.82 + 0.18 * sin(time * 0.8 + lie.a * 5.0 + dot(at, vec3(9.0, 7.0, 11.0))), lava);
    vec3 lit = mix(glowFaint, glowBright, smoothstep(0.35, 1.0, shine)) * shine * glow;
    color += lit * (1.0 - cover * 0.85);
    vec3 cloud = cloudColor * (light * smoothstep(-0.12, 0.75, up) * puff * 0.68 + dim * 1.3) + lit * 0.12;
    color = mix(color, cloud, cover * 0.94);

    // The air: a haze that thickens towards the edge, bright where the sun is up and red where it sets.
    float edge = 1.0 - facing, haze = pow(edge, 2.6);
    float low = up / 0.13; // (squared by hand: pow of a negative number is undefined, and NaN on some GPUs, which bloom spreads over the screen)
    vec3 dusk = mix(air, vec3(1.0, 0.42, 0.16), 0.5 * exp(-low * low));
    color = mix(color, dusk * (0.05 + 0.95 * smoothstep(-0.22, 0.45, up)), (haze * 0.85 + 0.05 * day) * (1.0 - 0.5 * lava));

    // Rings that pass in front.
    if (ringed > 0.0 && v.y * at.y < 0.0) {
      vec3 q = at - v * (at.y / v.y);
      vec4 ring = ringAt(q);
      color = mix(color, ring.rgb * (0.05 + 0.95 * ringSun(q, s)), ring.a);
    }
    gl_FragColor = vec4(color, 1.0);
  }
`;

/** The air outside the planet's edge, seen on the inside of a bigger ball. */
const HALO = /* glsl */ `
  uniform vec3 air;
  varying vec3 vAt; varying vec3 vSun; varying vec3 vEye;
  void main() {
    vec3 at = normalize(vAt), v = normalize(vEye - at * ${AIR.toFixed(3)});
    // How near the line of sight passes to the planet: 1 at its edge, 0 at the top of the air.
    vec3 nearest = vEye - v * dot(vEye, v);
    float high = clamp((length(nearest) - 1.0) / ${(AIR - 1).toFixed(3)}, 0.0, 1.0), up = dot(normalize(nearest), normalize(vSun));
    float low = (up + 0.05) / 0.2;
    vec3 color = mix(air, vec3(1.0, 0.42, 0.16), 0.6 * exp(-low * low));
    float a = pow(1.0 - high, 3.2) * (0.16 + 0.84 * smoothstep(-0.35, 0.5, up));
    gl_FragColor = vec4(color * a, a);
  }
`;

const RING_VERTEX = /* glsl */ `
  uniform vec3 sun; uniform float radius;
  varying vec3 vAt; varying vec3 vSun;
  void main() {
    vAt = position / radius;
    vSun = normalize(transpose(mat3(modelMatrix)) * sun);
    vec4 seen = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * seen;
    // As deep as if it were far below: behind the ships, and behind the planet, which draws the near side itself.
    vec4 below = projectionMatrix * (seen - vec4(0.0, 0.0, radius * 3.0, 0.0));
    gl_Position.z = below.z / below.w * gl_Position.w;
  }
`;

const RING_SURFACE = /* glsl */ `
  varying vec3 vAt; varying vec3 vSun;
  ${RINGS}
  void main() {
    vec3 s = normalize(vSun);
    vec4 ring = ringAt(vAt);
    gl_FragColor = vec4(ring.rgb * (0.05 + 0.95 * ringSun(vAt, s)), ring.a);
  }
`;

/** The rings' picture: colour and thickness from the inner edge to the outer, in ringlets of every width with a few clear gaps. */
export function ringPixels(colors: string[], seed: number): Uint8Array {
  const rng = makeRng(seed + 400),
    out = new Uint8Array(RING_PIXELS * 4),
    at = (i: number) => new THREE.Color(colors[Math.min(i, colors.length - 1)]);
  const [dark, pale] = [at(2).lerp(at(0), 0.5), at(3).lerp(at(1), 0.45)];
  // Layers of steps, each finer and fainter than the last.
  const layers = [9, 27, 80, 240].map((n) => Array.from({ length: n + 1 }, () => rng()));
  const gaps = [0.62 + rng() * 0.06, 0.2 + rng() * 0.2, 0.86 + rng() * 0.05].map((where, i) => ({
    where,
    half: [0.028, 0.008, 0.007][i],
  }));
  const c = new THREE.Color();
  for (let i = 0; i < RING_PIXELS; i++) {
    const r = (i + 0.5) / RING_PIXELS;
    let v = 0;
    layers.forEach((steps, l) => {
      const x = r * (steps.length - 1),
        k = Math.floor(x),
        f = x - k;
      v += (steps[k] + (steps[k + 1] - steps[k]) * f * f * (3 - 2 * f)) * [0.38, 0.27, 0.2, 0.15][l];
    });
    let thick =
      THREE.MathUtils.smoothstep(v, 0.24, 0.66) *
      THREE.MathUtils.smoothstep(r, 0, 0.12) *
      (1 - THREE.MathUtils.smoothstep(r, 0.94, 1));
    for (const g of gaps) thick *= THREE.MathUtils.smoothstep(Math.abs(r - g.where), g.half * 0.5, g.half);
    c.copy(dark).lerp(pale, THREE.MathUtils.smoothstep(v, 0.3, 0.7));
    out.set(
      [c.r, c.g, c.b].map((x) => Math.min(1, x * 0.62) * 255),
      i * 4,
    );
    out[i * 4 + 3] = thick * 0.7 * 255;
  }
  return out;
}

export class PlanetLook {
  /** Everything there is to see. Out of sight until the first pictures arrive from the workers (a moment at most). */
  obj = new THREE.Group();
  /** The ball itself, which turns. */
  spin: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;
  private pictures: PlanetTextures | null = null;
  private rings: THREE.Texture | null = null;
  private disposed = false;

  constructor(p: Theme['centralBody'], { lowPower }: { lowPower: boolean }) {
    const [glowFaint, glowBright] = glowColors(p);
    const shared = { sun: { value: SUN }, radius: { value: p.radius } },
      air = { value: new THREE.Color(p.atmosphereColor) };
    const rings = { value: null as THREE.Texture | null };
    this.spin = new THREE.Mesh(
      new THREE.SphereGeometry(p.radius, 96, 64),
      new THREE.ShaderMaterial({
        uniforms: {
          ...shared,
          air,
          rings,
          surface: { value: null },
          relief: { value: null },
          clouds: { value: null },
          cloudColor: { value: new THREE.Color(p.cloudColor ?? '#ffffff') },
          glowFaint: { value: glowFaint },
          glowBright: { value: glowBright },
          time: { value: 0 },
          drift: { value: 0 },
          glow: { value: p.look === 'magma' ? (p.glow || 1) * 1.15 : 1 },
          lava: { value: p.look === 'magma' ? 1 : 0 },
          cloudy: { value: 0 },
          ringed: { value: p.rings ? 1 : 0 },
        },
        vertexShader: VERTEX,
        fragmentShader: SURFACE,
      }),
    );
    this.obj.visible = false;
    // Each world leans its own way, always with its north a little towards the eye.
    const tilt = new THREE.Group();
    tilt.rotation.set(0.45, 0, (makeRng(p.seed + 1)() - 0.5) * 1.1);
    tilt.add(this.spin);
    this.obj.add(tilt);

    if (p.rings) {
      this.rings = rings.value = ringPicture(p);
      tilt.add(ringsRound(p.radius, { ...shared, rings }));
    }
    this.obj.add(halo(p.radius, { ...shared, air }));

    this.paint(p, lowPower ? FACE_SIZE.low : FACE_SIZE.high).catch((err) =>
      reportSurvived('Could not make the planet textures', err, 'picture-failed'),
    );
  }

  /** Have the pictures made: a quick sketch, all of it asked for before the sky, then the full ones. */
  private async paint(p: Theme['centralBody'], size: number): Promise<void> {
    for (const sketch of [true, false]) {
      // (Without workers the page stands still meanwhile, so it makes do with less.)
      const full = workersRun() ? size : FACE_SIZE.low;
      const made = await (sketch ? planetTextures(p, full * SKETCH) : planetTextures(p, full, () => !this.disposed));
      if (!made) return;
      if (this.disposed) {
        freeAll(made);
        return;
      } // a newer body replaced this one
      const u = this.spin.material.uniforms,
        last = this.pictures;
      u.surface.value = made.surface;
      u.relief.value = made.relief;
      u.clouds.value = made.clouds;
      u.cloudy.value = made.clouds ? 1 : 0;
      this.pictures = made;
      this.obj.visible = true;
      if (last) freeAll(last);
    }
  }

  /** `time`: seconds since the renderer started. `turn`: how far the planet turns this frame; its clouds go a little further. */
  update(time: number, turn: Radians): void {
    const u = this.spin.material.uniforms;
    this.spin.rotation.y += turn;
    u.time.value = time;
    u.drift.value += times(turn, 0.35);
  }

  dispose(): void {
    this.disposed = true;
    if (this.pictures) freeAll(this.pictures);
    this.rings?.dispose();
    // (The material may be kept for its shader: it must not keep the pictures.)
    this.obj.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      const { uniforms } = o.material as THREE.ShaderMaterial;
      for (const k of ['surface', 'relief', 'clouds', 'rings']) if (uniforms[k]) uniforms[k].value = null;
    });
    freeTree(this.obj);
  }
}

/** What lights up on the night side: its colour where it is faint and where it is brightest. */
function glowColors(p: Theme['centralBody']): [THREE.Color, THREE.Color] {
  if (p.look === 'magma') return [new THREE.Color(p.colors[2] ?? '#ff5a1a'), new THREE.Color(p.colors[3] ?? '#ffd060')];
  if (p.look === 'water') return [new THREE.Color('#0a8f9a'), new THREE.Color('#48ffe0')];
  if (p.look === 'ice') return [new THREE.Color('#1060a0'), new THREE.Color('#70d8ff')];
  return [new THREE.Color('#ff9038'), new THREE.Color('#ffd8a0')];
}

function ringPicture({ colors, seed }: Theme['centralBody']): THREE.DataTexture {
  const map = new THREE.DataTexture(ringPixels(colors, seed), RING_PIXELS, 1);
  map.magFilter = map.minFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  return map;
}

/** The rings of a planet this big. */
function ringsRound(radius: number, uniforms: Record<string, THREE.IUniform>): THREE.Mesh {
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(radius * RING_INNER, radius * RING_OUTER, 128).rotateX(-Math.PI / 2),
    new THREE.ShaderMaterial({
      uniforms,
      vertexShader: RING_VERTEX,
      fragmentShader: RING_SURFACE,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  ring.renderOrder = -10; // before anything else see-through: smoke, sparks and glows keep no depth to hide the rings with
  return ring;
}

/** The glow of the air round a planet this big. */
function halo(radius: number, uniforms: Record<string, THREE.IUniform>): THREE.Mesh {
  return new THREE.Mesh(
    new THREE.SphereGeometry(radius * AIR, 64, 48),
    new THREE.ShaderMaterial({
      uniforms,
      vertexShader: VERTEX,
      fragmentShader: HALO,
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  );
}

const freeAll = (t: PlanetTextures): void => {
  t.surface.dispose();
  t.relief.dispose();
  t.clouds?.dispose();
};
