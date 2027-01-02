// Raider with the outline of a stooping eagle: a blunt armoured bow with one lit
// visor right across it, a thick neck that runs into the body, and swept-back
// wings of overlapping armour panels, a blood-red bar across each, ending in a
// heavy cannon; an armoured back, and a louvred band of green engine light.

import * as THREE from 'three';
import { PI, NAV, V3 } from './kit.ts';
import type { HullBuilder, Toolkit, XYZ } from './kit.ts';
import { bar, collar, hatch, pipe, plate, row, steel, vent } from '../parts.ts';
import { bothHalves, drawnIn, loft, radiusAt, slopedBlock, wrap } from '../shapes.ts';
import { lerp } from '../../../maths/curves.ts';
import type { Color } from '../../../config/types.ts';

type Line = [number, number][];

/** How far back the wings are swept: this much for each unit outwards. */
const SWEEP = 0.38;

/** Neck and body, from the stern to inside the bow: [x, radius], round a line at the height BODY_FLAT[0], and BODY_FLAT[1] as high as wide. */
const BODY: Line = [
    [-0.72, 0],
    [-0.72, 0.165],
    [-0.66, 0.205],
    [-0.55, 0.255],
    [-0.44, 0.28],
    [-0.33, 0.29],
    [-0.2, 0.285],
    [-0.08, 0.265],
    [0.04, 0.235],
    [0.16, 0.217],
    [0.3, 0.188],
    [0.46, 0.16],
    [0.5, 0],
  ],
  BODY_FLAT: [number, number] = [0.005, 0.555];
/** A spot on top of it, `lift` above its skin. */
const onBody = (x: number, y: number, lift: number): XYZ => [
  x,
  y,
  BODY_FLAT[0] + BODY_FLAT[1] * Math.sqrt(Math.max(0, radiusAt(BODY, x) ** 2 - y * y)) + lift,
];

