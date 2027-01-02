// Time machine: a box that is nothing but clockwork in one polished metal, layer behind layer, in a slim frame. On each
// side a balance swings in a cage of its own, in the middle of a train of wheels that mesh, and a pair of clock hands
// goes round over it all. Three graduated time rings turn about the box like a gimbal.
//
// What moves costs a draw call each, so the front wheels of the sides that show turn, most of them on top, which is
// what a fight shows. The layers behind stand still. The metal is one colour throughout, its tones painted on.

import * as THREE from 'three';
import { PI } from './kit.ts';
import type { HullBuilder, Toolkit, XYZ } from './kit.ts';
import { ring } from '../parts.ts';
import { paint } from '../shapes.ts';
import { wave } from '../../../maths/curves.ts';
import { FULL_TURN } from '../../../maths/angles.ts';

/** Half the width of the box, and of what its wheels may fill. */
const HALF = 0.35,
  ROOM = 0.34;
/** How much of a wheel's width each tooth takes. Wheels with the same teeth mesh. */
const MODULE = 0.0078;
/** The radius that the cage of the balance takes up in the middle of a side. */
const CAGE = 0.212;

/** The sides with works to see (none beneath): which way each faces, how it is turned, and how many of its front wheels turn. */
const SIDES: { out: XYZ; turn: XYZ; turning: number; hands: boolean }[] = [
  { out: [0, 0, 1], turn: [0, 0, 0], turning: 9, hands: true },
  { out: [0, 1, 0], turn: [-PI / 2, 0, 0], turning: 3, hands: true },
  { out: [0, -1, 0], turn: [PI / 2, 0, 0], turning: 3, hands: true },
  { out: [1, 0, 0], turn: [0, PI / 2, 0], turning: 3, hands: true },
  { out: [-1, 0, 0], turn: [0, -PI / 2, 0], turning: 0, hands: false }, // (the engine's side)
];

type Mover = (time: number) => void;
/** Adds a part of the metal in one of its tones to `to`. */
type Cast = (geo: THREE.BufferGeometry, tone: THREE.Color, at: XYZ, to: THREE.Object3D) => THREE.Mesh;

export const paradox: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  const color = new THREE.Color(m.color),
    light = new THREE.Color(m.accent);
  /** The metal: as it is, paler and redder, each darker by `by`. */
  const plain = (by = 1) => color.clone().multiplyScalar(by),
    pale = (by = 1) => color.clone().lerp(new THREE.Color('#ffffff'), 0.5).multiplyScalar(by),
    warm = (by = 1) => color.clone().multiply(new THREE.Color('#dcc4b0')).multiplyScalar(by);
  // (The tones are painted over the colour and not over white, as shards of the box have only what is under the paint. A
  // colour without any red, say, gets a trace of it, or no paint could add some.)
  const under = new THREE.Color(Math.max(color.r, 0.02), Math.max(color.g, 0.02), Math.max(color.b, 0.02)),
    over = ({ r, g, b }: THREE.Color) => new THREE.Color(r / under.r, g / under.g, b / under.b);
  const metal = k.plain(under, { metalness: 1, roughness: 0.2, vertexColors: true }),
    satin = k.plain(under, { metalness: 0.9, roughness: 0.4, vertexColors: true });
  const cast: Cast = (geo, tone, at, to) => k.mesh(paint(geo, over(tone)), metal, at, to);

  // Behind the works: a dark heart that no light comes through, and the slim frame round them.
  cast(new THREE.BoxGeometry(0.584, 0.584, 0.584), warm(0.2), [0, 0, 0], g);
  frame(cast, g, 0.315, 0.02, warm(0.45));
  frame(cast, g, HALF, 0.02, plain());

  const movers: Mover[] = [];
  SIDES.forEach(({ out, turn, turning, hands }, i) => {
    const side = new THREE.Group(),
      way = i % 2 ? -1 : 1;
    side.position.set(out[0] * HALF, out[1] * HALF, out[2] * HALF);
    side.rotation.set(...turn);
    g.add(side);
    const front = train(k, [26, 20, 16, 13, 10], { hole: CAGE, start: [0.245, 0.245, 18] });
    front.forEach((wheel, j) => {
      const tone = [plain(), warm(), pale(), plain()][j % 4],
        w = wheelAt(cast, side, wheel, -0.008, tone, pale());
      if (j < turning) {
        k.moving(w);
        movers.push((t) => (w.rotation.z = way * 0.7 * wheel.rate * t));
      }
    });
    train(k, [44, 30, 22, 15, 10]).forEach((wheel, j) =>
      flatWheelAt(cast, side, wheel, -0.03, [plain(0.8), pale(0.6), warm(0.85)][j % 3]),
    );
    train(k, [60, 40, 26, 16]).forEach((wheel, j) =>
      flatWheelAt(cast, side, wheel, -0.056, [warm(0.6), plain(0.52), pale(0.4)][j % 3]),
    );
    movers.push(tourbillon(k, cast, side, { plain: plain(), pale: pale(), warm: warm() }, way, i === 0));
    if (hands) movers.push(clockHands(k, side, light, warm(0.1), i));
  });
  movers.push(timeRings(k, g, satin, [plain(), warm(0.9), warm(0.9)].map(over), light));

  return {
    group: g,
    engines: [k.nozzle(g, -0.37, 0, 0, 0.08, 0.06)],
    update: (time) => {
      for (const move of movers) move(time);
    },
  };
};

