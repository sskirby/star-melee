// Bounty hunter's racer: a wide, flat ray of a hull with a plasma cannon laid along its back, its charging coils
// open to the sky, and a cockpit on each side of the barrel. Cream panels on the wings, two engines between two fins.

import * as THREE from 'three';
import { PI, NAV } from './kit.ts';
import type { Engine, HullBuilder, Toolkit } from './kit.ts';
import { canopy, collar, hatch, pipe, plate, steel, vent } from '../parts.ts';
import { bothHalves, drawnIn, slopedBlock } from '../shapes.ts';
import { lerp, wave } from '../../../maths/curves.ts';

type Line = [number, number][];

/** Heights: the edge of the wings is this far above and below the middle, their top and keel this far, and the back this far. */
const EDGE = 0.015,
  WING = 0.06,
  BACK = 0.13;

/** The port half of the hull, from the nose round the wing to the stern. */
const WINGS: Line = [
  [0.62, 0],
  [0.58, 0.16],
  [0.4, 0.3],
  [0.12, 0.46],
  [-0.12, 0.72],
  [-0.42, 0.94],
  [-0.6, 0.96],
  [-0.52, 0.66],
  [-0.44, 0.44],
  [-0.66, 0.3],
  [-0.74, 0.14],
  [-0.74, 0],
];
/** The port half of the raised back, which carries the cannon and the cockpits. */
const SPINE: Line = [
  [0.5, 0],
  [0.47, 0.14],
  [0.3, 0.24],
  [-0.1, 0.28],
  [-0.5, 0.22],
  [-0.66, 0.12],
  [-0.66, 0],
];

/** The cannon: from its breech to its muzzle, how high it lies, and how thick it is. */
const BREECH = -0.44,
  MUZZLE = 0.92,
  BORE = 0.16,
  CALIBRE = 0.07;

export const marlin: HullBuilder = (m, k) => {
  const g = new THREE.Group(),
    paints = mixPaints(k, m.color, m.accent);
  const plasma = k.live(k.glow(m.engine, 1.8));

  addHull(k, g, paints);
  addCannon(k, g, paints, plasma);
  for (const side of [1, -1]) addWingFittings(k, g, side, paints);
  const engines: Engine[] = [1, -1].map((side) => k.nozzle(g, -0.71, side * 0.13, 0.02, 0.085, 0.11));
  return {
    group: g,
    engines,
    update(t) {
      plasma.opacity = 0.6 + 0.3 * wave(t, 6);
    },
  };
};

type Paints = Record<'red' | 'deep' | 'cream' | 'metal' | 'pale' | 'black', THREE.Material>;

function mixPaints(k: Toolkit, color: THREE.ColorRepresentation, accent: THREE.ColorRepresentation): Paints {
  const red = new THREE.Color(color);
  return {
    red: k.hull(red, { roughness: 0.6, metalness: 0.35, plating: 'sleek' }),
    deep: k.hull(red.clone().multiplyScalar(0.4), { plating: 'sleek' }),
    // Matt and a little grey, or the wings flash as it banks.
    cream: k.hull(new THREE.Color(accent).multiplyScalar(0.72), { roughness: 0.7, metalness: 0.15, plating: 'sleek' }),
    metal: steel(k),
    pale: steel(k, '#8d95a1'),
    black: k.dark({ color: '#14171b' }),
  };
}

/** The flat body with its bevelled edge, and the raised back on it. */
function addHull(k: Toolkit, g: THREE.Group, { red, deep }: Paints): void {
  const block = (foot: Line, top: Line, z0: number, z1: number, material: THREE.Material) =>
    k.mesh(slopedBlock(foot, top, z0, z1), material, [0, 0, 0], g);
  const edge = bothHalves(WINGS),
    deck = drawnIn(
      edge,
      edge.map(() => 0.045),
    ),
    spine = bothHalves(SPINE);
  block(deck, edge, -WING, -EDGE, deep);
  block(edge, edge, -EDGE, EDGE, red);
  block(edge, deck, EDGE, WING, red);
  const top = drawnIn(
    spine,
    spine.map(() => 0.05),
  );
  block(spine, top, WING - 0.005, BACK, red);
}

