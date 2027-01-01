// How a gate looks (src/sim/gates/gates.ts): a spinning whirl in its player's colour behind a bright rim. It opens out while
// a wide ring closes in on it, so that everyone looks there; flares up as the ship shoots out; and falls shut.

import { plane, type FxMesh } from './shaders.ts';
import { clamp01, rampUp } from '../../maths/curves.ts';
import { CLOSING_SECONDS } from '../../sim/gates/gates.ts';
import type { Color } from '../../config/types.ts';

/** How far the picture reaches, in gate radii: the ring that closes in starts out here. */
const REACH = 4;

/** `r` runs to 1 at REACH. `uK` is how much of its opening time has gone by, `uOpen` how wide it stands, `uFlare` how bright the ship's coming makes it. */
const BODY = /* glsl */ `
  float d = r * ${REACH.toFixed(1)} / max(uOpen, 0.01); // in radii of the gate as wide as it stands now
  float arms = 0.5 + 0.5 * sin(a * 3.0 + 9.0 * log(d + 0.15) + uTime * 9.0);
  float whirl = (1.0 - smoothstep(0.75, 1.0, d)) * (0.18 + 0.6 * arms * noise(vec2(cos(a), sin(a)) * 2.0 + d * 5.0 - uTime * 3.0));
  float core = exp(-sq(d / 0.35)) * (0.2 + 0.9 * uFlare);
  float rim = exp(-sq((d - 1.0) / 0.07)) * (0.8 + 0.2 * sin(a * 5.0 - uTime * 14.0));
  float halo = exp(-max(d - 1.0, 0.0) * 2.2) * step(1.0, d) * (0.16 + 0.5 * uFlare);
  float ring = uK < 1.0 ? exp(-sq((r - mix(0.95, ${(1 / REACH).toFixed(3)}, uK)) / 0.02)) * (0.25 + 0.75 * uK) : 0.0;
  float edge = 1.0 - smoothstep(0.9, 1.0, r);
  vec3 glow = uColor * (whirl * 2.2 + rim * 1.3 + halo) + vec3(1.0) * (core + rim * 0.15);
  c = vec4((glow * smoothstep(0.0, 0.15, uOpen) + uColor * ring * 1.6) * edge, 1.0);`;

export class GatePortal {
  mesh: FxMesh;
  private readonly openSeconds: number;

  /** `radius`: the gate's, in arena units. `openSeconds`: how long it is open before the ship comes. */
  constructor(color: Color, radius: number, openSeconds: number) {
    this.openSeconds = openSeconds;
    this.mesh = plane(BODY, color, { uOpen: { value: 0 }, uFlare: { value: 0 } });
    this.mesh.scale.setScalar(radius * REACH);
  }

  /** `t`: seconds until the ship comes through, below 0 once it has. */
  update(t: number, time: number): void {
    const { uTime, uK, uOpen, uFlare } = this.mesh.material.uniforms;
    const opened = this.openSeconds > 0 ? clamp01(1 - t / this.openSeconds) : 1,
      closed = t < 0 ? rampUp(-t, CLOSING_SECONDS) : 0;
    uTime.value = time;
    uK.value = opened;
    uOpen.value = (1 - (1 - opened) ** 2) * (1 - closed * closed);
    uFlare.value = t < 0 ? 1 - closed : opened ** 6;
  }

  /** For one that stands open for a while: `open` is how wide, 0 to 1. */
  stand(open: number, time: number): void {
    const { uTime, uK, uOpen, uFlare } = this.mesh.material.uniforms;
    uTime.value = time;
    uK.value = 1;
    uOpen.value = open;
    uFlare.value = 0.15;
    this.mesh.visible = open > 0.01;
  }
}
