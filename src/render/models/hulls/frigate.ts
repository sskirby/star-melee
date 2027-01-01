// White stealth frigate: a sleek blended body skinned in close-fitting
// curved panels with a dark blue stripe, twin spinal accelerator prongs
// under the nose, swept wings carrying long engine nacelles, heat sinks that
// open along the flanks and a blue drive core glowing under a clear cowling.

import * as THREE from 'three';
import { PI, NAV, V3 } from './kit.ts';
import type { Engine, HullBuilder, XYZ } from './kit.ts';
import { collar, hatch, jets, pipe, row, steel } from '../parts.ts';
import { loft } from '../shapes.ts';
import { lerp, wave } from '../../../maths/curves.ts';
import { FULL_TURN } from '../../../maths/angles.ts';

/** The body's lines, tail to nose: [x, half width, half height]. */
const LINES = new THREE.CatmullRomCurve3(
  [
    [-0.72, 0.135, 0.07],
    [-0.55, 0.215, 0.088],
    [-0.25, 0.25, 0.098],
    [0.08, 0.235, 0.1],
    [0.38, 0.165, 0.092],
    [0.65, 0.1, 0.07],
    [0.86, 0.055, 0.042],
    [0.96, 0.02, 0.018],
  ].map(([x, w, h]) => V3(x, w, h)),
  false,
  'catmullrom',
  0.35,
);
/** Where on LINES the body reaches x (a place from 0 to 1). */
function placeOf(x: number): number {
  let lo = 0,
    hi = 1;
  for (let i = 0; i < 18; i++) {
    const mid = (lo + hi) / 2;
    if (LINES.getPoint(mid).x < x) lo = mid;
    else hi = mid;
  }
  return lo;
}
/** The body's skin at x, `a` round from the top (0) through port (a quarter turn) to the keel, `lift` above it. */
function skin(x: number, a: number, lift = 0): XYZ {
  const p = LINES.getPoint(placeOf(x)),
    s = Math.sin(a),
    c = Math.cos(a);
  return [x, Math.sign(s) * (p.y + lift) * Math.abs(s) ** 0.85, Math.sign(c) * (p.z + lift) * Math.abs(c) ** 0.85];
}
/** A curved panel lying on the skin from x0 to x1 and from angle a0 to a1; at the nose end the angles shrink by `taper`. */
function panel(x0: number, x1: number, a0: number, a1: number, lift: number, taper = 1): THREE.BufferGeometry {
  const nx = 12,
    na = 8,
    points: number[] = [],
    index: number[] = [];
  // Rows run past both edges and sink back into the skin there, which gives the panel its sides.
  for (let i = -1; i <= nx + 1; i++) {
    for (let j = -1; j <= na + 1; j++) {
      const t = Math.min(nx, Math.max(0, i)) / nx,
        u = Math.min(na, Math.max(0, j)) / na,
        edge = i < 0 || j < 0 || i > nx || j > na;
      points.push(...skin(lerp(x0, x1, t), lerp(a0, a1, u) * lerp(1, taper, t), edge ? -0.004 : lift));
    }
  }
  const n = na + 3;
  for (let i = 0; i < nx + 2; i++)
    for (let j = 0; j < na + 2; j++) {
      const a = i * n + j;
      index.push(a, a + n, a + 1, a + 1, a + n, a + n + 1);
    }
  let geo: THREE.BufferGeometry = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  geo.setIndex(index);
  geo = geo.toNonIndexed();
  geo.computeVertexNormals();
  return geo;
}

