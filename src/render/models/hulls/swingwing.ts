// Transforming fighter: a slim white jet with a dark radome, a framed canopy
// and swing wings, two boxy engine legs slung either side of a backpack of
// thrusters, and leaning tail fins. In guardian mode (ship.mode 1) the wings
// swing out wide, the jointed legs drop under the tail and the gunpod arm
// swings out to the side.

import * as THREE from 'three';
import { PI, NAV } from './kit.ts';
import { approach } from '../../../maths/curves.ts';

import type { HullBuilder } from './kit.ts';
import { canopy as framed, collar, hatch, pipe, plate, row, steel, vent, ring } from '../parts.ts';
import { wrap } from '../shapes.ts';

/** How quickly it changes shape: after 1 / this many seconds, about two thirds of the way there. (12% of the way each 60th of a second.) */
const TRANSFORM_RATE = 7.67;
/** More seconds than this between two frames are no frame. */
const LONGEST_FRAME = 0.3;

export const swingwing: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  const paint = new THREE.Color(m.color);
  // White paint is kept matt and a little grey, or the wings flash as it banks.
  const H = k.hull(paint.clone().multiplyScalar(0.8), { roughness: 0.65, metalness: 0.25, plating: 'sleek' });
  const grey = k.hull(paint.clone().multiplyScalar(0.32), { roughness: 0.65, plating: 'sleek' });
  const A = k.hull(m.accent, { roughness: 0.6, metalness: 0.25, plating: 'sleek' });
  const metal = steel(k),
    black = k.dark({ color: '#14171b' });

  // Fuselage: a long nose, a dark radome with a probe, anti-glare panel and blue cheek flashes.
  const body: [number, number][] = [
    [-0.62, 0],
    [-0.62, 0.09],
    [-0.45, 0.13],
    [-0.2, 0.15],
    [0.15, 0.148],
    [0.4, 0.128],
    [0.65, 0.092],
    [0.88, 0.052],
  ];
  const flat: [number, number] = [0.01, 0.78];
  k.mesh(k.lathe(body, 32), H, [0, 0, flat[0]], g).scale.z = flat[1];
  k.mesh(
    k.lathe(
      [
        [0.88, 0.052],
        [0.98, 0.035],
        [1.08, 0.013],
        [1.1, 0],
      ],
      24,
    ),
    grey,
    [0, 0, flat[0]],
    g,
  ).scale.z = flat[1];
  k.mesh(new THREE.CylinderGeometry(0.003, 0.005, 0.08, 6).rotateZ(PI / 2), metal, [1.12, 0, flat[0]], g);
  collar(k, g, [0.88, 0, flat[0]], 0.053, 0.018, A, flat[1]);
  wrap(k, g, body, flat, [0.6, 0.86], 0, 0.8, grey, 0.004);
  wrap(k, g, body, flat, [0.5, 0.84], 1.2, 0.45, A, 0.005);
  wrap(k, g, body, flat, [0.12, 0.32], 1.25, 0.5, H, 0.009);
  const glass = k.live(k.glass());
  glass.emissive.set('#16345c');
  framed(k, g, [0.4, 0, 0.09], [0.2, 0.085, 0.08], grey, 3, glass);
  for (const side of [1, -1])
    k.mesh(new THREE.ConeGeometry(0.008, 0.06, 6).rotateZ(-PI / 2), metal, [0.72, side * 0.09, 0], g);

  // Spine: a fairing behind the canopy, a hatch, then the backpack of thrusters between the fins.
  wrap(k, g, body, flat, [-0.16, 0.2], 0, 0.62, A, 0.012);
  wrap(k, g, body, flat, [-0.12, 0.16], 0, 0.3, H, 0.022);
  hatch(k, g, [0.08, 0, 0.145], 0.024, H);
  k.mesh(k.rbox(0.38, 0.17, 0.08, 0.025), H, [-0.42, 0, 0.1], g);
  k.mesh(k.rbox(0.2, 0.09, 0.02, 0.006), grey, [-0.32, 0, 0.142], g);
  row(k, g, [-0.25, 0, 0.154], [-0.39, 0, 0.154], 6, [0.01, 0.07, 0.008], metal);
  vent(k, g, [-0.52, 0, 0.142], 0.12, 0.12, 6);
  for (const side of [1, -1]) {
    const jet = new THREE.Group();
    jet.position.set(-0.6, side * 0.045, 0.1);
    g.add(jet);
    k.mesh(
      k.lathe(
        [
          [-0.07, 0.034],
          [-0.05, 0.034],
          [0.02, 0.024],
          [0.02, 0],
        ],
        18,
      ),
      metal,
      [0, 0, 0],
      jet,
    );
    k.mesh(new THREE.CircleGeometry(0.03, 18).rotateY(-PI / 2), black, [-0.071, 0, 0], jet);
  }

  // The glove: a flat centre section the wings fold into, with their hinge covers.
  k.mesh(
    k.slab(
      k.mirrored([
        [0.42, 0.1],
        [0.12, 0.215],
        [-0.06, 0.27],
        [-0.4, 0.27],
        [-0.5, 0.2],
        [-0.5, 0],
      ]),
      0.034,
      0.012,
    ),
    H,
    [0, 0, -0.01],
    g,
  );

  const engines = [];
  for (const side of [1, -1]) {
    // Everything on a side is laid out to port and mirrored to starboard.
    const half = new THREE.Group();
    half.scale.y = side;
    g.add(half);
    // Engine leg: a boxy intake trunk with a ramp and a dark mouth, a blue knee band, panels, and the nozzle.
    k.mesh(k.rbox(0.58, 0.13, 0.13, 0.025), H, [-0.33, 0.175, 0.0], half);
    k.mesh(k.rbox(0.05, 0.145, 0.145, 0.02), grey, [-0.05, 0.175, 0.0], half);
    k.mesh(new THREE.BoxGeometry(0.02, 0.105, 0.105), black, [-0.031, 0.175, 0.0], half);
    row(k, half, [-0.018, 0.145, 0], [-0.018, 0.205, 0], 3, [0.01, 0.008, 0.1], metal);
    plate(
      k,
      half,
      [
        [-0.1, 0.13],
        [-0.1, 0.22],
        [-0.2, 0.22],
        [-0.24, 0.13],
      ],
      0.066,
      0.012,
      A,
      { mirror: false },
    );
    vent(k, half, [-0.33, 0.175, 0.066], 0.11, 0.07, 6);
    k.mesh(k.rbox(0.05, 0.142, 0.142, 0.015), grey, [-0.45, 0.175, 0.0], half);
    k.mesh(k.rbox(0.05, 0.08, 0.016, 0.005), A, [-0.53, 0.175, 0.066], half);
    engines.push(k.nozzle(half, -0.61, 0.175, 0.0, 0.07, 0.12));
    // Hinge cover and a pipe into the glove's leading edge.
    k.mesh(
      k.disc(
        [
          [0.05, 0],
          [0.047, 0.016],
          [0.03, 0.022],
          [0, 0.022],
        ],
        28,
      ),
      grey,
      [-0.05, 0.262, 0.01],
      half,
    );
    pipe(
      k,
      half,
      [
        [0.3, 0.13, 0.03],
        [0.16, 0.175, 0.026],
        [0.05, 0.215, 0.022],
      ],
      0.007,
      metal,
    );
    // Tail fin, leaning outward: blue, with a white band, a rudder line and a fairing at its foot.
    const fin = new THREE.Group();
    fin.position.set(-0.42, 0.115, 0.06);
    fin.rotation.x = PI / 2 - 0.45;
    half.add(fin);
    k.mesh(
      k.slab(
        k.outline([
          [0.04, 0],
          [-0.25, 0],
          [-0.38, 0.3],
          [-0.24, 0.3],
        ]),
        0.018,
        0.005,
      ),
      A,
      [0, 0, 0],
      fin,
    );
    k.mesh(
      k.slab(
        k.outline([
          [-0.142, 0.18],
          [-0.32, 0.18],
          [-0.338, 0.22],
          [-0.18, 0.22],
        ]),
        0.022,
        0.006,
      ),
      H,
      [0, 0, 0],
      fin,
    );
    k.mesh(k.rbox(0.18, 0.02, 0.03, 0.008), grey, [-0.31, 0.306, 0], fin);
    k.mesh(k.rbox(0.3, 0.045, 0.05, 0.015), H, [-0.11, 0.01, 0], fin);
    // Small tailplane beside the nozzle.
    k.mesh(
      k.slab(
        k.outline([
          [-0.46, 0.22],
          [-0.6, 0.37],
          [-0.7, 0.37],
          [-0.65, 0.22],
        ]),
        0.018,
        0.006,
      ),
      H,
      [0, 0, -0.015],
      half,
    );
    k.mesh(
      k.slab(
        k.outline([
          [-0.585, 0.33],
          [-0.61, 0.355],
          [-0.69, 0.355],
          [-0.683, 0.33],
        ]),
        0.024,
        0.006,
      ),
      A,
      [0, 0, -0.015],
      half,
    );
  }

  // Swing wings on pivots by the intakes.
  const wings = [1, -1].map((side) => {
    const w = k.moving(new THREE.Group());
    w.position.set(-0.05, side * 0.25, -0.008);
    g.add(w);
    const wing = new THREE.Group();
    wing.scale.y = side;
    w.add(wing);
    k.mesh(
      k.slab(
        k.outline([
          [0.1, -0.02],
          [0.05, 0.1],
          [-0.2, 0.68],
          [-0.34, 0.68],
          [-0.24, 0.0],
        ]),
        0.02,
        0.007,
      ),
      H,
      [0, 0, 0],
      wing,
    );
    // Leading-edge slat, flap and aileron, a blue chevron, wing root walkway, and a hardpoint pylon's bolts.
    plate(
      k,
      wing,
      [
        [0.02, 0.15],
        [-0.19, 0.64],
        [-0.215, 0.64],
        [-0.015, 0.15],
      ],
      0.017,
      0.01,
      grey,
      { mirror: false },
    );
    plate(
      k,
      wing,
      [
        [-0.205, 0.12],
        [-0.23, 0.36],
        [-0.285, 0.36],
        [-0.255, 0.12],
      ],
      0.017,
      0.01,
      grey,
      { mirror: false },
    );
    plate(
      k,
      wing,
      [
        [-0.245, 0.39],
        [-0.275, 0.62],
        [-0.32, 0.62],
        [-0.29, 0.39],
      ],
      0.017,
      0.01,
      H,
      { mirror: false },
    );
    plate(
      k,
      wing,
      [
        [-0.085, 0.43],
        [-0.13, 0.53],
        [-0.255, 0.53],
        [-0.237, 0.43],
      ],
      0.018,
      0.01,
      A,
      { mirror: false },
    );
    plate(
      k,
      wing,
      [
        [-0.02, 0.16],
        [-0.055, 0.25],
        [-0.17, 0.25],
        [-0.17, 0.16],
      ],
      0.017,
      0.009,
      H,
      { mirror: false },
    );
    // Wingtip rail.
    k.mesh(
      k.lathe(
        [
          [-0.4, 0],
          [-0.36, 0.018],
          [-0.2, 0.02],
          [-0.13, 0],
        ],
        14,
      ),
      A,
      [0, 0.69, 0],
      wing,
    );
    k.navLight(wing, [-0.38, 0.7, 0.012], NAV(side), side > 0 ? 0 : 0.5);
    return { w, side };
  });

  // Legs (tucked up small in fighter mode): thigh, knee, a shin with its vent, and a foot of two toes round the exhaust.
  const legs = [1, -1].map((side) => {
    const leg = k.moving(new THREE.Group());
    leg.position.set(-0.5, side * 0.17, -0.08);
    g.add(leg);
    k.mesh(k.rbox(0.14, 0.08, 0.08, 0.02), grey, [-0.05, 0, 0], leg);
    k.mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.12, 20), grey, [-0.12, 0, 0], leg);
    k.mesh(k.rbox(0.24, 0.115, 0.115, 0.025), H, [-0.23, 0, 0], leg);
    k.mesh(k.rbox(0.1, 0.07, 0.02, 0.006), A, [-0.2, 0, 0.058], leg);
    row(k, leg, [-0.27, 0, 0.058], [-0.33, 0, 0.058], 4, [0.008, 0.08, 0.012], black);
    k.mesh(k.rbox(0.03, 0.1, 0.1, 0.01), grey, [-0.355, 0, 0], leg);
    for (const z of [0.045, -0.045]) k.mesh(k.rbox(0.12, 0.13, 0.04, 0.012), A, [-0.41, 0, z], leg);
    return leg;
  });
  // The gunpod arm, slung along the lower right flank in fighter mode; moves
  // out to the side, still pointing forward, in guardian mode: a fist and
  // forearm round a long three-barrelled cannon with a drum magazine.
  const arm = k.moving(new THREE.Group());
  arm.position.set(0.05, -0.16, -0.07);
  g.add(arm);
  k.mesh(k.rbox(0.18, 0.07, 0.07, 0.02), H, [0.02, 0, 0], arm);
  k.mesh(k.rbox(0.05, 0.076, 0.076, 0.015), A, [0.07, 0, 0], arm);
  k.mesh(k.rbox(0.2, 0.055, 0.06, 0.015), grey, [0.2, 0, 0], arm);
  k.mesh(new THREE.CylinderGeometry(0.036, 0.036, 0.05, 20).rotateX(PI / 2), grey, [0.18, 0, -0.035], arm);
  ring(3, 0.013, (up, across) => {
    k.mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.24, 8).rotateZ(PI / 2), grey, [0.41, across, up], arm);
  });
  for (const x of [0.32, 0.42, 0.52]) collar(k, arm, [x, 0, 0], 0.025, 0.02, grey);
  k.navLight(g, [1.14, 0, flat[0]], '#ffffff', 0.3);
  // How far it is into guardian shape: 0 fighter, 1 guardian.
  let f = 0;
  let lastTime: number | undefined;
  /** Takes the shape on towards `shape`, by the time that has passed, not by the frame, so it looks the same on any display. */
  const transform = (shape: number, t: number) => {
    const passed = lastTime === undefined ? Infinity : t - lastTime;
    lastTime = t;
    // First seen, or a replay went to another moment: it has long had its shape.
    // (A frame is drawn up to a step behind the last of a jump's run-in.)
    if (Math.abs(passed) > LONGEST_FRAME) f = shape;
    else f = approach(f, shape, TRANSFORM_RATE, Math.max(0, passed));
  };
  /** Sets the wings, legs and gun arm as far into guardian shape as it is. */
  const pose = () => {
    // Swept back in fighter mode, out wide and a little forward in guardian.
    for (const { w, side } of wings) w.rotation.z = side * (0.4 - f * 0.65);
    for (const leg of legs) {
      leg.rotation.y = f * -1.2;
      leg.scale.setScalar(0.4 + f * 0.6);
    }
    arm.position.set(0.05, -0.16 - f * 0.14, -0.07 + f * 0.01);
    glass.emissiveIntensity = f;
  };
  return {
    group: g,
    engines: engines.map(([x, y, z, r], i) => [x, i ? -y : y, z, r]),
    update(t, ship) {
      transform(ship?.mode ? 1 : 0, t);
      pose();
    },
  };
};
