// Curved shapes the hulls share, beyond the toolkit's lathes and slabs: skins
// lofted over cross-sections, panels and lines that follow a rounded hull, and
// the sculpted surfaces, limbs and wings that grown and ornate ships are made of.

import * as THREE from 'three';
import { toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { V3, PI } from './hulls/kit.ts';
import type { Toolkit, XYZ } from './hulls/kit.ts';
import { lerp, clamp01 } from '../../maths/curves.ts';
import { FULL_TURN } from '../../maths/angles.ts';

/** A skin stretched over cross-sections from tail to nose. Each is [x, the port half of its outline from keel to deck as [y, z]]; all have as many points. */
export function loft(sections: [number, [number, number][]][]): THREE.BufferGeometry {
  const rings = sections.map(([x, half]) =>
    [...half, ...half.map(([y, z]): [number, number] => [-y, z]).reverse()].map(([y, z]) => [x, y, z]),
  );
  const n = rings[0].length,
    points: number[] = [],
    index: number[] = [];
  for (const ring of rings) for (const p of ring) points.push(...p);
  for (let i = 0; i < rings.length - 1; i++) {
    for (let j = 0; j < n; j++) {
      const a = i * n + j,
        b = i * n + ((j + 1) % n);
      index.push(a, b, a + n, b, b + n, a + n);
    }
  }
  // Close both ends with a fan from the middle.
  for (const [i, out] of [
    [0, false],
    [rings.length - 1, true],
  ] as const) {
    const mid = points.length / 3,
      ring = rings[i];
    points.push(ring[0][0], 0, ring.reduce((sum, p) => sum + p[2], 0) / n);
    for (let j = 0; j < n; j++) index.push(mid, i * n + (out ? j : (j + 1) % n), i * n + (out ? (j + 1) % n : j));
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(new Array((points.length / 3) * 2).fill(0), 2));
  geo.setIndex(index);
  geo.computeVertexNormals();
  return toCreasedNormals(geo, 0.5);
}

/** A block with sloping sides: from the outline `foot` at height z0 to the outline `top` at z1, which goes round the same way and has as many corners. */
export function slopedBlock(
  foot: [number, number][],
  top: [number, number][],
  z0: number,
  z1: number,
): THREE.BufferGeometry {
  const flat = (outline: [number, number][]) => outline.map(([x, y]) => new THREE.Vector2(x, y));
  if (THREE.ShapeUtils.isClockWise(flat(foot))) return slopedBlock(foot.toReversed(), top.toReversed(), z0, z1);
  const n = foot.length,
    corners = [...foot.map(([x, y]) => [x, y, z0]), ...top.map(([x, y]) => [x, y, z1])];
  const sides = foot.flatMap((_, i) => {
    const next = (i + 1) % n;
    return [i, next, n + next, i, n + next, n + i];
  });
  const lid = THREE.ShapeUtils.triangulateShape(flat(top), []).flat(),
    floor = THREE.ShapeUtils.triangulateShape(flat(foot), []).flat().reverse();
  const points = [...sides, ...lid.map((i) => n + i), ...floor].flatMap((i) => corners[i]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  geo.computeVertexNormals();
  return geo;
}

/**
 * An outline with each side moved inwards by its own distance: the first is for the side from the first corner to the second. Sides stay
 * parallel, so that a slopedBlock between the two has flat faces. One with no length left ends in a point (but not two in a row). A distance below zero moves it out.
 */
export function drawnIn(outline: [number, number][], by: number[]): [number, number][] {
  const n = outline.length,
    inwards = THREE.ShapeUtils.isClockWise(outline.map(([x, y]) => new THREE.Vector2(x, y))) ? -1 : 1;
  const sides = outline.map(([x, y], i) => {
    const [nx, ny] = outline[(i + 1) % n],
      long = Math.hypot(nx - x, ny - y),
      dx = (nx - x) / long,
      dy = (ny - y) / long;
    return { x: x - dy * inwards * by[i], y: y + dx * inwards * by[i], dx, dy };
  });
  const meet = (a: number, b: number): [number, number] => {
    const p = sides[(a + n) % n],
      q = sides[b % n],
      across = p.dx * q.dy - p.dy * q.dx;
    if (Math.abs(across) < 1e-6) return [q.x, q.y];
    const far = ((q.x - p.x) * q.dy - (q.y - p.y) * q.dx) / across;
    return [p.x + p.dx * far, p.y + p.dy * far];
  };
  const corners = outline.map((_, i) => meet(i - 1, i));
  sides.forEach(({ dx, dy }, i) => {
    const next = (i + 1) % n,
      left = (corners[next][0] - corners[i][0]) * dx + (corners[next][1] - corners[i][1]) * dy;
    if (left < 0) corners[i] = corners[next] = meet(i - 1, i + 1);
  });
  return corners;
}

/** Turns what lies flat so that it lies on a slope that falls by `height` over `run` towards `out`: its x then points down the slope. */
export function leanOut(o: THREE.Object3D, [x, y]: [number, number], height: number, run: number): void {
  o.rotation.set(0, Math.atan2(height, run), Math.atan2(y, x), 'ZYX');
}

/** An outline over both halves of a ship, from its port half, which runs from nose to tail. */
export const bothHalves = (half: [number, number][]): [number, number][] => [
  ...half,
  ...half
    .filter(([, y]) => y !== 0)
    .map(([x, y]): [number, number] => [x, -y])
    .reverse(),
];

/**
 * A raised panel that follows a curved surface, with bevelled edges.
 * `surface` says where the point (u, v), each 0 to 1 across the panel, is when lifted by `lift`.
 */
export function raised(
  surface: (u: number, v: number, lift: number) => THREE.Vector3,
  lift: number,
  nu = 12,
  nv = 12,
): THREE.BufferGeometry {
  const steps = (n: number) => [0, ...Array.from({ length: n + 1 }, (_, i) => lerp(0.03, 0.97, i / n)), 1];
  const us = steps(nu),
    vs = steps(nv),
    edge = (t: number) => t === 0 || t === 1;
  const at = (i: number, j: number) => surface(us[i], vs[j], edge(us[i]) || edge(vs[j]) ? -lift * 0.5 : lift);
  const middle = surface(0.5, 0.5, 0),
    up = surface(0.5, 0.5, lift).sub(middle);
  const flip =
    surface(0.51, 0.5, 0)
      .sub(middle)
      .cross(surface(0.5, 0.51, 0).sub(middle))
      .dot(up) < 0;
  const out: number[] = [];
  for (let i = 0; i + 1 < us.length; i++) {
    for (let j = 0; j + 1 < vs.length; j++) {
      const a = at(i, j),
        b = at(i + 1, j),
        c = at(i + 1, j + 1),
        d = at(i, j + 1);
      for (const p of flip ? [a, c, b, a, d, c] : [a, b, c, a, c, d]) out.push(p.x, p.y, p.z);
    }
  }
  return toCreasedNormals(
    new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(out, 3)),
    0.5,
  );
}

/** The point `u` of the way (0 to 1) along a line through `points`, each stretch of it an equal share of `u`. */
export function pointAlong(points: number[][], u: number): [number, number] {
  const i = Math.min(points.length - 2, Math.floor(u * (points.length - 1))),
    f = u * (points.length - 1) - i;
  return [lerp(points[i][0], points[i + 1][0], f), lerp(points[i][1], points[i + 1][1], f)];
}

/** The radius of a lathe's `profile` at x. */
export function radiusAt(profile: [number, number][], x: number): number {
  const i = Math.max(
      1,
      profile.findIndex(([px]) => px >= x),
    ),
    [x0, r0] = profile[i - 1],
    [x1, r1] = profile[i];
  return lerp(r0, r1, (x - x0) / (x1 - x0));
}

/**
 * A raised panel wrapped round a lathe hull of `profile` (flattened by
 * `squash`, its axis at height z), from x0 to x1, `spread` radians wide,
 * centred `turn` round from the top; with its twin on the other side unless it is on top.
 */
export function wrap(
  k: Toolkit,
  g: THREE.Object3D,
  profile: [number, number][],
  [z, squash]: [number, number],
  [x0, x1]: [number, number],
  turn: number,
  spread: number,
  material: THREE.Material,
  lift = 0.009,
): void {
  const geo = raised(
    (u, v, up) => {
      const x = lerp(x0, x1, u),
        a = turn + (v - 0.5) * spread,
        r = radiusAt(profile, x) + up;
      return V3(x, Math.sin(a) * r, Math.cos(a) * r * squash);
    },
    lift,
    10,
    10,
  );
  k.mesh(geo, material, [0, 0, z], g);
  if (turn) k.mesh(geo, material, [0, 0, z], g).scale.y = -1;
}

/**
 * A smooth round hull along X, and ways to lay things on it. It goes through
 * `points` ([x, radius], tail to nose) and is `squash` as high as it is wide.
 * An angle `a` on it is 0 on top, a quarter turn to port, half a turn beneath.
 */
export function shell(k: Toolkit, points: [number, number][], squash: number) {
  const steps = 150;
  const curve = new THREE.SplineCurve(points.map(([x, r]) => new THREE.Vector2(x, r)))
    .getPoints(steps)
    .map((p): [number, number] => [p.x, Math.max(0, p.y)]);
  /** The radius at x. */
  const radius = (x: number) => {
    const i = Math.min(
        steps,
        Math.max(
          1,
          curve.findIndex(([q]) => q >= x),
        ),
      ),
      [x0, r0] = curve[i - 1],
      [x1, r1] = curve[i];
    return lerp(r0, r1, clamp01((x - x0) / (x1 - x0)));
  };
  /** A place on the surface, or `lift` above it. */
  const at = (x: number, a: number, lift = 0) => {
    const r = radius(x),
      n = out(x, a);
    return V3(x, Math.sin(a) * r, Math.cos(a) * r * squash).addScaledVector(n, lift);
  };
  /** Which way is straight out from the surface there. */
  const out = (x: number, a: number) =>
    V3((radius(x - 0.01) - radius(x + 0.01)) / 0.02, Math.sin(a), Math.cos(a) / squash).normalize();
  return {
    radius,
    at,
    /** The hull itself. */
    body: () =>
      k
        .lathe(
          curve.filter((_, i) => i % 3 === 0),
          72,
        )
        .scale(1, 1, squash),
    /** A raised strip right round the hull from x0 to x1. */
    band(x0: number, x1: number, lift: number) {
      const edge = Array.from({ length: 3 }, (_, i): [number, number] => {
        const x = lerp(x0, x1, i / 2);
        return [x, radius(x) + lift];
      });
      return k.lathe([[x0, radius(x0) - 0.01], ...edge, [x1, radius(x1) - 0.01]], 64).scale(1, 1, squash);
    },
    /** A line drawn along the hull from x0 to x1, its angle going from a0 to a1, half sunk in. */
    stripe(x0: number, x1: number, a0: number, a1: number, r: number) {
      const pts = Array.from({ length: 25 }, (_, i) => at(lerp(x0, x1, i / 24), lerp(a0, a1, i / 24)));
      return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 48, r, 5);
    },
    /** Stand something on the surface: its +Z points straight out and its +X towards the bow. */
    put<T extends THREE.Object3D>(o: T, x: number, a: number, lift = 0): T {
      const n = out(x, a),
        bow = V3(1, 0, 0).addScaledVector(n, -n.x).normalize();
      o.position.copy(at(x, a, lift));
      o.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(bow, n.clone().cross(bow), n));
      return o;
    },
  };
}