/** The twelve edges of a cube that reaches `half` from the middle, `r` thick, and its corners. */
function frame(cast: Cast, g: THREE.Object3D, half: number, r: number, tone: THREE.Color): void {
  for (const a of [half, -half])
    for (const b of [half, -half]) {
      const long = half * 2;
      cast(new THREE.BoxGeometry(long, r * 2, r * 2), tone, [0, a, b], g);
      cast(new THREE.BoxGeometry(r * 2, long, r * 2), tone, [a, 0, b], g);
      cast(new THREE.BoxGeometry(r * 2, r * 2, long), tone, [a, b, 0], g);
      for (const c of [half, -half]) cast(new THREE.BoxGeometry(r * 3, r * 3, r * 3), tone, [a, b, c], g);
    }
}

/** A wheel of a train: where it is, how far it is turned so that its teeth fit the next one's, and how fast it turns beside the first. */
interface Wheel {
  x: number;
  y: number;
  teeth: number;
  turned: number;
  rate: number;
}
const radiusOf = (teeth: number) => (teeth * MODULE) / 2;

/** Wheels that all mesh, filling a side: each new one is set against one that is there already. Sizes are tried from the first to the last. */
function train(
  k: Toolkit,
  sizes: number[],
  { hole = 0, start }: { hole?: number; start?: [x: number, y: number, teeth: number] } = {},
): Wheel[] {
  const spread = 2 * (ROOM - radiusOf(sizes[0]));
  const [x, y, teeth] = start ?? [(k.rng() - 0.5) * spread, (k.rng() - 0.5) * spread, sizes[0]];
  const wheels: Wheel[] = [{ x, y, teeth, turned: 0, rate: 1 }];
  for (const size of sizes)
    for (let tries = 0; tries < 420; tries++) {
      const next = wheels[Math.floor(k.rng() * wheels.length)],
        wheel = meshedWith(next, size, k.rng() * FULL_TURN);
      if (fits(wheel, next, wheels, hole)) wheels.push(wheel);
    }
  return wheels;
}
/** A wheel of this many teeth that touches another, in this direction from it. */
export function meshedWith(next: Wheel, teeth: number, towards: number): Wheel {
  const apart = radiusOf(next.teeth) + radiusOf(teeth),
    tooth = ((towards - next.turned) * next.teeth) / FULL_TURN;
  return {
    x: next.x + Math.cos(towards) * apart,
    y: next.y + Math.sin(towards) * apart,
    teeth,
    turned: towards + PI - ((0.5 - tooth) * FULL_TURN) / teeth,
    rate: (-next.rate * next.teeth) / teeth,
  };
}
/** Is a wheel inside the side, clear of the hole in its middle and of all wheels but the one it meshes with? */
function fits({ x, y, teeth }: Wheel, next: Wheel, wheels: Wheel[], hole: number): boolean {
  const r = radiusOf(teeth);
  if (Math.max(Math.abs(x), Math.abs(y)) + r > ROOM || Math.hypot(x, y) < hole + r + 0.01) return false;
  return wheels.every((w) => w === next || Math.hypot(w.x - x, w.y - y) > radiusOf(w.teeth) + r + MODULE * 1.15);
}

