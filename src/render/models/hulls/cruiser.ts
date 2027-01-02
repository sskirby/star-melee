// Capital ship: a thin wedge split down the middle from its nose, with sloping flanks. A low bridge lies across both
// halves, wider than its foot, with one long visor round its front. The tractor emitter glows at the root of the cleft,
// and every turret points away from the ship.

import * as THREE from 'three';
import { PI, NAV } from './kit.ts';
import type { HullBuilder, Toolkit } from './kit.ts';
import { blocks, hatch, mast, plate, row, steel } from '../parts.ts';
import { bothHalves, slopedBlock } from '../shapes.ts';
import { clamp01, lerp } from '../../../maths/curves.ts';

type Line = [number, number][];

/** Heights: the keel, the lip that the windows are in, the deck and the step on it that carries the turrets. */
const KEEL = -0.1,
  LIP = -0.03,
  DECK = 0.07,
  STEP = DECK + 0.022;
/** How high the visor is over the deck. */
const VISOR = 0.1;
/** How far in the flanks come between the lip and the deck. */
const SLOPE = 0.235;

/** The bridge, from above, on its port side: its foot on the deck, the line of its visor, and its roof. */
const FOOT: Line = [
    [0.0, 0],
    [-0.03, 0.09],
    [-0.15, 0.25],
    [-0.21, 0.26],
    [-0.34, 0.17],
    [-0.8, 0.13],
    [-0.8, 0],
  ],
  BROW: Line = [
    [0.12, 0],
    [0.08, 0.14],
    [-0.08, 0.41],
    [-0.2, 0.42],
    [-0.34, 0.2],
    [-0.8, 0.13],
    [-0.8, 0],
  ],
  ROOF: Line = [
    [0.03, 0],
    [0.0, 0.12],
    [-0.13, 0.35],
    [-0.18, 0.35],
    [-0.3, 0.15],
    [-0.78, 0.06],
    [-0.78, 0],
  ];

export const cruiser: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  const shade = (by: number) => k.hull(new THREE.Color(m.color).multiplyScalar(by));
  const H = shade(0.85),
    pale = shade(1),
    worn = shade(0.6),
    deep = shade(0.34),
    A = k.hull(m.accent),
    metal = steel(k);
  const block = (foot: Line, top: Line, z0: number, z1: number, material: THREE.Material) =>
    k.mesh(slopedBlock(foot, top, z0, z1), material, [0, 0, 0], g);

  for (const side of [1, -1]) {
    const on = (line: Line): Line => line.map(([x, y]) => [x, side * y]);
    const lip = on(halfDrawnIn(0));
    block(on(halfDrawnIn(SLOPE * 0.7)), lip, KEEL, LIP, deep);
    block(lip, lip, LIP, 0, worn);
    block(lip, on(halfDrawnIn(SLOPE)), 0, DECK, H);
    // The step that carries the turrets, and red along the cleft.
    block(
      on([
        [0.84, 0.17],
        [0.8, 0.19],
        [-0.3, 0.42],
        [-0.78, 0.435],
        [-0.78, 0.27],
        [0.2, 0.27],
        [0.34, 0.17],
      ]),
      on([
        [0.8, 0.18],
        [0.76, 0.182],
        [-0.3, 0.38],
        [-0.74, 0.395],
        [-0.74, 0.3],
        [0.22, 0.3],
        [0.36, 0.18],
      ]),
      DECK,
      STEP,
      pale,
    );
    const red = (line: Line, z: number, thick: number) => plate(k, g, on(line), z, thick, A, { mirror: false });
    red(
      [
        [0.92, 0.155],
        [0.84, 0.165],
        [0.28, 0.15],
        [0.24, 0.13],
      ],
      DECK + 0.008,
      0.018,
    );
    red(
      [
        [-0.44, 0.32],
        [-0.44, 0.37],
        [-0.54, 0.375],
        [-0.54, 0.32],
      ],
      STEP,
      0.012,
    );
    // Turrets, aimed out over the flank: abeam behind the bridge, and a little ahead on the nose.
    for (const [x, y, size, aim] of [
      [0.62, 0.205, 0.034, 0.55],
      [0.36, 0.245, 0.038, 0.55],
      [-0.36, 0.36, 0.05, 1.15],
      [-0.62, 0.35, 0.055, 1.15],
    ])
      k.turret(g, [x, side * y, STEP], size, side * aim);
    for (const x of [0.45, 0.1, -0.45, -0.66])
      hatch(k, g, [x, side * (edgeAt(x) - SLOPE * 0.38), DECK * 0.62], 0.026, pale);
    // Lit windows along the lip, here and there dark, and the clamps of the tractor emitter in the cleft.
    const light = k.glow(m.windows ?? '#ffe6b0', 1.2);
    for (let i = 0; i < 34; i++) {
      const x = lerp(0.9, -0.28, i / 33);
      if (k.rng() < 0.75)
        k.mesh(new THREE.BoxGeometry(0.012, 0.008, 0.009), light, [x, side * (edgeAt(x) + 0.002), LIP / 2], g);
    }
    row(k, g, [0.74, side * 0.13, 0], [0.28, side * 0.12, 0], 7, [0.03, 0.05, 0.07], metal);
    k.navLight(g, [-0.84, side * 0.71, 0], NAV(side), side > 0 ? 0 : 0.5);
  }

  // What joins the halves: a dark hull under decks of machinery.
  const middle = bothHalves([
    [0.0, 0.3],
    [-0.84, 0.3],
  ]);
  block(middle, middle, -0.08, DECK - 0.03, deep);
  blocks(
    k,
    g,
    [
      [-0.02, 0],
      [-0.02, 0.24],
      [-0.82, 0.24],
      [-0.82, 0],
    ],
    DECK - 0.03,
    { cell: 0.05, height: 0.04, material: H },
  );
  k.mesh(new THREE.SphereGeometry(0.085, 24, 12), k.glow('#9fe0ff', 1.3, 0.8), [0.17, 0, 0], g).scale.set(
    0.8,
    0.7,
    0.6,
  );
  for (const [x, r] of [
    [0.14, 0.064],
    [0.24, 0.056],
  ])
    k.mesh(new THREE.TorusGeometry(r, 0.02, 8, 32).rotateY(PI / 2), metal, [x, 0, 0], g);

  visorBridge(k, g, DECK, { H, pale, worn, A, metal });

  return { group: g, engines: [-0.5, -0.17, 0.17, 0.5].map((y) => k.nozzle(g, -0.86, y, -0.01, 0.07)) };
};

