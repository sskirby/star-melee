// Procedural ship meshes. Each ship JSON picks a `model.type` and colors; every
// model points along +X with +Z up (towards the camera) and is built at unit
// size, then scaled to the ship's collision radius.
//
// The hulls themselves are in src/render/models/hulls/, one file each (see src/render/models/hulls/kit.ts
// for what a builder gets and returns). This file holds what they share: the
// surface textures, materials and the toolkit `k`, and buildShipModel, which
// sizes a hull to its ship and adds the engine flames and shield bubble.

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { clamp, makeRng } from '../../maths/util.ts';
import { makeNoise, context2d } from '../textures/textures.ts';
import { SKIN_SIZE, SKIN_KINDS, type SkinKind } from '../textures/surfacegen.ts';
import { PLATING_SIZE, PLATING_KINDS, type PlatingKind } from '../textures/plating.ts';
import { markLive, markMoving, mergeHull } from './hull-merge.ts';
import { runJob } from '../textures/texture-jobs.ts';
import { HULLS } from './hulls/index.ts';
import { FALLBACK_HULL, isHullType } from '../../config/hull-names.ts';
import type { Color, ModelConfig, ShipConfig } from '../../config/types.ts';
import type { Ship } from '../../sim/world/world.ts';
import { lerp } from '../../maths/curves.ts';
import { FULL_TURN } from '../../maths/angles.ts';
import { reportSurvived } from '../../telemetry/telemetry.ts';
import { PI, V2, V3 } from './hulls/kit.ts';

/** A point in model space. */
export type XYZ = [number, number, number];
/** A nozzle exit where a flame starts: [x, y, z] and an optional radius. */
export type Engine = number[];
/** What a hull builder returns: the model, its engine exits, and optionally an animation. */
export interface Hull {
  group: THREE.Group;
  engines: Engine[];
  /** `clawOut`: the claw it throws has left the ship. */
  update?: (time: number, ship?: Ship, clawOut?: boolean) => void;
}
/** Builds one hull style from a ship's `model` block and the toolkit. */
export type HullBuilder = (m: ModelConfig, k: Toolkit) => Hull;
export type Toolkit = ReturnType<typeof toolkit>;
/** A built ship, ready for the scene. */
export interface ShipModel {
  root: THREE.Group;
  body: THREE.Group;
  flames: THREE.Mesh[];
  shield: THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>;
  update(time: number, ship?: Ship, clawOut?: boolean): void;
  /** The parts `update` moves, blinks or hides, in the order they were built. */
  moving: THREE.Object3D[];
}
/** Settings shared by every three.js material constructor used here. */
type MaterialOptions = THREE.MeshStandardMaterialParameters;

// ---------------------------------------------------------------- surface detail
//
// Each surface is drawn once as a seamless height field, which becomes a
// normal map (so seams, rivets, hatches and wrinkles catch the light) and,
// for plating, a matching color map. The pixels come from src/render/textures/surfacegen.ts,
// made in the texture workers; prepareSurfaces() starts them early.

/** A texture of size x size pixels that shows one flat color until fill() gives it its real pixels. */
function placeholder(size: number, rgb: [number, number, number], colorSpace: THREE.ColorSpace): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = context2d(c);
  g.fillStyle = `rgb(${rgb.join(',')})`;
  g.fillRect(0, 0, size, size);
  return texture(c, colorSpace);
}

function texture(canvas: HTMLCanvasElement, colorSpace: THREE.ColorSpace): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(canvas);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = colorSpace;
  t.anisotropy = 8;
  return t;
}

/** Draw pixels made by a texture worker into a placeholder() texture (same size). */
function fill(t: THREE.CanvasTexture, pixels: Uint8ClampedArray): void {
  const c = t.image as HTMLCanvasElement;
  context2d(c).putImageData(new ImageData(pixels as Uint8ClampedArray<ArrayBuffer>, c.width, c.height), 0, 0);
  t.needsUpdate = true;
}

const FLAT_NORMAL: [number, number, number] = [128, 128, 255];

