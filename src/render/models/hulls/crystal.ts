// A lattice of translucent crystals, grown rather than built: long quartz-like
// prisms with uneven points, banded by growth and each with a lit vein inside,
// sprouting clusters of small shards where they join. Struts and lit nodes tie
// them to the caged heart, and small shards orbit it.

import * as THREE from 'three';
import { V3, PI } from './kit.ts';
import type { HullBuilder, XYZ } from './kit.ts';
import { wave, clamp01 } from '../../../maths/curves.ts';
import { FULL_TURN } from '../../../maths/angles.ts';

export const crystal: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  // (It hides what is behind it from other crystals, but not the lights inside, which are drawn first.)
  const shell = k.plain(m.color, {
    roughness: 0.45,
    metalness: 0.1,
    transparent: true,
    opacity: 0.8,
    emissive: m.color,
    emissiveIntensity: 0.05,
    flatShading: true,
    vertexColors: true,
  });
  const vein = k.glow(m.accent, 1.1, 0.9),
    frame = k.plain('#2f6f66', { roughness: 0.5, metalness: 0.5, flatShading: true });
  const deep = new THREE.Color('#0e4a5c'),
    pale = new THREE.Color('#ffffff');

  /**
   * A six-sided crystal along +x, from -len / 2 to len / 2. Its sides are cut
   * in steps by the way it grew, no two faces meet the point at the same
   * height, and it pales from a deep root to a clear tip, each face in its own tone.
   */
  const quartz = (len: number, r: number, steps = 7) => {
    const pos: number[] = [],
      col: number[] = [];
    const tones = Array.from({ length: 6 }, () => 0.4 + k.rng() * 0.75),
      cuts = Array.from({ length: 6 }, () => 0.22 + k.rng() * 0.26);
    const tip = V3(len / 2, (k.rng() - 0.5) * r * 0.5, (k.rng() - 0.5) * r * 0.4),
      tail = V3(-len / 2, 0, 0);
    // Rings of six corners from the root to the shoulder: every other one a little narrower.
    const rings: THREE.Vector3[][] = [];
    for (let i = 0; i <= steps * 2; i++) {
      const t = Math.ceil(i / 2) / steps,
        w = r * (0.86 + 0.14 * Math.sin(t * PI * 0.8 + 0.3)) * (i % 2 ? 0.955 : 1);
      rings.push(
        Array.from({ length: 6 }, (_, j) => {
          const a = (j / 6) * FULL_TURN,
            x0 = -len * 0.34,
            x1 = len / 2 - Math.min(len * cuts[j], r * 4.6 * cuts[j]);
          return V3(x0 + (x1 - x0) * t + (i % 2 && i < steps * 2 ? r * 0.05 : 0), Math.cos(a) * w, Math.sin(a) * w);
        }),
      );
    }
    const face = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, tone: number) => {
      for (const p of [a, c, b]) {
        pos.push(p.x, p.y, p.z);
        const shade = deep
          .clone()
          .lerp(pale, clamp01(0.15 + (p.x / len + 0.5) * 0.85))
          .multiplyScalar(tone);
        col.push(shade.r, shade.g, shade.b);
      }
    };
    for (let j = 0; j < 6; j++) {
      const n = (j + 1) % 6;
      for (let i = 0; i < rings.length - 1; i++) {
        const [a, b, c, d] = [rings[i][j], rings[i][n], rings[i + 1][n], rings[i + 1][j]],
          tone = tones[j] * (i % 2 ? 1 : 0.8);
        face(a, c, b, tone);
        face(a, d, c, tone);
      }
      face(tail, rings[0][j], rings[0][n], tones[j] * 0.7);
      face(rings[rings.length - 1][j], tip, rings[rings.length - 1][n], tones[j] * 1.25);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.computeVertexNormals();
    return geo;
  };
  /** A crystal standing at `at`, pointing along `to`. */
  const grow = (parent: THREE.Object3D, at: XYZ, to: THREE.Vector3, len: number, r: number, steps?: number) => {
    const c = k.mesh(quartz(len, r, steps), shell, at, parent);
    c.quaternion.setFromUnitVectors(V3(1, 0, 0), to.normalize());
    c.renderOrder = 2;
    return c;
  };
  /** A straight strut of the lattice. */
  const strut = (a: THREE.Vector3, b: THREE.Vector3, r: number) => {
    const s = k.mesh(new THREE.CylinderGeometry(r, r, a.distanceTo(b), 6), frame, a.clone().lerp(b, 0.5).toArray(), g);
    s.quaternion.setFromUnitVectors(V3(0, 1, 0), b.clone().sub(a).normalize());
  };

  const shards = [
    [0.3, 0, 0, 1.6, 0.17],
    [-0.25, 0.48, 0.75, 1.0, 0.12],
    [-0.25, -0.48, -0.75, 1.0, 0.12],
    [-0.6, 0.2, 2.9, 0.7, 0.09],
    [-0.6, -0.2, -2.9, 0.7, 0.09],
    [0.25, 0.42, 0.35, 0.6, 0.08],
    [0.25, -0.42, -0.35, 0.6, 0.08],
  ];
  const nodes: THREE.Vector3[] = [];
  for (const [x, y, rot, len, r] of shards) {
    const p = new THREE.Group(),
      side = Math.sign(y);
    p.position.set(x, y, 0);
    p.rotation.z = rot;
    g.add(p);
    k.mesh(quartz(len, r, Math.round(len * 9)), shell, [0, 0, 0], p).renderOrder = 2;
    // The lit vein inside, and a flaw or two across it.
    k.mesh(
      k.lathe(
        [
          [-len * 0.42, 0],
          [-len * 0.2, r * 0.2],
          [len * 0.2, r * 0.13],
          [len * 0.42, 0],
        ],
        6,
      ),
      vein,
      [0, 0, 0],
      p,
    );
    // Twins grown against its flanks, and a cluster of shards round its root.
    for (const s of [1, -1])
      grow(
        p,
        [-len * 0.1, s * r * 0.85, r * 0.25],
        V3(1, s * 0.12, 0.05),
        len * (s === side ? 0.42 : 0.52),
        r * 0.38,
        4,
      );
    const many = Math.round(6 + len * 6);
    for (let i = 0; i < many; i++) {
      const a = (i / many) * FULL_TURN + k.rng() * 0.5,
        size = r * (0.8 + k.rng() * 1.1),
        lean = 0.3 + k.rng() * 1.1;
      grow(
        p,
        [-len * (0.24 + k.rng() * 0.14), Math.cos(a) * r * 0.85, Math.sin(a) * r * 0.75],
        V3(lean - 0.4, Math.cos(a), Math.sin(a) * 0.8),
        size,
        size * 0.17,
        2,
      );
    }
    if (side) {
      const node = V3(x, y, 0).multiplyScalar(0.62).setZ(0.02);
      nodes.push(node);
      strut(V3(0, 0, 0.02), node, 0.011);
      strut(node, V3(x, y, 0.01), 0.011);
    }
  }
  // The lattice: each node braced to its neighbours, above and below.
  const around = nodes.slice().sort((a, b) => Math.atan2(a.y, a.x) - Math.atan2(b.y, b.x));
  around.forEach((n, i) => {
    const next = around[(i + 1) % around.length],
      high = n.clone().lerp(next, 0.5).multiplyScalar(0.75);
    for (const z of [0.13, -0.11]) {
      strut(n, high.clone().setZ(z), 0.006);
      strut(high.clone().setZ(z), next, 0.006);
      strut(high.clone().setZ(z), V3(0, 0, z * 1.2), 0.006);
      k.mesh(new THREE.OctahedronGeometry(0.02, 0), k.glow(m.accent, 0.9), [high.x, high.y, z], g).renderOrder = 3;
    }
    k.mesh(new THREE.IcosahedronGeometry(0.03, 0), frame, n.toArray(), g);
    k.mesh(new THREE.OctahedronGeometry(0.018, 0), k.glow(m.accent, 1.1), [n.x, n.y, n.z + 0.027], g).renderOrder = 3;
  });

  // The heart, in a cage of twelve struts.
  const heart = k.moving(k.mesh(new THREE.OctahedronGeometry(0.085, 0), k.glow(m.accent, 1.3), [0, 0, 0.17], g));
  heart.renderOrder = 3;
  const cage = [V3(0.14, 0, 0.17), V3(0, 0.14, 0.17), V3(-0.14, 0, 0.17), V3(0, -0.14, 0.17)];
  cage.forEach((c, i) => {
    strut(c, cage[(i + 1) % 4], 0.008);
    strut(c, V3(0, 0, 0.32), 0.008);
    strut(c, V3(0, 0, 0.02), 0.008);
    grow(g, [c.x, c.y, 0.17], V3(c.x, c.y, 0.03), 0.12, 0.022, 2);
  });
  const orbit = k.moving(new THREE.Group());
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * FULL_TURN,
      big = i % 2 === 0;
    grow(
      orbit,
      [Math.cos(a) * 0.3, Math.sin(a) * 0.3, big ? 0.2 : 0.23],
      V3(-Math.sin(a), Math.cos(a), 0),
      big ? 0.17 : 0.09,
      big ? 0.032 : 0.018,
      3,
    );
  }
  g.add(orbit);
  // The drive: a crystal grown backwards from the great one's root, held in a ring, with the flame at its point.
  grow(g, [-0.68, 0, 0], V3(-1, 0, 0), 0.44, 0.085, 5);
  k.mesh(
    k.lathe(
      [
        [-0.38, 0],
        [-0.2, 0.03],
        [0.1, 0.02],
        [0.2, 0],
      ],
      6,
    ),
    vein,
    [-0.5, 0, 0],
    g,
  );
  k.mesh(new THREE.TorusGeometry(0.1, 0.012, 6, 6).rotateY(PI / 2), frame, [-0.74, 0, 0], g);
  for (const a of [0, PI / 2, PI, -PI / 2])
    strut(V3(-0.74, Math.cos(a) * 0.1, Math.sin(a) * 0.1), V3(-0.52, Math.cos(a) * 0.13, Math.sin(a) * 0.1), 0.009);
  const engines = [[-0.86, 0, 0, 0.07]];
  return {
    group: g,
    engines,
    update(t) {
      orbit.rotation.z = t * 1.2;
      heart.rotation.z = -t * 2;
      heart.scale.setScalar(1 + 0.15 * wave(t, 4));
    },
  };
};
