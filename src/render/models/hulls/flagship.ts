// The Dominion's flagship (src/sim/turn/flagship.ts): a split wedge like its line ships, but several times as big and put together
// from parts that can be shot off: the nose with its gun at the root of the cleft, the hangar behind that, a gun battery on each stern corner and
// the engines. Each is a group of its own, hidden once it is lost, and under it is what is left: torn decks that still
// burn. The guns that turn are drawn by the parts' own view (src/render/views/part.ts).

import * as THREE from 'three';
import { NAV, PI } from './kit.ts';
import type { HullBuilder } from './kit.ts';
import { dish, hatch, pipe, plate, row, steel, vent } from '../parts.ts';
import { drawnIn, leanOut, slopedBlock } from '../shapes.ts';
import { visorBridge } from './cruiser.ts';
import { HULL_REACH } from '../../../sim/ship/flagship-hull.ts';
import { PARTS, PART_NAMES, type PartName } from '../../../sim/world/parts.ts';
import { STERN as HULL_STERN } from '../../../sim/turn/flagship.ts';
import { wave, lerp } from '../../../maths/curves.ts';

type Line = [number, number][];

/** The tips of the nose, the stern, and half the width at each. No wider than the looks need, as shots only meet the round parts of the hull (src/sim/world/parts.ts). */
const TIP = HULL_REACH - 0.12,
  STERN = -HULL_STERN,
  TIP_HALF = 0.12,
  HALF = 0.7;
/** How far the hull's slopes come in, from its edge up to the deck. */
const SLOPE = 0.11;
/** Heights: the keel, the lip that the windows are in, and the deck. */
const KEEL = -0.085,
  LIP = -0.03,
  DECK = 0.115;
/** How high the ring of the nose gun begins (src/render/views/part.ts), and those of the batteries a hair lower. */
const GUN_FOOT = 0.155;
/** Half the width of the hull this far along. */
const halfAt = (x: number) => lerp(HALF, TIP_HALF, (x - STERN) / (TIP - STERN));
/** Along the edge, `inset` from it. */
const edge = (x: number, inset = 0): [number, number] => [x, Math.max(0, halfAt(x) - inset)];

/** Where the hull comes apart, on its left side: each from the middle line or the inside out. */
const NOSE: Line = [[TIP, 0.055], edge(TIP), edge(0.592), [0.592, 0], [0.94, 0], [0.96, 0.04]];
const HANGAR: Line = [[0.588, 0], edge(0.588), edge(0.262), [0.262, 0]];
const MIDDLE: Line = [[0.258, 0], edge(0.258), edge(-0.147), [-0.2, 0.248], [-0.508, 0.248], [-0.508, 0]];
const CORNER: Line = [edge(-0.152), edge(STERN), [STERN, 0.292], [-0.512, 0.292], [-0.512, 0.252], [-0.205, 0.252]];
const ENGINES: Line = [
  [-0.512, 0],
  [-0.512, 0.288],
  [STERN, 0.288],
  [STERN, 0],
];