/** The outline of a wheel with pointed-off teeth, and the openings between its arms. */
function wheelShape({ teeth, turned }: Wheel): THREE.Shape {
  const r = radiusOf(teeth),
    arms = Math.min(5, 2 + Math.ceil(teeth / 16));
  const edge = Array.from({ length: teeth * 4 }, (_, i) => {
    const isTip = i % 4 === 1 || i % 4 === 2,
      a = ((i - 1.5 + [0.12, 0, 0, -0.12][i % 4]) / (teeth * 4)) * FULL_TURN + turned,
      out = isTip ? r + MODULE : r - MODULE;
    return new THREE.Vector2(Math.cos(a) * out, Math.sin(a) * out);
  });
  const shape = new THREE.Shape(edge);
  for (let i = 0; i < arms; i++) {
    const a = (i / arms) * FULL_TURN,
      half = PI / arms,
      opening = new THREE.Path();
    opening.absarc(0, 0, r * 0.76, a - half + 0.07, a + half - 0.07);
    // lint-ok bare-flag: three.js asks for it so: back again, clockwise
    opening.absarc(0, 0, r * 0.28, a + half - 0.25, a - half + 0.25, true);
    opening.closePath();
    shape.holes.push(opening);
  }
  return shape;
}
/** A wheel on a side at height `z`, with its hub. */
function wheelAt(
  cast: Cast,
  side: THREE.Object3D,
  wheel: Wheel,
  z: number,
  tone: THREE.Color,
  hub: THREE.Color,
): THREE.Group {
  const w = new THREE.Group(),
    r = radiusOf(wheel.teeth);
  w.position.set(wheel.x, wheel.y, z);
  side.add(w);
  const shape = wheelShape(wheel);
  const solid = new THREE.ExtrudeGeometry(shape, { depth: 0.008, bevelEnabled: false, curveSegments: 4 });
  cast(withoutBack(solid), tone, [0, 0, 0], w);
  cast(new THREE.CylinderGeometry(r * 0.3, r * 0.3, 0.02, 12).rotateX(PI / 2), hub, [0, 0, 0.006], w);
  return w;
}
/** An extruded shape without the face that it lies on, which nobody sees: the first half of its two. */
function withoutBack(solid: THREE.ExtrudeGeometry): THREE.BufferGeometry {
  const hidden = solid.groups[0].count / 2,
    out = new THREE.BufferGeometry();
  for (const name of ['position', 'normal'])
    out.setAttribute(name, new THREE.Float32BufferAttribute(solid.attributes[name].array.slice(hidden * 3), 3));
  return out;
}
/** A wheel far behind others, of which only the face shows. */
const flatWheelAt = (cast: Cast, side: THREE.Object3D, wheel: Wheel, z: number, tone: THREE.Color) =>
  cast(new THREE.ShapeGeometry(wheelShape(wheel), 4), tone, [wheel.x, wheel.y, z], side);

interface Tones {
  plain: THREE.Color;
  pale: THREE.Color;
  warm: THREE.Color;
}
/** The balance in the middle of a side, over its spiral spring, in a cage that turns with it all. Only if it `swings` does it move in its cage. */
function tourbillon(
  k: Toolkit,
  cast: Cast,
  side: THREE.Object3D,
  { plain, pale, warm }: Tones,
  way: number,
  swings: boolean,
): Mover {
  const cage = k.moving(new THREE.Group()),
    balance = new THREE.Group(),
    r = 0.125;
  side.add(cage);
  cage.add(balance);
  balance.position.z = 0.012;
  if (swings) k.moving(balance);
  const rim = new THREE.Shape(
    Array.from({ length: 256 }, (_, i) => {
      const a = (i / 256) * FULL_TURN,
        out = i % 4 < 2 ? 0.212 : 0.198;
      return new THREE.Vector2(Math.cos(a) * out, Math.sin(a) * out);
    }),
  );
  rim.holes.push(new THREE.Path().absarc(0, 0, 0.172, 0, FULL_TURN));
  cast(
    new THREE.ExtrudeGeometry(rim, { depth: 0.012, bevelEnabled: false, curveSegments: 30 }),
    plain,
    [0, 0, 0],
    cage,
  );
  ring(3, 0.1, (x, y, a) => {
    cast(new THREE.BoxGeometry(0.16, 0.016, 0.01), pale, [x, y, 0.03], cage).rotation.z = a;
  });
  ring(12, 0.188, (x, y) => cast(new THREE.SphereGeometry(0.007, 6, 4), warm, [x, y, 0.013], cage));

  cast(new THREE.TorusGeometry(r, r * 0.09, 8, 48), plain, [0, 0, 0], balance);
  for (const a of [0, PI / 2])
    cast(new THREE.BoxGeometry(r * 1.96, r * 0.12, 0.008), plain, [0, 0, 0], balance).rotation.z = a;
  ring(16, r * 1.1, (x, y) => cast(new THREE.SphereGeometry(r * 0.065, 6, 4), warm, [x, y, 0], balance));
  const spiral = Array.from({ length: 90 }, (_, i) => {
    const a = i * 0.37,
      out = r * (0.13 + i * 0.0077);
    return new THREE.Vector3(Math.cos(a) * out, Math.sin(a) * out, -0.012);
  });
  cast(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(spiral), 180, r * 0.02, 4), warm, [0, 0, 0], balance);
  return (t) => {
    cage.rotation.z = way * t * 0.5;
    if (swings) balance.rotation.z = 2.2 * wave(t, 3 * PI);
  };
}

