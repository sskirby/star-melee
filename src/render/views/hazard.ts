// A star's solar flares and a black hole's ion jets (src/sim/hazards/flare-and-jets.ts),
// drawn so players can see them coming:
//
//  - Flare. While it builds, a glow swells on the star's limb where it will
//    erupt, and a faint wedge with dashed edges marks where it will go. Then a
//    wall of fire rolls out along the wedge, leaving a fading glow behind it.
//  - Jets. Between bursts a faint line shows the axis as it turns. While they
//    build, the line brightens and faint bands with dashed edges mark where
//    they will go; then two beams of flowing plasma shoot out both ways.
//
// Both count down: the marked area fills up from the body outward, and the
// hazard lets go as the fill reaches the far edge. Both also pulse gently while they build, quickening as the moment nears. The pulse
// stays slow (WARNING_BEATS): anything faster is hard to look at.
//
// Each is one flat quad, as wide as the hazard's reach and turned to point
// along it, with a small shader; colours are over-bright so the bloom glows.

import * as THREE from 'three';
import { SQ } from '../fx/glsl.ts';
import { freeTree } from '../dispose.ts';
import { toRadians } from '../../maths/angles.ts';
import { clamp01, quickening } from '../../maths/curves.ts';
import { reachIn } from '../../sim/world/jets.ts';
import type { Hazard, World } from '../../sim/world/world.ts';
import type { EntityView, ViewHost } from './view.ts';

const NOISE = /* glsl */ `
  ${SQ}
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
  }
  float fbm(vec2 p) {
    float v = 0.0, a = 0.5;
    for (int i = 0; i < 4; i++) { v += a * noise(p); p = p * 2.03 + 17.0; a *= 0.5; }
    return v;
  }
`;

const VERTEX = /* glsl */ `
  varying vec2 vP;
  void main() { vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
`;

/** Beats a second of the pulse as a warning starts, and as it ends. */
const WARNING_BEATS = { start: 1, end: 2 } as const;

/**
 * How brightly a warning's marked area is lit `r` of the way out, when the
 * warning is `k` of the way through: a faint tint, brighter where the fill has
 * come from the body, starting at `inner`, with a bright line at its leading edge.
 */
const COUNTDOWN = /* glsl */ `
  float countdown(float r, float k, float inner, float line, float pulse) {
    float ahead = r - mix(inner, 1.0, k);
    float filled = 1.0 - smoothstep(-line, line, ahead);
    float lead = ahead / (line * 1.5);
    return mix(0.05, 0.2, filled) * pulse * (1.0 - 0.4 * r) + exp(-lead * lead) * 0.6;
  }
`;

/** Phases as the shaders number them. */
const PHASE = { calm: 0, warning: 1, firing: 2 } as const;

// Distances in the shaders are shares of the hazard's reach (the quad's half width).
const FLARE = /* glsl */ `
  uniform vec3 color; uniform float time, phase, k, beat, front, thick, halfAngle, inner, line;
  varying vec2 vP;
  ${NOISE}
  ${COUNTDOWN}
  void main() {
    float r = length(vP);
    if (r > 1.0 || phase < 0.5) discard;
    float a = atan(vP.y, vP.x);
    float off = abs(a) - halfAngle;             // radians outside the wedge (negative inside)
    if (off * r > line * 6.0) discard;          // nothing is drawn away from the wedge
    float wedge = 1.0 - smoothstep(0.0, line / max(r, 0.05), off);
    float outside = step(inner, r);
    vec3 c = vec3(0.0);
    if (phase < 1.5) {
      // Building: a faint wedge that fills outward with a bright leading edge, dashed edges
      // flowing outward, the far edge, and a swelling glow on the limb.
      float pulse = 0.85 - 0.15 * cos(beat);
      float fill = wedge * outside * countdown(r, k, inner, line, pulse);
      float edges = exp(-sq(off * r / line)) * outside * step(0.45, fract(r * 18.0 - time * 1.5)) * (0.25 + 0.75 * k) * (1.0 - 0.5 * r);
      float far = exp(-sq((r - 1.0) / line)) * wedge * (0.2 + 0.5 * k);
      vec2 d = vP - vec2(inner, 0.0);
      float swell = exp(-dot(d, d) / (0.0004 + 0.004 * k * k)) * (0.6 + 2.6 * k) * pulse;
      c = color * (fill + edges + far) + mix(color, vec3(1.0), 0.5) * swell;
    } else {
      // Erupting: a band of fire at the front, a fading glow behind it.
      float behind = front - r;
      float band = step(0.0, behind) * (1.0 - smoothstep(0.0, thick, behind));
      float flame = fbm(vec2(a * 14.0, r * 9.0 - time * 5.0));
      float lit = band * (0.15 + 1.2 * smoothstep(0.3, 0.8, flame)) * (0.4 + 0.6 * (1.0 - behind / thick));
      float trail = step(0.0, behind) * outside * 0.18 * (1.0 - k);
      float edgeFade = 1.0 - smoothstep(-0.05, 0.02, off);
      c = color * (lit * 0.9 + trail) * edgeFade * (1.0 - 0.5 * k);
    }
    gl_FragColor = vec4(c, 1.0);
  }
`;