export const frigate: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  const clean = { plating: 'sleek', roughness: 0.55, metalness: 0.3 } as const;
  const paint = new THREE.Color(m.color);
  const H = k.hull(paint.clone().multiplyScalar(0.82), clean),
    grey = k.hull(paint.clone().multiplyScalar(0.42), clean),
    A = k.hull(m.accent, clean);
  const metal = steel(k),
    black = k.dark({ color: '#15181c' });
  /** A panel and its twin to starboard. */
  const both = (geo: THREE.BufferGeometry, mat: THREE.Material) => {
    for (const side of [1, -1]) k.mesh(geo, mat, [0, 0, 0], g).scale.y = side;
  };

  // Body.
  k.mesh(
    loft(
      Array.from({ length: 49 }, (_, i) => {
        const x = lerp(-0.72, 0.96, i / 48);
        return [
          x,
          Array.from({ length: 17 }, (_, j): [number, number] => {
            const [, y, z] = skin(x, PI * (1 - j / 16));
            return [Math.max(0, y), z];
          }),
        ];
      }),
    ),
    H,
    [0, 0, 0],
    g,
  );
  // Skin panels: grey along the shoulders in four lengths, a blue stripe down the back and a flash on the flank.
  for (const [x0, x1] of [
    [-0.6, -0.36],
    [-0.34, -0.08],
    [-0.06, 0.2],
    [0.22, 0.46],
  ])
    both(panel(x0, x1, 0.72, 1.02, 0.006), grey);
  both(panel(0.2, 0.52, 0.1, 0.5, 0.006, 0.9), A);
  both(panel(0.73, 0.88, 0.1, 0.45, 0.006, 0.8), A);
  both(panel(-0.02, 0.18, 0.16, 0.38, 0.006, 1.25), A);
  both(panel(-0.68, -0.32, 0.12, 0.27, 0.006, 1.2), A);
  both(panel(-0.5, 0.42, 1.2, 1.42, 0.005), A);
  both(panel(0.52, 0.78, 1.0, 1.45, 0.005), grey);
  // The spine: a low fairing with cooling slots.
  k.mesh(k.rbox(0.3, 0.036, 0.03, 0.01), H, [-0.48, 0, 0.094], g);
  row(k, g, [-0.38, 0, 0.111], [-0.6, 0, 0.107], 9, [0.01, 0.024, 0.008], black);
  k.mesh(k.rbox(0.2, 0.03, 0.02, 0.008), H, [0.12, 0, 0.102], g);

  // Cockpit: a dark visor set into the top of the nose, in two frames.
  k.mesh(
    panel(0.55, 0.7, -0.66, 0.66, 0.009, 0.8),
    k.plain('#14233f', { roughness: 0.45, metalness: 0.6 }),
    [0, 0, 0],
    g,
  );
  for (const a of [-0.24, 0.24]) k.mesh(panel(0.545, 0.705, a - 0.035, a + 0.035, 0.013, 0.8), grey, [0, 0, 0], g);

  // Spinal accelerator: two prongs held in a breech under the nose, with coils and a lit rail each.
  k.mesh(k.rbox(0.36, 0.13, 0.05, 0.016), grey, [0.52, 0, -0.075], g);
  for (const side of [1, -1]) {
    k.mesh(
      k.slab(
        k.outline([
          [0.5, -0.02],
          [1.18, -0.008],
          [1.2, 0.004],
          [1.14, 0.018],
          [0.5, 0.026],
        ]),
        0.026,
        0.006,
      ),
      H,
      [0, side * 0.068, -0.05],
      g,
    ).scale.y = side;
    k.mesh(new THREE.BoxGeometry(0.5, 0.008, 0.012), k.glow(m.engine, 1.1, 0.7), [0.9, side * 0.046, -0.048], g);
    row(k, g, [0.86, side * 0.071, -0.05], [1.1, side * 0.071, -0.05], 5, [0.018, 0.044, 0.048], metal);
    k.mesh(k.rbox(0.05, 0.05, 0.05, 0.008), A, [0.98, side * 0.071, -0.05], g);
  }

  // Drive core under glass, in a ring of field emitters.
  k.mesh(
    k.disc(
      [
        [0.135, 0.07],
        [0.135, 0.104],
        [0.118, 0.114],
        [0.1, 0.108],
        [0.096, 0.085],
        [0, 0.08],
      ],
      40,
    ),
    grey,
    [-0.16, 0, 0],
    g,
  );
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * FULL_TURN;
    k.mesh(
      new THREE.BoxGeometry(0.034, 0.018, 0.014),
      metal,
      [-0.16 + Math.cos(a) * 0.117, Math.sin(a) * 0.117, 0.113],
      g,
    ).rotation.z = a;
  }
  const core = k.moving(k.mesh(new THREE.SphereGeometry(0.045, 24, 16), k.glow('#6a8cff', 1.7), [-0.16, 0, 0.115], g));
  for (const a of [0, PI / 2])
    k.mesh(new THREE.TorusGeometry(0.075, 0.005, 6, 28, PI).rotateX(PI / 2), metal, [-0.16, 0, 0.1], g).rotation.z =
      a + PI / 4;
  k.mesh(
    new THREE.SphereGeometry(0.096, 28, 12, 0, FULL_TURN, 0, PI / 2).rotateX(PI / 2),
    k.plain('#5a80c8', { transparent: true, opacity: 0.25, roughness: 0.6, depthWrite: false }),
    [-0.16, 0, 0.1],
    g,
  );

  const engines: Engine[] = [];
  const pivots: THREE.Group[] = [];
  for (const side of [1, -1]) {
    // Heat sinks on the flank, windows, hatch and steering jets.
    for (let i = 0; i < 7; i++) {
      const [x, y, z] = skin(-0.3 - i * 0.035, side * 1.1, 0.002);
      k.mesh(new THREE.BoxGeometry(0.014, 0.05, 0.02), metal, [x, y, z], g).rotation.x = -side * 0.7;
    }
    for (let i = 0; i < 9; i++) {
      const p = skin(0.5 - i * 0.045, side * 1.12, 0.003);
      k.windows(g, p, p, 1, 0.011, '#cfe8ff');
    }
    const [hx, hy, hz] = skin(0.3, side * 0.68, 0.006);
    hatch(k, g, [hx, hy, hz - 0.006], 0.02, H).rotation.x = -side * 0.55;
    jets(k, g, [0.74, side * 0.09, 0.0], 0.028, side);

    const pivot = new THREE.Group();
    pivot.rotation.x = -side * 0.25;
    g.add(pivot);
    pivots.push(pivot);
    // Wing: a slim blade with a grey leading edge, blue panels, a flap line and a conduit.
    const wing = new THREE.Group();
    wing.scale.y = side;
    pivot.add(wing);
    k.mesh(
      k.slab(
        k.outline([
          [0.02, 0.12],
          [-0.4, 0.6],
          [-0.62, 0.6],
          [-0.56, 0.12],
        ]),
        0.022,
        0.01,
      ),
      H,
      [0, 0, 0],
      wing,
    );
    k.mesh(
      k.slab(
        k.outline([
          [0.045, 0.14],
          [0.01, 0.14],
          [-0.41, 0.6],
          [-0.36, 0.6],
        ]),
        0.024,
        0.01,
      ),
      grey,
      [0, 0, 0],
      wing,
    );
    k.mesh(
      k.slab(
        k.outline([
          [-0.12, 0.27],
          [-0.3, 0.27],
          [-0.42, 0.52],
          [-0.35, 0.52],
        ]),
        0.006,
        0.003,
        1,
      ),
      A,
      [0, 0, 0.022],
      wing,
    );
    k.mesh(
      k.slab(
        k.outline([
          [-0.46, 0.27],
          [-0.56, 0.27],
          [-0.59, 0.53],
          [-0.52, 0.53],
        ]),
        0.006,
        0.003,
        1,
      ),
      grey,
      [0, 0, 0.022],
      wing,
    );
    pipe(
      k,
      wing,
      [
        [-0.36, 0.2, 0.022],
        [-0.42, 0.36, 0.024],
        [-0.48, 0.54, 0.022],
      ],
      0.007,
    );
    // Nacelle: an intake with a spike, a white waist with ribs, a blue casing and a lit slot.
    const y = side * 0.62;
    k.mesh(
      k.lathe(
        [
          [-0.86, 0.06],
          [-0.84, 0.068],
          [-0.62, 0.08],
          [-0.42, 0.075],
          [-0.28, 0.058],
          [-0.26, 0.05],
          [-0.3, 0.042],
          [-0.36, 0.04],
        ],
        32,
      ),
      A,
      [0, y, 0],
      pivot,
    );
    k.mesh(
      k.lathe(
        [
          [-0.36, 0.038],
          [-0.28, 0.028],
          [-0.18, 0],
        ],
        20,
      ),
      black,
      [0, y, 0],
      pivot,
    );
    collar(k, pivot, [-0.3, y, 0], 0.061, 0.022, H);
    collar(k, pivot, [-0.5, y, 0], 0.078, 0.06, H);
    collar(k, pivot, [-0.8, y, 0], 0.07, 0.026, grey);
    k.mesh(new THREE.BoxGeometry(0.16, 0.01, 0.01), k.glow(m.engine, 1.1), [-0.66, y, 0.078], pivot);
    row(k, pivot, [-0.59, y, 0.08], [-0.73, y, 0.077], 6, [0.007, 0.026, 0.01], metal);
    k.mesh(
      k.slab(
        k.outline([
          [-0.56, 0],
          [-0.86, 0],
          [-0.92, 0.07],
          [-0.78, 0.07],
        ]),
        0.01,
        0.004,
      ),
      H,
      [0, side * 0.685, 0],
      pivot,
    ).scale.y = side;
    engines.push(k.nozzle(pivot, -0.85, y, 0, 0.055, 0.07));
    k.navLight(pivot, [-0.86, side * 0.76, 0.01], NAV(side), side > 0 ? 0 : 0.5);
  }
  // Main engine, in a blunt grey tail.
  k.mesh(
    k.lathe(
      [
        [-0.77, 0.075],
        [-0.77, 0.09],
        [-0.74, 0.098],
        [-0.68, 0.1],
      ],
      32,
    ),
    grey,
    [0, 0, 0],
    g,
  ).scale.set(1, 1.2, 0.8);
  return {
    group: g,
    // The side nozzles sit in their tilted pivots: carry the flames along.
    engines: [
      ...engines.map(([x, y, z, r], i) => {
        const p = V3(x, y, z).applyEuler(pivots[i].rotation);
        return [p.x, p.y, p.z, r] as Engine;
      }),
      k.nozzle(g, -0.72, 0, 0, 0.07, 0.07),
    ],
    update(t) {
      core.scale.setScalar(1 + 0.2 * wave(t, 5));
    },
  };
};
