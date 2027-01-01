// Detail parts the hulls share: conduits, armour plates, vents, ribs, masts,
// framed canopies, blocks of superstructure. Each takes the toolkit `k`, the
// object `g` to add to, and sizes in model units (the ship is about 2 long).
// Use as many as a ship needs: buildShipModel joins everything that keeps
// still into one mesh per material, so what costs is a new material, not a new part.

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import type { Toolkit, XYZ } from './models.ts';
import type { Color } from '../../config/types.ts';
import { lerp } from '../../maths/curves.ts';
import { FULL_TURN } from '../../maths/angles.ts';
import { PI } from './hulls/kit.ts';

const vec = (p: XYZ) => new THREE.Vector3(...p);

/** Bare steel, a shade lighter than `k.dark()`: collars, frames, pipes. */
export const steel = (k: Toolkit, color: THREE.ColorRepresentation = '#5c636d') =>
  k.plain(color, { metalness: 0.8, roughness: 0.55 });

/**
 * `n` spots evenly round a circle of `radius`: `place` gets each one's x and y in the circle's own plane, the angle
 * there and its number. `step` moves them all on by that part of the gap between two, `turn` by an angle.
 */
export function ring(
  n: number,
  radius: number,
  place: (x: number, y: number, a: number, i: number) => void,
  step = 0,
  turn = 0,
): void {
  for (let i = 0; i < n; i++) {
    const a = ((i + step) / n) * FULL_TURN + turn;
    place(Math.cos(a) * radius, Math.sin(a) * radius, a, i);
  }
}

/** The line from one point of a plane to another, as what lies along it needs it: how long, where its middle is and which way it runs. */
export function lineBetween([x0, y0]: [number, number], [x1, y1]: [number, number]) {
  return {
    length: Math.hypot(x1 - x0, y1 - y0),
    x: (x0 + x1) / 2,
    y: (y0 + y1) / 2,
    turn: Math.atan2(y1 - y0, x1 - x0),
  };
}

/** A straight bar from one spot to another, `r` in radius and with `sides` flat sides. */
export function bar(
  k: Toolkit,
  g: THREE.Object3D,
  a: XYZ,
  b: XYZ,
  { r, sides = 8, material }: { r: number; sides?: number; material: THREE.Material },
): void {
  const from = vec(a),
    to = vec(b),
    way = to.clone().sub(from);
  const m = k.mesh(new THREE.CylinderGeometry(r, r, way.length(), sides), material, from.lerp(to, 0.5).toArray(), g);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), way.normalize());
}

/** A conduit through `pts`, bending smoothly, with a collar at each end. */
export function pipe(k: Toolkit, g: THREE.Object3D, pts: XYZ[], r = 0.01, material: THREE.Material = steel(k)): void {
  const curve = new THREE.CatmullRomCurve3(pts.map(vec), false, 'catmullrom', 0.2);
  k.mesh(new THREE.TubeGeometry(curve, Math.max(4, pts.length * 5), r, 7), material, [0, 0, 0], g);
  for (const t of [0, 1]) {
    const collar = k.mesh(
      new THREE.CylinderGeometry(r * 1.5, r * 1.5, r * 1.6, 10),
      material,
      curve.getPointAt(t).toArray(),
      g,
    );
    collar.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), curve.getTangentAt(t));
  }
}

/** A raised, bevelled armour plate lying at height z, from its outline ([[x, y], ...]); with `mirror`, its twin across the centre line too. */
export function plate(
  k: Toolkit,
  g: THREE.Object3D,
  points: [number, number][],
  z: number,
  thick: number,
  material: THREE.Material,
  { mirror = true }: { mirror?: boolean } = {},
): void {
  const geo = k.slab(k.outline(points), thick, thick * 0.4, 1);
  k.mesh(geo, material, [0, 0, z], g);
  if (mirror) k.mesh(geo, material, [0, 0, z], g).scale.y = -1;
}

