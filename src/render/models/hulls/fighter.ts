// Dogfighter: a short, chined fuselage with two engines beside it. Each hangs on trunnions inside two hoops that
// cross, tilted so that its thrust goes out between them, ahead or astern: it can turn back without turning round.

import * as THREE from 'three';
import { PI, NAV } from './kit.ts';
import type { Engine, HullBuilder, Toolkit } from './kit.ts';
import { canopy, collar, hatch, plate, row, steel, vent } from '../parts.ts';
import { bothHalves, drawnIn, slopedBlock } from '../shapes.ts';
import { lerp } from '../../../maths/curves.ts';

type Line = [number, number][];

/** The middle of an engine and of its hoops: how far astern, and how far out. */
const ENGINE_X = -0.08,
  ENGINE_Y = 0.7;
/** How far each hoop is tipped up from lying flat, one forwards and one back, and how wide its band is. */
const TILT = 0.72,
  BAND = 0.09;
/** The outer hoop and the one that fits inside it: the radius inside and outside. */
const OUTER: [number, number] = [0.345, 0.395],
  INNER: [number, number] = [0.285, 0.335];

type Paints = Record<'white' | 'grey' | 'red' | 'metal' | 'black', THREE.Material>;

export const fighter: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  const paints: Paints = {
    white: k.hull(m.color),
    grey: k.hull(new THREE.Color(m.color).multiplyScalar(0.5)),
    red: k.hull(m.accent, { metalness: 0.35 }),
    metal: steel(k),
    black: k.dark({ color: '#15181c' }),
  };
  addFuselage(k, g, paints);
  const engines: Engine[] = [];
  for (const side of [1, -1]) {
    addShoulder(k, g, side, paints);
    addGun(k, g, side, paints);
    addTailFin(k, g, side, paints);
    addHoops(k, g, side, paints);
    engines.push(addEngine(k, g, side, paints));
    k.navLight(g, [ENGINE_X, side * (ENGINE_Y + 0.4), 0], NAV(side), side > 0 ? 0 : 0.5);
  }
  return { group: g, engines };
};

/** The outline standing straight between two heights, and sloping in by `slopes` (one for each side) above and below that. */
function addBevelledBlock(
  k: Toolkit,
  g: THREE.Group,
  outline: Line,
  [half, straight]: [number, number],
  slopes: number[],
  material: THREE.Material,
): void {
  const lid = drawnIn(outline, slopes);
  for (const [foot, top, z0, z1] of [
    [lid, outline, -half, -straight],
    [outline, outline, -straight, straight],
    [outline, lid, straight, half],
  ] as const)
    k.mesh(slopedBlock(foot, top, z0, z1), material, [0, 0, 0], g);
}

function addFuselage(k: Toolkit, g: THREE.Group, { white, grey, red, metal }: Paints): void {
  const outline = bothHalves([
    [0.86, 0],
    [0.78, 0.09],
    [0.3, 0.19],
    [-0.34, 0.19],
    [-0.56, 0.12],
    [-0.56, 0],
  ]);
  addBevelledBlock(
    k,
    g,
    outline,
    [0.12, 0.03],
    outline.map(() => 0.06),
    white,
  );
  canopy(k, g, [0.36, 0, 0.115], [0.2, 0.085, 0.085], grey, 3);
  plate(
    k,
    g,
    [
      [0.12, 0.02],
      [0.12, 0.115],
      [-0.3, 0.115],
      [-0.42, 0.06],
      [-0.42, 0.02],
    ],
    0.128,
    0.024,
    red,
  );
  vent(k, g, [-0.12, 0, 0.148], 0.24, 0.12, 7);
  hatch(k, g, [-0.35, 0, 0.135], 0.03, grey);
  row(k, g, [-0.562, -0.07, 0], [-0.562, 0.07, 0], 5, [0.02, 0.014, 0.05], metal);
}

/** What carries the hoops: a stub from the fuselage out to their bearing. */
function addShoulder(k: Toolkit, g: THREE.Group, side: number, { white, red }: Paints): void {
  const on = (line: Line): Line => line.map(([x, y]) => [x, side * y]);
  const stub = on([
    [0.14, 0.17],
    [0.03, 0.36],
    [-0.19, 0.36],
    [-0.3, 0.17],
  ]);
  addBevelledBlock(k, g, stub, [0.065, 0.025], [0.03, 0.001, 0.03, 0.001], white);
  const stripe = on([
    [0.03, 0.2],
    [-0.02, 0.29],
    [-0.07, 0.29],
    [-0.04, 0.2],
  ]);
  plate(k, g, stripe, 0.07, 0.012, red, { mirror: false });
}