interface Plating {
  map: THREE.CanvasTexture;
  normal: THREE.CanvasTexture;
  finish: THREE.CanvasTexture;
}
const platingTextures: Partial<Record<PlatingKind, Plating>> = {};
/** Hull plating (see src/render/textures/plating.ts). Made in a worker: plain grey and flat
 *  until it arrives, which is usually before the first ship. */
function plating(kind: PlatingKind): Plating {
  const done = platingTextures[kind];
  if (done) return done;
  const t = {
    map: placeholder(PLATING_SIZE, [217, 217, 217], THREE.SRGBColorSpace),
    normal: placeholder(PLATING_SIZE, FLAT_NORMAL, THREE.NoColorSpace),
    finish: placeholder(PLATING_SIZE, [255, 240, 204], THREE.NoColorSpace),
  };
  platingTextures[kind] = t;
  runJob({ kind: 'plating', plating: kind }).then(
    (px) => {
      fill(t.map, px.map);
      fill(t.normal, px.normal);
      fill(t.finish, px.finish);
    },
    (err) => reportSurvived(`Could not make the ${kind} plating texture`, err, 'picture-failed'),
  );
  return t;
}

interface Skin {
  map: THREE.CanvasTexture;
  normal: THREE.CanvasTexture;
}
const skinTextures: Partial<Record<SkinKind, Skin>> = {};
/** A natural surface's maps (see skinPixels in src/render/textures/surfacegen.ts), made in a worker: flat until they arrive. */
function skin(kind: SkinKind): Skin {
  const done = skinTextures[kind];
  if (done) return done;
  const t = {
    map: placeholder(SKIN_SIZE, [217, 217, 217], THREE.SRGBColorSpace),
    normal: placeholder(SKIN_SIZE, FLAT_NORMAL, THREE.NoColorSpace),
  };
  skinTextures[kind] = t;
  runJob({ kind: 'skin', skin: kind }).then(
    (px) => {
      fill(t.normal, px.normal);
      fill(t.map, px.map);
    },
    (err) => reportSurvived(`Could not make the ${kind} texture`, err, 'picture-failed'),
  );
  return t;
}

/** Start making every surface texture now (in the workers), so they're ready by the time the first ships are built. */
export function prepareSurfaces(): void {
  for (const kind of PLATING_KINDS) plating(kind);
  for (const kind of SKIN_KINDS) skin(kind);
}

/**
 * Lay plating over every part under `group` whose material asks for it. Each
 * face takes the flattest of the three box projections. A part on the ship's
 * centre line is cut along it and its two halves mirror each other, as a
 * built ship's would; parts elsewhere each start at their own place in the
 * tile, the same place for a port part and its starboard twin.
 */
export function layPlating(group: THREE.Object3D, density: number): void {
  group.updateMatrixWorld(true);
  const laid = new Map<THREE.BufferGeometry, THREE.BufferGeometry>();
  group.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || !o.material.userData?.boxUV) return;
    let geo = laid.get(o.geometry);
    if (!geo) laid.set(o.geometry, (geo = platedShape(o, density)));
    o.geometry = geo;
  });
}

/** The shape of a plated part, with UVs that suit its size and where it is (its `matrixWorld`). */
function platedShape(part: THREE.Mesh, density: number): THREE.BufferGeometry {
  const at = new THREE.Vector3(),
    turn = new THREE.Quaternion(),
    s = new THREE.Vector3();
  part.matrixWorld.decompose(at, turn, s);
  const central = Math.abs(at.y) < 1e-4 && Math.abs(turn.x) + Math.abs(turn.z) < 1e-4;
  const [du, dv] = tileStart(at, part.geometry.attributes.position.count);
  return plateUV(part.geometry, s.set(Math.abs(s.x), Math.abs(s.y), Math.abs(s.z)), density, du, dv, central);
}

