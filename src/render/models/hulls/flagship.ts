// The Dominion's flagship (src/sim/turn/flagship.ts): a wedge like its line ships, but several times as big and put together
// from parts that can be shot off: the nose with its gun, the hangar behind that, a gun battery on each stern corner and
// the engines. Each is a group of its own, hidden once it is lost, and under it is what is left: torn decks that still
// burn. The guns that turn are drawn by the parts' own view (src/render/views/part.ts).

import * as THREE from 'three';
import { NAV, PI } from './kit.ts';
import type { HullBuilder } from './kit.ts';
import { blocks, dish, hatch, mast, pipe, plate, row, steel, vent } from '../parts.ts';
import { HULL_REACH } from '../../../sim/ship/flagship-hull.ts';
import { PART_NAMES, type PartName } from '../../../sim/world/parts.ts';
import { STERN as HULL_STERN } from '../../../sim/turn/flagship.ts';
import { wave, lerp } from '../../../maths/curves.ts';

type Line = [number, number][];

/** The tip of the nose, the stern, and half the width there. */
const TIP = HULL_REACH,
  STERN = -HULL_STERN,
  HALF = 0.7;
/** Half the width of the hull this far along. */
const halfAt = (x: number) => (HALF * (TIP - x)) / (TIP - STERN);
/** Along the edge, `inset` from it. */
const edge = (x: number, inset = 0): [number, number] => [x, Math.max(0, halfAt(x) - inset)];

/** Where the hull comes apart, on its left side: each from the middle line or the inside out. */
const NOSE: Line = [[TIP, 0], edge(0.6), [0.6, 0]];
const HANGAR: Line = [[0.58, 0], edge(0.58), edge(0.27), [0.27, 0]];
const MIDDLE: Line = [[0.25, 0], edge(0.25), edge(-0.14), [-0.2, 0.24], [-0.5, 0.24], [-0.5, 0]];
const CORNER: Line = [edge(-0.16), edge(STERN), [STERN, 0.3], [-0.52, 0.3], [-0.52, 0.26], [-0.22, 0.26]];
const ENGINES: Line = [
  [-0.52, 0],
  [-0.52, 0.28],
  [STERN, 0.28],
  [STERN, 0],
];