const JETS = /* glsl */ `
  uniform vec3 color; uniform float time, phase, k, beat, halfWidth, inner, line;
  varying vec2 vP;
  ${NOISE}
  ${COUNTDOWN}
  void main() {
    float x = abs(vP.x), y = abs(vP.y);
    // The jets start on the body's round edge, all the way across, and nothing is drawn beside them.
    if (length(vP) < inner || x > 1.0 || y > halfWidth + line * 6.0) discard;
    float taper = 1.0 - x;
    float axis = exp(-sq(y / line));
    vec3 c;
    if (phase < 0.5) {
      // Calm: just a faint line along the axis, so players can watch it turn.
      c = color * axis * 0.12 * taper;
    } else if (phase < 1.5) {
      // Building: faint bands that fill outward with a bright leading edge, dashed edges flowing
      // outward, the far ends, and the axis brightening and pulsing with sparks running along it.
      float pulse = 0.8 - 0.2 * cos(beat);
      float sparks = smoothstep(0.75, 0.95, noise(vec2(x * 40.0 - time * 8.0, 0.0))) * exp(-sq(y / (line * 3.0)));
      float edges = exp(-sq((y - halfWidth) / line)) * step(0.5, fract(x * 22.0 - time * 2.0)) * (0.15 + 0.6 * k);
      float band = 1.0 - smoothstep(0.0, line, y - halfWidth);
      float end = (1.0 - x) / line;
      // The fill starts where the band's edges meet the body (or from its middle, if the band is the wider).
      float base = sqrt(max(0.0, inner * inner - halfWidth * halfWidth));
      float far = exp(-end * end) * (0.2 + 0.5 * k);
      c = color * ((axis * (0.25 + 1.6 * k) * pulse + sparks * 1.5 * k + edges) * taper + band * (countdown(x, k, base, line, pulse) + far));
    } else {
      // Firing: two beams of plasma flowing outward, a white-hot core, fading in and out.
      float body = 1.0 - smoothstep(halfWidth * 0.55, halfWidth, y);
      float flow = fbm(vec2(x * 10.0 - time * 7.0, y / halfWidth * 2.5));
      float core = exp(-sq(y / (halfWidth * 0.18)));
      float fade = smoothstep(0.0, 0.08, k) * (1.0 - smoothstep(0.8, 1.0, k));
      c = (color * body * (0.15 + 0.6 * flow) + vec3(1.0) * core * 0.5) * pow(taper, 0.8) * fade;
    }
    gl_FragColor = vec4(c, 1.0);
  }
`;

/** How far through its phase it is, from 0 to 1. A flare that erupts: how far its front has got from the body, `r` big, to its `reach`. */
const howFar = (e: Hazard, r: number, reach: number): number =>
  e.phase === 'firing' && e.type === 'flare'
    ? clamp01((e.front - r) / (reach - r))
    : clamp01(1 - e.t / Math.max(e.duration, 1e-6));

/** Where a warning's pulse is, as an angle. */
const beat = ({ t, duration }: Hazard): number =>
  quickening(duration - t, Math.max(duration, 1e-6), WARNING_BEATS.start, WARNING_BEATS.end);

export class HazardView implements EntityView<Hazard> {
  obj: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  u: Record<string, THREE.IUniform>;
  reach: number;

  constructor(host: ViewHost, e: Hazard) {
    const body = host.game.centralBody,
      radius = host.theme.centralBody.radius;
    const flare = e.type === 'flare' ? body.solarFlares! : null,
      jets = e.type === 'jets' ? body.ionJets! : null;
    this.reach = reachIn(host.game.arena, flare?.reach ?? jets!.reach);
    this.u = {
      color: { value: new THREE.Color(e.color).multiplyScalar(1.3) },
      time: { value: 0 },
      phase: { value: 0 },
      k: { value: 0 },
      beat: { value: 0 },
      front: { value: 0 },
      thick: { value: (flare?.thickness ?? 0) / this.reach },
      halfAngle: { value: flare ? toRadians(flare.spreadDegrees) / 2 : 0 },
      halfWidth: { value: (jets?.width ?? 0) / 2 / this.reach },
      inner: { value: radius / this.reach },
      // About two units wide, whatever the reach.
      line: { value: 2.5 / this.reach },
    };
    this.obj = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      new THREE.ShaderMaterial({
        uniforms: this.u,
        vertexShader: VERTEX,
        fragmentShader: flare ? FLARE : JETS,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    this.obj.scale.setScalar(this.reach);
    this.obj.renderOrder = 3;
    host.root.add(this.obj);
  }

  update(e: Hazard, world: World): void {
    const u = this.u;
    u.time.value = world.time;
    u.phase.value = PHASE[e.phase];
    u.k.value = howFar(e, world.centralBody.r, this.reach);
    u.beat.value = e.phase === 'warning' ? beat(e) : 0;
    u.front.value = e.front / this.reach;
    // The body's own size comes from the match (the theme the view was built with may be the menu's).
    u.inner.value = world.centralBody.r / this.reach;
    this.obj.rotation.z = e.angle;
  }

  dispose(): void {
    freeTree(this.obj);
  }
}