export const raptor: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  const green = new THREE.Color(m.color);
  const H = k.hull(green.clone().multiplyScalar(1.15), { metalness: 0.35 });
  const deep = k.hull(green.clone().multiplyScalar(0.55), { plating: 'sleek' });
  const panel = k.hull(green.clone().multiplyScalar(0.95), { plating: 'sleek', metalness: 0.35 });
  const A = k.hull(new THREE.Color(m.accent).multiplyScalar(1.2), { plating: 'sleek', metalness: 0.3 });
  const metal = steel(k, '#6a6d60'),
    black = k.dark({ color: '#14171a' });

  // Neck and body are one: thick where the wings come out, with armour along the back, a red crest and plates down the flanks.
  k.mesh(k.lathe(BODY, 40), H, [0, 0, BODY_FLAT[0]], g).scale.z = BODY_FLAT[1];
  const armour = (x: number, turn: number, spread: number, material: THREE.Material, lift: number) =>
    wrap(k, g, BODY, BODY_FLAT, [x - 0.05, x + 0.05], turn, spread, material, lift);
  wrap(k, g, BODY, BODY_FLAT, [-0.6, 0.09], 0, 0.46, deep, 0.014);
  for (const x of [0.02, -0.12, -0.26, -0.4, -0.54]) armour(x, 0, 0.26, A, 0.024);
  for (const x of [0.02, -0.14, -0.3]) {
    wrap(k, g, BODY, BODY_FLAT, [x - 0.07, x + 0.07], 0.62, 0.56, panel, 0.006);
  }
  for (const side of [1, -1]) {
    vent(k, g, onBody(-0.48, side * 0.145, 0.004), 0.12, 0.08, 6).quaternion.copy(facing(-0.48, side * 0.145));
    hatch(k, g, onBody(-0.3, side * 0.155, 0.01), 0.022, H).quaternion.copy(facing(-0.3, side * 0.155));
    pipe(
      k,
      g,
      [0.3, 0.18, 0.06, -0.06].map((x) => {
        const [, y, z] = onBody(x, side * radiusAt(BODY, x) * 0.985, 0);
        return [x, y, z];
      }),
      0.01,
      metal,
    );
  }

  bow(k, g, { H, deep, A, metal, black, light: m.engine });

  // Engine band: a dark housing with green light behind louvres, between two thrusters.
  k.mesh(k.rbox(0.12, 0.42, 0.13, 0.03), deep, [-0.68, 0, 0], g);
  k.mesh(new THREE.BoxGeometry(0.02, 0.12, 0.07), k.glow(m.engine, 1.4), [-0.738, 0, 0], g);
  row(k, g, [-0.745, -0.055, 0], [-0.745, 0.055, 0], 5, [0.03, 0.01, 0.086], black);

  for (const side of [1, -1]) {
    // A wing, laid out to port and mirrored to starboard.
    const wing = new THREE.Group();
    wing.position.set(0, side * 0.12, 0);
    wing.rotation.x = -side * 0.28;
    wing.scale.y = side;
    const swept = new THREE.Group();
    swept.matrixAutoUpdate = false;
    swept.matrix.set(1, -side * SWEEP, 0, 0.02, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1);
    swept.add(wing);
    g.add(swept);
    const front = (y: number) => 0.08 - y * 0.22,
      back = (y: number) => (y < 0.42 ? -0.6 + y * 0.29 : -0.478 + (y - 0.42) * 0.64);
    k.mesh(
      k.slab(
        k.outline([
          [0.08, 0],
          [-0.1, 0.82],
          [0.0, 0.94],
          [-0.16, 0.9],
          [-0.42, 0.42],
          [-0.54, 0],
        ]),
        0.03,
        0.012,
      ),
      deep,
      [0, 0, 0],
      wing,
    );
    // A strake that carries the leading edge on into the neck, at the same slope.
    const strake: Line = [
      [0.37, -0.02],
      [0.25, 0.1],
      [0.0, 0.36],
      [-0.2, 0.36],
      [-0.2, -0.02],
    ];
    const strakeTop = drawnIn(strake, [0.02, 0.02, 0, 0, 0]);
    k.mesh(slopedBlock(strakeTop, strake, -0.03, 0), deep, [0, 0, 0], wing);
    k.mesh(slopedBlock(strake, strakeTop, 0, 0.02), panel, [0, 0, 0], wing);
    // Armour panels, each tipped a little onto its neighbour, in three rows that overlap like slates.
    const lay = (y: number, x: number, length: number, width: number, z: number, material: THREE.Material) => {
      const f = new THREE.Group();
      f.position.set(x, y, z);
      f.rotation.set(-0.1, 0.03, 0);
      wing.add(f);
      k.mesh(
        k.slab(
          k.outline([
            [0, -width * 0.47],
            [0, width * 0.47],
            [-length * 0.94, width * 0.47],
            [-length, width * 0.2],
            [-length, -width * 0.47],
          ]),
          0.008,
          0.004,
          1,
        ),
        material,
        [0, 0, 0],
        f,
      );
    };
    for (let i = 0; i < 10; i++) {
      const y = 0.12 + i * 0.078,
        chord = front(y) - back(y);
      lay(y, front(y) - chord * 0.5, chord * 0.5, 0.084, 0.025, panel);
      lay(y, front(y) - chord * 0.26, chord * 0.36, 0.084, 0.036, i > 3 ? A : panel);
      lay(y, front(y) - 0.02, chord * 0.28, 0.084, 0.046, panel);
    }
    // Leading edge: a heavy rounded spar with clamps, running out to the cannon.
    const spar = k.mesh(new THREE.CapsuleGeometry(0.032, 0.84, 6, 16), panel, [front(0.45), 0.45, 0.018], wing);
    spar.rotation.z = Math.atan(0.22);
    for (const y of [0.24, 0.42, 0.6])
      k.mesh(new THREE.BoxGeometry(0.076, 0.026, 0.076), metal, [front(y), y, 0.018], wing).rotation.z = 0.22;
    // Cannon: a housing with a breech and red band, a ringed barrel, a fork at the muzzle.
    k.mesh(
      k.lathe(
        [
          [-0.27, 0],
          [-0.25, 0.03],
          [-0.18, 0.052],
          [0.0, 0.052],
          [0.05, 0.034],
          [0.05, 0],
        ],
        20,
      ),
      H,
      [0, 0.9, 0],
      wing,
    );
    collar(k, wing, [-0.12, 0.9, 0], 0.053, 0.035, A);
    collar(k, wing, [-0.03, 0.9, 0], 0.053, 0.02, metal);
    k.mesh(new THREE.CylinderGeometry(0.02, 0.026, 0.22, 14).rotateZ(-PI / 2), black, [0.14, 0.9, 0], wing);
    row(k, wing, [0.08, 0.9, 0], [0.18, 0.9, 0], 4, [0.014, 0.058, 0.058], metal);
    for (const y of [0.024, -0.024]) k.mesh(k.rbox(0.1, 0.012, 0.03, 0.004), metal, [0.26, 0.9 + y, 0], wing);
    k.mesh(new THREE.SphereGeometry(0.018, 12, 8), k.glow(m.engine, 1.8), [0.26, 0.9, 0], wing);
    k.navLight(g, [-0.63, side * 0.99, -0.23], NAV(side), side > 0 ? 0 : 0.5); // (not on the swept wing: what moves can't be sheared)
  }
  const engines = [1, -1].map((side) => k.nozzle(g, -0.72, side * 0.13, 0, 0.062, 0.09));
  return { group: g, engines };
};