/** Where in the plating's tile a part of so many corners begins: its own place, but the same for its starboard twin. */
function tileStart(at: THREE.Vector3, corners: number): [number, number] {
  const place = Math.abs(
    Math.round(at.x * 100) * 73 + Math.round(Math.abs(at.y) * 100) * 151 + Math.round(at.z * 100) * 37 + corners * 7,
  );
  return [(place % 97) / 97, (place % 89) / 89];
}

/** `from` with its own corners for every face and box-projected UVs, `du`, `dv` into the tile; cut and mirrored along y = 0 if `central`. */
function plateUV(
  from: THREE.BufferGeometry,
  scale: THREE.Vector3,
  density: number,
  du: number,
  dv: number,
  central: boolean,
): THREE.BufferGeometry {
  let geo = from.index ? from.toNonIndexed() : from.clone();
  if (central) geo = cutAlongMiddle(geo);
  // (Plain numbers rather than vectors: this goes over every corner of every part as a ship is built.)
  const p = geo.attributes.position.array,
    count = geo.attributes.position.count,
    uv = new Float32Array(count * 2);
  const { x: sx, y: sy, z: sz } = scale;
  for (let i = 0; i < count; i += 3) {
    const o = i * 3;
    const ux = (p[o + 3] - p[o]) * sx,
      uy = (p[o + 4] - p[o + 1]) * sy,
      uz = (p[o + 5] - p[o + 2]) * sz;
    const vx = (p[o + 6] - p[o]) * sx,
      vy = (p[o + 7] - p[o + 1]) * sy,
      vz = (p[o + 8] - p[o + 2]) * sz;
    const ax = Math.abs(uy * vz - uz * vy),
      ay = Math.abs(uz * vx - ux * vz),
      az = Math.abs(ux * vy - uy * vx);
    for (let c = i; c < i + 3; c++) {
      const x = p[c * 3] * sx,
        y = (central ? Math.abs(p[c * 3 + 1]) : p[c * 3 + 1]) * sy,
        z = p[c * 3 + 2] * sz;
      const fromAbove = az >= ax && az >= ay,
        fromBow = !fromAbove && ax >= ay;
      uv[c * 2] = (fromBow ? y : x) * density + du;
      uv[c * 2 + 1] = (fromAbove ? y : z) * density + dv;
    }
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return geo;
}

/** Split every triangle that crosses y = 0, so that no face lies on both sides (`geo` has no index). */
function cutAlongMiddle(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const position = geo.attributes.position,
    near = 1e-5;
  const crosses = (i: number) => {
    const a = position.getY(i),
      b = position.getY(i + 1),
      c = position.getY(i + 2);
    return Math.min(a, b, c) < -near && Math.max(a, b, c) > near;
  };
  // Where each corner of the cut shape comes from: `t` of the way from corner `from` to corner `to` of the old one.
  const from: number[] = [],
    to: number[] = [],
    t: number[] = [];
  for (let i = 0; i < position.count; i += 3) {
    if (!crosses(i)) {
      for (let j = i; j < i + 3; j++) {
        from.push(j);
        to.push(j);
        t.push(0);
      }
      continue;
    }
    for (const side of [1, -1]) {
      const kept = cornersOnSide(position, i, side);
      for (let j = 2; j < kept.length; j++)
        for (const [a, b, along] of [kept[0], kept[j - 1], kept[j]]) {
          from.push(a);
          to.push(b);
          t.push(along);
        }
    }
  }
  return from.length === position.count ? geo : blendCorners(geo, from, to, t);
}

/** The part on one side of y = 0 of the triangle that starts at corner `i`. It has three or four corners: each is some way from one old one to another. */
function cornersOnSide(
  position: THREE.BufferAttribute | THREE.InterleavedBufferAttribute,
  i: number,
  side: number,
): [from: number, to: number, t: number][] {
  const kept: [number, number, number][] = [];
  for (let j = 0; j < 3; j++) {
    const a = i + j,
      b = i + ((j + 1) % 3),
      ya = position.getY(a) * side,
      yb = position.getY(b) * side;
    if (ya >= 0) kept.push([a, a, 0]);
    if (ya * yb < 0) kept.push([a, b, ya / (ya - yb)]);
  }
  return kept;
}

/** A shape with a corner for each of these: `t` of the way from corner `from` to corner `to` of `geo`, in all that a corner has. */
function blendCorners(geo: THREE.BufferGeometry, from: number[], to: number[], t: number[]): THREE.BufferGeometry {
  const cut = new THREE.BufferGeometry();
  for (const [name, { array, itemSize: n }] of Object.entries(geo.attributes)) {
    const out = new Float32Array(from.length * n);
    for (let i = 0; i < from.length; i++)
      for (let j = 0; j < n; j++) out[i * n + j] = lerp(array[from[i] * n + j], array[to[i] * n + j], t[i]);
    cut.setAttribute(name, new THREE.BufferAttribute(out, n));
  }
  return cut;
}

// ---------------------------------------------------------------- materials

/** Plated hull, of heavy `armour` unless told `plating: 'sleek'` or `'scrap'` (see src/render/textures/plating.ts).
 *  Keep roughness up around 0.45+: glossier big panels throw the sun's
 *  highlight past the bloom threshold and the hull flashes as it banks. */
function hull(
  color: THREE.ColorRepresentation,
  { detail = 1, plating: kind = 'armour', ...opts }: MaterialOptions & { detail?: number; plating?: PlatingKind } = {},
): THREE.MeshStandardMaterial {
  const t = plating(kind);
  const m = new THREE.MeshStandardMaterial({
    color,
    roughness: 0.6,
    metalness: 0.5,
    map: t.map,
    normalMap: t.normal,
    roughnessMap: t.finish,
    metalnessMap: t.finish,
    normalScale: V2(detail, detail),
    ...opts,
  });
  m.userData.boxUV = true;
  return m;
}
/** Living surface (wrinkled `flesh`, ridged `chitin`...) or ornate alien metal: see skinPixels in src/render/textures/surfacegen.ts. */
function organic(
  kind: SkinKind,
  detail = 1,
  opts: THREE.MeshPhysicalMaterialParameters = {},
  Material: typeof THREE.MeshStandardMaterial | typeof THREE.MeshPhysicalMaterial = THREE.MeshStandardMaterial,
): THREE.MeshStandardMaterial {
  const t = skin(kind);
  const m = new Material({
    roughness: 0.4,
    metalness: 0.05,
    map: t.map,
    normalMap: t.normal,
    normalScale: V2(detail, detail),
    ...opts,
  });
  m.userData.boxUV = true;
  return m;
}
/** Unplated surface (trim, organic skin, crystal). */
function plain(color: THREE.ColorRepresentation, opts: MaterialOptions = {}): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.4, ...opts });
}
/** Dark metal for nozzles, guns and greebles. */
function dark(opts: MaterialOptions = {}): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color: '#2a2e35', roughness: 0.6, metalness: 0.7, ...opts });
}
/** Canopy glass: small, so a little gloss reads as a glint rather than a flash. */
function glass(color: THREE.ColorRepresentation = '#1a2a40'): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.25, metalness: 0.9 });
}
/** Additive light. `k` above 1 pushes it over the bloom threshold. */
function glow(color: THREE.ColorRepresentation, k = 2.2, opacity = 0.9): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({
    color: new THREE.Color(color).multiplyScalar(k),
    transparent: true,
    opacity,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
}

// ---------------------------------------------------------------- shapes

/** Solid of revolution along X. `profile` is [[x, radius], ...] from tail to nose. */
function lathe(profile: [number, number][], segments = 24): THREE.LatheGeometry {
  const pts = profile.map(([x, r]) => V2(Math.max(r, 1e-4), x));
  const g = new THREE.LatheGeometry(pts, segments);
  g.rotateZ(-PI / 2); // lathe axis +Y -> +X
  return g;
}
/** Outline in the XY plane from [[x, y], ...]. */
function outline(points: [number, number][]): THREE.Shape {
  const s = new THREE.Shape();
  points.forEach(([x, y], i) => (i ? s.lineTo(x, y) : s.moveTo(x, y)));
  s.closePath();
  return s;
}
/** Outline mirrored across the X axis: give the +Y half from nose to tail. */
function mirrored(half: [number, number][]): THREE.Shape {
  const back = half
    .slice()
    .reverse()
    .map(([x, y]): [number, number] => [x, -y])
    .filter(([, y], i) => !(i === 0 && y === 0));
  return outline([...half, ...back]);
}
/** Extrude a shape into a slab of `depth`, centred on z = 0, with rounded edges. */
function slab(shape: THREE.Shape, depth: number, bevel = depth * 0.35, bevelSegments = 2): THREE.ExtrudeGeometry {
  const g = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments,
    curveSegments: 20,
  });
  g.translate(0, 0, -depth / 2);
  return g;
}
/** Tube along a smooth curve through `points`, tapering from r0 to r1. */
function taperTube(points: THREE.Vector3[], r0: number, r1: number, tubular = 24, radial = 8): THREE.TubeGeometry {
  const curve = new THREE.CatmullRomCurve3(points);
  const g = new THREE.TubeGeometry(curve, tubular, 1, radial, false);
  const p = g.attributes.position,
    c = new THREE.Vector3(),
    v = new THREE.Vector3();
  for (let i = 0; i <= tubular; i++) {
    curve.getPointAt(i / tubular, c);
    const r = lerp(r0, r1, i / tubular);
    for (let j = 0; j <= radial; j++) {
      const idx = i * (radial + 1) + j;
      v.fromBufferAttribute(p, idx).sub(c).multiplyScalar(r).add(c);
      p.setXYZ(idx, v.x, v.y, v.z);
    }
  }
  g.computeVertexNormals();
  return g;
}
/** A sphere whose surface is pushed in and out by noise: rock, flesh, blobs. */
function lumpy(radius: number, amount: number, seed: number, detail = 4): THREE.BufferGeometry {
  let g: THREE.BufferGeometry = new THREE.IcosahedronGeometry(radius, detail);
  g.deleteAttribute('normal');
  g.deleteAttribute('uv');
  g = mergeVertices(g);
  const noise = makeNoise(seed);
  const p = g.attributes.position,
    v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const n = noise.fbm(v.x * 2.5 + 7, v.y * 2.5, v.z * 2.5, 4);
    v.multiplyScalar(1 + n * amount);
    p.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  return g;
}

