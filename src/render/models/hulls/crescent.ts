// An elder craft, grown rather than built: a crescent blade of blue mother of
// pearl, clad in long overlapping scales that flow from its spine out to the
// horns, with lit seams between them; a slender segmented spine with a
// dorsal fin; and a softly pulsing core held in a claw of silver ribs.

import * as THREE from 'three';
import { V2, V3, PI } from './kit.ts';
import type { HullBuilder } from './kit.ts';
import { collar } from '../parts.ts';
import { raised, radiusAt, wrap } from '../shapes.ts';
import { lerp, wave } from '../../../maths/curves.ts';
import { FULL_TURN } from '../../../maths/angles.ts';

export const crescent: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  const blue = new THREE.Color(m.color);
  const skin = (shade: number) =>
    k.organic('nacre', 0.6, { color: blue.clone().multiplyScalar(shade), roughness: 0.5, metalness: 0.4 });
  const H = skin(0.55),
    scale = skin(1.25),
    pale = skin(2.1);
  const silver = k.plain('#9fb4c4', { roughness: 0.5, metalness: 0.7 });
  const lit = k.glow(m.accent, 1.1);

  // The blade's port half lies between two curves, from the horn (t = 0) to
  // the spine (t = 1); s runs across it from the outer edge to the inner.
  const outer = new THREE.CubicBezierCurve(V2(0.97, 0.78), V2(0.2, 1.12), V2(-0.98, 0.79), V2(-0.74, 0));
  const inner = new THREE.CubicBezierCurve(V2(0.97, 0.78), V2(0.4, 0.68), V2(-0.3, 0.43), V2(-0.2, 0));
  const on = (t: number, s: number, lift = 0, belly = 1) => {
    const p = outer.getPoint(t).lerp(inner.getPoint(t), s);
    const height = (0.012 + 0.085 * t ** 0.7) * Math.sin(PI * s) ** 0.6;
    return V3(p.x, p.y, belly * (height + lift));
  };
  const both = (geo: THREE.BufferGeometry, material: THREE.Material) => {
    for (const side of [1, -1]) k.mesh(geo, material, [0, 0, 0], g).scale.y = side;
  };
  for (const belly of [1, -1]) {
    // One smooth sheet above and one below, meeting at a sharp edge.
    const sheet = new THREE.PlaneGeometry(1, 1, 48, 16),
      p = sheet.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const v = on(p.getX(i) + 0.5, belly * p.getY(i) + 0.5, 0, belly);
      p.setXYZ(i, v.x, v.y, v.z);
    }
    sheet.computeVertexNormals();
    if (sheet.attributes.normal.getZ(400) * belly < 0) {
      sheet.index!.array.reverse();
      sheet.computeVertexNormals();
    }
    both(sheet, H);
  }
  // Scales in three streams, their ends raked like a wing's feathers and their leading ends lifted.
  const streams: [number, number, number, THREE.Material][] = [
    [0.07, 0.36, 7, pale],
    [0.41, 0.66, 6, scale],
    [0.7, 0.93, 5, scale],
  ];
  for (const [s0, s1, n, material] of streams) {
    for (let i = 0; i < n; i++) {
      const t0 = lerp(0.12, 0.93, i / n),
        t1 = lerp(0.12, 0.93, (i + 1) / n) - 0.012;
      const geo = raised(
        (u, v, lift) => on(lerp(t0, t1, u) - 0.045 * v, lerp(s0, s1, v), lift * lerp(0.5, 1.5, 1 - u)),
        0.011,
        10,
        6,
      );
      both(geo, i % 3 === 1 && material === scale ? pale : material);
    }
  }
  // Lit seams between the streams, a silver rim along both edges.
  const along = (s: number, t0: number, t1: number, lift: number) =>
    Array.from({ length: 30 }, (_, i) => on(lerp(t0, t1, i / 29), s, lift));
  const tube = (pts: THREE.Vector3[], r: number) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 64, r, 6);
  both(tube(along(0.385, 0.06, 0.97, 0.004), 0.0075), lit);
  both(tube(along(0.68, 0.2, 0.95, 0.002), 0.004), lit);
  both(tube(along(0.0, 0, 1, 0), 0.011), silver);
  both(tube(along(1.0, 0, 1, 0), 0.009), silver);
  // Ribs that clasp the blade, with a gem on each.
  for (const t of [0.3, 0.52, 0.74]) {
    const rib = Array.from({ length: 14 }, (_, i) =>
      on(t - 0.03 * Math.sin((i / 13) * PI), lerp(0.01, 0.99, i / 13), 0.016),
    );
    both(tube(rib, 0.011), silver);
    const gem = new THREE.SphereGeometry(0.02, 16, 10);
    const at = on(t - 0.03, 0.4, 0.024);
    both(gem.translate(at.x, at.y, at.z), lit);
  }

  // Spine: a long bow like a lance, in overlapping segments.
  const spine: [number, number][] = [
    [-0.84, 0.05],
    [-0.72, 0.11],
    [-0.5, 0.16],
    [-0.2, 0.18],
    [0.1, 0.165],
    [0.45, 0.115],
    [0.8, 0.055],
    [1.08, 0],
  ];
  const flat: [number, number] = [0.03, 0.68];
  k.mesh(k.lathe(spine, 32), H, [0, 0, flat[0]], g).scale.z = flat[1];
  for (let i = 0; i < 5; i++) {
    const x = 0.0 + i * 0.17;
    wrap(k, g, spine, flat, [x, x + 0.155], 0.62, 1.0, i % 2 ? scale : pale, 0.012 - i * 0.0012);
    collar(k, g, [x, 0, flat[0]], radiusAt(spine, x) + 0.006, 0.014, silver, flat[1]);
  }
  wrap(k, g, spine, flat, [-0.74, -0.42], 0.75, 0.95, scale, 0.012);
  // A lit line down the bow, and the dorsal fin behind the core with a silver edge.
  const ridge = Array.from({ length: 12 }, (_, i) => {
    const x = lerp(0.0, 0.98, i / 11);
    return V3(x, 0, flat[0] + radiusAt(spine, x) * flat[1] + 0.003);
  });
  k.mesh(tube(ridge, 0.007), lit, [0, 0, 0], g);
  const fin = k.mesh(
    k.slab(
      k.outline([
        [-0.4, 0],
        [-0.62, 0.14],
        [-0.9, 0.2],
        [-0.74, 0.0],
      ]),
      0.018,
      0.008,
    ),
    pale,
    [0, 0, 0.1],
    g,
  );
  fin.rotation.x = PI / 2;
  k.mesh(tube([V3(-0.38, 0, 0.1), V3(-0.62, 0, 0.245), V3(-0.92, 0, 0.306)], 0.009), silver, [0, 0, 0], g);

  // The core: a light in a silver cradle, clasped by curved claws.
  const cx = -0.2,
    cz = 0.14;
  k.mesh(
    k.disc(
      [
        [0.13, -0.02],
        [0.135, 0.0],
        [0.12, 0.016],
        [0.1, 0.008],
        [0.1, -0.02],
      ],
      40,
    ),
    silver,
    [cx, 0, cz],
    g,
  );
  k.mesh(
    k.disc(
      [
        [0.1, 0],
        [0, 0.002],
      ],
      32,
    ),
    H,
    [cx, 0, cz],
    g,
  );
  for (let i = 0; i < 6; i++) {
    const claw = k.mesh(
      k.taperTube([V3(0.13, 0, 0), V3(0.135, 0, 0.05), V3(0.1, 0, 0.09), V3(0.045, 0, 0.1)], 0.015, 0.003, 16, 8),
      silver,
      [cx, 0, cz],
      g,
    );
    claw.rotation.z = ((i + 0.5) / 6) * FULL_TURN;
  }
  const core = k.moving(k.mesh(new THREE.SphereGeometry(0.066, 24, 16), k.glow(m.accent, 1.3), [cx, 0, cz + 0.03], g));
  k.navLight(g, [0.95, 0.785, 0.02], m.accent, 0);
  k.navLight(g, [0.95, -0.785, 0.02], m.accent, 0.5);
  collar(k, g, [-0.78, 0, 0.03], 0.09, 0.05, silver, 0.9);
  const engines = [k.nozzle(g, -0.8, 0, 0.03, 0.08, 0.06)];
  return {
    group: g,
    engines,
    update(t) {
      core.scale.setScalar(1 + 0.18 * wave(t, 3));
    },
  };
};