/** `n` boxes of `size` spaced evenly from a to b: ribs, louvres, teeth, battlements. */
export function row(
  k: Toolkit,
  g: THREE.Object3D,
  a: XYZ,
  b: XYZ,
  n: number,
  size: XYZ,
  material: THREE.Material,
  turn = 0,
): void {
  const geo = new THREE.BoxGeometry(...size);
  for (let i = 0; i < n; i++) {
    const t = n === 1 ? 0.5 : i / (n - 1);
    k.mesh(geo, material, [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)], g).rotation.z = turn;
  }
}

/** A louvred vent lying flat: a dark tray, a frame and slats across it. Returns it, so it can be tilted onto a slope. */
export function vent(
  k: Toolkit,
  g: THREE.Object3D,
  at: XYZ,
  length: number,
  width: number,
  slats = 6,
  turn = 0,
  lit: Color | null = null,
): THREE.Group {
  const v = new THREE.Group(),
    frame = steel(k),
    h = Math.min(length, width) * 0.16;
  v.position.set(...at);
  v.rotation.z = turn;
  k.mesh(
    new THREE.BoxGeometry(length, width, h * 0.5),
    lit ? k.glow(lit, 1.1, 0.9) : k.dark({ color: '#101317' }),
    [0, 0, 0],
    v,
  );
  for (const side of [1, -1]) {
    k.mesh(new THREE.BoxGeometry(length + h, h, h * 1.6), frame, [0, (side * width) / 2, 0], v);
    k.mesh(new THREE.BoxGeometry(h, width, h * 1.6), frame, [(side * length) / 2, 0, 0], v);
  }
  const slat = new THREE.BoxGeometry((length / slats) * 0.42, width, h * 0.5).rotateY(0.5);
  for (let i = 0; i < slats; i++) k.mesh(slat, frame, [((i + 0.5) / slats - 0.5) * length, 0, h * 0.45], v);
  g.add(v);
  return v;
}

/** A round hatch: a collar, a domed lid and bolts round it. */
export function hatch(
  k: Toolkit,
  g: THREE.Object3D,
  at: XYZ,
  r: number,
  material: THREE.Material = steel(k),
): THREE.Group {
  const h = new THREE.Group(),
    metal = steel(k);
  h.position.set(...at);
  k.mesh(
    k.disc(
      [
        [0, 0],
        [r, 0],
        [r, r * 0.18],
        [r * 0.8, r * 0.24],
        [r * 0.74, r * 0.1],
        [0, r * 0.1],
      ],
      24,
    ),
    metal,
    [0, 0, 0],
    h,
  );
  k.mesh(
    k.disc(
      [
        [r * 0.7, r * 0.08],
        [r * 0.6, r * 0.2],
        [0, r * 0.26],
      ],
      24,
    ),
    material,
    [0, 0, 0],
    h,
  );
  ring(8, r, (x, y) => {
    k.mesh(new THREE.SphereGeometry(r * 0.07, 6, 4), metal, [x * 0.9, y * 0.9, r * 0.22], h);
  });
  g.add(h);
  return h;
}

/** A band round a hull that runs along X (a nacelle, a barrel, a spine). */
export function collar(
  k: Toolkit,
  g: THREE.Object3D,
  [x, y, z]: XYZ,
  r: number,
  width: number,
  material: THREE.Material,
  squash = 1,
): void {
  k.mesh(
    k.lathe(
      [
        [-width / 2, r * 0.94],
        [-width / 2, r],
        [-width * 0.3, r * 1.05],
        [width * 0.3, r * 1.05],
        [width / 2, r],
        [width / 2, r * 0.94],
      ],
      28,
    ),
    material,
    [x, y, z],
    g,
  ).scale.z = squash;
}

