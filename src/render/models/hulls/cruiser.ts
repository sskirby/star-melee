// Capital ship: a thin wedge split down the middle from its nose, with sloping flanks. A low bridge lies across both
// halves, wider than its foot, with one long visor round its front. The tractor emitter glows at the root of the cleft,
// and every turret points away from the ship.

import * as THREE from 'three';
import { PI, NAV } from './kit.ts';
import type { HullBuilder, Toolkit } from './kit.ts';
import { hatch, mast, plate, row, steel } from '../parts.ts';
import { bothHalves, drawnIn, leanOut, slopedBlock } from '../shapes.ts';
import { clamp01, lerp } from '../../../maths/curves.ts';

type Line = [number, number][];

/** Heights: the keel, the lip that the windows are in, the deck and the step on it that carries the stern turrets. */
const KEEL = -0.1,
  LIP = -0.03,
  DECK = 0.07,
  STEP = DECK + 0.022;
/** How high the visor is over the deck. */
const VISOR = 0.1;
/** How far in the flanks come between the lip and the deck. */
const SLOPE = 0.16;

/** The port half: out round the nose, back along the edge, across the stern to the middle line, and forward again along the cleft. */
const HALF: Line = [
  [1.0, 0.16],
  [0.94, 0.25],
  [-0.3, 0.68],
  [-0.8, 0.7],
  [-0.88, 0.62],
  [-0.88, 0],
  [0.09, 0],
  [0.2, 0.115],
];
/** How far out the edge is, and the cleft, this far along the ship. */
const edgeAt = (x: number) => lerp(0.25, 0.68, clamp01((0.94 - x) / 1.24)),
  cleftAt = (x: number) => lerp(0.115, 0.16, (x - 0.2) / 0.8);
/** Which way the long flank faces. */
const OUT: [number, number] = [0.328, 0.945];

export const cruiser: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  const shade = (by: number) => k.hull(new THREE.Color(m.color).multiplyScalar(by));
  const H = shade(0.85),
    pale = shade(1),
    worn = shade(0.6),
    deep = shade(0.34),
    A = k.hull(m.accent),
    metal = steel(k);

  for (const side of [1, -1]) {
    const on = (line: Line): Line => line.map(([x, y]) => [x, side * y]);
    const block = (foot: Line, top: Line, z0: number, z1: number, material: THREE.Material) =>
      k.mesh(slopedBlock(on(foot), on(top), z0, z1), material, [0, 0, 0], g);
    block(flanksIn(SLOPE * 0.8), HALF, KEEL, LIP, deep);
    block(HALF, HALF, LIP, 0, worn);
    block(HALF, flanksIn(SLOPE), 0, DECK, H);
    // The step that carries the stern turrets, and red along the cleft.
    const step: Line = [
      [-0.22, 0.3],
      [-0.22, 0.47],
      [-0.74, 0.49],
      [-0.74, 0.3],
    ];
    block(step, drawnIn(step, [0.024, 0.024, 0.024, 0.024]), DECK, STEP, pale);
    const red = (line: Line, z: number) => plate(k, g, on(line), z, 0.012, A, { mirror: false });
    red(
      [
        [0.72, cleftAt(0.72) + 0.006],
        [0.66, cleftAt(0.66) + 0.024],
        [0.28, cleftAt(0.28) + 0.024],
        [0.24, cleftAt(0.24) + 0.006],
      ],
      DECK + 0.004,
    );
    red(
      [
        [-0.45, 0.34],
        [-0.45, 0.43],
        [-0.52, 0.43],
        [-0.52, 0.34],
      ],
      STEP + 0.002,
    );
    // Turrets, aimed out over the flank: abeam behind the bridge, and a little ahead on the nose.
    for (const [x, y, z, size, aim] of [
      [0.52, 0.195, DECK, 0.027, 0.55],
      [0.3, 0.225, DECK, 0.036, 0.55],
      [-0.34, 0.385, STEP, 0.05, 1.15],
      [-0.63, 0.395, STEP, 0.055, 1.15],
    ])
      k.turret(g, [x, side * y, z], size, side * aim);
    for (const x of [0.5, 0.2, -0.1]) {
      const lid = hatch(
        k,
        g,
        [x - OUT[0] * SLOPE * 0.5, side * (edgeAt(x) - OUT[1] * SLOPE * 0.5), DECK / 2],
        0.024,
        pale,
      );
      leanOut(lid, [OUT[0], side * OUT[1]], DECK, SLOPE);
    }
    // Lit windows along the lip, here and there dark, and the clamps of the tractor emitter in the cleft.
    const light = k.glow(m.windows ?? '#ffe6b0', 1.2);
    for (let i = 0; i < 34; i++) {
      const x = lerp(0.9, -0.28, i / 33);
      if (k.rng() < 0.75)
        k.mesh(new THREE.BoxGeometry(0.012, 0.006, 0.009), light, [x, side * edgeAt(x), LIP / 2], g).rotation.z =
          -side * 0.334;
    }
    row(
      k,
      g,
      [0.74, side * (cleftAt(0.74) + 0.012), -0.01],
      [0.3, side * (cleftAt(0.3) + 0.012), -0.01],
      7,
      [0.03, 0.05, 0.07],
      metal,
      side * 0.056,
    );
    k.navLight(g, [-0.8, side * 0.7, -0.01], NAV(side), side > 0 ? 0 : 0.5);
  }

  k.mesh(new THREE.SphereGeometry(0.085, 24, 12), k.glow('#9fe0ff', 1.3, 0.8), [0.17, 0, 0], g).scale.set(
    0.8,
    0.7,
    0.6,
  );
  for (const [x, r] of [
    [0.14, 0.064],
    [0.24, 0.056],
  ])
    k.mesh(new THREE.TorusGeometry(r, 0.02, 10, 40).rotateY(PI / 2), metal, [x, 0, 0], g);

  visorBridge(k, g, DECK, { H, pale, worn, A, metal });

  return { group: g, engines: [-0.5, -0.17, 0.17, 0.5].map((y) => k.nozzle(g, -0.87, y, -0.015, 0.068)) };
};

