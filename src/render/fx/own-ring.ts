// The bright ring round the ship you fly in a fight with so many ships that yours is easily lost, among copies of
// itself most of all (ViewHost.pointedOut): a pale line outside the ship's gauges and a glow round it in the player's
// colour, pulsing gently for as long as the ship flies. The other ships' rings and gauges are dimmed meanwhile (src/render/views/ship.ts).

import * as THREE from 'three';
import { wave } from '../../maths/curves.ts';
import type { Color } from '../../config/types.ts';
import { shapedRing, type RingShape } from './ring-shape.ts';

/** How thick the line is, in arena units. */
const LINE = 3;
/** How thick it all is, from the line's inner edge to the end of the glow. */
export const OWN_RING_WIDTH = 22;
/** How bright the ring is at the middle of a pulse, how much it swings to each side, and how fast (radians a second). */
const BRIGHTNESS = 0.85;
const PULSE = 0.15;
const PULSE_RATE = 5;

const VERTEX = /* glsl */ `
varying vec2 vAt;
void main() {
  vAt = position.xy;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

/** `line` is where the line ends and `outer` where the glow does, in the shape's units. It isn't additive, or it would be lost on a bright sky. */
const FRAGMENT = /* glsl */ `
uniform vec3 color;
uniform float line, outer, diamond, opacity;
varying vec2 vAt;
void main() {
  float r = mix(length(vAt), abs(vAt.x) + abs(vAt.y), diamond);
  bool onLine = r < line;
  float glow = clamp((outer - r) / (outer - line), 0.0, 1.0);
  gl_FragColor = vec4(onLine ? mix(color, vec3(1.0), 0.8) : color, (onLine ? 1.0 : 0.9 * glow) * opacity);
}`;

export class OwnRing {
  mesh: THREE.Mesh<THREE.RingGeometry, THREE.ShaderMaterial>;

  /** `from` is how far out it starts, in arena units, as the shape takes them. */
  constructor(shape: RingShape, from: number, color: Color) {
    this.mesh = new THREE.Mesh(
      shapedRing(shape, from, OWN_RING_WIDTH),
      new THREE.ShaderMaterial({
        uniforms: {
          color: { value: new THREE.Color(color) },
          opacity: { value: BRIGHTNESS },
          diamond: { value: shape.diamond ? 1 : 0 },
          line: { value: shape.out(from + LINE) },
          outer: { value: shape.out(from + OWN_RING_WIDTH) },
        },
        vertexShader: VERTEX,
        fragmentShader: FRAGMENT,
        transparent: true,
        depthWrite: false,
      }),
    );
    this.mesh.position.z = -0.5;
  }

  /** As it is `time` seconds after the ships came up, at this `strength` (0 to 1: less for a cloaked ship). `angle` is the ship's. */
  update(time: number, strength: number, angle: number): void {
    this.mesh.rotation.z = -angle; // undo the ship's turn, so a diamond stands on its corner
    this.mesh.material.uniforms.opacity.value = (BRIGHTNESS + PULSE * wave(time, PULSE_RATE)) * strength;
  }
}