export const flagship: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  const H = k.hull(m.color),
    pale = k.hull(new THREE.Color(m.color).multiplyScalar(1.12)),
    worn = k.hull(new THREE.Color(m.color).multiplyScalar(0.72)),
    A = k.hull(m.accent);
  const metal = steel(k),
    dark = k.dark(),
    burnt = k.dark({ color: '#15110f' });
  const embers = k.live(k.glow('#ff6a24', 1.6, 0.9));

  const parts = {} as Record<PartName, THREE.Group>,
    wounds = {} as Record<PartName, THREE.Group>;
  for (const name of PART_NAMES) {
    parts[name] = k.moving(new THREE.Group());
    parts[name].userData.steady = true; // (it is only hidden, never moved: limpets sit on it)
    wounds[name] = k.moving(new THREE.Group());
    wounds[name].visible = false;
    g.add(parts[name], wounds[name]);
  }

  /** The decks of a part of the hull: two of armour, and between them a band of machinery. `isHalf`: its outline is half of it, up to the middle line. */
  const decks = (to: THREE.Object3D, line: Line, { isHalf, side = 1 }: { isHalf: boolean; side?: number }) => {
    const shape = (l: Line) =>
      isHalf ? k.mirrored(l) : k.outline(side > 0 ? l : l.map(([x, y]): [number, number] => [x, -y]));
    k.mesh(k.slab(shape(drawnIn(line, 0.008)), 0.045, 0.008), H, [0, 0, 0.05], to);
    k.mesh(k.slab(shape(drawnIn(line, 0.025)), 0.06, 0.008), dark, [0, 0, 0], to);
    k.mesh(k.slab(shape(drawnIn(line, 0.008)), 0.045, 0.008), worn, [0, 0, -0.05], to);
    k.mesh(k.slab(shape(drawnIn(line, 0.05)), 0.03, 0.01), pale, [0, 0, 0.09], to);
  };
  /** Ribs and lit windows along the outer edge from one place to another. */
  const rim = (to: THREE.Object3D, from: number, till: number, side: number) => {
    const n = Math.round((from - till) * 34),
      slope = Math.atan2(HALF, TIP - STERN);
    for (let i = 0; i < n; i++) {
      const [x, y] = edge(from + ((till - from) * (i + 0.5)) / n, 0.012);
      k.mesh(
        new THREE.BoxGeometry(0.01 + 0.007 * (i % 3), 0.024, 0.045),
        i % 4 ? metal : worn,
        [x, side * y, 0],
        to,
      ).rotation.z = -side * slope;
    }
    const [ax, ay] = edge(from - 0.03, 0.002),
      [bx, by] = edge(till + 0.03, 0.002);
    k.windows(to, [ax, side * ay, 0.014], [bx, side * by, 0.014], Math.round(n * 1.1), 0.007);
  };
  /** What a lost part leaves where it was joined on, along this line: bent beams, scorched plates and fire. */
  const torn = (to: THREE.Object3D, [ax, ay]: [number, number], [bx, by]: [number, number], out: [number, number]) => {
    const length = Math.hypot(bx - ax, by - ay),
      n = Math.max(4, Math.round(length / 0.035)),
      turn = Math.atan2(out[1], out[0]);
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n,
        reach = 0.03 + k.rng() * 0.09,
        x = lerp(ax, bx, t),
        y = lerp(ay, by, t),
        z = (k.rng() - 0.5) * 0.08;
      k.mesh(
        new THREE.BoxGeometry(reach, 0.012 + k.rng() * 0.02, 0.012 + k.rng() * 0.03),
        k.rng() < 0.6 ? burnt : metal,
        [x + (out[0] * reach) / 2, y + (out[1] * reach) / 2, z],
        to,
      ).rotation.z = turn + (k.rng() - 0.5) * 0.9;
      if (k.rng() < 0.75)
        k.mesh(
          new THREE.IcosahedronGeometry(0.006 + k.rng() * 0.011, 0),
          embers,
          [x + out[0] * 0.01, y + out[1] * 0.01, (k.rng() - 0.3) * 0.09],
          to,
        ).scale.set(1 + k.rng(), 1 + k.rng(), 1);
    }
  };

  // The middle, which its pilot flies: terraces up to the command tower.
  decks(g, MIDDLE, { isHalf: true });
  k.mesh(
    k.slab(
      k.mirrored([
        [0.2, 0],
        [-0.1, 0.2],
        [-0.47, 0.2],
        [-0.47, 0],
      ]),
      0.06,
      0.015,
    ),
    A,
    [0, 0, 0.14],
    g,
  );
  k.mesh(
    k.slab(
      k.mirrored([
        [0.1, 0],
        [-0.12, 0.13],
        [-0.46, 0.15],
        [-0.46, 0],
      ]),
      0.06,
      0.015,
    ),
    worn,
    [0, 0, 0.2],
    g,
  );
  blocks(
    k,
    g,
    [
      [0.02, 0.02],
      [-0.14, 0.12],
      [-0.24, 0.13],
      [-0.24, 0.02],
    ],
    0.23,
    { cell: 0.03, height: 0.04, material: worn },
  );
  blocks(
    k,
    g,
    [
      [-0.1, 0.24],
      [0.16, 0.25],
      [0.1, 0.3],
      [-0.12, 0.4],
      [-0.16, 0.3],
    ],
    0.11,
    { cell: 0.03, height: 0.03, material: H, lit: 0.5 },
  );
  k.mesh(k.rbox(0.18, 0.26, 0.1, 0.02), H, [-0.34, 0, 0.27], g);
  k.mesh(k.rbox(0.13, 0.18, 0.07, 0.02), worn, [-0.34, 0, 0.33], g);
  k.mesh(
    k.slab(
      k.mirrored([
        [-0.23, 0],
        [-0.25, 0.1],
        [-0.3, 0.22],
        [-0.38, 0.22],
        [-0.4, 0.1],
        [-0.4, 0],
      ]),
      0.045,
      0.01,
    ),
    pale,
    [0, 0, 0.38],
    g,
  );
  k.mesh(new THREE.BoxGeometry(0.012, 0.18, 0.018), k.glow('#ff5a3c', 1.8, 1), [-0.228, 0, 0.385], g);
  mast(k, g, [-0.36, 0, 0.41], 0.12, 4);
  for (const side of [1, -1]) {
    rim(g, 0.24, -0.13, side);
    k.windows(g, [-0.24, side * 0.11, 0.385], [-0.29, side * 0.205, 0.385], 6, 0.009);
    k.mesh(new THREE.IcosahedronGeometry(0.034, 1), metal, [-0.36, side * 0.15, 0.44], g);
    dish(k, g, [-0.18, side * 0.17, 0.18], 0.028, side * 0.8);
    pipe(
      k,
      g,
      [
        [0.14, side * 0.03, 0.175],
        [-0.06, side * 0.14, 0.175],
        [-0.4, side * 0.175, 0.175],
      ],
      0.006,
    );
    vent(k, g, [0.06, side * 0.22, 0.115], 0.1, 0.05, 7);
    for (let i = 0; i < 4; i++)
      k.turret(g, [0.16 - i * 0.075, side * (halfAt(0.16 - i * 0.075) - 0.05), 0.11], 0.011, side * 0.7);
  }

  // The nose: a spine of armour with the heavy gun's emitters sunk into it.
  const nose = parts.nose;
  decks(nose, NOSE, { isHalf: true });
  k.mesh(
    k.slab(
      k.mirrored([
        [1.06, 0],
        [0.62, 0.13],
        [0.62, 0],
      ]),
      0.04,
      0.01,
    ),
    A,
    [0, 0, 0.12],
    nose,
  );
  row(k, nose, [1.06, 0, 0.145], [0.92, 0, 0.145], 4, [0.016, 0.04, 0.012], metal);
  for (const side of [1, -1]) {
    rim(nose, 1.12, 0.62, side);
    k.mesh(
      new THREE.BoxGeometry(0.4, 0.012, 0.012),
      k.glow('#ff6a3c', 1.3, 0.9),
      [0.86, side * 0.028, 0.12],
      nose,
    ).rotation.z = -side * 0.12;
    torn(wounds.nose, [0.58, side * 0.01], [0.58, side * (halfAt(0.58) - 0.02)], [1, 0]);
  }
  k.navLight(nose, [TIP, 0, 0.02], '#ffffff', 0.25);

  // The hangar: a deck open on both flanks, with the light of its bays coming out.
  const hangar = parts.hangar;
  decks(hangar, HANGAR, { isHalf: true });
  k.mesh(k.rbox(0.24, 0.24, 0.05, 0.015), A, [0.42, 0, 0.125], hangar);
  for (const y of [-0.055, 0.055]) {
    k.mesh(new THREE.BoxGeometry(0.19, 0.075, 0.012), k.dark({ color: '#0d0f12' }), [0.42, y, 0.152], hangar);
    k.mesh(new THREE.BoxGeometry(0.17, 0.05, 0.008), k.glow('#8fc4ff', 0.8, 0.7), [0.42, y, 0.157], hangar);
    row(k, hangar, [0.35, y, 0.165], [0.49, y, 0.165], 4, [0.01, 0.07, 0.01], metal);
  }
  for (const side of [1, -1]) {
    rim(hangar, 0.56, 0.29, side);
    const [x, y] = edge(0.42, 0.012);
    k.mesh(
      new THREE.BoxGeometry(0.17, 0.03, 0.05),
      k.glow('#8fc4ff', 1, 0.8),
      [x, side * y, 0.005],
      hangar,
    ).rotation.z = -side * Math.atan2(HALF, TIP - STERN);
    hatch(k, hangar, [0.32, side * 0.23, 0.11], 0.022);
    torn(wounds.hangar, [0.25, side * 0.01], [0.25, side * (halfAt(0.25) - 0.02)], [1, 0]);
  }

  // What still holds the nose when the hangar behind it is gone: bare girders.
  const keel = k.moving(new THREE.Group());
  keel.name = 'girders';
  g.add(keel);
  for (const y of [-0.09, 0, 0.09])
    k.mesh(new THREE.BoxGeometry(0.4, 0.028, 0.035), y ? metal : burnt, [0.42, y, 0], keel);
  for (let i = 0; i < 6; i++)
    k.mesh(new THREE.BoxGeometry(0.014, 0.21, 0.02), burnt, [0.28 + i * 0.056, 0, 0], keel).rotation.z =
      i % 2 ? 0.5 : -0.5;
  for (let i = 0; i < 7; i++)
    k.mesh(
      new THREE.IcosahedronGeometry(0.008 + k.rng() * 0.008, 0),
      embers,
      [0.28 + k.rng() * 0.28, (k.rng() - 0.5) * 0.18, 0.02],
      keel,
    );

  // A battery on each stern corner: armour all round the well that its guns stand in.
  for (const [name, side] of [
    ['port', 1],
    ['starboard', -1],
  ] as const) {
    const corner = parts[name],
      at = (line: Line): Line => line.map(([x, y]) => [x, side * y]);
    decks(corner, CORNER, { isHalf: false, side });
    rim(corner, -0.18, STERN + 0.02, side);
    plate(k, corner, at([edge(-0.3, 0.05), edge(-0.7, 0.05), [-0.7, 0.42], [-0.34, 0.33]]), 0.12, 0.02, A, {
      mirror: false,
    });
    for (let i = 0; i < 4; i++)
      k.turret(corner, [-0.3 - i * 0.12, side * (halfAt(-0.3 - i * 0.12) - 0.04), 0.115], 0.013, side * 0.9);
    vent(k, corner, [-0.66, side * 0.36, 0.115], 0.1, 0.06, 6);
    k.navLight(corner, [STERN + 0.03, side * HALF, 0.02], NAV(side), side > 0 ? 0 : 0.5);
    torn(wounds[name], [-0.14, side * (halfAt(-0.14) - 0.02)], [-0.2, side * 0.25], [-0.5, side * 0.85]);
    torn(wounds[name], [-0.2, side * 0.25], [-0.5, side * 0.25], [0, side]);
  }

  // The engines: three big bells under an armoured shroud.
  const { engines: stern } = parts,
    engines = [];
  decks(stern, ENGINES, { isHalf: true });
  k.mesh(k.rbox(0.16, 0.5, 0.05, 0.015), A, [-0.63, 0, 0.125], stern);
  row(k, stern, [-0.57, 0, 0.155], [-0.69, 0, 0.155], 5, [0.01, 0.42, 0.02], metal);
  for (const [y, r] of [
    [0, 0.11],
    [0.19, 0.075],
    [-0.19, 0.075],
  ])
    engines.push(k.nozzle(stern, STERN, y, 0, r, r * 1.1));
  torn(wounds.engines, [-0.5, -0.23], [-0.5, 0.23], [-1, 0]);
  k.mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.5, 8), metal, [-0.5, 0, 0.02], wounds.engines);

  return {
    group: g,
    engines,
    update(time, ship) {
      const lost = ship?.flagship?.lost ?? [];
      for (const name of PART_NAMES) {
        parts[name].visible = !lost.includes(name);
        wounds[name].visible = !parts[name].visible;
      }
      keel.visible = !parts.hangar.visible && parts.nose.visible;
      wounds.nose.visible &&= parts.hangar.visible; // (it is on the hangar, and goes with it)
      embers.opacity = 0.6 + 0.4 * wave(time, PI * 3);
    },
  };
};

/** The same outline drawn in, towards its own middle. */
const drawnIn = (line: Line, by: number): Line => {
  const mx = line.reduce((sum, [x]) => sum + x, 0) / line.length,
    my = line.reduce((sum, [, y]) => sum + y, 0) / line.length;
  return line.map(([x, y]) => {
    const d = Math.hypot(x - mx, y - my) || 1;
    return [x + ((mx - x) / d) * by, y === 0 ? 0 : y + ((my - y) / d) * by];
  });
};
