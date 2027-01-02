// Carrier: a flat-topped hull with two parallel runways. Each starts at the lit door of a low hangar of its own at the
// stern, and the stepped bridge stands between the two. A launch port opens in either flank, and flak guns line the edges.

import * as THREE from 'three';
import { NAV, PI } from './kit.ts';
import type { Engine, HullBuilder, Toolkit } from './kit.ts';
import { dish, hatch, mast, plate, row, steel, vent } from '../parts.ts';
import { bothHalves, drawnIn, slopedBlock } from '../shapes.ts';

type Line = [number, number][];

/** Heights: the bottom of the hull, the underside of the flight deck, and the deck itself. */
const KEEL = -0.2,
  UNDERSIDE = 0.03,
  DECK = 0.11;
/** How far out the hull's flanks are, which the launch ports open in. */
const FLANK = 0.3;
/** The runways: how far out their middle is, how wide they are, and where they start and end. */
const RUNWAY_Y = 0.245,
  RUNWAY_WIDTH = 0.19,
  DOOR_X = -0.3,
  RUNWAY_END = 0.96;
/** Where the bridge's bow is, and how high it is at its two steps. */
const BRIDGE_X = 0.14,
  LOWER_DECKS = DECK + 0.11,
  ROOF = DECK + 0.21;
/** How high the hangars are. */
const HANGAR_ROOF = DECK + 0.14;

type Paints = Record<'hull' | 'pale' | 'worn' | 'orange' | 'metal' | 'black' | 'lit', THREE.Material>;

export const carrier: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  const shade = (by: number) => k.hull(new THREE.Color(m.color).multiplyScalar(by));
  const paints: Paints = {
    hull: shade(1),
    pale: shade(1.15),
    worn: shade(0.6),
    orange: k.hull(m.accent),
    metal: steel(k),
    black: k.dark({ color: '#15181c' }),
    lit: k.glow(m.engine, 1, 0.85),
  };
  addHullAndDeck(k, g, paints);
  addBridge(k, g, paints);
  addForedeck(k, g, paints);
  for (const side of [1, -1]) {
    addRunway(k, g, side, paints);
    addHangar(k, g, side, paints);
    addLaunchPort(k, g, side, paints);
    addFlank(k, g, side, paints);
  }
  const engines: Engine[] = [
    [0.24, 0.082],
    [0.08, 0.066],
    [-0.08, 0.066],
    [-0.24, 0.082],
  ].map(([y, r]) => k.nozzle(g, -0.84, y, -0.06, r, 0.1));
  return { group: g, engines };
};

/** A block from one outline to another: how every part of the ship with sloping sides is made. */
function addBlock(
  k: Toolkit,
  g: THREE.Group,
  [foot, top]: [Line, Line],
  [z0, z1]: [number, number],
  material: THREE.Material,
): void {
  k.mesh(slopedBlock(foot, top, z0, z1), material, [0, 0, 0], g);
}

/** An outline with all its sides moved in by as much. */
const inset = (outline: Line, by: number): Line =>
  drawnIn(
    outline,
    outline.map(() => by),
  );

function addHullAndDeck(k: Toolkit, g: THREE.Group, { hull, worn }: Paints): void {
  const waist = bothHalves([
    [0.84, 0],
    [0.76, 0.16],
    [0.45, FLANK],
    [-0.84, FLANK],
    [-0.84, 0],
  ]);
  addBlock(k, g, [inset(waist, 0.06), waist], [KEEL, -0.07], worn);
  addBlock(k, g, [waist, waist], [-0.07, UNDERSIDE + 0.02], worn);
  // The flight deck, wider than the hull, with a notch in the bow between the runways.
  const deck = bothHalves([
    [0.84, 0],
    [0.84, 0.08],
    [0.98, 0.12],
    [0.98, 0.34],
    [0.88, 0.4],
    [-0.6, 0.44],
    [-0.9, 0.36],
    [-0.9, 0],
  ]);
  addBlock(k, g, [inset(deck, 0.045), deck], [UNDERSIDE, UNDERSIDE + 0.045], hull);
  addBlock(k, g, [deck, deck], [UNDERSIDE + 0.045, DECK], hull);
}