export const flagship: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  const shade = (by: number) => k.hull(new THREE.Color(m.color).multiplyScalar(by));
  const H = shade(0.85),
    pale = shade(1),
    worn = shade(0.6),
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

  /** The hull of a part: a keel, a lip and a deck, whose sides slope only along the outer edge. `isHalf`: its outline is half of it, up to the middle line. */
  const decks = (to: THREE.Object3D, line: Line, { isHalf, side = 1 }: { isHalf: boolean; side?: number }) => {
    const block = (foot: Line, top: Line, z0: number, z1: number, material: THREE.Material) => {
      for (const s of isHalf ? [1, -1] : [side]) {
        const on = (l: Line): Line => l.map(([x, y]) => [x, s * y]);
        k.mesh(slopedBlock(on(foot), on(top), z0, z1), material, [0, 0, 0], to);
      }
    };
    block(slopedIn(line, SLOPE * 0.9), line, KEEL, LIP, dark);
    block(line, line, LIP, 0, worn);
    block(line, slopedIn(line, SLOPE), 0, DECK, H);
  };
  /** Where to put what lies halfway up the slope of a side, this far along: its x points down the slope. */
  const onSlope = (to: THREE.Object3D, along: number, side: number) => {
    const spot = new THREE.Group(),
      [x, y] = edge(along, SLOPE * 0.5);
    spot.position.set(x, side * y, DECK * 0.5);
    leanOut(spot, [(HALF - TIP_HALF) / (TIP - STERN), side], DECK, SLOPE);
    to.add(spot);
    return spot;
  };
  /** What the turning guns of a part stand on: a drum of this radius, from just inside the deck up to their ring. */
  const barbette = (to: THREE.Object3D, name: PartName, r: number) => {
    const { x, y } = PARTS[name],
      foot = DECK - 0.03;
    k.mesh(
      new THREE.CylinderGeometry(r, r, GUN_FOOT - foot, 28).rotateX(PI / 2),
      metal,
      [x, y, (GUN_FOOT + foot) / 2],
      to,
    );
  };
  /** Lit windows in the lip, along the outer edge from one place to another. */
  const rim = (to: THREE.Object3D, from: number, till: number, side: number) => {
    const [ax, ay] = edge(from - 0.02, -0.001),
      [bx, by] = edge(till + 0.02, -0.001);
    k.windows(to, [ax, side * ay, LIP / 2], [bx, side * by, LIP / 2], Math.round((from - till) * 38), 0.007);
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

  // The middle, which its pilot flies: the bridge, low and wide like a line ship's, with its visor looking out over the nose.
  decks(g, MIDDLE, { isHalf: true });
  const bridge = visorBridge(k, g, DECK, { H, pale, worn, A, metal });
  bridge.position.x = 0.03;
  bridge.scale.setScalar(0.64);
  for (const side of [1, -1]) {
    rim(g, 0.24, -0.13, side);
    dish(k, g, [-0.24, side * 0.17, DECK], 0.026, side * 0.8);
    pipe(
      k,
      g,
      [
        [0.22, side * 0.17, DECK + 0.006],
        [0.12, side * 0.19, DECK + 0.006],
        [-0.1, side * 0.22, DECK + 0.006],
      ],
      0.006,
    );
    vent(k, g, [0.18, side * 0.1, DECK + 0.002], 0.07, 0.05, 6);
    for (let i = 0; i < 4; i++) {
      const x = 0.19 - i * 0.085;
      k.turret(g, [x, side * (halfAt(x) - SLOPE - 0.03), DECK], 0.014, side * 1.1);
    }
  }

  // The nose: two prongs, with the heavy gun standing where they meet and its emitters along the cleft.
  const nose = parts.nose;
  decks(nose, NOSE, { isHalf: true });
  barbette(nose, 'nose', 0.071);
  k.mesh(new THREE.SphereGeometry(0.04, 18, 10), k.glow('#ff6a3c', 1.2, 0.8), [0.97, 0, 0.02], nose);
  for (const side of [1, -1]) {
    rim(nose, TIP - 0.02, 0.62, side);
    row(k, nose, [TIP - 0.03, side * 0.05, 0.02], [1.0, side * 0.042, 0.02], 6, [0.018, 0.02, 0.07], metal);
    k.mesh(k.rbox(0.06, 0.14, 0.016, 0.004), A, [0, 0, 0], onSlope(nose, 0.955, side));
    plate(
      k,
      nose,
      [
        [0.7, side * 0.04],
        [0.7, side * 0.092],
        [0.63, side * 0.102],
        [0.63, side * 0.04],
      ],
      DECK + 0.002,
      0.014,
      pale,
      { mirror: false },
    );
    k.turret(nose, [0.68, side * 0.13, DECK * 0.95], 0.014, side * 0.9);
    torn(wounds.nose, [0.58, side * 0.01], [0.58, side * (halfAt(0.58) - 0.02)], [1, 0]);
  }
  for (const side of [1, -1]) k.navLight(nose, [TIP, side * 0.088, 0.02], '#ffffff', 0.25);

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
    const bay = onSlope(hangar, 0.42, side);
    k.mesh(k.rbox(0.075, 0.2, 0.012, 0.004), metal, [0, 0, 0], bay);
    k.mesh(new THREE.BoxGeometry(0.05, 0.175, 0.008), k.glow('#8fc4ff', 1, 1), [0, 0, 0.004], bay);
    hatch(k, hangar, [0.34, side * 0.17, DECK], 0.022);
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
    plate(
      k,
      corner,
      at([edge(-0.68, SLOPE + 0.03), edge(-0.73, SLOPE + 0.03), [-0.73, 0.33], [-0.68, 0.33]]),
      DECK,
      0.016,
      A,
      {
        mirror: false,
      },
    );
    barbette(corner, name, 0.106);
    for (const x of [-0.21, -0.28, -0.35, -0.62])
      k.turret(corner, [x, side * (halfAt(x) - SLOPE - 0.03), DECK], 0.015, side * 1.25);
    vent(k, corner, [-0.6, side * 0.315, DECK + 0.002], 0.08, 0.03, 6);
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

/** The same outline with the sides that lie on the ship's outer edge drawn in. */
const slopedIn = (line: Line, by: number): Line =>
  drawnIn(
    line,
    line.map((from, i) => (isOnEdge(from) && isOnEdge(line[(i + 1) % line.length]) ? by : 0)),
  );
const isOnEdge = ([x, y]: [number, number]) => Math.abs(y - halfAt(x)) < 1e-6;
