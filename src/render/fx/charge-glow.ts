// The glow round the nose of a ship charging a beam that destroys the shots and drones it touches (glowRadius,
// src/sim/beam/beam.ts): a crackling bubble whose edge is where they die, round the small hot ball every charge has.

import type { Color } from '../../config/types.ts';
import { plane, type FxMesh } from './shaders.ts';

/** The bubble's edge is this far out on the plane it is drawn on, which leaves room for it to fade. */
const EDGE = 0.86;

const BUBBLE = `
  float off = r - ${EDGE.toFixed(2)} + 0.05 * (noise(vec2(cos(a), sin(a)) * 4.0 + uTime * 5.0) - 0.5);
  float rim = exp(-abs(off) * 24.0);
  float inside = 1.0 - smoothstep(-0.03, 0.03, off);
  float arcs = pow(noise(vec2(cos(a), sin(a)) * 7.0 + vec2(r * 5.0 - uTime * 9.0, uTime * 4.0)), 4.0);
  c = vec4(mix(uColor, vec3(1.2), rim * 0.35), rim * (0.55 + 0.45 * uK) + inside * (0.12 + 0.1 * uK + 1.1 * arcs * r));`;

export class ChargeGlow {
  mesh: FxMesh;

  constructor(color: Color) {
    this.mesh = plane(BUBBLE, color);
    this.mesh.position.z = 0.35;
    this.mesh.visible = false;
  }

  /** `reach`: how far from its middle, `ahead` of the ship's, it destroys things, both in the ship's own units (0 = no glow). `charged` goes from 0 to 1. */
  update(time: number, reach: number, ahead: number, charged: number): void {
    this.mesh.visible = reach > 0;
    this.mesh.position.x = ahead;
    this.mesh.scale.setScalar(Math.max(reach / EDGE, 1e-3)); // (nothing can be drawn at no size)
    this.mesh.material.uniforms.uTime.value = time;
    this.mesh.material.uniforms.uK.value = charged;
  }
}
