// The model of an orbital defense platform (src/render/views/platform.ts): one long gun that is the whole satellite, with a
// reactor and solar wings aft and two rails forward. All of it turns to aim, along +X, and the four petals round its
// collar open while it charges. Built at unit size, like a hull: shots hit it within one of the middle, and the ends of
// the barrel and of the wings reach out to about two.

import * as THREE from 'three';
import { FULL_TURN } from '../../maths/angles.ts';
import { lerp, rampUp } from '../../maths/curves.ts';
import { markShared } from '../dispose.ts';
import { mergeHull } from './hull-merge.ts';
import { row, steel } from './parts.ts';
import { layPlating, toolkit, type Toolkit } from './models.ts';

export interface PlatformModel {
  group: THREE.Group;
  /** Its running lights, for the view to pulse. */
  lights: THREE.MeshBasicMaterial;
  /** The glow that grows at the muzzle as it charges. */
  charge: THREE.Object3D;
  petals: THREE.Object3D[];
}

const HULL = '#7d8798',
  PALE = '#a9b2c0',
  BLACK = '#171b23';
/** Repeats of the plating texture across a unit of the model. */
const PLATING = 0.95;
const SIDES = [1, -1],
  QUARTER = FULL_TURN / 4;
/** Where the petals are hinged, along the hull, and how far (radians) each pair swings out while it charges. */
const PETALS = [
  { x: 0.24, swing: 1 },
  { x: -0.16, swing: 0.75 },
];
/** How far (radians) they stand off the hull when folded, and the part of the charge by which they are open. */
const FOLDED = 0.15,
  OPEN_BY = 1 / 3;
/** How big the glow at the muzzle is as it starts to aim, and as it fires. */
const CHARGE = { from: 0.4, to: 1.4 };

/** A solar wing that lies along +X from `x`: a framed panel of cells. */
function wing(k: Toolkit, g: THREE.Object3D, x: number, length: number, width: number): void {
  const metal = steel(k, '#7c8694'),
    middle = x + length / 2,
    columns = 4,
    rows = 6,
    w = length / columns,
    h = width / rows;
  const cells = k.plain('#17386e', { metalness: 0.75, roughness: 0.32 }),
    pale = k.plain('#2c5da6', { metalness: 0.7, roughness: 0.35 });
  k.mesh(new THREE.BoxGeometry(length + 0.05, width + 0.05, 0.02), k.dark({ color: BLACK }), [middle, 0, 0], g);
  const cell = new THREE.BoxGeometry(w * 0.9, h * 0.88, 0.012);
  for (let i = 0; i < columns; i++)
    for (let j = 0; j < rows; j++)
      k.mesh(cell, (i + j) % 3 ? cells : pale, [x + (i + 0.5) * w, (j + 0.5) * h - width / 2, 0.016], g);
  const long = new THREE.BoxGeometry(length + 0.09, 0.035, 0.05),
    short = new THREE.BoxGeometry(0.035, width + 0.09, 0.05);
  for (const s of [1, -1]) {
    k.mesh(long, metal, [middle, (s * (width + 0.05)) / 2, 0], g);
    k.mesh(short, metal, [middle + s * (length / 2 + 0.03), 0, 0], g);
  }
  k.mesh(new THREE.BoxGeometry(length + 0.1, 0.05, 0.05), metal, [middle, 0, 0.02], g);
}

/** The reactor aft: a ribbed drum with a lit core, and a heat sink on each side. */
function reactor(k: Toolkit, g: THREE.Object3D, lights: THREE.Material): void {
  const metal = steel(k),
    black = k.dark({ color: BLACK }),
    copper = coilMetal(k);
  k.mesh(
    k.lathe(
      [
        [-1.05, 0],
        [-1.05, 0.24],
        [-0.98, 0.34],
        [-0.4, 0.4],
        [-0.32, 0.34],
        [-0.1, 0.3],
        [0.25, 0.27],
        [0.3, 0.2],
        [0.3, 0],
      ],
      32,
    ),
    k.hull(HULL),
    [0, 0, 0.1],
    g,
  );
  for (let i = 0; i < 5; i++)
    k.mesh(
      new THREE.TorusGeometry(0.385 + i * 0.004, 0.035, 8, 32).rotateY(QUARTER),
      i % 2 ? copper : metal,
      [-0.92 + i * 0.12, 0, 0.1],
      g,
    );
  k.mesh(k.rbox(0.5, 0.16, 0.08, 0.03), lights, [-0.68, 0, 0.46], g);
  row(k, g, [-0.9, 0, 0.5], [-0.46, 0, 0.5], 6, [0.03, 0.2, 0.06], black);
  k.turret(g, [-0.18, 0, 0.42], 0.07);
  for (const s of SIDES) {
    k.mesh(k.rbox(0.5, 0.2, 0.14, 0.03), black, [-0.66, s * 0.46, 0.08], g);
    row(k, g, [-0.86, s * 0.47, 0.18], [-0.46, s * 0.47, 0.18], 9, [0.018, 0.2, 0.1], metal);
  }
}

