// The player-colour ring at the start of a duel: it starts out wide around the
// ship and shrinks onto it, trailing fading copies of itself, so each player can
// find their own ship among the stars before the fighting starts. The orange team's is a diamond (src/render/fx/ring-shape.ts).

import { plane, type FxMesh } from './shaders.ts';
import { clamp01, rampDown } from '../../maths/curves.ts';
import type { Color } from '../../config/types.ts';

/** How wide the ring starts, in world units (the closest the camera comes shows about 700 units top to bottom, so it starts a little under halfway to the edge). */
export const START_RADIUS = 300;
/** How many fading copies follow the ring in. */
const ECHOES = 6;
/** How far behind each copy runs, as a share of the time the ring takes to close. */
const ECHO_LAG = 0.05;
/** The share of the effect's time the ring takes to close; the rest is the copies catching up and everything fading. */
const CLOSING = 0.65;
/** The share of the effect's time spent fading away at the end, into the plain ring. */
const FADE = 0.25;
/** How thick the ring is next to how wide it is, while it is large (it ends as thin as the plain ring). */
const THICKNESS = 0.015;

/**
 * In quad units (-1..1 = START_RADIUS): `uK` is how far through the effect it
 * is, `uEnd` the plain ring's radius and `uW` its half-thickness (a diamond's at its corners, if `uDiamond` is 1). The ring and
 * each copy close along the same curve, fast at first and settling gently,
 * each a little later and fainter than the one before.
 */
const BODY = /* glsl */ `
  r = mix(r, abs(p.x) + abs(p.y), uDiamond);
  if (r > 1.0) discard; // the quad's corners, past the widest ring
  float glow = 0.0;
  for (int i = 0; i <= ${ECHOES}; i++) {
    float fi = float(i);
    float since = uK - fi * ${ECHO_LAG.toFixed(3)};
    if (since < 0.0) break;
    float k = clamp(since / ${CLOSING.toFixed(3)}, 0.0, 1.0);
    float eased = 1.0 - pow(1.0 - k, 3.0);
    float rad = mix(0.96, uEnd, eased);
    float w = max(uW, rad * ${THICKNESS.toFixed(3)});
    float strength = i == 0 ? 1.0 : 0.55 * (1.0 - fi / ${(ECHOES + 1).toFixed(1)});
    glow += strength * (1.0 - smoothstep(0.0, w, abs(r - rad)));
  }
  c = vec4(uColor * 2.2, min(glow, 1.5));`;

/** A ship's start-of-duel ring: a quad over the ship, START_RADIUS wide, that `update` plays and then hides. */
export class StartHighlight {
  mesh: FxMesh;
  seconds: number;

  /**
   * `ringRadius` and `ringWidth` are the plain player ring's middle radius and
   * thickness in world units, where this one ends; `scale` is how many world
   * units one unit of the mesh's parent is. A `diamond`'s are measured to its corners.
   */
  constructor(color: Color, seconds: number, ringRadius: number, ringWidth: number, scale: number, diamond: boolean) {
    this.seconds = seconds;
    this.mesh = plane(BODY, color, {
      uEnd: { value: ringRadius / START_RADIUS },
      uW: { value: ringWidth / 2 / START_RADIUS },
      uDiamond: { value: diamond ? 1 : 0 },
    });
    this.mesh.scale.setScalar(START_RADIUS / scale);
    this.mesh.position.z = -0.4;
  }

  /** Pose it for `time` seconds after the ships came up; it is hidden once it is over, and while `shown` is false (a cloaked ship). `angle` is the ship's. */
  update(time: number, shown: boolean, angle: number): void {
    const k = time / this.seconds;
    this.mesh.visible = shown && k < 1;
    if (!this.mesh.visible) return;
    this.mesh.rotation.z = -angle;
    this.mesh.material.uniforms.uK.value = k;
    this.mesh.material.uniforms.uAlpha.value = clamp01(rampDown(k - (1 - FADE), FADE));
  }
}
