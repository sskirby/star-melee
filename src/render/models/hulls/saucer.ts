// Exploration cruiser: a big saucer of close-fitting tiles with rings of lit
// windows, a secondary hull with a glowing deflector beneath, and two warp
// nacelles with bronze domes and long lit grilles on swept pylons.

import * as THREE from 'three';
import { PI, NAV } from './kit.ts';
import type { HullBuilder } from './kit.ts';
import { collar, hatch, row, steel, ring } from '../parts.ts';
import { radiusAt } from '../shapes.ts';
import { lerp } from '../../../maths/curves.ts';
import { FULL_TURN } from '../../../maths/angles.ts';

/**
 * A group to build a pylon flat in, with its span along +y: tilted up about x so that +y runs from `root` to `tip`
 * (each [y, z]), and mirrored to starboard. Also how long that span is.
 */
function tilted(side: number, root: [number, number], tip: [number, number]) {
  const pylon = new THREE.Group();
  pylon.position.set(0, root[0], root[1]);
  pylon.scale.y = side;
  pylon.rotation.x = Math.atan2(tip[1] - root[1], Math.abs(tip[0] - root[0])) * side;
  return { pylon, span: Math.hypot(tip[0] - root[0], tip[1] - root[1]) };
}

export const saucer: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  const paint = new THREE.Color(m.color).multiplyScalar(0.85);
  const clean = { plating: 'sleek', roughness: 0.62, metalness: 0.3 } as const;
  const H = k.hull(paint, clean);
  const shade = k.hull(paint.clone().lerp(new THREE.Color(m.accent), 0.35), clean);
  const blue = k.plain(m.accent),
    seam = k.plain('#7d8694', { roughness: 0.7 }),
    metal = steel(k);
  const sx = 0.32;
  // The top of the saucer: how high it is this far out.
  const profile: [number, number][] = [
    [0.66, 0.012],
    [0.655, 0.022],
    [0.6, 0.05],
    [0.46, 0.077],
    [0.32, 0.1],
    [0.315, 0.108],
    [0.19, 0.117],
    [0.18, 0.13],
    [0.11, 0.138],
    [0.1, 0.16],
    [0, 0.17],
  ];
  const top = (r: number) => {
    const i = profile.findIndex(([q]) => q <= r),
      [r1, z1] = profile[i],
      [r0, z0] = profile[Math.max(0, i - 1)];
    return 0.06 + (r0 === r1 ? z1 : z0 + ((z1 - z0) * (r0 - r)) / (r0 - r1));
  };
  k.mesh(
    k.disc(
      [[0, -0.1], [0.12, -0.11], [0.14, -0.09], [0.3, -0.08], [0.6, -0.045], [0.65, -0.02], [0.66, -0.012], ...profile],
      96,
    ),
    H,
    [sx, 0, 0.06],
    g,
  );
  k.mesh(new THREE.TorusGeometry(0.662, 0.008, 6, 96), k.dark(), [sx, 0, 0.06], g); // the rim's groove
  /** Something on the saucer, r out and `a` round from the bow, lying on its slope. */
  const on = (geo: THREE.BufferGeometry, mat: THREE.Material, r: number, a: number, lift = 0) => {
    const o = k.mesh(geo, mat, [sx + Math.cos(a) * r, Math.sin(a) * r, top(r) + lift], g);
    o.rotation.z = a;
    return o;
  };
  /** Bends a flat shape drawn round the saucer's middle down onto its top. */
  const lay = (geo: THREE.BufferGeometry, lift: number) => {
    const p = geo.attributes.position;
    for (let j = 0; j < p.count; j++) p.setZ(j, top(Math.hypot(p.getX(j), p.getY(j))) + lift);
    geo.computeVertexNormals();
    return geo;
  };
  // Concentric seams, spokes, and the painted rings.
  for (const r of [0.6, 0.53, 0.4, 0.315, 0.25])
    k.mesh(new THREE.TorusGeometry(r, 0.0022, 4, 96), seam, [sx, 0, top(r) + 0.001], g);
  k.mesh(new THREE.TorusGeometry(0.46, 0.008, 6, 96), blue, [sx, 0, top(0.46)], g);
  k.mesh(new THREE.TorusGeometry(0.185, 0.007, 6, 64), blue, [sx, 0, top(0.185)], g);
  const spokeAt = (x: number, y: number, a: number) => {
    const inner = top(0.33),
      outer = top(0.58),
      spoke = new THREE.BoxGeometry(Math.hypot(0.25, inner - outer), 0.003, 0.004);
    const s = k.mesh(spoke.rotateY(Math.atan2(inner - outer, 0.25)), seam, [sx + x, y, (inner + outer) / 2 + 0.003], g);
    s.rotation.z = a;
  };
  ring(24, 0.455, spokeAt, 0.5);
  // Tinted panels between the spokes, phaser strips, lifeboat hatches and windows, all the way round.
  for (let i = 0; i < 24; i += 2) {
    const a = (i / 24) * FULL_TURN,
      arc = new THREE.RingGeometry(0.475, 0.525, 8, 1, a - 0.1, 0.2);
    k.mesh(lay(arc, 0.003), shade, [sx, 0, 0], g);
  }
  for (const side of [1, -1]) {
    const strip = new THREE.TorusGeometry(0.565, 0.006, 5, 48, 1.5);
    k.mesh(strip, k.plain('#a06a3c', { metalness: 0.7 }), [sx, 0, top(0.565) + 0.003], g).rotation.z =
      side > 0 ? 0.35 : -0.35 - 1.5;
  }
  for (let i = 0; i < 40; i++) {
    const a = ((i + 0.5) / 40) * FULL_TURN;
    on(new THREE.BoxGeometry(0.014, 0.02, 0.006), metal, 0.29, a);
    if (i % 5) on(new THREE.BoxGeometry(0.012, 0.012, 0.005), metal, 0.62, a);
  }
  const win = k.glow(m.windows ?? '#ffe6b0', 1, 0.9);
  for (const [r, n, size] of [
    [0.636, 84, 0.009],
    [0.43, 48, 0.008],
    [0.35, 40, 0.008],
    [0.145, 20, 0.007],
  ]) {
    for (let i = 0; i < n; i++)
      if (k.rng() < 0.72) on(new THREE.BoxGeometry(size, size * 1.6, 0.006), win, r, (i / n) * FULL_TURN, 0.001);
  }
  // Bridge: a stepped tower, a dome, and sensor blisters either side.
  k.mesh(
    k.disc(
      [
        [0.085, 0],
        [0.08, 0.02],
        [0.055, 0.026],
        [0.05, 0.04],
        [0, 0.042],
      ],
      40,
    ),
    H,
    [sx, 0, 0.222],
    g,
  );
  k.mesh(new THREE.SphereGeometry(0.04, 24, 8, 0, FULL_TURN, 0, PI / 2).rotateX(PI / 2), k.glass(), [sx, 0, 0.258], g);
  row(k, g, [sx - 0.1, -0.05, 0.215], [sx - 0.1, 0.05, 0.215], 5, [0.02, 0.012, 0.02], metal);
  for (const side of [1, -1]) hatch(k, g, [sx + 0.02, side * 0.24, top(0.24)], 0.022, H);
  // Impulse engines on the saucer's trailing edge.
  for (const y of [0.13, 0, -0.13]) {
    k.mesh(k.rbox(0.05, 0.105, 0.045, 0.01), k.dark(), [sx - 0.635, y, 0.075], g);
    k.mesh(new THREE.BoxGeometry(0.01, 0.08, 0.02), k.glow('#ff7a4a', 1.6), [sx - 0.662, y, 0.078], g);
  }

  // Secondary hull: collars, a shuttle bay aft, and the deflector dish in its housing.
  const lower: [number, number][] = [
    [-0.86, 0],
    [-0.86, 0.05],
    [-0.82, 0.075],
    [-0.7, 0.115],
    [-0.45, 0.14],
    [-0.2, 0.145],
    [0.02, 0.125],
    [0.1, 0.1],
    [0.12, 0.08],
    [0.06, 0.07],
    [0.05, 0],
  ];
  k.mesh(k.lathe(lower, 40), H, [0, 0, -0.14], g).scale.z = 0.85;
  for (const [x, r] of [
    [-0.62, 0.127],
    [-0.3, 0.145],
    [-0.05, 0.136],
  ])
    collar(k, g, [x, 0, -0.14], r, 0.02, shade, 0.85);
  k.mesh(
    new THREE.TorusGeometry(0.088, 0.012, 8, 36).rotateY(PI / 2),
    k.plain('#a06a3c', { metalness: 0.7 }),
    [0.11, 0, -0.14],
    g,
  );
  k.mesh(new THREE.SphereGeometry(0.074, 24, 12).scale(0.35, 1, 0.9), k.glow(m.engine, 1.8), [0.075, 0, -0.14], g);
  k.mesh(new THREE.BoxGeometry(0.03, 0.09, 0.05), k.glow('#ffd9a0', 0.9), [-0.85, 0, -0.13], g);
  for (let i = 0; i < 18; i++) {
    // (Each window where the hull's side is at that height.)
    const x = lerp(-0.02, -0.62, i / 17),
      y = Math.sqrt(radiusAt(lower, x) ** 2 - (0.065 / 0.85) ** 2);
    for (const side of [1, -1]) k.windows(g, [x, side * y, -0.075], [x, side * y, -0.075], 1, 0.008);
  }
  const neck = k.mesh(
    k.slab(
      k.outline([
        [0.05, 0],
        [-0.35, 0],
        [-0.25, 0.2],
        [0.15, 0.2],
      ]),
      0.08,
      0.02,
    ),
    H,
    [-0.05, 0, -0.14],
    g,
  );
  neck.rotation.x = PI / 2;
  row(k, g, [-0.42, 0, -0.013], [-0.72, 0, -0.041], 9, [0.014, 0.05, 0.02], shade);

  const engines = [];
  for (const side of [1, -1]) {
    // Swept pylon from the secondary hull up and out to the nacelle's belly.
    // Built flat with its span along +y, then tilted up about x around its root.
    const ny = side * 0.38,
      nz = 0.12;
    const { pylon, span } = tilted(side, [side * 0.04, -0.1], [ny, nz - 0.05]);
    g.add(pylon);
    k.mesh(
      k.slab(
        k.outline([
          [-0.5, 0],
          [-0.76, 0],
          [-0.9, span],
          [-0.64, span],
        ]),
        0.035,
        0.012,
      ),
      H,
      [0, 0, 0],
      pylon,
    );
    k.mesh(
      k.slab(
        k.outline([
          [-0.56, 0.08],
          [-0.72, 0.08],
          [-0.82, span * 0.85],
          [-0.67, span * 0.85],
        ]),
        0.008,
        0.003,
        1,
      ),
      shade,
      [0, 0, 0.032],
      pylon,
    );
    k.mesh(new THREE.BoxGeometry(0.012, span * 0.85, 0.01), blue, [-0.6, span * 0.52, 0.03], pylon).rotation.z = 0.4;
    // Nacelle, set back behind the saucer's rim: a domed collector, banded casing, grilles inboard and on top, a finned tail.
    k.mesh(
      k.lathe(
        [
          [-1.17, 0.03],
          [-1.16, 0.045],
          [-1.09, 0.066],
          [-0.98, 0.072],
          [-0.5, 0.074],
          [-0.41, 0.064],
          [-0.385, 0.056],
          [-0.385, 0],
        ],
        32,
      ),
      H,
      [0, ny, nz],
      g,
    );
    for (const x of [-1.06, -0.93, -0.5, -0.43]) collar(k, g, [x, ny, nz], x < -1 ? 0.069 : 0.073, 0.014, shade);
    k.mesh(
      new THREE.TorusGeometry(0.056, 0.009, 8, 32).rotateY(PI / 2),
      k.plain('#a06a3c', { metalness: 0.7 }),
      [-0.385, ny, nz],
      g,
    );
    k.mesh(new THREE.SphereGeometry(0.052, 24, 14).scale(1.2, 1, 1), k.glow(m.accent, 2.2), [-0.38, ny, nz], g);
    k.mesh(new THREE.BoxGeometry(0.4, 0.012, 0.045), k.glow(m.engine, 1.8), [-0.71, ny - side * 0.07, nz], g);
    row(k, g, [-0.53, ny - side * 0.076, nz], [-0.89, ny - side * 0.076, nz], 15, [0.006, 0.008, 0.052], metal);
    k.mesh(new THREE.BoxGeometry(0.34, 0.02, 0.01), k.glow(m.engine, 1.3), [-0.7, ny, nz + 0.071], g);
    row(k, g, [-0.55, ny, nz + 0.075], [-0.85, ny, nz + 0.075], 12, [0.007, 0.034, 0.01], metal);
    for (const a of [0.7, -0.7])
      k.mesh(
        new THREE.BoxGeometry(0.14, 0.006, 0.03),
        shade,
        [-1.03, ny + Math.sin(a) * 0.078, nz + Math.cos(a) * 0.078],
        g,
      ).rotation.x = -a;
    engines.push([-1.17, ny, nz, 0.05]);
    k.navLight(g, [sx + 0.02, side * 0.66, 0.06], NAV(side), side > 0 ? 0 : 0.5);
    k.navLight(g, [-0.45, ny, nz + 0.085], NAV(side), side > 0 ? 0.25 : 0.75);
  }
  return { group: g, engines };
};
