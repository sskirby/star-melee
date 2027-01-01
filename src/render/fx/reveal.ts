// Lets one thing turn into another in place: a ragged, glowing line sweeps across both, and shows the one behind it and the
// other ahead of it. Used where a central body changes (src/render/views/central-body.ts). It adds to a shader what it takes to be
// cut off along that line, so every material of the thing has to be a ShaderMaterial, whose own code stays as it is.

import * as THREE from 'three';

/** Where the line is, for all the materials of one thing. */
export interface Reveal {
  /** The middle of the thing, in the world. */
  middle: { value: THREE.Vector2 };
  /** How far the line has come, in the world: from the middle, along its way. */
  line: { value: number };
  /** Which side of the line is shown: 1 ahead of it, -1 behind it, and 0 both, as if there were none. */
  side: { value: number };
  /** How far the line strays from straight, and how wide it glows. */
  ragged: { value: number };
}

export const newReveal = (x: number, y: number): Reveal => ({
  middle: { value: new THREE.Vector2(x, y) },
  line: { value: 0 },
  side: { value: 0 },
  ragged: { value: 1 },
});

/** The way the line goes: down and to the right, as the light falls on everything. */
const WAY = 'vec2(0.8, -0.6)';

const VERTEX = /* glsl */ `
  varying vec2 vRevealAt;
  void main() { shaped(); vRevealAt = (modelMatrix * vec4(position, 1.0)).xy; }
`;

const FRAGMENT = /* glsl */ `
  uniform vec2 revealMiddle; uniform float revealLine, revealSide, revealRagged;
  varying vec2 vRevealAt;
  float revealHash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453); }
  float revealNoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(revealHash(i), revealHash(i + vec2(1, 0)), u.x), mix(revealHash(i + vec2(0, 1)), revealHash(i + vec2(1, 1)), u.x), u.y);
  }
  void main() {
    if (revealSide == 0.0) { shaded(); return; }
    vec2 at = (vRevealAt - revealMiddle) / revealRagged;
    float stray = revealNoise(at * 1.1) * 0.65 + revealNoise(at * 3.3) * 0.35 - 0.5;
    float ahead = (dot(at, ${WAY}) + stray * 2.0) * revealRagged - revealLine;
    shaded();
    KEPT
  }
`;

/** What is solid is cut off, and glows along the cut. */
const SOLID = /* glsl */ `
    if (ahead * revealSide < 0.0) discard;
    float edge = abs(ahead) / revealRagged;
    gl_FragColor.rgb += vec3(1.0, 0.9, 0.7) * exp(-edge * 16.0) + vec3(0.45, 0.6, 0.9) * exp(-edge * 5.0) * 0.3;
`;
/** What is see-through (air, a corona, a disc of gas) fades out softly, as a cut would show in the empty space round the body. */
const SOFT = /* glsl */ `
    gl_FragColor *= smoothstep(-0.9, 0.9, ahead * revealSide / revealRagged);
`;

/** Have this material shown only on one side of the line. */
export function revealed(material: THREE.ShaderMaterial, reveal: Reveal): void {
  Object.assign(material.uniforms, {
    revealMiddle: reveal.middle,
    revealLine: reveal.line,
    revealSide: reveal.side,
    revealRagged: reveal.ragged,
  });
  material.vertexShader = material.vertexShader.replace('void main()', 'void shaped()') + VERTEX;
  material.fragmentShader =
    material.fragmentShader.replace('void main()', 'void shaded()') +
    FRAGMENT.replace('KEPT', material.transparent ? SOFT : SOLID);
}
