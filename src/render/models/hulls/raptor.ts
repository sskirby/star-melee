// Raider with the outline of a stooping eagle: a blunt armoured bow with one lit
// visor right across it, a thick neck that runs into the body, and swept-back
// wings of overlapping armour panels, a blood-red bar across each, ending in a
// heavy cannon; an armoured back, and a louvred band of green engine light.

import * as THREE from 'three';
import { PI, NAV } from './kit.ts';
import type { HullBuilder, Toolkit } from './kit.ts';
import { collar, hatch, pipe, plate, row, steel, vent } from '../parts.ts';
import { bothHalves, loft, slopedBlock, wrap } from '../shapes.ts';
import { lerp } from '../../../maths/curves.ts';
import type { Color } from '../../../config/types.ts';

type Line = [number, number][];

/** How far back the wings are swept: this much for each unit outwards. */
const SWEEP = 0.38;

export const raptor: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  const green = new THREE.Color(m.color);
  const H = k.hull(green.clone().multiplyScalar(1.15), { metalness: 0.35 });
  const deep = k.hull(green.clone().multiplyScalar(0.55), { plating: 'sleek' });
  const panel = k.hull(green.clone().multiplyScalar(0.95), { plating: 'sleek', metalness: 0.35 });
  const A = k.hull(new THREE.Color(m.accent).multiplyScalar(1.2), { plating: 'sleek', metalness: 0.3 });
  const metal = steel(k, '#6a6d60'),
    black = k.dark({ color: '#14171a' });

  // Neck: thick, and one with the shoulders, where a web of armour and a cable run into it.
  const neck: Line = [
    [-0.4, 0.2],
    [-0.2, 0.27],
    [0, 0.245],
    [0.16, 0.2],
    [0.3, 0.178],
    [0.46, 0.17],
  ];
  const neckFlat: [number, number] = [0.01, 0.56];
  k.mesh(k.lathe(neck, 36), H, [0, 0, neckFlat[0]], g).scale.z = neckFlat[1];
  for (const x of [0.12, -0.02]) {
    wrap(k, g, neck, neckFlat, [x - 0.06, x + 0.07], 0, 0.44, x > 0 ? deep : A, 0.02);
    wrap(k, g, neck, neckFlat, [x - 0.06, x + 0.06], 0.72, 0.62, x > 0 ? H : deep, 0.014);
  }
  for (const side of [1, -1]) {
    const on = (line: Line): Line => line.map(([x, y]) => [x, side * y]);
    const web = on([
      [0.34, 0.1],
      [0.2, 0.22],
      [0.08, 0.4],
      [-0.12, 0.42],
      [-0.2, 0.1],
    ]);
    k.mesh(k.slab(k.outline(web), 0.045, 0.018), deep, [0, 0, -0.03], g).rotation.x = -side * 0.14;
    const armour = on([
      [0.27, 0.16],
      [0.17, 0.25],
      [0.06, 0.38],
      [-0.04, 0.34],
      [0.06, 0.2],
    ]);
    plate(k, g, armour, 0, 0.02, H, { mirror: false });
    pipe(
      k,
      g,
      [
        [0.3, side * 0.17, 0.02],
        [0.16, side * 0.22, 0.03],
        [0.02, side * 0.27, 0.02],
        [-0.1, side * 0.28, 0.02],
      ],
      0.011,
      metal,
    );
  }

  bow(k, g, { H, deep, A, metal, black, light: m.engine });

  // Body: a humped back with armour along it, a red crest, and machinery showing at the shoulders.
  const body: [number, number][] = [
    [-0.76, 0.1],
    [-0.7, 0.18],
    [-0.55, 0.255],
    [-0.35, 0.29],
    [-0.15, 0.255],
    [0, 0.18],
    [0.13, 0.07],
  ];
  const bodyFlat: [number, number] = [0, 0.55];
  k.mesh(k.lathe(body, 36), H, [0, 0, 0], g).scale.z = bodyFlat[1];
  wrap(k, g, body, bodyFlat, [-0.62, -0.02], 0, 0.42, deep, 0.018);
  for (const x of [-0.12, -0.26, -0.4]) wrap(k, g, body, bodyFlat, [x - 0.05, x + 0.05], 0, 0.24, A, 0.03);
  wrap(k, g, body, bodyFlat, [-0.36, -0.12], 0.62, 0.5, H, 0.014);
  wrap(k, g, body, bodyFlat, [-0.62, -0.4], 0.62, 0.5, H, 0.014);
  for (const side of [1, -1]) {
    vent(k, g, [-0.5, side * 0.15, 0.142], 0.13, 0.08, 6).rotation.x = -side * 0.35;
    hatch(k, g, [-0.22, side * 0.15, 0.135], 0.026, H).rotation.x = -side * 0.35;
  }
  // Engine band: a dark housing with green light behind louvres, and two thrusters.
  k.mesh(k.rbox(0.12, 0.46, 0.13, 0.03), deep, [-0.68, 0, 0], g);
  k.mesh(new THREE.BoxGeometry(0.03, 0.4, 0.07), k.glow(m.engine, 1.4), [-0.735, 0, 0], g);
  row(k, g, [-0.74, -0.19, 0], [-0.74, 0.19, 0], 11, [0.045, 0.011, 0.1], black);
  k.mesh(new THREE.BoxGeometry(0.018, 0.34, 0.01), k.glow(m.engine, 1), [-0.68, 0, 0.066], g);
  row(k, g, [-0.68, -0.15, 0.068], [-0.68, 0.15, 0.068], 9, [0.03, 0.01, 0.012], black);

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
    // Armour panels, each tipped a little onto its neighbour, in three rows that overlap like slates.
    const lay = (y: number, x: number, length: number, width: number, z: number, material: THREE.Material) => {
      const f = new THREE.Group();
      f.position.set(x, y, z);
      f.rotation.set(-0.1, 0.03, -0.3 * y);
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
      lay(y, front(y) - chord * 0.5, chord * 0.56, 0.082, 0.025, panel);
    }
    for (let i = 0; i < 9; i++) {
      const y = 0.16 + i * 0.078,
        chord = front(y) - back(y);
      lay(y, front(y) - chord * 0.24, chord * 0.42, 0.08, 0.036, i > 3 ? A : H);
    }
    for (let i = 0; i < 9; i++) {
      const y = 0.13 + i * 0.078,
        chord = front(y) - back(y);
      lay(y, front(y) - 0.03, chord * 0.3, 0.074, 0.046, panel);
    }
    // Leading edge: a heavy rounded spar with clamps, running out to the cannon.
    const spar = k.mesh(
      new THREE.CapsuleGeometry(0.032, 0.78, 6, 16),
      H,
      [lerp(front(0), front(0.84), 0.5), 0.42, 0.018],
      wing,
    );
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
  const engines = [1, -1].map((side) => k.nozzle(g, -0.7, side * 0.12, 0, 0.062, 0.1));
  return { group: g, engines };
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
  const chin: Line = [
    [0.706, 0],
    [0.646, 0.08],
    [0.486, 0.155],
    [0.326, 0.165],
    [0.226, 0.113],
    [0.226, 0],
  ];
  block(chin, chin, 0, 0.066, deep);
  const sill: Line = [
      [0.725, 0],
      [0.664, 0.088],
      [0.5, 0.168],
      [0.38, 0.174],
      [0.36, 0.1],
      [0.36, 0],
    ],
    lintel: Line = [
      [0.655, 0],
      [0.602, 0.07],
      [0.475, 0.14],
      [0.35, 0.15],
      [0.33, 0.1],
      [0.33, 0],
    ];
  block(sill, lintel, 0.064, 0.108, k.glow(light, 0.8, 1));
  for (const side of [1, -1])
    for (const [x, y] of [
      [0.66, 0.038],
      [0.58, 0.123],
    ])
      k.mesh(k.rbox(0.08, 0.008, 0.014, 0.003), deep, [x, side * y, 0.089], g).rotation.set(0, 0.52, side * 0.9);
  const cowl: Line = [
      [0.66, 0],
      [0.606, 0.072],
      [0.478, 0.144],
      [0.34, 0.16],
      [0.24, 0.12],
      [0.24, 0],
    ],
    crown: Line = [
      [0.63, 0],
      [0.57, 0.05],
      [0.46, 0.09],
      [0.32, 0.1],
      [0.12, 0.06],
      [0.12, 0],
    ];
  block(cowl, crown, 0.106, 0.168, H);
  const crest: Line = [
    [0.6, 0],
    [0.55, 0.03],
    [0.3, 0.05],
    [0.14, 0.03],
    [0.14, 0],
  ];
  k.mesh(k.slab(k.mirrored(crest), 0.012, 0.005, 1), A, [0, 0, 0.17], g);
  for (const side of [1, -1]) {
    const cheek: Line = [
      [0.46, 0.15],
      [0.34, 0.19],
      [0.1, 0.2],
      [0.24, 0.14],
    ];
    plate(
      k,
      g,
      cheek.map(([x, y]): [number, number] => [x, side * y]),
      0.085,
      0.02,
      deep,
      { mirror: false },
    );
  }

  k.mesh(new THREE.CylinderGeometry(0.036, 0.046, 0.2, 18).rotateZ(-PI / 2), black, [0.6, 0, -0.09], g);
  k.mesh(new THREE.TorusGeometry(0.036, 0.01, 8, 24).rotateY(PI / 2), metal, [0.7, 0, -0.09], g);
  k.mesh(new THREE.SphereGeometry(0.026, 12, 8), k.glow('#ff5030', 1.4), [0.7, 0, -0.09], g);
}