/** How to turn what lies flat so that it lies on its skin there. */
const facing = (x: number, y: number) => {
  const [a, b, c, d] = [
    [-0.02, 0],
    [0.02, 0],
    [0, -0.02],
    [0, 0.02],
  ].map(([dx, dy]) => V3(...onBody(x + dx, y + dy, 0)));
  const up = b.sub(a).cross(d.sub(c)).normalize();
  return new THREE.Quaternion().setFromUnitVectors(V3(0, 0, 1), up);
};

/** What the bow is painted with, and the colour of its visor. */
interface BowPaint {
  H: THREE.Material;
  deep: THREE.Material;
  A: THREE.Material;
  metal: THREE.Material;
  black: THREE.Material;
  light: Color;
}
/** The bow: a blunt prow, the visor sloping back from it, a cowl over that, and a torpedo tube slung beneath. */
function bow(k: Toolkit, g: THREE.Object3D, { H, deep, A, metal, black, light }: BowPaint): void {
  // The prow: each [x, height of its middle, half its width, how far it goes up, and down].
  const prow = [
    [0.3, 0, 0.19, 0.09, 0.09],
    [0.5, 0, 0.17, 0.075, 0.09],
    [0.64, -0.005, 0.125, 0.065, 0.075],
    [0.74, -0.015, 0.078, 0.05, 0.05],
    [0.775, -0.02, 0.05, 0.03, 0.03],
  ].map(([x, z, wide, up, down]): [number, Line] => [
    x,
    [
      [wide * 0.25, z - down],
      [wide * 0.72, z - down * 0.7],
      [wide, z + up * 0.15],
      [wide * 0.3, z + up],
    ],
  ]);
  k.mesh(loft(prow), H, [0, 0, 0], g);

  const block = (foot: Line, top: Line, z0: number, z1: number, material: THREE.Material) =>
    k.mesh(slopedBlock(bothHalves(foot), bothHalves(top), z0, z1), material, [0, 0, 0], g);
  // All above it is one outline drawn in step by step: a sill, the lit visor, a cowl that runs back into the neck, and a crest.
  const sill: Line = [
    [0.725, 0],
    [0.664, 0.088],
    [0.5, 0.168],
    [0.28, 0.172],
    [0.06, 0.07],
    [0.06, 0],
  ];
  const inFrom = (by: number, aft = by) => drawnIn(sill, [by, by, by, aft, aft, 0]);
  const SILL = 0.064,
    LINTEL = 0.108,
    lean = 0.055;
  block(sill, sill, 0, SILL, deep);
  const lintel = inFrom(lean, 0);
  block(sill, lintel, SILL, LINTEL, k.glow(light, 0.8, 1));
  // Its pillars stand on the corners of the visor and halfway between, from the sill to the cowl. Armour closes it behind the last.
  const pillar = (from: number, share: number, side: number) => {
    const spot = (line: Line, z: number): XYZ => [
      lerp(line[from][0], line[from + 1][0], share),
      side * lerp(line[from][1], line[from + 1][1], share),
      z,
    ];
    bar(k, g, spot(sill, SILL - 0.002), spot(lintel, LINTEL + 0.002), { r: 0.0055, sides: 10, material: deep });
  };
  pillar(0, 0, 1);
  for (const side of [1, -1]) {
    pillar(1, 0, side);
    pillar(1, 0.5, side);
    pillar(2, 0, side);
  }
  const temple: Line = [
    [0.4, 0],
    [0.37, 0.1745],
    [0.28, 0.1765],
    [0.05, 0.071],
    [0.05, 0],
  ];
  block(temple, drawnIn(temple, [0, lean, 0, 0, 0]), SILL - 0.001, LINTEL + 0.001, H);
  block(inFrom(lean - 0.007, 0), inFrom(0.11, 0.09), LINTEL, 0.17, H);
  plate(k, g, bothHalves(inFrom(0.14, 0.11)), 0.172, 0.01, A, { mirror: false });

  k.mesh(new THREE.CylinderGeometry(0.036, 0.046, 0.2, 18).rotateZ(-PI / 2), black, [0.6, 0, -0.09], g);
  k.mesh(new THREE.TorusGeometry(0.036, 0.01, 8, 24).rotateY(PI / 2), metal, [0.7, 0, -0.09], g);
  k.mesh(new THREE.SphereGeometry(0.026, 12, 8), k.glow('#ff5030', 1.4), [0.7, 0, -0.09], g);
}