/** The bridge: a long lower deckhouse, a wheelhouse on it with lit windows, and its aerials and guns. */
function addBridge(k: Toolkit, g: THREE.Group, { hull, pale, orange }: Paints): void {
  const x = BRIDGE_X;
  const house = bothHalves([
    [x, 0],
    [x - 0.06, 0.06],
    [x - 0.26, 0.1],
    [x - 0.96, 0.1],
    [x - 1.02, 0.05],
    [x - 1.02, 0],
  ]);
  addBlock(k, g, [house, inset(house, 0.012)], [DECK - 0.002, LOWER_DECKS], pale);
  const wheelhouse = bothHalves([
    [x - 0.2, 0],
    [x - 0.23, 0.05],
    [x - 0.34, 0.08],
    [x - 0.62, 0.08],
    [x - 0.62, 0],
  ]);
  addBlock(k, g, [wheelhouse, inset(wheelhouse, 0.014)], [LOWER_DECKS, ROOF], hull);
  plate(
    k,
    g,
    bothHalves([
      [x - 0.28, 0],
      [x - 0.3, 0.04],
      [x - 0.56, 0.05],
      [x - 0.56, 0],
    ]),
    ROOF + 0.005,
    0.014,
    orange,
    { mirror: false },
  );
  k.windows(g, [x - 0.212, -0.03, DECK + 0.17], [x - 0.212, 0.03, DECK + 0.17], 5, 0.012);
  for (const side of [1, -1]) {
    k.windows(g, [x - 0.36, side * 0.074, DECK + 0.17], [x - 0.6, side * 0.074, DECK + 0.17], 11, 0.011);
    k.windows(g, [x - 0.3, side * 0.095, DECK + 0.055], [x - 0.94, side * 0.095, DECK + 0.055], 21, 0.01);
  }
  mast(k, g, [x - 0.46, 0, ROOF + 0.01], 0.16, 3);
  dish(k, g, [x - 0.7, 0, LOWER_DECKS], 0.05, 0.5);
  k.turret(g, [x - 0.12, 0, LOWER_DECKS], 0.032, 0);
  k.turret(g, [x - 0.9, 0, LOWER_DECKS], 0.036, PI);
}

/** The painted strip between the runways ahead of the bridge, with a gun and a hatch on it. */
function addForedeck(k: Toolkit, g: THREE.Group, { orange }: Paints): void {
  const strip = bothHalves([
    [0.74, 0],
    [0.7, 0.05],
    [0.3, 0.07],
    [0.3, 0],
  ]);
  plate(k, g, strip, DECK + 0.003, 0.014, orange, { mirror: false });
  k.turret(g, [0.58, 0, DECK + 0.01], 0.036, 0);
  hatch(k, g, [0.4, 0, DECK + 0.012], 0.04);
}

/** A runway from its hangar's door to the bow: dark, with a painted and lit edge, a dashed line down it, and two fighters on it. */
function addRunway(k: Toolkit, g: THREE.Group, side: number, { pale, orange, black }: Paints): void {
  const start = DOOR_X + 0.02,
    long = RUNWAY_END - start,
    middle = (start + RUNWAY_END) / 2,
    y = side * RUNWAY_Y;
  k.mesh(new THREE.BoxGeometry(long, RUNWAY_WIDTH, 0.012), black, [middle, y, DECK + 0.006], g);
  for (const edge of [1, -1]) {
    k.mesh(new THREE.BoxGeometry(long, 0.014, 0.02), orange, [middle, y + (edge * RUNWAY_WIDTH) / 2, DECK + 0.01], g);
    const lamps = y + edge * (RUNWAY_WIDTH / 2 - 0.016);
    k.windows(g, [start + 0.03, lamps, DECK + 0.013], [RUNWAY_END - 0.03, lamps, DECK + 0.013], 13, 0.009, '#ffb060');
  }
  row(k, g, [start + 0.05, y, DECK + 0.007], [RUNWAY_END - 0.13, y, DECK + 0.007], 11, [0.05, 0.014, 0.014], pale);
  const bars = RUNWAY_WIDTH * 0.32;
  row(
    k,
    g,
    [RUNWAY_END - 0.045, y - bars, DECK + 0.007],
    [RUNWAY_END - 0.045, y + bars, DECK + 0.007],
    5,
    [0.05, 0.017, 0.014],
    pale,
  );
  for (const x of [-0.17, 0.5]) addParkedFighter(k, g, x, y, { body: pale, wings: orange });
}

function addParkedFighter(
  k: Toolkit,
  g: THREE.Group,
  x: number,
  y: number,
  { body, wings }: { body: THREE.Material; wings: THREE.Material },
): void {
  const f = new THREE.Group();
  f.position.set(x, y, DECK + 0.016);
  f.scale.setScalar(0.058);
  g.add(f);
  const fuselage = bothHalves([
      [1, 0],
      [0.5, 0.16],
      [-0.8, 0.22],
      [-0.8, 0],
    ]),
    back = bothHalves([
      [0.7, 0],
      [0.4, 0.08],
      [-0.7, 0.12],
      [-0.7, 0],
    ]);
  addBlock(k, f, [fuselage, back], [0, 0.3], body);
  const wing = k.mirrored([
    [0.2, 0.1],
    [-0.5, 0.8],
    [-0.8, 0.8],
    [-0.7, 0.1],
  ]);
  k.mesh(k.slab(wing, 0.06, 0.01, 1), wings, [0, 0, 0.1], f);
}

