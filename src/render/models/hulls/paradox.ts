// Time machine: a deep-blue box of moulded panels between corner posts, with
// lit windows, a lantern on top and brass clockwork let into its roof, whose
// hands run backwards. Three graduated time rings turn about it like a gimbal.

import * as THREE from 'three';
import { PI } from './kit.ts';
import type { HullBuilder } from './kit.ts';
import { pipe } from '../parts.ts';
import { wave } from '../../../maths/curves.ts';
import { FULL_TURN } from '../../../maths/angles.ts';

export const paradox: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  const paint = new THREE.Color(m.color).multiplyScalar(1.15);
  const blue = k.hull(paint, { plating: 'sleek', roughness: 0.65, metalness: 0.1, detail: 0.3 });
  const frame = k.plain(paint.clone().multiplyScalar(0.6), { roughness: 0.6, metalness: 0.15 });
  const inset = k.plain(paint.clone().multiplyScalar(0.36), { roughness: 0.7, metalness: 0.1 });
  const brass = k.plain('#b08a4a', { roughness: 0.5, metalness: 0.85 });
  const win = k.glow(m.accent, 0.95, 0.95);
  const box = k.moving(new THREE.Group());
  box.userData.steady = true;
  g.add(box);
  k.mesh(k.rbox(0.6, 0.6, 0.62, 0.015), blue, [0, 0, 0], box);
  // Plinth: two steps, and the machinery under the floor.
  k.mesh(k.rbox(0.72, 0.72, 0.04, 0.012), frame, [0, 0, -0.34], box);
  k.mesh(k.rbox(0.67, 0.67, 0.04, 0.012), blue, [0, 0, -0.305], box);
  k.mesh(
    k.disc(
      [
        [0, -0.44],
        [0.06, -0.44],
        [0.1, -0.41],
        [0.2, -0.4],
        [0.24, -0.35],
        [0.24, -0.34],
      ],
      48,
    ),
    brass,
    [0, 0, 0],
    box,
  );
  k.mesh(new THREE.CircleGeometry(0.055, 32).rotateX(PI), k.glow(m.engine, 1.1), [0, 0, -0.4415], box);

  // Four corner posts, fluted, with a cap and a foot.
  for (const x of [1, -1])
    for (const y of [1, -1]) {
      k.mesh(k.rbox(0.075, 0.075, 0.62, 0.012), blue, [x * 0.3, y * 0.3, 0.01], box);
      for (const d of [-0.017, 0.017]) {
        k.mesh(new THREE.BoxGeometry(0.004, 0.008, 0.5), inset, [x * 0.3375, y * 0.3 + d, 0], box);
        k.mesh(new THREE.BoxGeometry(0.008, 0.004, 0.5), inset, [x * 0.3 + d, y * 0.3375, 0], box);
      }
      k.mesh(k.rbox(0.09, 0.09, 0.03, 0.008), frame, [x * 0.3, y * 0.3, 0.325], box);
      k.mesh(new THREE.SphereGeometry(0.02, 16, 12), brass, [x * 0.3, y * 0.3, 0.355], box);
    }
  // The four walls: each a pair of tall leaves, with moulded panels below and a window of six panes above.
  for (let f = 0; f < 4; f++) {
    const face = new THREE.Group(),
      aft = f === 2;
    face.rotation.z = (f / 4) * FULL_TURN;
    box.add(face);
    k.mesh(k.rbox(0.05, 0.54, 0.06, 0.01), frame, [0.302, 0, 0.29], face); // lintel
    k.mesh(new THREE.BoxGeometry(0.012, 0.46, 0.012), brass, [0.328, 0, 0.27], face);
    k.mesh(k.rbox(0.03, 0.022, 0.52, 0.006), frame, [0.304, 0, 0], face); // the post where the leaves meet
    for (const dy of [-0.128, 0.128]) {
      for (const z of aft ? [-0.2] : [-0.2, -0.045]) {
        k.mesh(new THREE.BoxGeometry(0.01, 0.18, 0.125), inset, [0.298, dy, z], face);
        for (const e of [1, -1]) {
          k.mesh(new THREE.BoxGeometry(0.016, 0.2, 0.01), frame, [0.303, dy, z + e * 0.065], face);
          k.mesh(new THREE.BoxGeometry(0.016, 0.01, 0.13), frame, [0.303, dy + e * 0.095, z], face);
        }
        k.mesh(k.rbox(0.014, 0.12, 0.068, 0.005), blue, [0.302, dy, z], face);
      }
      // The window: glowing panes behind a sill and glazing bars.
      k.mesh(new THREE.BoxGeometry(0.008, 0.18, 0.125), inset, [0.298, dy, 0.145], face);
      for (const y of [-0.057, 0, 0.057])
        for (const z of [0.115, 0.175])
          k.mesh(new THREE.BoxGeometry(0.004, 0.046, 0.048), win, [0.304, dy + y, z], face);
      for (const y of [-0.0285, 0.0285])
        k.mesh(new THREE.BoxGeometry(0.014, 0.006, 0.125), frame, [0.304, dy + y, 0.145], face);
      for (const [z, h] of [
        [0.079, 0.012],
        [0.145, 0.006],
        [0.211, 0.012],
      ])
        k.mesh(new THREE.BoxGeometry(0.016, 0.2, h), frame, [0.304, dy, z], face);
      for (const e of [1, -1])
        k.mesh(new THREE.BoxGeometry(0.016, 0.01, 0.135), frame, [0.303, dy + e * 0.095, 0.145], face);
      for (const z of [-0.2, 0.04, 0.2])
        k.mesh(
          new THREE.CylinderGeometry(0.007, 0.007, 0.04, 10).rotateX(PI / 2),
          brass,
          [0.312, dy + Math.sign(dy) * 0.118, z],
          face,
        );
    }
    if (!aft) {
      pipe(
        k,
        face,
        [
          [0.312, 0.03, -0.0],
          [0.334, 0.03, 0.012],
          [0.334, 0.03, 0.048],
          [0.312, 0.03, 0.06],
        ],
        0.005,
        brass,
      );
      k.mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.012, 16).rotateZ(PI / 2), brass, [0.31, -0.03, 0.03], face);
    }
  }
  // The drive's mouth, in the wall that faces aft: a brass iris round the light.
  k.mesh(
    k.lathe(
      [
        [-0.295, 0.13],
        [-0.335, 0.13],
        [-0.35, 0.115],
        [-0.335, 0.095],
        [-0.31, 0.092],
      ].reverse() as [number, number][],
      48,
    ),
    brass,
    [0, 0, -0.03],
    box,
  );
  k.mesh(new THREE.CircleGeometry(0.094, 40).rotateY(-PI / 2), k.glow(m.engine, 1.1), [-0.315, 0, -0.03], box);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * FULL_TURN;
    k.mesh(
      new THREE.BoxGeometry(0.01, 0.007, 0.06),
      brass,
      [-0.322, Math.sin(a) * 0.066, -0.03 + Math.cos(a) * 0.066],
      box,
    ).rotation.x = -a + 0.5;
    k.mesh(
      new THREE.SphereGeometry(0.008, 10, 8),
      frame,
      [-0.342, Math.sin(a + 0.39) * 0.117, -0.03 + Math.cos(a + 0.39) * 0.117],
      box,
    );
  }

  // The roof: stepped, with ridges out to the corners, and set into it a brass dial.
  k.mesh(k.rbox(0.62, 0.62, 0.05, 0.012), blue, [0, 0, 0.33], box);
  k.mesh(k.rbox(0.54, 0.54, 0.05, 0.014), blue, [0, 0, 0.36], box);
  for (const [w, z] of [
    [0.55, 0.356],
    [0.63, 0.327],
  ])
    k.mesh(k.rbox(w, w, 0.01, 0.004), frame, [0, 0, z], box);
  const top = 0.385;
  k.mesh(
    k.disc(
      [
        [0.235, 0],
        [0.235, 0.012],
        [0.225, 0.018],
        [0.215, 0.012],
        [0.215, 0.004],
        [0, 0.004],
      ],
      80,
    ),
    brass,
    [0, 0, top],
    box,
  );
  k.mesh(new THREE.CircleGeometry(0.214, 80), inset, [0, 0, top + 0.006], box);
  k.mesh(new THREE.TorusGeometry(0.15, 0.0035, 6, 80), brass, [0, 0, top + 0.007], box);
  for (let i = 0; i < 60; i++) {
    const a = (i / 60) * FULL_TURN,
      hour = i % 5 === 0,
      r = hour ? 0.186 : 0.199;
    k.mesh(
      new THREE.BoxGeometry(hour ? 0.044 : 0.018, hour ? 0.011 : 0.004, 0.005),
      brass,
      [Math.cos(a) * r, Math.sin(a) * r, top + 0.008],
      box,
    ).rotation.z = a;
  }
  for (const x of [1, -1])
    for (const y of [1, -1]) {
      k.mesh(new THREE.TorusGeometry(0.026, 0.005, 8, 24), brass, [x * 0.218, y * 0.218, top + 0.001], box);
      k.mesh(new THREE.SphereGeometry(0.014, 14, 8), brass, [x * 0.218, y * 0.218, top], box);
    }
  // Its hands: tapered, with a ring near the point.
  const hands = [
    [0.19, 0.01, 0.014],
    [0.125, 0.014, 0.018],
  ].map(([len, w, z]) => {
    const hand = k.moving(new THREE.Group());
    hand.position.z = top + z;
    box.add(hand);
    k.mesh(
      k.slab(
        k.outline([
          [len, 0],
          [len * 0.8, w * 0.5],
          [0, w],
          [-0.06, w * 0.6],
          [-0.06, -w * 0.6],
          [0, -w],
          [len * 0.8, -w * 0.5],
        ]),
        0.003,
        0,
      ),
      k.plain('#e4dcc6', { roughness: 0.5, metalness: 0.5 }),
      [0, 0, 0],
      hand,
    );
    return hand;
  });
  // The lantern: a drum, glass in a cage of six bars, and a finned cap.
  k.mesh(
    k.disc(
      [
        [0.062, 0],
        [0.062, 0.025],
        [0.05, 0.035],
        [0, 0.035],
      ],
      40,
    ),
    frame,
    [0, 0, top + 0.004],
    box,
  );
  const shine = k.live(k.glow('#ffffff', 1.5));
  k.mesh(new THREE.CapsuleGeometry(0.022, 0.03, 6, 20).rotateX(PI / 2), shine, [0, 0, top + 0.075], box);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * FULL_TURN;
    k.mesh(
      new THREE.CylinderGeometry(0.004, 0.004, 0.08, 8).rotateX(PI / 2),
      brass,
      [Math.cos(a) * 0.038, Math.sin(a) * 0.038, top + 0.075],
      box,
    );
  }
  k.mesh(
    k.disc(
      [
        [0.03, 0],
        [0.047, 0],
        [0.047, 0.006],
        [0.03, 0.012],
        [0.026, 0.008],
      ],
      40,
    ),
    brass,
    [0, 0, top + 0.113],
    box,
  ); // (open in the middle, so the light shows from above)

  // The rings: slim steel hoops with a line of light inside, graduated all round, with a jewel at each sixth.
  const silver = k.plain('#8f9bb0', { roughness: 0.5, metalness: 0.8 });
  const rings = [
    [0.62, 0, 0.9],
    [0.7, 1.1, -1.3],
    [0.78, -0.7, 0.6],
  ].map(([r, tilt, speed], i) => {
    const ring = k.moving(new THREE.Group()),
      wheel = k.moving(new THREE.Group()),
      metal = i ? silver : brass;
    ring.rotation.x = tilt;
    g.add(ring);
    ring.add(wheel);
    k.mesh(
      k.disc(
        [
          [r - 0.012, -0.012],
          [r + 0.012, -0.012],
          [r + 0.012, 0.012],
          [r - 0.012, 0.012],
          [r - 0.012, -0.012],
        ],
        128,
      ),
      metal,
      [0, 0, 0],
      wheel,
    );
    for (const z of [0.013, -0.013])
      k.mesh(new THREE.TorusGeometry(r, 0.0035, 6, 128), k.glow(i ? '#7fd8ff' : '#ffe07a', 1, 0.85), [0, 0, z], wheel);
    for (let j = 0; j < 72; j++) {
      const a = (j / 72) * FULL_TURN,
        long = j % 6 === 0;
      if (j % 12)
        k.mesh(
          new THREE.BoxGeometry(long ? 0.02 : 0.011, 0.005, long ? 0.02 : 0.012),
          metal,
          [Math.cos(a) * (r + 0.016), Math.sin(a) * (r + 0.016), 0],
          wheel,
        ).rotation.z = a;
      else {
        k.mesh(
          new THREE.OctahedronGeometry(0.017, 1),
          k.glow('#ffffff', 1),
          [Math.cos(a) * r, Math.sin(a) * r, 0],
          wheel,
        );
        k.mesh(k.rbox(0.04, 0.034, 0.018, 0.005), metal, [Math.cos(a) * r, Math.sin(a) * r, 0], wheel).rotation.z = a;
      }
    }
    return { ring, wheel, speed };
  });
  const engines = [[-0.35, 0, -0.03, 0.1]];
  return {
    group: g,
    engines,
    update(t) {
      for (const r of rings) {
        r.wheel.rotation.z = t * r.speed;
        r.ring.rotation.y = 0.3 * wave(t, 0.5, r.speed);
      }
      shine.opacity = 0.5 + 0.5 * Math.max(0, wave(t, 3));
      box.rotation.z = 0.04 * wave(t, 0.8);
      hands[0].rotation.z = t * 0.9; // (anticlockwise, seen from above)
      hands[1].rotation.z = 2 + t * 0.075;
    },
  };
};