/** The same with its flanks drawn in by this much. The nose runs out into a point. */
const flanksIn = (by: number) => drawnIn(HALF, [0, by, by, by / 2, 0, 0, 0, 0]);

/** The bridge from above, on its port side: the line of its visor, back to where its wings end. */
const BROW: Line = [
  [0.12, 0],
  [0.08, 0.14],
  [-0.08, 0.41],
  [-0.2, 0.42],
  [-0.3, 0.2],
  [-0.3, 0],
];
/** What lies behind it, as high as the visor. */
const SPINE: Line = [
  [-0.2, 0],
  [-0.2, 0.17],
  [-0.38, 0.17],
  [-0.8, 0.13],
  [-0.8, 0],
];

/** What the bridge is painted with. */
interface BridgePaint {
  H: THREE.Material;
  pale: THREE.Material;
  worn: THREE.Material;
  A: THREE.Material;
  metal: THREE.Material;
}
/** The bridge on a deck at height `z`: in at its foot, out to the visor, in again to its roof, and a low spine behind. Gives its group, to size and place. */
export function visorBridge(
  k: Toolkit,
  g: THREE.Object3D,
  z: number,
  { H, pale, worn, A, metal }: BridgePaint,
): THREE.Group {
  const bridge = new THREE.Group();
  bridge.position.z = z;
  g.add(bridge);
  const block = (foot: Line, top: Line, z0: number, z1: number, material: THREE.Material) =>
    k.mesh(slopedBlock(bothHalves(foot), bothHalves(top), z0, z1), material, [0, 0, 0], bridge);

  // The spine behind it: sides that stand up, then lean in to a flat roof with machinery on it.
  const shoulder = 0.055,
    roof = drawnIn(SPINE, [0, 0.05, 0.05, 0.06, 0]);
  block(SPINE, SPINE, -0.01, shoulder, H);
  block(SPINE, roof, shoulder, VISOR, pale);
  const tray: Line = [
    [-0.36, 0],
    [-0.38, 0.09],
    [-0.7, 0.055],
    [-0.7, 0],
  ];
  plate(k, bridge, bothHalves(tray), VISOR + 0.002, 0.01, worn, { mirror: false });
  for (const x of [-0.44, -0.54, -0.64])
    k.mesh(k.rbox(0.05, 0.075, 0.016, 0.005), metal, [x, 0, VISOR + 0.011], bridge);

  // The bridge itself: out from its foot to the visor, and in again over it.
  const sill = drawnIn(BROW, [0.13, 0.13, 0.13, 0.02, 0, 0]),
    lintel = VISOR + 0.022;
  block(sill, BROW, -0.01, VISOR, H);
  block(BROW, BROW, VISOR, lintel, worn);
  block(BROW, drawnIn(BROW, [0.09, 0.09, 0.07, 0.06, 0.06, 0]), lintel, VISOR + 0.075, pale);
  k.mesh(
    k.slab(k.mirrored(alongBrow(-0.005, 0.02)), 0.016, 0),
    k.glow('#bfe8ff', 1.6, 1),
    [0, 0, VISOR + 0.011],
    bridge,
  );
  plate(k, bridge, bothHalves(alongBrow(0.115, 0.165)), VISOR + 0.077, 0.01, A, { mirror: false });
  for (const side of [1, -1])
    k.mesh(new THREE.SphereGeometry(0.026, 18, 10), metal, [-0.2, side * 0.2, VISOR + 0.075], bridge);
  mast(k, bridge, [-0.17, 0, VISOR + 0.073], 0.06, 2);
  return bridge;
}

/** A strip over both halves of the bridge along its front, from one distance inside the brow to another. */
const alongBrow = (from: number, to: number): Line => {
  const front = (by: number) => drawnIn(BROW, [by, by, Math.max(0, by), by, 0, 0]).slice(0, 3);
  return [...front(from), ...front(to).reverse()];
};
