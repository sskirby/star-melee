// The bow wave that shows a built-in ram (src/sim/ship/gear.ts): a thin glowing edge round the front of the ship, as far as the
// ram covers it, with flames streaming back from it that grow with speed. Not plates or a wall, which would seem to stop shots.

import { times, type Radians } from '../../maths/angles.ts';
import { clamp01 } from '../../maths/curves.ts';
import { plane, type FxMesh } from './shaders.ts';

/** How far out the edge is, and the plane it is drawn on reaches, in the ship's own units (its radius is 1). */
const EDGE = 1.27;
const REACH = 1.5;
/** The flames start to grow above this speed, and are at their longest this much faster. */
const CALM_SPEED = 60;
const GROWS_OVER = 320;

const BOW_WAVE = `
  r *= ${REACH.toFixed(2)};
  float off = abs(a), along = off / uHalf;
  float ahead = r - ${EDGE.toFixed(2)} + 0.03 * min(1.0, along * along) - 0.02 * noise(vec2(a * 6.0, uTime * 5.0));
  float skin = exp(-abs(ahead) * 42.0);
  float behind = ahead < 0.0 ? 1.0 : 0.0;
  float licks = smoothstep(0.25, 0.75, fbm(vec2(off * 5.0 - uTime * 2.0, r * 4.0 + uTime * 5.0)));
  float flame = behind * exp(ahead * mix(13.0, 5.0, uK)) * licks;
  float streak = behind * exp(ahead * 5.0) * pow(noise(vec2(a * 22.0, r * 2.0 + uTime * 7.0)), 3.0);
  vec3 color = mix(vec3(1.0, 0.36, 0.06), vec3(1.2, 0.85, 0.42), skin);
  // It ends where the ram does: what is beside or behind that isn't covered.
  c = vec4(color, (1.0 - smoothstep(0.88, 1.06, along)) * (skin * (0.5 + 0.35 * uK) + (flame + 1.8 * streak) * (0.25 + 0.55 * uK)));`;

export class RamWave {
  mesh: FxMesh;

  /** `arc`: how much of the ship's front the ram covers. */
  constructor(arc: Radians) {
    this.mesh = plane(BOW_WAVE, '#ffffff', { uHalf: { value: times(arc, 0.5) } });
    this.mesh.scale.set(REACH, REACH, 1);
    this.mesh.position.z = 0.35;
  }

  /** `cloaked`: how bright a cloaked ship's is, or null for any other. A cloaked ship's doesn't grow, either. */
  update(time: number, speed: number, cloaked: number | null): void {
    const { uTime, uK, uAlpha } = this.mesh.material.uniforms;
    uTime.value = time;
    uK.value = cloaked === null ? clamp01((speed - CALM_SPEED) / GROWS_OVER) : 0;
    uAlpha.value = cloaked ?? 1;
  }
}