function mesh<G extends THREE.BufferGeometry, M extends THREE.Material | THREE.Material[]>(
  geo: G,
  material: M,
  [x, y, z]: XYZ = [0, 0, 0],
  parent: THREE.Object3D | null = null,
): THREE.Mesh<G, M> {
  const m = new THREE.Mesh(geo, material);
  m.position.set(x, y, z);
  parent?.add(m);
  return m;
}

// ---------------------------------------------------------------- toolkit

/** What hulls are built with: materials in the colours of `m`, shapes and parts. `seed` decides where its machinery lands. */
export function toolkit(m: ModelConfig, seed: number) {
  const rng = makeRng(seed);
  const blinkers: THREE.Mesh[] = [];
  const k = {
    rng,
    hull,
    organic,
    plain,
    dark,
    glass,
    glow,
    lathe,
    disc,
    outline,
    mirrored,
    slab,
    taperTube,
    lumpy,
    mesh,
    V3,
    /** Say that `update` moves, turns, scales or hides this object. Every other part is joined into a few big meshes and can't be moved afterwards. */
    moving: markMoving,
    /** Say that `update` changes this material (a pulsing light's opacity, say). */
    live: markLive,
    /** A bell nozzle facing -X: a flared, banded bell with a lip, vanes inside and a glowing throat. Returns the flame anchor. */
    nozzle(g: THREE.Object3D, x: number, y: number, z: number, r: number, len = r * 1.4): Engine {
      const metal = dark({ side: THREE.DoubleSide });
      const bell = new THREE.Group();
      bell.position.set(x, y, z);
      g.add(bell);
      mesh(
        lathe(
          [
            [-len * 0.94, r * 0.88],
            [-len, r * 0.94],
            [-len, r],
            [-len * 0.9, r * 1.02],
            [-len * 0.35, r * 0.82],
            [0, r * 0.6],
          ],
          28,
        ),
        metal,
        [0, 0, 0],
        bell,
      );
      for (const t of [0.25, 0.5, 0.75])
        mesh(
          new THREE.TorusGeometry(r * lerp(0.68, 0.98, t), r * 0.045, 5, 28),
          plain('#555b64', { metalness: 0.8 }),
          [-len * t, 0, 0],
          bell,
        ).rotation.y = PI / 2;
      for (let i = 0; i < 8; i++) {
        const vane = mesh(new THREE.BoxGeometry(len * 0.4, r * 0.05, r * 0.5), metal, [-len * 0.72, 0, 0], bell);
        vane.rotation.x = (i / 8) * FULL_TURN;
        vane.translateZ(r * 0.62);
      }
      const throat = mesh(new THREE.CircleGeometry(r * 0.8, 24), glow(m.engine, 1.8), [-len * 0.5, 0, 0], bell);
      throat.rotation.y = -PI / 2;
      return [x - len, y, z, r];
    },
    /** A row of lit windows from a to b. */
    windows(g: THREE.Object3D, a: XYZ, b: XYZ, n: number, size = 0.018, color: Color = m.windows ?? '#ffe6b0'): void {
      const mat = glow(color, 1.3, 1);
      const geo = new THREE.BoxGeometry(size, size, size);
      for (let i = 0; i < n; i++) {
        const t = n === 1 ? 0.5 : i / (n - 1);
        mesh(geo, mat, [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)], g);
      }
    },
    /** A blinking navigation light. */
    navLight(g: THREE.Object3D, pos: XYZ, color: Color, phase = 0): THREE.Mesh {
      const l = mesh(new THREE.SphereGeometry(0.025, 8, 6), glow(color, 2.5, 1), pos, g);
      markMoving(l);
      l.userData.phase = phase;
      blinkers.push(l);
      return l;
    },
    /** Machinery scattered over a rectangle at height z: stepped boxes, tanks lying down, stacks and domes, `n` of them (each side, if `mirror`). */
    greebles(
      g: THREE.Object3D,
      n: number,
      [x0, x1]: [number, number],
      [y0, y1]: [number, number],
      z: number,
      size = 0.06,
      { mirror = true, material }: { mirror?: boolean; material?: THREE.Material } = {},
    ): void {
      const mat = material ?? hull(m.color, { color: new THREE.Color(m.color).multiplyScalar(0.8) });
      const metal = dark({ color: '#4a505a' });
      for (let i = 0; i < n; i++) {
        const w = size * (0.4 + rng()),
          l = size * (0.4 + rng()),
          h = size * (0.3 + rng() * 0.7);
        const x = x0 + rng() * (x1 - x0),
          y = y0 + rng() * (y1 - y0),
          kind = rng();
        for (const side of mirror ? [1, -1] : [1]) {
          const add = (geo: THREE.BufferGeometry, of: THREE.Material, dx: number, dy: number, dz: number) =>
            mesh(geo, of, [x + dx, side * (y + dy), z + dz], g);
          if (kind < 0.55) {
            add(new THREE.BoxGeometry(l, w, h), mat, 0, 0, h / 2);
            add(new THREE.BoxGeometry(l * 0.6, w * 0.6, h * 0.35), metal, 0, 0, h * 1.17);
          } else if (kind < 0.8) {
            const tank = new THREE.CapsuleGeometry(w * 0.32, l, 3, 10).rotateZ(PI / 2);
            add(tank, mat, 0, 0, w * 0.25);
            add(new THREE.BoxGeometry(l * 0.18, w * 0.72, w * 0.5), metal, 0, 0, w * 0.2);
          } else {
            add(new THREE.CylinderGeometry(w * 0.3, w * 0.36, h, 10).rotateX(PI / 2), metal, 0, 0, h / 2);
            add(new THREE.SphereGeometry(w * 0.27, 10, 5, 0, FULL_TURN, 0, PI / 2).rotateX(PI / 2), mat, 0, 0, h);
          }
        }
      }
    },
    /** A gun turret on a ring: a faceted house, a mantlet and twin barrels with muzzle collars, pointing forward. */
    turret(g: THREE.Object3D, [x, y, z]: XYZ, s = 0.05, angle = 0): THREE.Group {
      const t = new THREE.Group(),
        metal = dark(),
        paint = hull(m.color, { color: new THREE.Color(m.color).multiplyScalar(0.62) });
      t.position.set(x, y, z);
      t.rotation.z = angle;
      mesh(new THREE.CylinderGeometry(s * 1.02, s * 1.1, s * 0.24, 20).rotateX(PI / 2), metal, [0, 0, s * 0.1], t);
      mesh(
        slab(
          mirrored([
            [s * 0.95, 0],
            [s * 0.95, s * 0.42],
            [s * 0.35, s * 0.8],
            [-s * 0.6, s * 0.72],
            [-s * 0.95, s * 0.35],
            [-s * 0.95, 0],
          ]),
          s * 0.42,
          s * 0.12,
          1,
        ),
        paint,
        [0, 0, s * 0.45],
        t,
      );
      mesh(new THREE.BoxGeometry(s * 0.5, s * 0.5, s * 0.16), metal, [-s * 0.35, 0, s * 0.82], t);
      for (const side of [1, -1]) {
        mesh(new THREE.BoxGeometry(s * 0.34, s * 0.36, s * 0.34), metal, [s * 0.98, side * s * 0.36, s * 0.46], t);
        mesh(
          new THREE.CylinderGeometry(s * 0.13, s * 0.17, s * 1.7, 10).rotateZ(-PI / 2),
          metal,
          [s * 1.85, side * s * 0.36, s * 0.46],
          t,
        );
        mesh(
          new THREE.CylinderGeometry(s * 0.2, s * 0.2, s * 0.3, 10).rotateZ(-PI / 2),
          metal,
          [s * 2.6, side * s * 0.36, s * 0.46],
          t,
        );
      }
      g.add(t);
      return t;
    },
    /** A rounded box. */
    rbox(w: number, d: number, h: number, r = Math.min(w, d, h) * 0.25): RoundedBoxGeometry {
      return new RoundedBoxGeometry(w, d, h, 2, r);
    },
    blinkers,
  };
  return k;
}