/** A sensor mast standing up: a pole with crossbars and, at the top, a small dome. */
export function mast(k: Toolkit, g: THREE.Object3D, [x, y, z]: XYZ, height: number, bars = 3): void {
  const metal = steel(k),
    r = height * 0.045;
  k.mesh(new THREE.CylinderGeometry(r * 0.6, r * 1.4, height, 8).rotateX(PI / 2), metal, [x, y, z + height / 2], g);
  for (let i = 0; i < bars; i++) {
    const t = 0.45 + (i / Math.max(1, bars - 1)) * 0.45;
    k.mesh(new THREE.BoxGeometry(r * 1.2, height * (0.62 - i * 0.14), r * 1.2), metal, [x, y, z + height * t], g);
  }
  k.mesh(new THREE.SphereGeometry(r * 1.8, 10, 8), metal, [x, y, z + height], g);
}

/** A dish aerial on a stalk, facing `turn` round from the bow and tipped up. */
export function dish(k: Toolkit, g: THREE.Object3D, at: XYZ, r: number, turn = 0): void {
  const d = new THREE.Group(),
    metal = steel(k);
  d.position.set(...at);
  d.rotation.z = turn;
  k.mesh(new THREE.CylinderGeometry(r * 0.12, r * 0.2, r, 8).rotateX(PI / 2), metal, [0, 0, r * 0.5], d);
  const bowl = new THREE.Group();
  bowl.position.z = r;
  bowl.rotation.y = -0.9;
  d.add(bowl);
  k.mesh(
    k.lathe(
      [
        [0, 0],
        [r * 0.08, r * 0.45],
        [r * 0.32, r],
        [r * 0.38, r],
        [r * 0.12, r * 0.45],
        [r * 0.05, 0],
      ],
      24,
    ),
    metal,
    [0, 0, 0],
    bowl,
  );
  k.mesh(new THREE.CylinderGeometry(r * 0.03, r * 0.05, r * 0.6, 6).rotateZ(-PI / 2), metal, [r * 0.3, 0, 0], bowl);
  k.mesh(new THREE.SphereGeometry(r * 0.09, 8, 6), metal, [r * 0.6, 0, 0], bowl);
  g.add(d);
}

/** A framed canopy: a glass dome, a sill round it and `frames` hoops over it, plus a spar down the middle. [length, width, height] are half sizes. */
export function canopy(
  k: Toolkit,
  g: THREE.Object3D,
  at: XYZ,
  [length, width, height]: XYZ,
  frame: THREE.Material,
  frames = 3,
  glass: THREE.Material = k.glass(),
): THREE.Group {
  const c = new THREE.Group();
  c.position.set(...at);
  k.mesh(new THREE.SphereGeometry(1, 32, 12, 0, FULL_TURN, 0, PI / 2).rotateX(PI / 2), glass, [0, 0, 0], c).scale.set(
    length,
    width,
    height,
  );
  const thick = width * 0.09;
  k.mesh(new THREE.TorusGeometry(1, 0.06, 6, 40), frame, [0, 0, 0], c).scale.set(
    length * 1.02,
    width * 1.05,
    height * 0.9,
  );
  // A hoop across the dome where it is cut at x: half an ellipse, a little proud of the glass.
  const hoop = (points: THREE.Vector3[]) =>
    k.mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), 16, thick, 5), frame, [0, 0, 0], c);
  const arc = (f: (a: number) => XYZ) => Array.from({ length: 11 }, (_, i) => vec(f((i / 10) * PI)));
  for (let i = 0; i < frames; i++) {
    const x = ((i + 1) / (frames + 1)) * 2 - 1,
      r = Math.sqrt(1 - x * x);
    hoop(arc((a) => [x * length, Math.cos(a) * r * width, Math.sin(a) * r * height]));
  }
  hoop(arc((a) => [Math.cos(a) * length, 0, Math.sin(a) * height]));
  g.add(c);
  return c;
}

/**
 * A quarter of superstructure: blocks of many heights packed over an outline
 * at height z, the way big warships carry their machinery and decks, with a
 * window lit here and there. With `mirror`, its twin across the centre line.
 */