/** The outer edge of the port half, from nose to stern, and its inner edge, back again along the cleft. */
const EDGE: Line = [
    [1.0, 0.16],
    [0.94, 0.25],
    [-0.3, 0.68],
    [-0.84, 0.7],
    [-0.88, 0.6],
  ],
  CLEFT: Line = [
    [-0.88, 0.04],
    [0.02, 0.05],
    [0.2, 0.115],
  ];
/** The port half with its outer edge drawn in by this much: less at the nose, which is narrow. */
function halfDrawnIn(by: number): Line {
  const share = [0.1, 0.45, 1, 1, 1],
    back = [-0.5, -0.5, 0, 0.25, 0.25];
  return [
    ...EDGE.map(([x, y], i): [number, number] => [x + by * back[i], Math.max(0.14, y - by * share[i])]), //
    ...CLEFT,
  ];
}

/** How far out the edge is, this far along the ship. */
const edgeAt = (x: number) => lerp(0.25, 0.68, clamp01((0.94 - x) / 1.24));

/** What the bridge is painted with. */
interface BridgePaint {
  H: THREE.Material;
  pale: THREE.Material;
  worn: THREE.Material;
  A: THREE.Material;
  metal: THREE.Material;
}
/** The bridge on a deck at height `z`: in at its foot, out to the visor, and in again to its roof. Gives its group, to size and place. */
export function visorBridge(
  k: Toolkit,
  g: THREE.Object3D,
  z: number,
  { H, pale, worn, A, metal }: BridgePaint,
): THREE.Group {
  const bridge = new THREE.Group();
  bridge.position.z = z;
  g.add(bridge);
  k.mesh(slopedBlock(bothHalves(FOOT), bothHalves(BROW), -0.03, VISOR), H, [0, 0, 0], bridge);
  const inside = BROW.map(([x, y]): [number, number] => [x - 0.006, y * 0.985]);
  k.mesh(slopedBlock(bothHalves(inside), bothHalves(inside), VISOR, VISOR + 0.022), worn, [0, 0, 0], bridge);
  k.mesh(
    k.slab(
      k.mirrored([
        [0.124, 0],
        [0.084, 0.14],
        [-0.07, 0.4],
        [-0.1, 0.4],
        [0.05, 0.14],
        [0.09, 0],
      ]),
      0.02,
      0.001,
    ),
    k.glow('#bfe8ff', 1.6, 1),
    [0, 0, VISOR + 0.011],
    bridge,
  );
  k.mesh(slopedBlock(bothHalves(BROW), bothHalves(ROOF), VISOR + 0.022, VISOR + 0.075), pale, [0, 0, 0], bridge);
  plate(
    k,
    bridge,
    [
      [-0.0, 0],
      [-0.025, 0.1],
      [-0.13, 0.31],
      [-0.17, 0.3],
      [-0.09, 0.1],
      [-0.07, 0],
    ],
    VISOR + 0.08,
    0.012,
    A,
  );
  plate(
    k,
    bridge,
    [
      [-0.32, 0],
      [-0.33, 0.1],
      [-0.72, 0.045],
      [-0.72, 0],
    ],
    VISOR + 0.08,
    0.012,
    worn,
  );
  for (const x of [-0.4, -0.52, -0.64]) k.mesh(k.rbox(0.05, 0.08, 0.02, 0.005), metal, [x, 0, VISOR + 0.093], bridge);
  for (const side of [1, -1])
    k.mesh(new THREE.SphereGeometry(0.03, 14, 8), metal, [-0.2, side * 0.24, VISOR + 0.075], bridge);
  mast(k, bridge, [-0.24, 0, VISOR + 0.085], 0.06, 2);
  return bridge;
}