/** An hour and a minute hand over a side, which go round clockwise: pale, each with a dark edge, so that they show on any wheels. `n` sets the time they start at. */
function clockHands(k: Toolkit, side: THREE.Object3D, light: THREE.Color, dark: THREE.Color, n: number): Mover {
  const painted = new THREE.MeshBasicMaterial({ vertexColors: true });
  const hand = (length: number, wide: number, z: number) => {
    const h = k.moving(new THREE.Group());
    h.position.z = z;
    side.add(h);
    const leaf = (edge: number) =>
      k.outline([
        [-0.05 - edge, -wide * 0.45 - edge],
        [length * 0.68, -wide - edge],
        [length + edge * 2.5, 0],
        [length * 0.68, wide + edge],
        [-0.05 - edge, wide * 0.45 + edge],
      ]);
    k.mesh(paint(k.slab(leaf(0.007), 0.008, 0), dark), painted, [0, 0, 0], h);
    k.mesh(paint(k.slab(leaf(0), 0.008, 0), light), painted, [0, 0, 0.006], h);
    return h;
  };
  const hour = hand(0.19, 0.019, 0.05),
    minute = hand(0.3, 0.013, 0.066);
  for (const [r, z, tone] of [
    [0.034, 0.012, dark],
    [0.024, 0.018, light],
  ] as const)
    k.mesh(paint(new THREE.CylinderGeometry(r, r, 0.012, 28).rotateX(PI / 2), tone), painted, [0, 0, z], minute);
  const start = n * 1.3;
  return (t) => {
    minute.rotation.z = start * 2.3 - t * 0.9;
    hour.rotation.z = start + 1.9 - (t * 0.9) / 12;
  };
}

/** The time rings: each a graduated ring that turns in a gimbal of its own, which rocks. */
function timeRings(
  k: Toolkit,
  g: THREE.Object3D,
  metal: THREE.Material,
  tones: THREE.Color[],
  light: THREE.Color,
): Mover {
  const bright = k.glow(light, 0.7, 0.85);
  const rings = [
    { r: 0.62, tilt: 0, speed: 0.9 },
    { r: 0.7, tilt: 1.1, speed: -1.3 },
    { r: 0.78, tilt: -0.7, speed: 0.6 },
  ].map(({ r, tilt, speed }, i) => {
    const gimbal = k.moving(new THREE.Group()),
      wheel = k.moving(new THREE.Group());
    gimbal.rotation.x = tilt;
    g.add(gimbal);
    gimbal.add(wheel);
    const add = (geo: THREE.BufferGeometry, x = 0, y = 0) => k.mesh(paint(geo, tones[i]), metal, [x, y, 0], wheel);
    add(
      k.disc(
        [
          [r - 0.012, -0.012],
          [r + 0.012, -0.012],
          [r + 0.012, 0.012],
          [r - 0.012, 0.012],
          [r - 0.012, -0.012],
        ],
        112,
      ),
    );
    for (const z of [0.013, -0.013]) k.mesh(new THREE.TorusGeometry(r, 0.0035, 4, 112), bright, [0, 0, z], wheel);
    ring(72, 1, (c, s, a, j) => {
      const isLong = j % 6 === 0,
        long = isLong ? 0.02 : 0.011;
      if (j % 12) add(new THREE.BoxGeometry(long, 0.005, 0.014), c * (r + 0.016), s * (r + 0.016)).rotation.z = a;
      else {
        k.mesh(new THREE.OctahedronGeometry(0.019, 1), bright, [c * r, s * r, 0], wheel);
        add(new THREE.BoxGeometry(0.04, 0.034, 0.018), c * r, s * r).rotation.z = a;
      }
    });
    return { gimbal, wheel, speed };
  });
  return (t) => {
    for (const { gimbal, wheel, speed } of rings) {
      wheel.rotation.z = t * speed;
      gimbal.rotation.y = 0.3 * wave(t, 0.5, speed);
    }
  };
}