/** Solid of revolution around Z (a disc lying in the play plane). `profile` is [[radius, z], ...] bottom to top. */
function disc(profile: [number, number][], segments = 48): THREE.LatheGeometry {
  const g = new THREE.LatheGeometry(
    profile.map(([r, z]) => V2(Math.max(r, 1e-4), z)),
    segments,
  );
  g.rotateX(PI / 2); // lathe axis +Y -> +Z
  return g;
}

/** Shared building blocks for other procedural meshes (drones, projectiles: see props.ts). */
export const kit = { hull, organic, plain, dark, glass, glow, lathe, slab, outline, mirrored, taperTube, lumpy, mesh };

/** World units covered by one repeat of the plating texture, and the fewest and most repeats across a unit of the model. */
const PLATING_TILE = 70;
const PLATING_DENSITY = { min: 0.45, max: 0.95 };

/** A ship's hull just as its builder makes it, every part still separate: buildShipModel goes on from here. */
export function buildHull(cfg: Pick<ShipConfig, 'model' | 'id'>): Hull & { blinkers: THREE.Mesh[] } {
  const type = isHullType(cfg.model.type) ? cfg.model.type : FALLBACK_HULL;
  const k = toolkit(cfg.model, seedOf(cfg.id ?? type));
  return { ...HULLS[type](cfg.model, k), blinkers: k.blinkers };
}