/** The barrel: two long rails with a lit bore and coils between them. */
function barrel(k: Toolkit, g: THREE.Object3D, trim: THREE.Material, lights: THREE.Material): void {
  const metal = steel(k),
    pale = k.hull(PALE),
    coil = new THREE.TorusGeometry(0.09, 0.025, 8, 18).rotateY(QUARTER),
    copper = coilMetal(k);
  const rail: [number, number][] = [
    [0.1, 0.13],
    [1.75, 0.1],
    [1.92, 0.15],
    [1.92, 0.21],
    [1.6, 0.21],
    [0.4, 0.3],
    [0.1, 0.33],
  ];
  for (const s of SIDES) {
    k.mesh(k.slab(k.outline(rail.map(([x, y]) => [x, y * s])), 0.16, 0.04, 1), pale, [0, 0, 0.1], g);
    row(k, g, [0.5, s * 0.2, 0.22], [1.5, s * 0.16, 0.22], 9, [0.04, 0.1, 0.05], metal);
    k.mesh(k.rbox(0.22, 0.05, 0.05, 0.015), trim, [1.76, s * 0.18, 0.22], g);
  }
  for (let i = 0; i < 7; i++) k.mesh(coil, copper, [0.45 + i * 0.18, 0, 0.12], g);
  k.mesh(new THREE.BoxGeometry(1.4, 0.05, 0.04), lights, [1, 0, 0.13], g);
}

const coilMetal = (k: Toolkit) => k.plain('#a8683c', { metalness: 0.75, roughness: 0.45 });

/** A petal hinged at the collar and lying back along the hull, on the side `s`. */
function petal(k: Toolkit, x: number, s: number, trim: THREE.Material): THREE.Object3D {
  const p = new THREE.Group();
  p.position.set(x, s * 0.33, 0.14);
  p.scale.y = s;
  k.mesh(
    k.slab(
      k.outline([
        [0.05, -0.02],
        [0.02, 0.14],
        [-0.3, 0.2],
        [-0.72, 0.1],
        [-0.76, 0.04],
        [-0.3, -0.03],
      ]),
      0.05,
      0.018,
      1,
    ),
    k.hull(PALE),
    [0, 0, 0],
    p,
  );
  k.mesh(
    k.slab(
      k.outline([
        [-0.05, 0.04],
        [-0.06, 0.1],
        [-0.3, 0.14],
        [-0.6, 0.08],
        [-0.3, 0.03],
      ]),
      0.02,
      0.006,
      1,
    ),
    trim,
    [0, 0, 0.045],
    p,
  );
  return k.moving(p);
}

function build(color: string): PlatformModel {
  const k = toolkit({ type: 'platform', color: HULL, accent: color, engine: color, scale: 1 }, 7),
    group = new THREE.Group();
  const trim = k.hull(color, { color: new THREE.Color(color).multiplyScalar(0.75) }),
    lights = k.live(k.glow(color, 1.6, 1));
  reactor(k, group, lights);
  barrel(k, group, trim, lights);
  for (const s of SIDES) {
    const arm = new THREE.Group();
    arm.rotation.z = s * QUARTER;
    arm.position.set(-0.66, 0, 0.05);
    group.add(arm);
    k.mesh(new THREE.BoxGeometry(0.4, 0.08, 0.08), steel(k), [0.72, 0, 0], arm);
    wing(k, arm, 0.86, 0.9, 0.62);
    k.mesh(new THREE.SphereGeometry(0.045, 8, 6), lights, [1.83, 0, 0.03], arm);
  }
  const petals = PETALS.flatMap(({ x }) => SIDES.map((s) => petal(k, x, s, trim)));
  const charge = k.moving(k.mesh(new THREE.SphereGeometry(0.2, 14, 10), k.glow(color, 3), [1.95, 0, 0.14], group));
  group.add(...petals);
  layPlating(group, PLATING);
  mergeHull(group);
  return { group, lights, charge, petals };
}

/** Show it `charged` this far (0 to 1), or not aiming at all (0): the petals open first, and the glow grows until it fires. */
export function chargePlatform({ charge, petals }: PlatformModel, aiming: boolean, charged: number): void {
  charge.visible = aiming;
  charge.scale.setScalar(lerp(CHARGE.from, CHARGE.to, charged));
  const open = aiming ? rampUp(charged, OPEN_BY) : 0;
  petals.forEach((p, i) => {
    p.rotation.z = -p.scale.y * (FOLDED + open * PETALS[Math.floor(i / SIDES.length)].swing);
  });
}

/** The first platform of each colour, which every other one is a copy of: building takes long enough to miss a frame. */
const firsts = new Map<string, PlatformModel>();

/** A platform in this colour. It has its own lights to pulse; its shapes and other materials are shared. */
export function platformModel(color: string): PlatformModel {
  let first = firsts.get(color);
  if (!first) {
    first = build(color);
    first.group.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      markShared(o.geometry);
      if (o.material !== first!.lights) markShared(o.material);
    });
    firsts.set(color, first);
  }
  const { group, lights, charge, petals } = first,
    copies = new Map<THREE.Object3D, THREE.Object3D>(),
    own = lights.clone();
  const copy = (o: THREE.Object3D): THREE.Object3D => {
    const c = o.clone(false);
    if (c instanceof THREE.Mesh && c.material === lights) c.material = own;
    for (const child of o.children) c.add(copy(child));
    copies.set(o, c);
    return c;
  };
  return {
    group: copy(group) as THREE.Group,
    lights: own,
    charge: copies.get(charge)!,
    petals: petals.map((p) => copies.get(p)!),
  };
}