function addGun(k: Toolkit, g: THREE.Group, side: number, { red, metal, black }: Paints): void {
  const y = side * 0.215,
    z = -0.01;
  k.mesh(k.rbox(0.26, 0.08, 0.09, 0.02), red, [0.17, side * 0.2, z], g);
  const barrel: Line = [
    [0.2, 0],
    [0.2, 0.037],
    [0.375, 0.037],
    [0.4, 0.024],
    [0.61, 0.022],
    [0.62, 0.032],
    [0.7, 0.032],
    [0.7, 0.018],
    [0.65, 0],
  ];
  k.mesh(k.lathe(barrel, 16), black, [0, y, z], g);
  for (const x of [0.42, 0.465, 0.51, 0.555]) collar(k, g, [x, y, z], 0.0243, 0.018, metal);
}

function addTailFin(k: Toolkit, g: THREE.Group, side: number, { red }: Paints): void {
  const fin = k.outline([
    [0.06, 0],
    [-0.24, 0],
    [-0.36, 0.2],
    [-0.2, 0.2],
  ]);
  k.mesh(k.slab(fin, 0.016, 0.006), red, [-0.3, side * 0.1, 0.1], g).rotation.x = PI / 2 - side * 0.45;
}

/** The two hoops, crossing where the trunnions are, so that there is a gap between them ahead and astern. */
function addHoops(k: Toolkit, g: THREE.Group, side: number, { white, grey, red, metal }: Paints): void {
  const at: [number, number, number] = [ENGINE_X, side * ENGINE_Y, 0];
  const outer = new THREE.Group(),
    inner = new THREE.Group();
  for (const [hoop, tilt] of [
    [outer, TILT],
    [inner, -TILT],
  ] as const) {
    hoop.position.set(...at);
    hoop.rotation.y = tilt;
    g.add(hoop);
  }
  k.mesh(hoopOf(k, OUTER), white, [0, 0, 0], outer);
  k.mesh(hoopOf(k, INNER), grey, [0, 0, 0], inner);
  for (const [from, to] of [
    [0.35, 1.2],
    [1.95, 2.8],
    [3.5, 4.33],
    [5.1, 5.93],
  ])
    for (const face of [1, -1]) k.mesh(stripOf(k, OUTER, from, to), red, [0, 0, (face * BAND) / 2], outer);
  // The bearings that both hoops and the trunnions meet in.
  for (const end of [1, -1])
    k.mesh(new THREE.CylinderGeometry(0.056, 0.056, 0.13, 24), metal, [at[0], at[1] + end * 0.34, 0], g);
}

/** A flat hoop with its edges taken off. */
function hoopOf(k: Toolkit, [inside, outside]: [number, number]): THREE.BufferGeometry {
  const z = BAND / 2,
    edge = (outside - inside) * 0.22;
  return k.disc(
    [
      [inside, edge - z],
      [inside + edge, -z],
      [outside - edge, -z],
      [outside, edge - z],
      [outside, z - edge],
      [outside - edge, z],
      [inside + edge, z],
      [inside, z - edge],
      [inside, edge - z],
    ],
    72,
  );
}

/** A strip of paint on the face of a hoop, from one angle to another. */
function stripOf(k: Toolkit, [inside, outside]: [number, number], from: number, to: number): THREE.BufferGeometry {
  const arc = (r: number, a0: number, a1: number): Line =>
    Array.from({ length: 15 }, (_, i) => {
      const a = lerp(a0, a1, i / 14);
      return [Math.cos(a) * r, Math.sin(a) * r];
    });
  const edge = (outside - inside) * 0.3;
  return k.slab(k.outline([...arc(outside - edge, from, to), ...arc(inside + edge, to, from)]), 0.008, 0.003, 1);
}

/** An engine on its trunnions: a banded drum, a wide bell astern and a smaller one ahead. Returns where its flame starts. */
function addEngine(k: Toolkit, g: THREE.Group, side: number, { grey, red, metal }: Paints): Engine {
  const y = side * ENGINE_Y;
  const drum: Line = [
    [-0.176, 0],
    [-0.176, 0.088],
    [-0.132, 0.128],
    [-0.044, 0.15],
    [0.062, 0.15],
    [0.132, 0.114],
    [0.167, 0.079],
    [0.167, 0],
  ];
  k.mesh(k.lathe(drum, 32), grey, [ENGINE_X, y, 0], g);
  for (const [x, r, width, material] of [
    [0, 0.151, 0.055, red],
    [-0.105, 0.136, 0.022, metal],
    [0.105, 0.13, 0.022, metal],
  ] as const)
    collar(k, g, [ENGINE_X + x, y, 0], r, width, material);
  k.mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.62, 14), metal, [ENGINE_X, y, 0], g);

  const ahead = new THREE.Group();
  ahead.position.set(ENGINE_X + 0.155, y, 0);
  ahead.rotation.z = PI;
  g.add(ahead);
  k.nozzle(ahead, 0, 0, 0, 0.068, 0.07);
  return k.nozzle(g, ENGINE_X - 0.165, y, 0, 0.11, 0.1);
}