const seedOf = (s: string) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);

/** What buildShipModel put in its models, as opposed to what has been hung on them since. */
const ownParts = new WeakSet<THREE.Object3D>();

/**
 * A second ship that draws the same shapes as `model`, each part in the
 * material `look` makes of its own, and whose moving parts follow the first
 * one's. It costs next to nothing to make, where building a ship takes long
 * enough to miss a frame. The shapes stay the first one's to free.
 */
export function copyShipModel(model: ShipModel, look: (material: THREE.Material) => THREE.Material): ShipModel {
  const copies = new Map<THREE.Object3D, THREE.Object3D>();
  const copy = (o: THREE.Object3D): THREE.Object3D => {
    const c = o.clone(false);
    if (c instanceof THREE.Mesh) c.material = look(c.material);
    for (const child of o.children) if (ownParts.has(child)) c.add(copy(child));
    copies.set(o, c);
    return c;
  };
  const body = copy(model.body) as THREE.Group;
  body.visible = true;
  body.rotation.set(0, 0, 0); // (the first one may be banking into a turn)
  const root = new THREE.Group();
  root.scale.copy(model.root.scale);
  root.add(body);
  const twin = <T extends THREE.Object3D>(o: T) => copies.get(o) as T;
  const moving = model.moving.map(twin);
  return {
    root,
    body,
    moving,
    flames: model.flames.map(twin),
    shield: twin(model.shield),
    update() {
      moving.forEach((o, i) => {
        const first = model.moving[i];
        o.position.copy(first.position);
        o.quaternion.copy(first.quaternion);
        o.scale.copy(first.scale);
        o.visible = first.visible;
      });
    },
  };
}