/** The low hangar that a runway starts from: sloping walls, a lit door facing ahead under a painted lintel, ribs and a gun on the roof. */
function addHangar(k: Toolkit, g: THREE.Group, side: number, paints: Paints): void {
  const { hull, pale, worn, orange, black, lit } = paints;
  const y = side * RUNWAY_Y;
  const walls = onSide(side, [
    [DOOR_X, 0.125],
    [DOOR_X, 0.365],
    [-0.82, 0.365],
    [-0.88, 0.32],
    [-0.88, 0.16],
    [-0.82, 0.125],
  ]);
  addBlock(k, g, [walls, drawnIn(walls, [0.001, 0.045, 0.045, 0.045, 0.045, 0.045])], [DECK, HANGAR_ROOF], hull);

  const wide = 0.2,
    high = 0.1;
  k.mesh(new THREE.BoxGeometry(0.02, wide, high), black, [DOOR_X + 0.002, y, DECK + high / 2], g);
  k.mesh(new THREE.BoxGeometry(0.008, wide * 0.9, high * 0.8), lit, [DOOR_X + 0.016, y, DECK + high / 2], g);
  for (const post of [1, -1])
    k.mesh(
      k.rbox(0.07, 0.028, high + 0.03, 0.006),
      pale,
      [DOOR_X + 0.02, y + post * (wide / 2 + 0.012), DECK + high / 2 + 0.012],
      g,
    );
  k.mesh(k.rbox(0.08, wide + 0.08, 0.032, 0.008), orange, [DOOR_X + 0.022, y, DECK + high + 0.012], g);
  const lamps = [DOOR_X + 0.064, DECK + high + 0.014];
  k.windows(g, [lamps[0], y - wide / 2, lamps[1]], [lamps[0], y + wide / 2, lamps[1]], 6, 0.009);

  for (const x of [-0.42, -0.54, -0.66])
    k.mesh(k.rbox(0.035, 0.14, 0.03, 0.008), x === -0.54 ? orange : worn, [x, y, HANGAR_ROOF + 0.004], g);
  k.turret(g, [-0.76, y, HANGAR_ROOF], 0.034, side * 2.4);
  vent(k, g, [-0.48, y, HANGAR_ROOF + 0.004], 0.07, 0.1, 4);
}

/** An outline laid out to port, on either side. */
const onSide = (side: number, line: Line): Line => line.map(([x, y]) => [x, side * y]);

/** The port in the flank that its fighters leave by: a lit opening with a ramp. */
function addLaunchPort(k: Toolkit, g: THREE.Group, side: number, paints: Paints): void {
  const { pale, worn, orange, black, lit } = paints;
  const wide = 0.24,
    ramp = 0.15,
    at = (out: number) => side * (FLANK + out);
  k.mesh(k.rbox(wide + 0.08, 0.06, 0.16, 0.014), pale, [0, at(0), 0], g);
  k.mesh(new THREE.BoxGeometry(wide, 0.03, 0.09), black, [0, at(0.022), 0.004], g);
  k.mesh(new THREE.BoxGeometry(wide * 0.94, 0.006, 0.06), lit, [0, at(0.04), 0.004], g);
  k.mesh(k.rbox(wide, ramp, 0.022, 0.006), worn, [0, at(0.03 + ramp / 2), -0.05], g);
  for (const end of [1, -1])
    k.mesh(
      new THREE.BoxGeometry(0.014, ramp * 0.9, 0.008),
      orange,
      [end * (wide / 2 - 0.02), at(0.03 + ramp / 2), -0.037],
      g,
    );
  const lip = at(0.03 + ramp * 0.95);
  k.windows(g, [0.03 - wide / 2, lip, -0.036], [wide / 2 - 0.03, lip, -0.036], 5, 0.01, '#ffb060');
}

/** What is along the edge: flak guns on platforms, rows of windows and a light. */
function addFlank(k: Toolkit, g: THREE.Group, side: number, { worn }: Paints): void {
  for (const [x, turn] of [
    [0.66, 0.8],
    [-0.45, 2.2],
  ]) {
    k.mesh(k.rbox(0.13, 0.12, 0.06, 0.015), worn, [x, side * 0.44, 0.03], g);
    k.turret(g, [x, side * 0.46, 0.06], 0.036, side * turn);
  }
  const y = side * (FLANK + 0.003);
  k.windows(g, [0.43, y, -0.03], [0.2, y, -0.03], 9, 0.011);
  k.windows(g, [-0.2, y, -0.03], [-0.8, y, -0.03], 16, 0.011);
  k.navLight(g, [-0.84, side * 0.4, 0.1], NAV(side), side > 0 ? 0 : 0.5);
}