/** The cannon: a breech in a cradle, a glowing core in a cage of rings and rails, and the muzzle. */
function addCannon(
  k: Toolkit,
  g: THREE.Group,
  { deep, cream, metal, pale, black }: Paints,
  plasma: THREE.Material,
): void {
  const at = (along: number) => lerp(BREECH, MUZZLE, along),
    long = MUZZLE - BREECH,
    r = CALIBRE;
  k.mesh(k.rbox(0.46, 0.16, 0.1, 0.03), deep, [-0.38, 0, 0.14], g);
  const breech: Line = [
    [at(0), 0],
    [at(0), r * 0.9],
    [at(0.05), r * 1.25],
    [at(0.24), r * 1.25],
    [at(0.3), r * 0.9],
    [at(0.3), 0],
  ];
  k.mesh(k.lathe(breech, 28), black, [0, 0, BORE], g);
  collar(k, g, [at(0.12), 0, BORE], r * 1.27, long * 0.06, cream);
  collar(k, g, [at(0.21), 0, BORE], r * 1.27, long * 0.025, pale);

  k.mesh(new THREE.CylinderGeometry(r * 0.5, r * 0.5, long * 0.66, 18).rotateZ(PI / 2), plasma, [at(0.62), 0, BORE], g);
  const thin = long * 0.015,
    coil: Line = [
      [-thin, r * 0.5],
      [-thin, r * 0.8],
      [0, r * 0.86],
      [thin, r * 0.8],
      [thin, r * 0.5],
      [-thin, r * 0.5],
    ];
  for (let i = 0; i < 9; i++) k.mesh(k.lathe(coil, 28), i % 3 ? metal : pale, [at(0.34 + i * 0.066), 0, BORE], g);
  for (const [y, z] of [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ])
    k.mesh(k.rbox(long * 0.68, r * 0.3, r * 0.3, r * 0.06), pale, [at(0.62), y * r * 0.9, BORE + z * r * 0.9], g);

  const muzzle: Line = [
    [at(0.95), r * 0.6],
    [at(0.93), r * 0.75],
    [at(0.94), r * 1.15],
    [at(0.99), r * 1.15],
    [MUZZLE, r * 0.95],
    [MUZZLE, r * 0.65],
    [at(0.95), r * 0.6],
  ];
  k.mesh(k.lathe(muzzle, 28), black, [0, 0, BORE], g);
  k.mesh(new THREE.SphereGeometry(r * 0.62, 16, 12), plasma, [at(0.98), 0, BORE], g);
}

/** One side's cockpit, painted panels, decoy hatches, plumbing and fin. */
function addWingFittings(k: Toolkit, g: THREE.Group, side: number, { red, deep, cream, metal, pale }: Paints): void {
  // Laid out to port and mirrored to starboard.
  const wing = new THREE.Group();
  wing.scale.y = side;
  g.add(wing);
  const panel = (line: Line, material: THREE.Material) =>
    plate(k, wing, line, WING + 0.005, 0.012, material, { mirror: false });

  canopy(k, wing, [0.22, 0.145, BACK - 0.012], [0.17, 0.062, 0.075], deep, 2);
  panel(
    [
      [0.04, 0.4],
      [-0.16, 0.62],
      [-0.28, 0.62],
      [-0.1, 0.4],
    ],
    cream,
  );
  panel(
    [
      [-0.2, 0.66],
      [-0.4, 0.84],
      [-0.5, 0.86],
      [-0.33, 0.66],
    ],
    cream,
  );
  // The hatches its decoys drop from.
  panel(
    [
      [-0.16, 0.34],
      [-0.2, 0.44],
      [-0.36, 0.44],
      [-0.42, 0.34],
    ],
    deep,
  );
  for (const x of [-0.22, -0.34]) hatch(k, wing, [x, 0.39, WING + 0.013], 0.03, metal);

  vent(k, wing, [-0.24, 0.17, BACK + 0.005], 0.2, 0.08, 6);
  pipe(
    k,
    wing,
    [
      [-0.3, 0.1, BORE],
      [-0.1, 0.1, BORE],
      [0.02, 0.07, BORE],
    ],
    0.012,
    pale,
  );
  const fin = k.slab(
    k.outline([
      [0.1, 0],
      [-0.16, 0],
      [-0.3, 0.2],
      [-0.16, 0.2],
    ]),
    0.016,
    0.006,
  );
  k.mesh(fin, cream, [-0.5, 0.17, 0.09], wing).rotation.x = PI / 2 - 0.5;
  k.mesh(k.rbox(0.28, 0.034, 0.03, 0.01), red, [-0.53, 0.17, 0.1], wing);
  k.navLight(g, [-0.58, side * 0.96, 0], NAV(side), side > 0 ? 0 : 0.5);
}