export function blocks(
  k: Toolkit,
  g: THREE.Object3D,
  points: [number, number][],
  z: number,
  {
    cell = 0.05,
    height = 0.05,
    fill = 0.8,
    lit = 0.35,
    material,
    mirror = true,
  }: { cell?: number; height?: number; fill?: number; lit?: number; material: THREE.Material; mirror?: boolean },
): void {
  const xs = points.map(([x]) => x),
    ys = points.map(([, y]) => y),
    light = k.glow('#ffe6b0', 1.2, 1),
    trim = steel(k, '#4a515b');
  const put = (geo: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, h: number) => {
    k.mesh(geo, m, [x, y, h], g);
    if (mirror) k.mesh(geo, m, [x, -y, h], g);
  };
  for (let x = Math.min(...xs) + cell / 2; x < Math.max(...xs); x += cell) {
    for (let y = Math.min(...ys) + cell / 2; y < Math.max(...ys); y += cell) {
      if (k.rng() > fill) continue;
      const l = cell * (0.55 + k.rng() * 0.4),
        w = cell * (0.55 + k.rng() * 0.4),
        h = height * (0.25 + k.rng() ** 2 * 0.75);
      const corners: [number, number][] = [
        [x - l / 2, y - w / 2],
        [x + l / 2, y - w / 2],
        [x + l / 2, y + w / 2],
        [x - l / 2, y + w / 2],
      ];
      if (!corners.every((c) => inside(c, points))) continue;
      put(new THREE.BoxGeometry(l, w, h), material, x, y, z + h / 2);
      if (k.rng() < 0.5) put(new THREE.BoxGeometry(l * 0.5, w * 0.5, h * 0.4), trim, x, y, z + h * 1.2);
      else if (k.rng() < 0.4)
        put(new THREE.CylinderGeometry(w * 0.16, w * 0.16, h * 0.6, 8).rotateX(PI / 2), trim, x, y, z + h * 1.3);
      if (k.rng() < lit) put(new THREE.BoxGeometry(l * 0.3, w * 0.12, cell * 0.08), light, x, y + w * 0.3, z + h);
    }
  }
}

/** Is [x, y] inside the outline? */
function inside([x, y]: [number, number], points: [number, number][]): boolean {
  let odd = false;
  points.forEach(([x1, y1], i) => {
    const [x0, y0] = points[(i || points.length) - 1];
    if (y1 > y !== y0 > y && x < x1 + ((y - y1) / (y0 - y1)) * (x0 - x1)) odd = !odd;
  });
  return odd;
}

/** A cluster of four little steering jets on a block. `side` is 1 to port, -1 to starboard. */
export function jets(k: Toolkit, g: THREE.Object3D, at: XYZ, size: number, side: number): void {
  const j = new THREE.Group(),
    metal = steel(k);
  j.position.set(...at);
  k.mesh(new RoundedBoxGeometry(size, size * 0.7, size * 0.6, 1, size * 0.1), metal, [0, 0, 0], j);
  for (const [x, y, turn] of [
    [size * 0.6, 0, -PI / 2],
    [-size * 0.6, 0, PI / 2],
    [0, side * size * 0.45, side > 0 ? 0 : PI],
  ]) {
    k.mesh(
      new THREE.CylinderGeometry(size * 0.24, size * 0.12, size * 0.35, 10, 1, true),
      k.dark({ side: THREE.DoubleSide }),
      [x, y, 0],
      j,
    ).rotation.z = turn;
  }
  g.add(j);
}

/** Bumps down a living thing's back or limb: `n` cones from a to b, growing from r0 to r1, leaning back by `lean`. */
export function spines(
  k: Toolkit,
  g: THREE.Object3D,
  a: XYZ,
  b: XYZ,
  n: number,
  r0: number,
  r1: number,
  material: THREE.Material,
  lean = 0.5,
): void {
  for (let i = 0; i < n; i++) {
    const t = n === 1 ? 0.5 : i / (n - 1),
      r = lerp(r0, r1, t);
    const spine = k.mesh(
      new THREE.ConeGeometry(r * 0.38, r * 2, 7).translate(0, r * 0.8, 0).rotateX(PI / 2),
      material,
      [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)],
      g,
    );
    spine.rotation.y = -lean;
  }
}
