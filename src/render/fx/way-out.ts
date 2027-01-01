// The arrow by a ship stuck in the central body's well: chevrons running from the ship the way it
// should burn to get out (src/render/way-out.ts). They turn from pale to green once it points that way.

import * as THREE from 'three';
import { approach } from '../../maths/curves.ts';
import { radians, type Radians } from '../../maths/angles.ts';

/** How far the chevrons run, and how far they reach to each side, in arena units. */
const LENGTH = 150;
const HALF_WIDTH = 26;
/** Clear space between the ship's gauges and the first chevron. */
const GAP = 12;
/** How quickly the arrow comes and goes. */
const FADE_RATE = 6;
const TURN_THIS_WAY = '#b9c8dc';
const BURN_NOW = '#4dff88';

const VERTEX = /* glsl */ `
uniform vec2 uSize;
varying vec2 vAt; // along the arrow and to its side, in arena units
void main() {
  vAt = vec2(uv.x * uSize.x, position.y * uSize.y);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

/** Each chevron has a dark edge, so it shows against a sun as well as against the sky. */
const FRAGMENT = /* glsl */ `
uniform vec3 uColor;
uniform vec2 uSize;
uniform float uTime, uAlpha;
varying vec2 vAt;
const float SPACING = 42.0;
void main() {
  float at = mod(vAt.x + abs(vAt.y) * 0.8 - uTime * 70.0, SPACING) - SPACING * 0.5;
  float side = abs(vAt.y);
  float edge = (1.0 - smoothstep(9.0, 11.0, abs(at))) * (1.0 - smoothstep(uSize.y - 2.0, uSize.y, side));
  float fill = (1.0 - smoothstep(5.5, 7.0, abs(at))) * (1.0 - smoothstep(uSize.y - 6.0, uSize.y - 4.0, side));
  float ends = smoothstep(0.0, 20.0, vAt.x) * (1.0 - smoothstep(uSize.x - 45.0, uSize.x, vAt.x));
  gl_FragColor = vec4(mix(vec3(0.02, 0.03, 0.08), uColor, fill), max(edge * 0.75, fill) * ends * uAlpha);
}`;

export class WayOutArrow {
  mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  heading = radians(0);

  /** `reach` is how far out the ship's gauges go, in arena units; `scale` is how many of those one unit of the mesh's parent is. */
  constructor(reach: number, scale: number) {
    const geometry = new THREE.PlaneGeometry(LENGTH / scale, 2).translate((reach + GAP + LENGTH / 2) / scale, 0, 0);
    this.mesh = new THREE.Mesh(
      geometry,
      new THREE.ShaderMaterial({
        uniforms: {
          uColor: { value: new THREE.Color(TURN_THIS_WAY) },
          uSize: { value: new THREE.Vector2(LENGTH, HALF_WIDTH) },
          uTime: { value: 0 },
          uAlpha: { value: 0 },
        },
        vertexShader: VERTEX,
        fragmentShader: FRAGMENT,
        transparent: true,
        depthWrite: false,
        depthTest: false,
      }),
    );
    this.mesh.scale.y = HALF_WIDTH / scale;
    this.mesh.renderOrder = 10;
    this.mesh.visible = false;
  }

  /** Gone at once, without fading. */
  hide(): void {
    this.mesh.material.uniforms.uAlpha.value = 0;
    this.mesh.visible = false;
  }

  /** Point along `heading` (null: fade out where it points) on a ship turned `angle`. `burn`: the ship points that way already. */
  update(heading: Radians | null, burn: boolean, angle: Radians, time: number, dt: number): void {
    const u = this.mesh.material.uniforms;
    if (heading !== null) this.heading = heading;
    u.uAlpha.value = approach(u.uAlpha.value, heading === null ? 0 : 1, FADE_RATE, dt);
    this.mesh.visible = u.uAlpha.value > 0.02;
    this.mesh.rotation.z = this.heading - angle; // undo the ship's turn
    u.uTime.value = time;
    if (heading !== null) u.uColor.value.set(burn ? BURN_NOW : TURN_THIS_WAY); // (it fades out in the colour it had)
  }
}
