// Improbability ship: a gleaming egg of white porcelain, with gold
// pinstripes from bow to stern, a chased gold belt, a ring of
// portholes, and a framed canopy. Two gold hoops tumble lazily round its middle,
// strung with beads, and on its back a wind-up key turns, connected to nothing.

import * as THREE from 'three';
import { PI, NAV } from './kit.ts';
import type { HullBuilder } from './kit.ts';
import { canopy, collar } from '../parts.ts';
import { shell } from '../shapes.ts';
import { wave } from '../../../maths/curves.ts';
import { FULL_TURN } from '../../../maths/angles.ts';

export const improbable: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  const white = k.plain(new THREE.Color(m.color).multiplyScalar(0.66), { roughness: 0.5, metalness: 0.1 });
  const gold = k.plain(m.accent, { roughness: 0.45, metalness: 0.9 });
  const shade = k.plain('#6d5a3a', { roughness: 0.6, metalness: 0.6 });
  const lit = k.glow('#ffe6b0', 0.8, 0.95);
  const egg = shell(
    k,
    [
      [-0.97, 0.12],
      [-0.86, 0.29],
      [-0.62, 0.455],
      [-0.2, 0.55],
      [0.2, 0.535],
      [0.55, 0.42],
      [0.85, 0.24],
      [1.02, 0.09],
      [1.07, 0],
    ],
    0.7,
  );
  k.mesh(egg.body(), white, [0, 0, 0], g);

  // The belt: a broad gold band between two fine ones, chased with lozenges and studs.
  k.mesh(egg.band(-0.02, 0.1, 0.009), gold, [0, 0, 0], g);
  for (const x of [-0.055, 0.125]) k.mesh(egg.band(x, x + 0.012, 0.006), gold, [0, 0, 0], g);
  for (let i = 0; i < 40; i++) {
    const a = (i / 40) * FULL_TURN;
    egg.put(k.mesh(new THREE.BoxGeometry(0.044, 0.044, 0.008).rotateZ(PI / 4), shade, [0, 0, 0], g), 0.04, a, 0.009);
    egg.put(k.mesh(new THREE.SphereGeometry(0.009, 8, 6), gold, [0, 0, 0], g), 0.04, a, 0.015);
  }
  // Pinstripes: they part round the canopy and run together again at the stern, with a drop of gold at each end.
  for (const side of [1, -1]) {
    for (const [a0, a1, x1] of [
      [0.32, 0.62, 0.86],
      [0.85, 1.0, 0.8],
      [1.45, 1.5, 0.9],
      [2.4, 2.3, 0.75],
    ]) {
      k.mesh(egg.stripe(-0.84, -0.075, side * a0, side * a1 * 0.93, 0.005), gold, [0, 0, 0], g);
      k.mesh(egg.stripe(0.155, x1, side * a1 * 0.93, side * a1, 0.005), gold, [0, 0, 0], g);
      const drop = egg.put(k.mesh(new THREE.SphereGeometry(0.016, 14, 10), gold, [0, 0, 0], g), x1, side * a1);
      drop.scale.set(1.8, 1, 0.5);
    }
  }
  // Portholes, each with a gold rim, in a ring forward of the belt; a few smaller ones aft, where somebody felt like it.
  const porthole = (x: number, a: number, r: number) => {
    const p = egg.put(new THREE.Group(), x, a, 0.002);
    k.mesh(new THREE.TorusGeometry(r, r * 0.24, 6, 18), gold, [0, 0, 0], p);
    k.mesh(new THREE.CircleGeometry(r, 24), k.rng() < 0.7 ? lit : k.glass('#2a2040'), [0, 0, 0.002], p);
    g.add(p);
  };
  for (let i = 0; i < 18; i++) porthole(0.24, ((i + 0.5) / 18) * FULL_TURN, 0.024);
  for (const side of [1, -1])
    for (const [x, a, r] of [
      [-0.22, 0.75, 0.03],
      [-0.34, 0.95, 0.019],
      [-0.4, 0.72, 0.013],
      [-0.3, 1.9, 0.024],
    ])
      porthole(x, side * a, r);

  // The canopy, lying on the slope of the bow.
  const nose = canopy(k, g, [0, 0, 0], [0.2, 0.15, 0.085], gold, 3, k.glass('#2a2040'));
  egg.put(nose, 0.62, 0, -0.012);
  // Rosette round the stern, petals of gold laid flat, and the collar the engine sits in.
  for (let i = 0; i < 14; i++) {
    const petal = egg.put(
      k.mesh(new THREE.SphereGeometry(1, 14, 8), gold, [0, 0, 0], g),
      -0.82,
      ((i + 0.5) / 14) * FULL_TURN,
    );
    petal.scale.set(i % 2 ? 0.055 : 0.085, 0.024, 0.008);
  }
  collar(k, g, [-0.955, 0, 0], 0.15, 0.05, gold, 0.8);
  // Little fins of no obvious purpose: swept, ribbed, each with a ball on its tip.
  for (const side of [1, -1]) {
    const fin = new THREE.Group();
    fin.position.set(-0.6, side * 0.4, 0.09);
    fin.scale.y = side;
    fin.rotation.x = side * 0.5;
    g.add(fin);
    const s = new THREE.Shape();
    s.moveTo(0.1, -0.06);
    s.bezierCurveTo(0, 0.06, -0.16, 0.18, -0.36, 0.22);
    s.bezierCurveTo(-0.27, 0.12, -0.22, 0.02, -0.2, -0.1);
    s.closePath();
    k.mesh(k.slab(s, 0.018, 0.007, 2), gold, [0, 0, 0], fin);
    for (const [x, y, l] of [
      [-0.05, 0.02, 0.12],
      [-0.12, 0.06, 0.13],
      [-0.19, 0.1, 0.11],
    ])
      k.mesh(new THREE.BoxGeometry(l, 0.008, 0.042), shade, [x, y, 0], fin).rotation.z = 2.35;
    k.mesh(new THREE.SphereGeometry(0.022, 16, 12), gold, [-0.36, 0.22, 0], fin);
    k.navLight(g, [-0.96, side * 0.59, 0.19], NAV(side), side > 0 ? 0 : 0.5);
  }

  // The wind-up key: a stem in a gold escutcheon, and two rings for a grip.
  egg.put(
    k.mesh(
      k.disc(
        [
          [0.06, -0.01],
          [0.06, 0.004],
          [0.045, 0.012],
          [0, 0.014],
        ],
        32,
      ),
      gold,
      [0, 0, 0],
      g,
    ),
    -0.46,
    0,
  );
  const key = new THREE.Group();
  egg.put(key, -0.46, 0);
  g.add(key);
  const grip = new THREE.Group(); // (its own group: `key` stays leaning with the hull while this turns)
  k.moving(grip);
  key.add(grip);
  k.mesh(new THREE.CylinderGeometry(0.012, 0.014, 0.09, 12).rotateX(PI / 2), gold, [0, 0, 0.045], grip);
  for (const side of [1, -1])
    k.mesh(new THREE.TorusGeometry(0.042, 0.013, 8, 24).rotateX(1.0), gold, [side * 0.046, 0, 0.1], grip);

  // The hoops: gold, notched all round, strung with beads that disagree about their colour.
  const hoops = [
    [0.68, 0.022, 8],
    [0.77, 0.011, 5],
  ].map(([r, thick, beads]) => {
    const hoop = k.moving(new THREE.Group()),
      ring = k.moving(new THREE.Group());
    hoop.position.x = -0.08;
    g.add(hoop);
    hoop.add(ring);
    k.mesh(new THREE.TorusGeometry(r, thick, 10, 96).rotateY(PI / 2), gold, [0, 0, 0], ring);
    for (let i = 0; i < beads * 6; i++) {
      const a = (i / (beads * 6)) * FULL_TURN,
        y = Math.cos(a) * r,
        z = Math.sin(a) * r;
      if (i % 6)
        k.mesh(new THREE.BoxGeometry(thick * 2.3, thick * 0.5, thick * 2.3), shade, [0, y, z], ring).rotation.x = a;
      else {
        k.mesh(
          new THREE.SphereGeometry(thick * 1.5, 14, 10),
          k.glow((i / 6) % 2 ? '#ff7ad8' : '#7affe0', 1.3),
          [0, y, z],
          ring,
        );
        for (const s of [1, -1])
          k.mesh(
            new THREE.TorusGeometry(thick * 1.25, thick * 0.4, 5, 12).rotateX(PI / 2),
            gold,
            [0, Math.cos(a + (s * thick * 1.9) / r) * r, Math.sin(a + (s * thick * 1.9) / r) * r],
            ring,
          ).rotation.x = a;
      }
    }
    return { hoop, ring };
  });
  const engines = [k.nozzle(g, -0.95, 0, 0, 0.13, 0.14)];
  return {
    group: g,
    engines,
    update(t) {
      // Each hoop leans over, and the way it leans goes slowly round the hull, which it always clears.
      hoops.forEach(({ hoop, ring }, i) => {
        const lean = 0.42 + 0.12 * wave(t, 0.7, i * 2),
          way = i ? 2.4 - t * 0.35 : t * 0.5;
        hoop.rotation.set(0, Math.cos(way) * lean, Math.sin(way) * lean);
        ring.rotation.x = i ? -t * 0.6 : t * 0.9;
      });
      grip.rotation.z = t * 0.8;
    },
  };
};
