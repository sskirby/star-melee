// Strong-interaction droplet: a flawless teardrop of liquid mirror, without a
// seam or a mark. All it shows is what is round it: the sky, bent round its
// curves. Behind its point hangs the faint halo of the field that drives it.

import * as THREE from 'three';
import { V3, PI, makeNoise } from './kit.ts';
import type { HullBuilder } from './kit.ts';
import { clamp01, lerp, wave } from '../../../maths/curves.ts';

const SKY = 256;
let sky: THREE.DataTexture | null = null;

/** The outline: a round nose forward, drawn out to a point aft, [x, radius]. The slope and the bend both run on without a break. */
const outline = (t: number): [number, number] => {
  const a = t * PI; // from the tail (0) round to the nose
  return [-0.04 - 1.06 * Math.cos(a), 0.62 * Math.sin(a) * Math.sin(a / 2) ** 1.7];
};

export const droplet: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  const mirror = new THREE.MeshMatcapMaterial({ color: m.color, matcap: skyInABall() });
  const steps = 128;
  k.mesh(
    k.lathe(
      Array.from({ length: steps + 1 }, (_, i) => outline(i / steps)),
      128,
    ),
    mirror,
    [0, 0, 0],
    g,
  );
  // What is left of it when something does break it: metal within the mirror, never seen until then.
  const core = k.plain(m.color, { roughness: 0.3, metalness: 1 });
  for (let i = 0; i < 6; i++) {
    const part = Array.from({ length: 9 }, (_, j) => {
      const [x, r] = outline(lerp(0.1, 0.95, (i + j / 8) / 6));
      return [x, r * 0.9] as [number, number];
    });
    k.mesh(k.lathe(part, 20), core, [0, 0, 0], g);
  }
  // A glint that slides over the surface, stretched along it.
  const glint = k.moving(
    k.mesh(new THREE.SphereGeometry(1, 20, 12).scale(0.05, 0.016, 0.005), k.glow('#ffffff', 1.5, 0.75), [0, 0, 0], g),
  );

  // The halo: a still ring of light round the point, and ripples that leave it, widening and fading.
  k.mesh(new THREE.TorusGeometry(0.12, 0.005, 10, 96).rotateY(PI / 2), k.glow('#8fc4ff', 1.1, 0.8), [-0.92, 0, 0], g);
  k.mesh(new THREE.TorusGeometry(0.12, 0.014, 10, 96).rotateY(PI / 2), k.glow('#5f9cff', 0.5, 0.35), [-0.92, 0, 0], g);
  const ripples = [0, 1, 2].map((i) => {
    const light = k.live(k.glow('#8fc4ff', 0.9, 0));
    return {
      ring: k.moving(k.mesh(new THREE.TorusGeometry(1, 0.022, 8, 96).rotateY(PI / 2), light, [0, 0, 0], g)),
      light,
      start: i / 3,
    };
  });
  const engines = [[-1.08, 0, 0, 0.05]];
  return {
    group: g,
    engines,
    update(t) {
      slideGlint(glint, t);
      for (const { ring, light, start } of ripples) spreadRipple(ring, light, (t * 0.45 + start) % 1);
    },
  };
};

/**
 * What a polished ball would show of deep space, lit as the arena is: a pale
 * sun, a blue rim light, silver cloud overhead, haze below and a dark band between. The drop
 * looks up its reflection here by which way each spot faces (a "matcap"), so it
 * keeps its darks, as a mirror in space would. Drawn once.
 */
function skyInABall(): THREE.DataTexture {
  if (sky) return sky;
  const px = new Uint8Array(SKY * SKY * 4),
    noise = makeNoise(41),
    d = new THREE.Vector3();
  const sun = V3(-1, 1.2, 2).normalize(),
    rim = V3(1.2, -1, 0.6).normalize();
  for (let i = 0; i < SKY * SKY; i++) {
    let x = (((i % SKY) + 0.5) / SKY) * 2 - 1,
      y = ((Math.floor(i / SKY) + 0.5) / SKY) * 2 - 1;
    const far = Math.hypot(x, y);
    if (far > 0.999) {
      x *= 0.999 / far;
      y *= 0.999 / far;
    }
    const z = Math.sqrt(1 - x * x - y * y);
    d.set(2 * z * x, 2 * z * y, 2 * z * z - 1); // the way the light came from, seen from straight above
    const drift = noise.fbm(d.x * 1.4 + 3, d.y * 1.4, d.z * 1.4, 4);
    // Silver cloud above, a paler haze below, and between them a dark band where there is nothing at all: that line, bent along the drop's sides, is what makes it look like metal.
    const height = d.z + 0.25 + d.x * 0.2 + drift * 0.3,
      dark = 1 - 0.88 * Math.exp(-((height / 0.17) ** 2));
    const cloud = 0.3 + 0.55 * clamp01(0.45 + d.y * 0.45 - d.x * 0.3 + drift * 0.7) ** 1.7,
      haze = lerp(0.28, 0.8, clamp01(-height));
    const silver = (height > 0 ? cloud : haze) * dark;
    const glare = Math.max(0, d.dot(sun)),
      blue = Math.max(0, d.dot(rim));
    const warm = 0.4 * glare ** 12 + 0.9 * clamp01((glare - 0.985) / 0.01),
      cold = 0.45 * blue ** 8;
    px.set(
      [
        silver * 0.93 + warm + cold * 0.35,
        silver * 0.98 + warm * 0.96 + cold * 0.6,
        silver * 1.1 + warm * 0.88 + cold,
      ].map((v) => Math.round(clamp01(v) * 255)),
      i * 4,
    );
    px[i * 4 + 3] = 255;
  }
  sky = new THREE.DataTexture(px, SKY, SKY);
  sky.colorSpace = THREE.SRGBColorSpace;
  sky.magFilter = THREE.LinearFilter;
  sky.minFilter = THREE.LinearMipmapLinearFilter;
  sky.generateMipmaps = true;
  sky.needsUpdate = true;
  return sky;
}

/** The glint wanders to and fro over the drop, and a little way round it, lying flat on the surface. */
function slideGlint(glint: THREE.Object3D, t: number): void {
  const s = wave(t, 0.6),
    [x, r] = outline(0.7 + s * 0.13),
    [x1, r1] = outline(0.71 + s * 0.13);
  const round = 0.25 * wave(t, 0.37);
  glint.position.set(x, Math.sin(round) * r, Math.cos(round) * r);
  glint.rotation.set(-round, -Math.atan2(r1 - r, x1 - x), 0);
}

/** A ripple of the halo at an `age` from 0, as it leaves the point, to 1, when it is gone. */
function spreadRipple(ring: THREE.Object3D, light: THREE.Material, age: number): void {
  ring.position.x = lerp(-0.96, -1.2, age);
  ring.scale.set(0.12, lerp(0.07, 0.2, age), lerp(0.07, 0.2, age));
  light.opacity = 0.6 * Math.sin(PI * age);
}