/** What a ship's model depends on. */
export type ModelledShip = Pick<ShipConfig, 'model' | 'radius' | 'id' | 'secondary'>;

/** Build a ship mesh group sized so its body roughly fills the collision radius. */
export function buildShipModel(cfg: ModelledShip): ShipModel {
  const m = cfg.model;
  const { group, engines, update, blinkers } = buildHull(cfg);
  const size = cfg.radius * (m.scale ?? 1);
  // One plating tile spans PLATING_TILE world units, so big ships show more
  // (and so smaller) plates. UVs are computed in model units, before the ship is scaled up.
  layPlating(group, clamp(size / PLATING_TILE, PLATING_DENSITY.min, PLATING_DENSITY.max));
  mergeHull(group);

  const inner = new THREE.Group();
  inner.add(group);
  inner.scale.setScalar(size);

  const flames = engines.map((e) => engineFlame(e, m.engine));
  const shield = shieldBubble(cfg.secondary?.color ?? '#88bbff');
  group.add(...flames, shield);
  const moving = claimParts(group);

  return {
    root: inner,
    body: group,
    flames,
    shield,
    moving,
    /** Animate moving parts and blink the nav lights. */
    update(time: number, ship?: Ship, clawOut?: boolean) {
      for (const b of blinkers) b.visible = (time * 0.8 + b.userData.phase) % 1 < 0.18;
      update?.(time, ship, clawOut);
    },
  };
}

/** An engine's flame: a cone that stretches while it thrusts. */
function engineFlame([x, y, z, r = 0.12]: Engine, color: string): THREE.Mesh {
  const f = new THREE.Mesh(new THREE.ConeGeometry(r * 0.9, 1, 8), glow(color));
  f.geometry.translate(0, 0.5, 0); // base at the engine, tip along +Y
  f.rotation.z = PI / 2; // ...which now points backwards (-X)
  f.position.set(x, y, z);
  return f;
}

/** The bubble round a ship, not seen until it is shielded. */
function shieldBubble(color: string): ShipModel['shield'] {
  const material = new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity: 0.35,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const shield = new THREE.Mesh(new THREE.SphereGeometry(1.35, 32, 16), material);
  shield.visible = false;
  return shield;
}

/** Marks all under `group` as the model's own (effects add things of theirs later, which copies leave out), and gives what of it moves. */
function claimParts(group: THREE.Object3D): THREE.Object3D[] {
  const moving: THREE.Object3D[] = [];
  group.traverse((o) => {
    ownParts.add(o);
    if (o.userData.moving) moving.push(o);
  });
  return moving;
}