/** How a spot of a sculpted surface is tinted: a shade of grey, or a colour. */
type Shade = (u: number, v: number) => number | THREE.Color;

/**
 * A surface through point(u, v), u and v from 0 to 1, in `nu` by `nv` steps,
 * coloured by `shade` (for a material with vertexColors). It faces the way
 * du x dv points: for a body, u runs from nose to tail and v turns from +y up to +z.
 */
export function sculpt(
  nu: number,
  nv: number,
  point: (u: number, v: number) => XYZ,
  shade: Shade = () => 1,
): THREE.BufferGeometry {
  const pos: number[] = [],
    col: number[] = [],
    index: number[] = [];
  for (let i = 0; i <= nu; i++) {
    for (let j = 0; j <= nv; j++) {
      const s = shade(i / nu, j / nv);
      pos.push(...point(i / nu, j / nv));
      if (typeof s === 'number') col.push(s, s, s);
      else col.push(s.r, s.g, s.b);
      if (i === nu || j === nv) continue;
      const a = i * (nv + 1) + j,
        b = a + nv + 1;
      index.push(a, b, b + 1, a, b + 1, a + 1);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(index);
  geo.computeVertexNormals();
  return geo;
}

/** A leg, horn or rib along a smooth curve through `points`, as thick as radius(u); v = 0.5 is its upper side. */
export function limb(
  points: THREE.Vector3[],
  radius: (u: number) => number,
  shade?: Shade,
  nu = 28,
  nv = 10,
): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(points),
    up = V3(0, 0, 1);
  const rings = Array.from({ length: nu + 1 }, (_, i) => {
    const t = curve.getTangentAt(i / nu),
      side = up.clone().cross(t);
    // (Where the limb runs straight up, any side will do.)
    if (side.lengthSq() < 1e-4) side.set(0, 1, 0);
    side.normalize();
    return { at: curve.getPointAt(i / nu), side, over: t.clone().cross(side) };
  });
  return sculpt(
    nu,
    nv,
    (u, v) => {
      const { at, side, over } = rings[Math.round(u * nu)],
        a = -PI / 2 - v * FULL_TURN,
        r = radius(u);
      return at
        .clone()
        .addScaledVector(side, Math.cos(a) * r)
        .addScaledVector(over, Math.sin(a) * r)
        .toArray();
    },
    shade,
  );
}

/**
 * A wing to port, from its root (u = 0) to its tip, between a leading edge
 * (v = 0) and a trailing one, both sharp: height(u, v) thick above the middle
 * and `belly` times that below, where half the steps are enough. `at` gives a point on its upper side, `lift` above it.
 */
export function blade(
  lead: THREE.Curve<THREE.Vector2>,
  trail: THREE.Curve<THREE.Vector2>,
  height: (u: number, v: number) => number,
  shade?: Shade,
  { nu = 90, nv = 28, belly = 0.6 } = {},
) {
  const at = (u: number, v: number, lift = 0, scale = 1): XYZ => {
    const a = lead.getPoint(u),
      b = trail.getPoint(u);
    return [
      lerp(a.x, b.x, v),
      lerp(a.y, b.y, v),
      scale * height(u, v) * Math.sqrt(Math.max(0, 4 * v * (1 - v))) + lift,
    ];
  };
  const top = sculpt(nu, nv, (u, v) => at(u, v), shade);
  const under = sculpt(nu / 2, nv / 2, (u, v) => at(u, 1 - v, 0, -belly), shade && ((u, v) => shade(u, 1 - v)));
  return { top, under, at };
}

/** Give a whole part one colour, so that it can share a material that takes its colours from its corners. */
export function paint<T extends THREE.BufferGeometry>(geo: T, color: THREE.Color): T {
  const n = geo.attributes.position.count,
    col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) color.toArray(col, i * 3);
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return geo;
}
