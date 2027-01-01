// Guild heighliner: a vast sand-coloured cylinder in three smooth bays, parted
// by belts of ribs, engraved bronze and blue enamel, with great round docking
// ports along its shoulders. At the bow, held in a bronze claw, is the
// navigator's tank, full of swirling orange gas; at the stern, the fold
// engine's flanged ring.

import * as THREE from 'three';
import { PI, NAV, V3 } from './kit.ts';
import type { HullBuilder } from './kit.ts';
import { hatch, jets, pipe, row, steel } from '../parts.ts';
import { FULL_TURN } from '../../../maths/angles.ts';

/** How round the hull is: its height over its width. */
const SQUASH = 0.72;

export const heighliner: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  const sand = new THREE.Color(m.color);
  const H = k.hull(sand.clone().multiplyScalar(1.3), { metalness: 0.4, plating: 'sleek' }),
    dusk = k.hull(sand.clone().multiplyScalar(0.75), { metalness: 0.45 });
  const bronze = k.plain('#a8743a', { metalness: 0.7, roughness: 0.5 }),
    carved = k.organic('filigree', 1.2, { color: '#b5803f', metalness: 0.6, roughness: 0.5 });
  const A = k.plain(m.accent, { roughness: 0.5, metalness: 0.5 });
  const metal = steel(k, '#6b625a'),
    black = k.dark({ color: '#17130f' });
  /** A band round the hull at x: [offset, radius] from tail to nose. */
  const band = (x: number, profile: [number, number][], mat: THREE.Material) => {
    k.mesh(k.lathe(profile, 44), mat, [x, 0, 0], g).scale.z = SQUASH;
  };
  const hoop = (x: number, r: number, w: number, mat: THREE.Material) =>
    band(
      x,
      [
        [-w / 2, r - 0.02],
        [-w * 0.4, r],
        [w * 0.4, r],
        [w / 2, r - 0.02],
      ],
      mat,
    );
  /** A frame on the hull's skin at x, `a` round from the top, whose +Z points out of it. */
  const on = (x: number, a: number, r = 0.25) => {
    const o = new THREE.Group(),
      y = Math.sin(a) * r,
      z = Math.cos(a) * r * SQUASH;
    o.position.set(x, y, z);
    o.rotation.x = -Math.atan2(Math.sin(a), Math.cos(a) / SQUASH);
    g.add(o);
    return o;
  };

  // The cylinder, drawn in at the shoulders.
  band(
    0,
    [
      [-0.92, 0.0],
      [-0.92, 0.17],
      [-0.87, 0.225],
      [-0.82, 0.245],
      [-0.76, 0.25],
      [0.44, 0.25],
      [0.5, 0.243],
      [0.56, 0.215],
      [0.61, 0.17],
      [0.64, 0.13],
      [0.64, 0],
    ],
    H,
  );
  // Belts between the bays: ribs either side of an engraved band edged with blue.
  for (const x of [0.4, 0.0, -0.4, -0.78]) {
    band(
      x,
      [
        [-0.036, 0.24],
        [-0.036, 0.262],
        [0.036, 0.262],
        [0.036, 0.24],
      ],
      carved,
    );
    for (const s of [1, -1]) {
      hoop(x + s * 0.043, 0.268, 0.014, A);
      hoop(x + s * 0.06, 0.273, 0.018, bronze);
      if ((x > 0.3 && s > 0) || (x < -0.7 && s < 0)) continue;
      for (const [d, r] of [
        [0.084, 0.263],
        [0.102, 0.259],
      ])
        hoop(x + s * d, r, 0.01, dusk);
    }
    // Bosses round the engraved band.
    for (let i = 0; i < 16; i++)
      k.mesh(new THREE.SphereGeometry(0.01, 8, 4), bronze, [0, 0, 0], on(x, (i / 16) * FULL_TURN, 0.263));
  }
  hoop(0.52, 0.243, 0.03, bronze);
  hoop(0.585, 0.203, 0.022, A);
  hoop(-0.875, 0.234, 0.026, bronze);

  // Down the back: a processional spine of bronze cartouches with lit lozenges, and a cable each side.
  for (const x0 of [0.2, -0.2, -0.59]) {
    k.mesh(
      k.slab(
        k.outline([
          [0.1, 0],
          [0.07, 0.03],
          [-0.07, 0.03],
          [-0.1, 0],
          [-0.07, -0.03],
          [0.07, -0.03],
        ]),
        0.02,
        0.006,
      ),
      dusk,
      [x0, 0, 0.176],
      g,
    );
    k.mesh(
      k.slab(
        k.outline([
          [0.07, 0],
          [0.05, 0.016],
          [-0.05, 0.016],
          [-0.07, 0],
          [-0.05, -0.016],
          [0.05, -0.016],
        ]),
        0.008,
        0.003,
      ),
      bronze,
      [x0, 0, 0.194],
      g,
    );
    row(
      k,
      g,
      [x0 + 0.04, 0, 0.201],
      [x0 - 0.04, 0, 0.201],
      3,
      [0.012, 0.012, 0.006],
      k.glow('#ffd08a', 1.1, 1),
      PI / 4,
    );
    for (const side of [1, -1]) {
      pipe(
        k,
        g,
        [
          [x0 + 0.13, side * 0.055, 0.176],
          [x0, side * 0.055, 0.178],
          [x0 - 0.13, side * 0.055, 0.176],
        ],
        0.006,
        metal,
      );

      // A docking port on the shoulder: a deep bronze ring, a dark well with a lit sill, clamps round it.
      const port = on(x0, side * 0.95, 0.25);
      k.mesh(
        k.disc(
          [
            [0.074, -0.02],
            [0.074, 0.008],
            [0.068, 0.018],
            [0.056, 0.018],
            [0.052, 0.004],
            [0.052, -0.02],
          ],
          36,
        ),
        bronze,
        [0, 0, 0],
        port,
      );
      k.mesh(new THREE.CircleGeometry(0.056, 32), black, [0, 0, 0.006], port);
      k.mesh(new THREE.RingGeometry(0.04, 0.048, 32), k.glow('#ffb45a', 0.9, 0.8), [0, 0, 0.0085], port);
      row(k, port, [0.025, 0, 0.009], [-0.025, 0, 0.009], 3, [0.008, 0.07, 0.004], metal);
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * FULL_TURN + PI / 8;
        k.mesh(
          new THREE.BoxGeometry(0.024, 0.014, 0.018),
          dusk,
          [Math.cos(a) * 0.073, Math.sin(a) * 0.073, 0.008],
          port,
        ).rotation.z = a;
      }
      // Small hatches and a row of lit decks beside it.
      for (const dx of [0.105, -0.105]) hatch(k, on(x0 + dx, side * 0.72, 0.25), [0, 0, 0], 0.014, H);
      for (let i = 0; i < 9; i++)
        for (const a of [1.32, 1.42])
          if (k.rng() < 0.8)
            k.windows(on(x0 + 0.112 - i * 0.028, side * a, 0.25), [0, 0, 0], [0, 0, 0], 1, 0.01, '#ffd08a');
    }
  }
  for (const side of [1, -1]) {
    // A blue keelson along each flank between bronze rails, breaking the round of the hull.
    for (const x0 of [0.2, -0.2, -0.59]) {
      k.mesh(k.rbox(0.25, 0.03, 0.045, 0.008), A, [x0, side * 0.255, 0], g);
      for (const z of [0.03, -0.03]) k.mesh(k.rbox(0.26, 0.022, 0.012, 0.004), bronze, [x0, side * 0.254, z], g);
      row(k, g, [x0 + 0.1, side * 0.272, 0], [x0 - 0.1, side * 0.272, 0], 6, [0.01, 0.008, 0.05], bronze);
    }
    jets(k, on(0.475, side * 1.1, 0.252), [0, 0, 0.004], 0.03, side);
    k.navLight(g, [-0.83, side * 0.25, 0.05], NAV(side), side > 0 ? 0 : 0.5);
  }

  // Navigator's tank: a sphere of tinted glass on a bronze collar, gripped by claws that meet a ring round it.
  k.mesh(
    k.lathe(
      [
        [0.62, 0.13],
        [0.62, 0.155],
        [0.655, 0.165],
        [0.69, 0.15],
        [0.72, 0.125],
        [0.7, 0.1],
        [0.66, 0.0],
      ],
      40,
    ),
    bronze,
    [0, 0, 0],
    g,
  ).scale.z = 0.8;
  k.mesh(new THREE.TorusGeometry(0.152, 0.009, 8, 40).rotateY(PI / 2), A, [0.672, 0, 0], g).scale.z = 0.82;
  const tank = k.mesh(
    new THREE.SphereGeometry(0.17, 40, 24),
    k.plain('#ffb060', { transparent: true, opacity: 0.3, roughness: 0.5, metalness: 0.2, depthWrite: false }),
    [0.84, 0, 0],
    g,
  );
  tank.scale.set(1, 1, 0.8);
  k.mesh(new THREE.TorusGeometry(0.174, 0.009, 8, 48), bronze, [0.84, 0, 0], g);
  for (let i = 0; i < 6; i++) {
    const a = ((i + 0.5) / 6) * FULL_TURN,
      c = Math.cos(a),
      s = Math.sin(a) * 0.8;
    const claw = [
      [0.67, 0.15],
      [0.74, 0.158],
      [0.84, 0.182],
      [0.93, 0.16],
      [0.985, 0.105],
    ].map(([x, r]) => V3(x, c * r, s * r));
    k.mesh(k.taperTube(claw, 0.016, 0.004, 20, 8), bronze, [0, 0, 0], g);
  }
  // The navigator, a long dark shape adrift in the gas.
  k.mesh(
    new THREE.CapsuleGeometry(0.018, 0.09, 6, 12).rotateZ(PI / 2),
    k.plain('#4a2a18', { roughness: 0.8, metalness: 0 }),
    [0.82, 0.005, 0.01],
    g,
  ).rotation.z = 0.35;
  k.mesh(
    new THREE.SphereGeometry(0.026, 16, 12),
    k.plain('#4a2a18', { roughness: 0.8, metalness: 0 }),
    [0.88, 0.028, 0.015],
    g,
  );
  const gas: THREE.Mesh[] = [];
  for (let i = 0; i < 3; i++)
    gas.push(
      k.moving(
        k.mesh(
          new THREE.SphereGeometry(0.05 + i * 0.018, 20, 14),
          k.glow(i ? '#ffa850' : '#ff7a30', 0.8, 0.45),
          [0.84, 0, 0],
          g,
        ),
      ),
    );

  // The stern: the fold engine's ring, flanged and coiled, round the four thrusters.
  k.mesh(
    k.lathe(
      [
        [-0.95, 0.0],
        [-0.95, 0.19],
        [-0.9, 0.2],
      ],
      48,
    ),
    black,
    [0, 0, 0],
    g,
  ).scale.z = SQUASH + 0.08;
  band(
    -0.94,
    [
      [-0.03, 0.2],
      [-0.035, 0.235],
      [-0.02, 0.25],
      [0.02, 0.25],
      [0.035, 0.235],
      [0.03, 0.2],
    ],
    carved,
  );
  for (let i = 0; i < 16; i++)
    k.mesh(
      new THREE.BoxGeometry(0.085, 0.02, 0.022),
      i % 4 ? dusk : bronze,
      [0, 0, 0],
      on(-0.94, (i / 16) * FULL_TURN, 0.248),
    );
  const engines = [];
  for (const [y, z] of [
    [0.09, 0.05],
    [-0.09, 0.05],
    [0.09, -0.06],
    [-0.09, -0.06],
  ])
    engines.push(k.nozzle(g, -0.95, y, z, 0.06, 0.07));
  return {
    group: g,
    engines,
    update(t) {
      gas.forEach((s, i) =>
        s.position.set(0.84 + 0.06 * Math.cos(t * (1 + i * 0.4) + i * 2), 0.06 * Math.sin(t * (1.3 + i * 0.3) + i), 0),
      );
    },
  };
};
