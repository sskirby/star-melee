// Space battleship: a sea warship's hull, sheer rising to a flared bow with
// the wave cannon's huge muzzle in it, over a red keel. Inside the bulwarks
// a planked deck carries triple-gun turrets fore and aft, a tall pagoda
// bridge bristling with flak, a raked funnel and an aft mast; a great main
// engine and swept fins at the stern.

import * as THREE from 'three';
import { PI, NAV } from './kit.ts';
import type { HullBuilder } from './kit.ts';
import { dish, hatch, mast, pipe, row, steel, vent } from '../parts.ts';
import { loft } from '../shapes.ts';
import { lerp, wave } from '../../../maths/curves.ts';
import { FULL_TURN } from '../../../maths/angles.ts';

/** The hull's lines, stern to bow: [x, half width, deck height, keel depth]. */
const LINES = [
  [-0.97, 0.146, 0.085, -0.07],
  [-0.88, 0.19, 0.082, -0.1],
  [-0.7, 0.235, 0.08, -0.13],
  [-0.4, 0.274, 0.08, -0.15],
  [0, 0.286, 0.08, -0.155],
  [0.35, 0.263, 0.083, -0.15],
  [0.6, 0.207, 0.092, -0.135],
  [0.8, 0.14, 0.105, -0.11],
  [0.95, 0.085, 0.118, -0.095],
  [1.03, 0.078, 0.125, -0.09],
] as const;
/** The half width and deck height at x. */
function deckAt(x: number): [number, number] {
  const i = Math.max(
      1,
      LINES.findIndex(([at]) => at >= x),
    ),
    a = LINES[i - 1],
    b = LINES[i],
    t = (x - a[0]) / (b[0] - a[0]);
  return [lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
}

export const battleship: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  const shade = (f: number) => k.hull(new THREE.Color(m.color).multiplyScalar(f));
  const H = k.hull(m.color),
    pale = shade(1.15),
    worn = shade(0.66);
  const red = k.hull(m.accent, { roughness: 0.6, metalness: 0.3 });
  const metal = steel(k),
    black = k.dark({ color: '#15181c' }),
    plank = k.plain('#5b5348', { roughness: 0.85, metalness: 0.1 });
  const lamps = '#ffe6b0';

  // Hull: grey sides with a bulwark round the deck, a red keel below the waterline.
  k.mesh(
    loft(
      LINES.map(([x, w, d]) => [
        x,
        [
          [0, -0.03],
          [w * 0.93, -0.03],
          [w, d * 0.5],
          [w * 1.02, d],
          [w * 1.02 - 0.004, d + 0.02],
          [w - 0.014, d + 0.02],
          [w - 0.018, d],
          [0, d],
        ],
      ]),
    ),
    H,
    [0, 0, 0],
    g,
  );
  k.mesh(
    loft(
      LINES.map(([x, w, , b]) => [
        x * 0.994,
        [
          [0, b],
          [w * 0.3, b],
          [w * 0.7, b * 0.72],
          [w * 0.96, -0.035],
          [0, -0.025],
        ],
      ]),
    ),
    red,
    [0, 0, 0],
    g,
  );
  k.mesh(
    loft(
      LINES.slice(1, -1).map(([x, w, d]) => [
        x,
        [
          [0, d - 0.01],
          [w - 0.03, d - 0.01],
          [w - 0.03, d + 0.004],
          [0, d + 0.004],
        ],
      ]),
    ),
    plank,
    [0, 0, 0],
    g,
  );
  // Deck seams across the planks, closer toward the bow, and a breakwater.
  for (let i = 0; i < 30; i++) {
    const x = -0.84 + i * 0.06,
      [w, d] = deckAt(x);
    k.mesh(new THREE.BoxGeometry(0.004, w * 2 - 0.06, 0.003), black, [x, 0, d + 0.0045], g);
  }

  // Wave cannon: a flared muzzle in the bow, banded, with rifling round the bore and the capacitor's hood behind it.
  k.mesh(
    k.lathe(
      [
        [0.9, 0.08],
        [0.98, 0.098],
        [1.06, 0.106],
        [1.075, 0.1],
        [1.07, 0.082],
        [1.0, 0.07],
        [0.98, 0],
      ],
      36,
    ),
    pale,
    [0, 0, 0.01],
    g,
  );
  k.mesh(new THREE.TorusGeometry(0.103, 0.008, 8, 36).rotateY(PI / 2), red, [1.03, 0, 0.01], g);
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * FULL_TURN;
    k.mesh(
      new THREE.BoxGeometry(0.07, 0.008, 0.012),
      metal,
      [1.035, Math.sin(a) * 0.076, 0.01 + Math.cos(a) * 0.076],
      g,
    ).rotation.x = -a;
  }
  const muzzle = k.mesh(
    new THREE.RingGeometry(0.045, 0.07, 32).rotateY(PI / 2),
    k.live(k.glow('#7fe0ff', 1.4, 0.8)),
    [1.012, 0, 0.01],
    g,
  );
  k.mesh(new THREE.CircleGeometry(0.048, 24).rotateY(PI / 2), k.dark({ color: '#05070a' }), [1.008, 0, 0.01], g);
  k.mesh(
    k.slab(
      k.mirrored([
        [0.98, 0],
        [0.97, 0.04],
        [0.91, 0.055],
        [0.89, 0.03],
        [0.89, 0],
      ]),
      0.02,
      0.01,
    ),
    H,
    [0, 0, 0.115],
    g,
  );
  row(k, g, [0.965, 0, 0.138], [0.905, 0, 0.138], 4, [0.01, 0.07, 0.01], metal);

  /** A triple-gun turret: a sloped house on a barbette, a rangefinder across its back, and three sleeved barrels. */
  const triple = (x: number, angle: number, z: number, s: number, high = 0.02) => {
    k.mesh(new THREE.CylinderGeometry(s * 0.78, s * 0.84, high, 28).rotateX(PI / 2), worn, [x, 0, z + high / 2], g);
    const t = new THREE.Group();
    t.position.set(x, 0, z + high);
    t.rotation.z = angle;
    g.add(t);
    k.mesh(
      k.slab(
        k.mirrored([
          [s * 0.95, 0],
          [s * 0.95, s * 0.45],
          [s * 0.55, s * 0.78],
          [-s * 0.75, s * 0.78],
          [-s * 1.05, s * 0.5],
          [-s * 1.05, 0],
        ]),
        s * 0.34,
        s * 0.06,
        1,
      ),
      H,
      [0, 0, s * 0.26],
      t,
    );
    k.mesh(
      k.slab(
        k.mirrored([
          [s * 0.5, 0],
          [s * 0.48, s * 0.4],
          [s * 0.3, s * 0.6],
          [-s * 0.7, s * 0.6],
          [-s * 0.8, s * 0.4],
          [-s * 0.8, 0],
        ]),
        s * 0.08,
        s * 0.04,
        1,
      ),
      H,
      [0, 0, s * 0.54],
      t,
    );
    k.mesh(new THREE.BoxGeometry(s * 0.2, s * 1.95, s * 0.2), metal, [-s * 0.62, 0, s * 0.42], t);
    k.mesh(new THREE.BoxGeometry(s * 0.3, s * 0.3, s * 0.12), metal, [-s * 0.15, 0, s * 0.66], t);
    for (const y of [-0.42, 0, 0.42]) {
      k.mesh(k.rbox(s * 0.5, s * 0.3, s * 0.34, s * 0.06), black, [s * 0.95, y * s, s * 0.32], t);
      k.mesh(
        new THREE.CylinderGeometry(s * 0.075, s * 0.1, s * 1.9, 12).rotateZ(-PI / 2),
        metal,
        [s * 2.0, y * s, s * 0.34],
        t,
      );
      k.mesh(
        new THREE.CylinderGeometry(s * 0.125, s * 0.135, s * 0.7, 12).rotateZ(-PI / 2),
        H,
        [s * 1.4, y * s, s * 0.34],
        t,
      );
      k.mesh(
        new THREE.CylinderGeometry(s * 0.11, s * 0.09, s * 0.16, 12).rotateZ(-PI / 2),
        black,
        [s * 2.95, y * s, s * 0.34],
        t,
      );
    }
    return t;
  };
  // The second forward turret superfires: raised on a barbette so its guns clear the first turret's roof.
  const turrets = [
    k.moving(triple(0.57, 0, 0.09, 0.108)),
    k.moving(triple(0.315, 0, 0.083, 0.108, 0.1)),
    triple(-0.6, PI, 0.08, 0.108),
  ];
  triple(-0.42, PI, 0.08, 0.066, 0.1);

  // The citadel: two decks of armoured house, then the pagoda, stepping up and in, with a lit bridge.
  k.mesh(
    k.slab(
      k.mirrored([
        [0.2, 0],
        [0.18, 0.1],
        [0.12, 0.155],
        [-0.3, 0.155],
        [-0.34, 0.09],
        [-0.34, 0],
      ]),
      0.03,
      0.01,
    ),
    worn,
    [0, 0, 0.1],
    g,
  );
  k.mesh(
    k.slab(
      k.mirrored([
        [0.16, 0],
        [0.145, 0.07],
        [0.09, 0.115],
        [-0.26, 0.115],
        [-0.32, 0.06],
        [-0.32, 0],
      ]),
      0.035,
      0.01,
    ),
    H,
    [0, 0, 0.14],
    g,
  );
  [
    [0.1, 0.075, 0.07, 0.19],
    [0.085, 0.06, 0.055, 0.235],
    [0.095, 0.075, 0.016, 0.265],
    [0.07, 0.05, 0.06, 0.29],
    [0.085, 0.066, 0.016, 0.325],
    [0.055, 0.04, 0.04, 0.345],
  ].forEach(([l, w, h, z], i) => {
    k.mesh(
      k.slab(
        k.mirrored([
          [l * 0.8, 0],
          [l * 0.7, w * 0.6],
          [l * 0.3, w],
          [-l * 0.75, w],
          [-l * 0.85, 0],
        ]),
        h,
        0.005,
        1,
      ),
      i === 2 || i === 4 ? pale : H,
      [0.065, 0, z],
      g,
    );
  });
  k.windows(g, [0.137, -0.03, 0.24], [0.137, 0.03, 0.24], 6, 0.01, lamps);
  k.windows(g, [0.126, -0.026, 0.297], [0.126, 0.026, 0.297], 6, 0.01, lamps);
  k.windows(g, [0.112, -0.018, 0.348], [0.112, 0.018, 0.348], 4, 0.009, lamps);
  k.mesh(new THREE.BoxGeometry(0.028, 0.2, 0.022), metal, [0.05, 0, 0.375], g); // main rangefinder
  for (const side of [1, -1]) k.mesh(new THREE.SphereGeometry(0.019, 12, 8), metal, [0.05, side * 0.1, 0.375], g);
  mast(k, g, [0.03, 0, 0.375], 0.1, 3);

  // Funnel: raked aft, banded red, open at the top with a grating, trunked into the deckhouse.
  const stack = new THREE.Group();
  stack.position.set(-0.17, 0, 0.17);
  stack.rotation.y = -PI / 2 + 0.3;
  stack.scale.y = 0.8;
  g.add(stack);
  k.mesh(
    k.lathe(
      [
        [-0.03, 0.09],
        [0.02, 0.078],
        [0.13, 0.07],
        [0.14, 0.076],
        [0.155, 0.076],
        [0.155, 0.058],
        [0.11, 0.056],
        [0.11, 0],
      ],
      28,
    ),
    H,
    [0, 0, 0],
    stack,
  );
  k.mesh(
    k.lathe(
      [
        [0.085, 0.07],
        [0.085, 0.077],
        [0.12, 0.076],
        [0.12, 0.068],
      ],
      28,
    ),
    red,
    [0, 0, 0],
    stack,
  );
  k.mesh(new THREE.CircleGeometry(0.057, 24).rotateY(PI / 2), black, [0.112, 0, 0], stack);
  for (const y of [-0.03, 0, 0.03]) k.mesh(new THREE.BoxGeometry(0.006, 0.006, 0.105), metal, [0.148, y, 0], stack);
  // Aft mast and its fire director.
  k.mesh(k.rbox(0.07, 0.09, 0.07, 0.012), H, [-0.3, 0, 0.18], g);
  mast(k, g, [-0.3, 0, 0.21], 0.13, 4);

  for (const side of [1, -1]) {
    // Portholes in two lines along the side.
    for (let i = 0; i < 26; i++) {
      const x = 0.72 - i * 0.059,
        [w] = deckAt(x);
      k.windows(g, [x, side * w * 1.005, 0.055], [x, side * w * 1.005, 0.055], 1, 0.009, lamps);
      if (i % 2) k.windows(g, [x, side * w * 0.975, 0.02], [x, side * w * 0.975, 0.02], 1, 0.008, lamps);
    }
    k.windows(g, [0.1, side * 0.127, 0.145], [-0.24, side * 0.127, 0.145], 10, 0.008, lamps);
    // Flak: tiers of small mounts round the citadel, heavier ones on sponsons over the side.
    for (const [x, y, z, s] of [
      [0.14, 0.12, 0.125, 0.018],
      [0.03, 0.135, 0.125, 0.018],
      [-0.08, 0.135, 0.125, 0.018],
      [-0.19, 0.135, 0.125, 0.018],
      [-0.28, 0.115, 0.125, 0.018],
      [0.0, 0.092, 0.168, 0.016],
      [-0.24, 0.085, 0.168, 0.016],
    ])
      k.turret(g, [x, side * y, z], s, side * (1.1 - x));
    for (const x of [0.2, -0.13, -0.4]) {
      const [w] = deckAt(x);
      k.mesh(
        new THREE.CylinderGeometry(0.044, 0.03, 0.045, 20).rotateX(PI / 2),
        worn,
        [x, side * (w - 0.012), 0.082],
        g,
      );
      k.turret(g, [x, side * (w - 0.012), 0.103], 0.028, side * 0.3);
    }
    pipe(
      k,
      g,
      [
        [-0.09, side * 0.05, 0.165],
        [-0.13, side * 0.085, 0.185],
        [-0.2, side * 0.085, 0.185],
        [-0.27, side * 0.05, 0.165],
      ],
      0.008,
    );
    dish(k, g, [-0.3, side * 0.055, 0.17], 0.024, side * 1.2);
    // Anchor chains and hawse holes at the bow, bollards, boats, and launching rails at the stern.
    pipe(
      k,
      g,
      [
        [0.86, side * 0.03, 0.115],
        [0.8, side * 0.07, 0.113],
        [0.74, side * 0.1, 0.106],
      ],
      0.005,
      black,
    );
    hatch(k, g, [0.75, side * 0.05, 0.103], 0.017);
    row(k, g, [0.48, side * 0.17, 0.095], [0.26, side * 0.2, 0.09], 5, [0.02, 0.012, 0.014], metal);
    k.mesh(new THREE.CapsuleGeometry(0.014, 0.07, 4, 10).rotateZ(PI / 2), pale, [-0.33, side * 0.19, 0.1], g);
    k.mesh(new THREE.BoxGeometry(0.22, 0.02, 0.014), metal, [-0.79, side * 0.115, 0.098], g).rotation.z = side * 0.12;
    row(k, g, [-0.7, side * 0.126, 0.107], [-0.88, side * 0.104, 0.107], 9, [0.006, 0.03, 0.006], black);
    vent(k, g, [-0.79, side * 0.05, 0.09], 0.08, 0.045, 5);
    // Swept fins aft, ribbed, with red tips.
    const fin = new THREE.Group();
    fin.position.set(-0.68, side * 0.215, -0.02);
    fin.scale.y = side;
    g.add(fin);
    k.mesh(
      k.slab(
        k.outline([
          [0.04, 0],
          [-0.24, 0],
          [-0.31, 0.15],
          [-0.17, 0.15],
        ]),
        0.018,
        0.006,
      ),
      H,
      [0, 0, 0],
      fin,
    );
    k.mesh(
      k.slab(
        k.outline([
          [-0.14, 0.12],
          [-0.29, 0.12],
          [-0.315, 0.165],
          [-0.18, 0.165],
        ]),
        0.022,
        0.006,
      ),
      red,
      [0, 0, 0],
      fin,
    );
    for (const x of [-0.04, -0.12, -0.2])
      k.mesh(new THREE.BoxGeometry(0.01, 0.1, 0.006), metal, [x - 0.03, 0.06, 0.016], fin).rotation.z = 0.7;
    // A long red bilge keel.
    k.mesh(
      k.slab(
        k.outline([
          [0.45, 0],
          [-0.4, 0],
          [-0.46, 0.03],
          [0.35, 0.03],
        ]),
        0.008,
        0.003,
        1,
      ),
      red,
      [0, side * 0.2, -0.09],
      g,
    ).scale.y = side;
    k.navLight(g, [-0.86, side * 0.17, 0.1], NAV(side), side > 0 ? 0 : 0.5);
  }
  // Main engine: a banded housing round the great bell, two auxiliaries beside it.
  k.mesh(
    k.lathe(
      [
        [-1.0, 0.115],
        [-1.0, 0.13],
        [-0.97, 0.14],
        [-0.86, 0.14],
        [-0.8, 0.1],
      ],
      32,
    ),
    worn,
    [0, 0, 0],
    g,
  );
  k.mesh(
    k.lathe(
      [
        [-0.965, 0.13],
        [-0.965, 0.148],
        [-0.94, 0.148],
        [-0.94, 0.13],
      ],
      32,
    ),
    red,
    [0, 0, 0],
    g,
  );
  const engines = [
    k.nozzle(g, -0.97, 0, 0, 0.12, 0.14),
    k.nozzle(g, -0.93, 0.15, -0.045, 0.045, 0.06),
    k.nozzle(g, -0.93, -0.15, -0.045, 0.045, 0.06),
  ];
  return {
    group: g,
    engines,
    update(t) {
      muzzle.material.opacity = 0.5 + 0.3 * wave(t, 2.5);
      turrets[0].rotation.z = 0.15 * wave(t, 0.7);
      turrets[1].rotation.z = -0.15 * wave(t, 0.6);
    },
  };
};
