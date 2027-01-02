// Ability looks that sit on or around a ship: buff auras (ramming prow,
// afterburner, holo-field, gravitic halt), teleport spool-ups, the shield bubble,
// the cloak shimmer, status effects (a ghost rolling over, a torn picture, icicles, a dark hull with arcs),
// and the one-off moments of blinks, rewinds, flips,
// transformations and improbability. The renderer calls handleEvents() with the
// frame's sim events, ship() for each ship each frame and update() once a frame.
//
// Which look an ability gets comes from what it does, so modded abilities pick
// one up too: a buff with ramDamage gets the prow, one with evadeChance the
// holo-field, zeroVelocity the halt bubble, any other speed buff the afterburner.

import * as THREE from 'three';
import { freeMaterial } from '../dispose.ts';
import {
  plane,
  coverHull,
  hullMaterial,
  markUncopied,
  shieldMaterial,
  hot,
  type FxMaterial,
  type FxMesh,
  type HullLook,
} from './shaders.ts';
import type { ShipModel } from '../models/models.ts';
import type { World, SimEvent, Ship } from '../../sim/world/world.ts';
import type { BuffAbility, Color, StatusKind, TeleportAbility } from '../../config/types.ts';
import type { Arena } from '../../sim/space/arena.ts';
import { abilityOfType } from '../../config/abilities/index.ts';
import { angleOf, degrees, FULL_TURN, toRadians, type Radians } from '../../maths/angles.ts';
import { clamp01, rampUp, wave, approach, drain } from '../../maths/curves.ts';
import { speedOf, type Point } from '../../sim/space/motion.ts';
import type { SpawnParticles } from '../particle-pool.ts';
import { Emission } from '../emission.ts';
import { STATUS_COLORS } from '../views/view.ts';

/** What the looks around a ship go by as they are drawn: the time, how long since they last were, and whether the ship is cloaked and not to be given away. */
interface Showing {
  t: number;
  dt: number;
  hidden: boolean;
}
type EventOf<T extends SimEvent['type']> = Extract<SimEvent, { type: T }>;
type TeleportEvent = EventOf<'teleport'>;

/** A ship model as the renderer keeps it: the halo ring is the fallback look. */
export type AuraModel = ShipModel & { halo: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial> };

export type BuffLook = 'ram' | 'burn' | 'holo' | 'halt';
export function buffLook(ab: BuffAbility): BuffLook | null {
  if (ab.ramDamage) return 'ram';
  if (ab.evadeChance) return 'holo';
  if (ab.zeroVelocity) return 'halt';
  return (ab.thrustMultiplier ?? 1) > 1 || (ab.maxSpeedMultiplier ?? 1) > 1 ? 'burn' : null;
}
export const spoolLook = (ab: TeleportAbility): 'spiral' | 'streaks' =>
  ab.destination === 'behindEnemy' ? 'spiral' : 'streaks';

/** How far out a shield on one side of a hull is, where the ship's radius is 1. */
const SIDE_SHIELD_OUT = 1.35;
/** How strong a shield's bubble is round a cloaked ship, next to an uncloaked one. */
const CLOAKED_SHIELD = 0.15;
/** How strongly the bubble round the flagship flares when it is hit, next to another ship's: it is so big, and hit so often, that it would be a white disc. */
const HUGE_SHIELD_FLARE = 0.2;

// ---------------------------------------------------------------- shaders

const RAM = `
  // A bow shock wrapped round the nose: a hot parabolic front, streaks pouring back off it.
  float front = 0.45 - 1.1 * p.y * p.y;
  float d = p.x - front;
  float edge = exp(-abs(d) * 14.0) * smoothstep(0.95, 0.55, abs(p.y));
  float streak = pow(noise(vec2(p.y * 16.0, p.x * 2.5 + uTime * 14.0)), 3.0);
  float trail = (d < 0.0 ? exp(d * 2.2) : 0.0) * smoothstep(0.9, 0.3, abs(p.y)) * (0.25 + 1.4 * streak) * smoothstep(-1.0, -0.6, p.x);
  float flick = 0.85 + 0.15 * sin(uTime * 37.0);
  c = vec4(mix(uColor, vec3(1.3), edge * 0.35), (edge * 1.0 + trail * 0.55) * flick);`;

const DIAMONDS = `
  // Mach diamonds in an afterburner plume: p.x = 1 at the nozzle, -1 at the tail.
  float t = (1.0 - p.x) * 0.5;
  float w = mix(0.55, 0.12, t);
  float core = exp(-sq(p.y / w) * 2.5);
  float dia = pow(0.5 + 0.5 * cos(t * 30.0 - uTime * 4.0), 5.0) * (1.0 - t);
  float flick = 0.8 + 0.2 * noise(vec2(uTime * 50.0, t * 6.0));
  c = vec4(mix(uColor * 1.3, vec3(2.2, 2.0, 1.8), dia), core * (0.5 + 1.8 * dia) * (1.0 - t * 0.8) * flick);`;

const ICICLES = `
  // Frozen: spikes of ice bristling out all round, long and short, each lit down one side.
  float n = 13.0;
  float turn = (a + 3.14159) / 6.28318 * n;
  float cell = floor(turn), f = fract(turn) - 0.5;
  float tip = mix(0.34, 0.5 + 0.45 * hash(vec2(cell, 3.0)), max(0.0, 1.0 - abs(f) * 2.6));
  float body = smoothstep(tip, tip - 0.02, r) * smoothstep(0.25, 0.36, r);
  float edge = exp(-sq((r - tip) * 40.0));
  float facet = step(0.0, f);
  float glint = pow(noise(p * 30.0 + floor(uTime * 5.0) * 3.0), 10.0) * 3.0;
  c = vec4(mix(uColor * 0.75, vec3(1.3), facet * 0.35 + glint), body * (0.45 + 0.25 * facet + glint) + edge * 0.5);`;

const ARCS = `
  // Shorted out: a few jagged arcs that jump to new places twelve times a second, and now and then all go out.
  float tot = 0.0;
  float fr = floor(uTime * 12.0);
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    if (hash(vec2(fi, fr)) < 0.3) continue;
    float ang = hash(vec2(fr, fi * 7.0)) * 6.28318;
    vec2 d = vec2(cos(ang), sin(ang)), n = vec2(-d.y, d.x);
    float x = dot(p, d), y = dot(p, n);
    float w = (noise(vec2(x * 6.0 + fi * 9.0, fr)) - 0.5) * 0.55 + (noise(vec2(x * 18.0, fr + 5.0)) - 0.5) * 0.2;
    tot += exp(-abs(y - w) * 38.0) * smoothstep(0.95, 0.5, abs(x));
  }
  c = vec4(uColor, min(0.6, tot * 0.6));`;

const HALT = `
  // A gravity bubble: a crisp rim with clamps, ripples falling inward.
  float rim = exp(-sq((r - 0.86) * 26.0)) * 0.8;
  float ripple = pow(0.5 + 0.5 * sin(r * 24.0 + uTime * 9.0), 8.0) * smoothstep(0.86, 0.25, r) * 0.45;
  float clamps = pow(abs(cos((a + uTime * 0.4) * 3.0)), 30.0) * smoothstep(0.74, 0.86, r) * smoothstep(0.98, 0.88, r);
  c = vec4(mix(uColor, vec3(1.3), clamps * 0.5), rim + ripple * 0.8 + clamps * 0.35);`;

const STREAKS = `
  // FTL spool: light streaks drawn in, a ring closing, a hot core building.
  float s = pow(noise(vec2(a * 14.0, r * 3.0 + uTime * 7.0)), 4.0);
  float streak = s * smoothstep(1.0, 0.35, r) * smoothstep(0.05, 0.25, r) * (0.4 + uK) * 2.5;
  float ringR = mix(0.95, 0.3, uK);
  float ring = exp(-sq((r - ringR) * 22.0)) * (0.4 + uK);
  float core = exp(-r * r * 50.0) * uK * uK * 3.0;
  c = vec4(mix(uColor, vec3(1.8), core * 0.5 + ring * 0.3), streak + ring + core);`;

const SPIRAL = `
  // Spiral arms winding tighter (uK), fading at the edge.
  float tw = 5.0 + uK * 10.0;
  float arms = pow(0.5 + 0.5 * cos(3.0 * a + log(r + 0.02) * tw - uTime * (5.0 + 8.0 * uK)), 6.0);
  float haze = fbmRound(a, 2.0, vec2(0.0, r * 4.0 - uTime));
  float mask = smoothstep(1.0, 0.25, r) * smoothstep(0.0, 0.08, r);
  float core = exp(-r * r * 40.0) * (0.3 + uK);
  c = vec4(mix(uColor, vec3(1.4, 1.6, 2.0), core), (arms * (0.6 + 0.8 * haze) * mask + core) * (0.5 + uK));`;

const BURST = `
  // A teleport bubble: uDir 1 bursts open (arrival), -1 collapses to a point (departure).
  float k = uDir > 0.0 ? uK : 1.0 - uK;
  float ring = exp(-sq((r - k * 0.9) * 18.0));
  float rays = pow(noise(vec2(a * 18.0, 0.0)), 6.0) * exp(-abs(r - k * 0.9) * 5.0) * smoothstep(1.0, 0.1, r);
  float core = exp(-r * r * 30.0) * (uDir > 0.0 ? 1.0 - uK : uK) * 1.2;
  float fade = uDir > 0.0 ? 1.0 - uK : 1.0 - pow(uK, 4.0);
  c = vec4(mix(uColor, vec3(1.4), core * 0.4), (ring * 1.1 + rays * 1.2 + core) * fade);`;

const RIFT = `
  // A tear in space, long across the ship's heading: opens, then closes.
  float o = sin(uK * 3.14159);
  float e = length(vec2(p.x * 3.5, p.y));
  float b = o * (0.85 + 0.35 * (fbm(vec2(p.y * 5.0, uTime * 4.0)) - 0.5));
  float rim = exp(-sq((e - b) * 9.0)) * o;
  float inside = smoothstep(b, b - 0.2, e);
  float swirl = fbmRound(a, 3.0, vec2(uTime * 2.0, r * 6.0 - uTime * 3.0));
  c = vec4(mix(uColor * 0.5, uColor * 1.6, rim), rim * 1.6 + inside * swirl * 0.45);`;

const STREAK = `
  // The path of a strong-interaction dive: a white-hot core thinning out, brightest at the end.
  float along = (p.x + 1.0) * 0.5;
  float core = exp(-p.y * p.y * 120.0 / max(0.1, 1.0 - uK)) * (1.0 - uK);
  float glow = exp(-p.y * p.y * 14.0) * sq(1.0 - uK) * 0.15;
  float ends = smoothstep(0.0, 0.05, along) * smoothstep(1.0, 0.97, along);
  float ripple = 0.75 + 0.25 * sin(along * 60.0 - uTime * 50.0);
  c = vec4(uColor, (core * ripple + glow) * (0.4 + 0.6 * along) * ends);`;

const DIAL = `
  // A clock face winding backwards.
  float ring = exp(-sq((r - 0.85) * 24.0));
  float ticks = step(0.92, abs(cos(a * 6.0))) * smoothstep(0.62, 0.7, r) * smoothstep(0.84, 0.78, r);
  float hand = -uTime * 14.0;
  float hd = abs(sin(a - hand));
  float handA = exp(-hd * 60.0) * step(0.0, cos(a - hand)) * smoothstep(0.75, 0.6, r);
  float hand2 = exp(-abs(sin(a - hand / 12.0)) * 50.0) * step(0.0, cos(a - hand / 12.0)) * smoothstep(0.5, 0.4, r);
  float fade = 1.0 - uK;
  float face = exp(-sq((r - 0.75) * 5.0)) * 0.08;
  c = vec4(uColor, (ring * 0.9 + ticks * 0.8 + handA * 1.2 + hand2 * 1.0 + face + exp(-r * r * 60.0) * 0.6) * fade);`;

const SWOOSH = `
  // The arc swept by a fast flip: from the old nose (uK=0) round to the new one.
  float u = mod(a + uTurn, 6.28318) / max(0.01, abs(uTurn));
  if (uTurn < 0.0) u = mod(-a - uTurn, 6.28318) / abs(uTurn);
  float band = exp(-sq((r - 0.82) * 9.0));
  float inArc = step(u, 1.0);
  c = vec4(mix(uColor, vec3(1.8), u * u), band * inArc * u * u * 1.6 * (1.0 - uK));`;

const BRAKE = `
  // A course reversal: a shock front thrown off ahead on the old course (+x), spreading as it fades.
  float front = exp(-sq((r - 0.5 - uK * 0.45) * 12.0)) * smoothstep(0.0, 0.8, cos(a));
  c = vec4(mix(uColor, vec3(1.8), 0.4), front * (1.0 - uK) * 1.5);`;

const BRACKETS = `
  // Targeting brackets snapping onto the ship as it changes mode.
  float s = mix(1.0, 0.62, smoothstep(0.0, 0.5, uK));
  vec2 q = abs(p);
  float frame = max(q.x, q.y);
  float line = exp(-sq((frame - s) * 30.0));
  float corner = step(s * 0.62, min(q.x, q.y));
  c = vec4(uColor * 1.6, line * corner * (1.0 - pow(uK, 3.0)) * 1.6);`;

const KALEIDO = `
  // The Infinite Improbability: a rainbow kaleidoscope blooming and twisting.
  float k = uK;
  float edge = 0.2 + k * 0.8;
  float petals = pow(0.5 + 0.5 * cos(6.0 * a + r * 10.0 - uTime * 8.0), 3.0);
  float swirl = pow(0.5 + 0.5 * cos(-4.0 * a + r * 16.0 + uTime * 6.0), 4.0);
  float body = (petals * 0.8 + swirl * 0.5) * smoothstep(edge, edge - 0.35, r);
  float ring = exp(-sq((r - edge) * 20.0));
  vec3 col = hue(fract(a / 6.28318 * 2.0 + r * 1.5 - uTime * 0.8)) * 1.6;
  c = vec4(col, (body + ring * 1.5) * (1.0 - k * k));`;

// ---------------------------------------------------------------- per-ship state

/** How many specks an aura gives off per second: sparks off a ramming prow, ice dust off a frozen hull, light drawn in by a teleport spool-up. */
const RAM_RATE = 36;
const FROST_RATE = 15;
const SPOOL_RATE = 60;
/** The share of SPOOL_RATE a spool-up starts at. */
const SPOOL_START = 0.4;

/** One piece of a ship's aura that fades in and out. */
interface Layer {
  obj: THREE.Object3D;
  mats: FxMaterial[];
  level: number;
}

/** Where a ship was, and which way it pointed, at a moment of the fight. */
interface Been {
  t: number;
  x: number;
  y: number;
  a: number;
}

interface Aura {
  model: AuraModel;
  seen: number;
  layers: Map<string, Layer>;
  /** Glowing copies of the hull, one child per hull mesh, so they follow its animation. */
  shell?: { meshes: THREE.Mesh[]; mat: FxMaterial; look: HullLook; t: number; dur: number };
  /** Where the ship has been, for drawing a rewind. */
  history: Been[];
  lastTime: number;
  /** Which jump of a scramble's glitch is shown. */
  glitch: number;
  /** The dark paint over a shut-down hull. */
  blackout?: THREE.Mesh[];
  specks: Record<'ram' | 'frost' | 'spool', Emission>;
}

/** A one-off effect: removed when t reaches dur. */
interface Transient {
  obj: THREE.Object3D;
  parent: THREE.Object3D;
  mats: FxMaterial[];
  t: number;
  dur: number;
  tick: (k: number, dt: number) => void;
}

/** How fast a reversed ship's ghost rolls over, in radians a second, and how much bigger than the hull it is. */
const FLIP_RATE = 4.5;
const FLIP_SIZE = 1.25;
/** How much brighter than a plain shell that ghost glows. */
const GHOST_GLOW = 2;
/** Draws what belongs on top of a shut-down hull after its dark paint. */
const OVER_PAINT = 10;
/** How often a scrambled ship's torn copies jump, times a second, and how far, where the ship's radius is 1. */
const GLITCH_RATE = 11;
const GLITCH_REACH = 0.75;
/** The two copies a scrambled ship is torn into. */
const GLITCH_COLORS: Color[] = ['#ff3040', '#30ffe0'];
/** Where each copy of a ship behind a Holo-field drifts about, in its radii ahead of it and to its side: one on either side, and one ahead or behind. */
const HOLO_PLACES = [
  { ahead: 0.3, side: -1.7 },
  { ahead: 0.3, side: 1.7 },
  { ahead: 1.2, side: 0 },
];
/** What gathers on a ship about to teleport, by `spoolLook`. */
const SPOOLS = [
  ['streaks', STREAKS],
  ['spiral', SPIRAL],
] as const;
/** A status flickers for its last seconds, so that the pilot sees it ending. */
const ENDING = 0.5;

export class AbilityFx {
  root: THREE.Object3D;
  spawn: SpawnParticles;
  arena: Arena;
  auras = new Map<number, Aura>();
  transients: Transient[] = [];
  frame = 0;

  constructor(root: THREE.Object3D, spawn: SpawnParticles, arena: Arena) {
    this.root = root;
    this.spawn = spawn;
    this.arena = arena;
  }

  // ---------------------------------------------------------------- hull copies

  /** A copy of the hull in one material; `inArena` scales it to sit in the arena rather than under the ship. */
  hullCopy(model: ShipModel, mat: FxMaterial, { inArena }: { inArena: boolean }): THREE.Object3D {
    markUncopied(model);
    const g = model.body.clone();
    g.rotation.x = 0;
    g.traverse((o) => {
      if (o.userData.fxSkip) o.visible = false;
      else if (o instanceof THREE.Mesh) o.material = mat;
      else if (o instanceof THREE.Points || o instanceof THREE.Line || o instanceof THREE.Sprite) o.visible = false;
    });
    if (!inArena) return g;
    const wrap = new THREE.Group();
    wrap.add(g);
    wrap.scale.copy(model.root.scale);
    return wrap;
  }

  /** A copy of the hull as it is now, left behind in the arena at (x, y). Whoever asks for it adds it. */
  private afterimage(aura: Aura, mat: FxMaterial, x: number, y: number, angle: number): THREE.Object3D {
    const g = this.hullCopy(aura.model, mat, { inArena: true });
    g.position.set(x, y, 2);
    g.rotation.z = angle;
    return g;
  }

  /** Light up the real hull for `dur` seconds in a glowing look. */
  flashHull(aura: Aura, look: HullLook, color: Color, dur: number): void {
    if (aura.shell && aura.shell.look !== look) this.stripShell(aura, aura.shell);
    if (!aura.shell) {
      const mat = hullMaterial(look, color);
      aura.shell = { meshes: coverHull(aura.model, mat), mat, look, t: 0, dur };
    }
    aura.shell.mat.uniforms.uColor.value.copy(hot(color, 1));
    aura.shell.t = 0;
    aura.shell.dur = dur;
  }

  private stripShell(aura: Aura, shell: NonNullable<Aura['shell']>): void {
    for (const m of shell.meshes) m.parent?.remove(m);
    freeMaterial(shell.mat);
    aura.shell = undefined;
  }

  // ---------------------------------------------------------------- one-offs

  add(parent: THREE.Object3D, obj: THREE.Object3D, mats: FxMaterial[], dur: number, tick: Transient['tick']): void {
    parent.add(obj);
    this.transients.push({ obj, parent, mats, t: 0, dur, tick });
    tick(0, 0);
  }

  /** A flat effect lying in the arena at (x, y), `size` world units across its radius. */
  planeAt(
    body: string,
    color: Color,
    { x, y }: Point,
    size: number,
    dur: number,
    extra: Record<string, THREE.IUniform> = {},
  ): FxMesh {
    const m = plane(body, color, extra);
    m.position.set(x, y, 7);
    m.scale.setScalar(size);
    this.add(this.root, m, [m.material], dur, (k, dt) => playOn(m.material, k, dt));
    return m;
  }

  /** Play a flat effect once, lying on the ship itself, `size` of its radii across its own. */
  private playOver(aura: Aura, m: FxMesh, size: number, dur: number): void {
    m.position.z = 1;
    m.scale.setScalar(size);
    this.add(aura.model.root, m, [m.material], dur, (k) => {
      m.material.uniforms.uK.value = k;
    });
  }

  // ---------------------------------------------------------------- events

  handleEvents(events: SimEvent[], world: World): void {
    for (const e of events) {
      if (e.type === 'improbable') this.bloomImprobability(e, world);
      else if (e.type === 'ability') this.showCast(e, world);
      else if (e.type === 'cloak' || e.type === 'decloak') this.shimmer(e.id, e.type === 'cloak', world);
      else if (e.type === 'deflect') this.flareShields(e, world);
    }
  }

  private bloomImprobability(e: EventOf<'improbable'>, world: World): void {
    const s = shipOf(world, e.id),
      aura = this.auras.get(e.id);
    this.planeAt(KALEIDO, e.color, e, 150, 1.0);
    if (aura) this.flashHull(aura, 'rainbow', e.color, 0.8);
    if (s) this.spawn(s, 24, e.color, 120, 0.6);
  }

  /** What an ability that turns, stops or changes its ship looks like as it is used. */
  private showCast(e: EventOf<'ability'>, world: World): void {
    const s = shipOf(world, e.id),
      ab = s?.cfg[e.slot],
      aura = this.auras.get(e.id);
    if (!s || !ab || !aura) return;
    if (ab.type === 'maneuver') {
      const turn = toRadians(ab.rotate ?? degrees(180));
      if (ab.velocity === 'reverse' && !turn) this.retroBurst(s, aura, ab.color);
      else this.pivot(s, aura, turn, ab.color);
    }
    if (ab.type === 'transform') {
      this.flashHull(aura, 'shell', ab.color, 0.5);
      this.playOver(aura, plane(BRACKETS, ab.color), 1.6, 0.5);
    }
  }

  /** As it `cloaks`, the hull burns away into shimmer. As it decloaks, the shimmer burns off the hull. */
  private shimmer(id: number, cloaks: boolean, world: World): void {
    const s = shipOf(world, id),
      aura = this.auras.get(id);
    if (!aura || !s) return;
    const color = (abilityOfType(s.cfg, 'cloak') ?? s.cfg.secondary)?.color ?? '#88ffcc';
    const mat = hullMaterial('dissolve', color),
      ghost = this.hullCopy(aura.model, mat, { inArena: false });
    ghost.scale.setScalar(1.02);
    this.add(aura.model.root, ghost, [mat], cloaks ? 0.7 : 0.55, (k, dt) => playOn(mat, k, dt));
    if (!cloaks) this.flashHull(aura, 'shell', color, 0.4);
  }

  /** Whatever shields show round the ship flare up where a shot was stopped. */
  private flareShields(e: EventOf<'deflect'>, world: World): void {
    const layers = this.auras.get(e.id)?.layers,
      plate = layers?.get('sideShield'),
      bubble = layers?.get('shield');
    if (plate?.obj.visible) plate.mats[0].uniforms.uHit.value = 1;
    if (bubble?.obj.visible) bubble.mats[0].uniforms.uHit.value = shipOf(world, e.id)?.flagship ? HUGE_SHIELD_FLARE : 1;
  }

  /** Draw a teleport in the look of what caused it. Returns false for those this module leaves to the renderer. */
  teleport(e: TeleportEvent, world: World): boolean {
    const s = shipOf(world, e.id);
    const aura = this.auras.get(e.id);
    if (!s || !aura) return false;
    const cause = e.by;
    if (cause.type === 'projectile') return false; // a shot beamed over: the ship itself stayed where it was
    const size = aura.model.root.scale.x;
    if (cause.type !== 'rewind') aura.history.length = 0;

    switch (cause.type) {
      case 'improbability':
        this.planeAt(KALEIDO, e.color, { x: e.fromX, y: e.fromY }, size * 3, 0.7);
        this.planeAt(KALEIDO, e.color, e, size * 3, 0.8);
        return true;
      case 'teleport':
        if (spoolLook(cause) === 'spiral') this.windShut(e, size);
        else this.burstBubbles(aura, e, size);
        return true;
      case 'rewind':
        this.rewind(aura, s, e, cause.seconds, e.color);
        return true;
      case 'blink':
        if (cause.pathDamage) this.diveStreak(aura, s, e, size);
        else this.phaseShift(aura, s, e, size);
        return true;
    }
  }

  /** A teleport to behind the enemy: a spiral winds shut behind the ship, and another unwinds where it comes out. */
  private windShut(e: TeleportEvent, size: number): void {
    const a = this.planeAt(SPIRAL, e.color, { x: e.fromX, y: e.fromY }, size * 4, 0.5);
    a.material.uniforms.uK.value = 1;
    this.retick(a, (k) => {
      a.material.uniforms.uK.value = 1;
      a.scale.setScalar(size * 4 * (1 - k * 0.9));
      a.material.uniforms.uAlpha.value = 1 - k * k;
    });
    const b = this.planeAt(SPIRAL, e.color, e, size * 4, 0.6);
    this.retick(b, (k) => {
      b.material.uniforms.uK.value = 1 - k;
      b.scale.setScalar(size * (0.5 + 3.5 * k));
      b.material.uniforms.uAlpha.value = 1 - k;
    });
  }

  /** Any other teleport: one bubble collapses where the ship was, and another bursts open where it is. */
  private burstBubbles(aura: Aura, e: TeleportEvent, size: number): void {
    this.planeAt(BURST, e.color, { x: e.fromX, y: e.fromY }, size * 3, 0.3, { uDir: { value: -1 } });
    this.planeAt(BURST, e.color, e, size * 4, 0.45, { uDir: { value: 1 } });
    this.flashHull(aura, 'shell', e.color, 0.35);
  }

  /** Strong-interaction dive: a white-hot streak with teardrop afterimages along it. */
  private diveStreak(aura: Aura, s: Ship, e: TeleportEvent, size: number): void {
    const dx = this.arena.shortX(e.x - e.fromX),
      dy = this.arena.shortY(e.y - e.fromY);
    const streak = plane(STREAK, e.color);
    streak.position.set(e.fromX + dx / 2, e.fromY + dy / 2, 6);
    streak.rotation.z = Math.atan2(dy, dx);
    streak.scale.set(Math.hypot(dx, dy) / 2, size * 0.9, 1);
    this.add(this.root, streak, [streak.material], 0.5, (k, dt) => playOn(streak.material, k, dt));
    for (let i = 1; i <= 5; i++) {
      const f = i / 6;
      const mat = hullMaterial('shell', e.color),
        g = this.afterimage(aura, mat, e.fromX + dx * f, e.fromY + dy * f, s.angle);
      this.add(this.root, g, [mat], 0.25 + f * 0.3, (k) => {
        mat.uniforms.uAlpha.value = (1 - k) * (0.15 + 0.35 * f);
      });
    }
    const arrival = this.planeAt(BURST, e.color, e, size * 3, 0.35, { uDir: { value: 1 } });
    arrival.material.uniforms.uAlpha.value = 0.6;
  }

  /** Phase shift: the ship slips into a tear in space and out of another. */
  private phaseShift(aura: Aura, s: Ship, e: TeleportEvent, size: number): void {
    const mat = hullMaterial('dissolve', e.color),
      g = this.afterimage(aura, mat, e.fromX, e.fromY, s.angle);
    this.add(this.root, g, [mat], 0.45, (k, dt) => {
      playOn(mat, k, dt);
      g.scale.setScalar(size * (1 - 0.4 * k));
    });
    const out = this.planeAt(RIFT, e.color, { x: e.fromX, y: e.fromY }, size * 2.4, 0.5),
      back = this.planeAt(RIFT, e.color, e, size * 2.4, 0.55);
    for (const tear of [out, back]) tear.rotation.z = s.angle + Math.PI;
    this.flashHull(aura, 'dissolve', e.color, 0.45);
    this.spawn({ x: e.fromX, y: e.fromY }, 24, e.color, 60, 0.7);
  }

  /** Swap a transient's per-frame update for another. */
  private retick(obj: THREE.Object3D, tick: (k: number) => void): void {
    const tr = this.transients.find((t) => t.obj === obj);
    if (!tr) return;
    const base = tr.tick;
    tr.tick = (k, dt) => {
      base(k, dt);
      tick(k);
    };
    tr.tick(0, 0);
  }

  /** Rewind: afterimages along the path the ship took, vanishing back toward where it lands, and a clock winding back. */
  rewind(aura: Aura, s: Ship, e: TeleportEvent, seconds: number, color: Color): void {
    const size = aura.model.root.scale.x,
      path = takeBack(aura, seconds);
    path.unshift({ t: aura.lastTime - seconds, x: e.x, y: e.y, a: s.angle });
    const n = Math.min(7, path.length - 1);
    // i = n is the present, i = 1 is nearest the landing spot.
    for (let i = 1; i <= n; i++) this.fadeBack(aura, path[Math.round((i / n) * (path.length - 1))], i, n, color);
    // A trail of sparks along the whole path.
    for (let i = 0; i < path.length; i += 2) this.spawn(path[i], 2, color, 20, 0.6);
    this.planeAt(DIAL, color, e, size * 2.2, 0.7);
    this.planeAt(BURST, color, { x: e.fromX, y: e.fromY }, size * 2.2, 0.3, { uDir: { value: -1 } });
  }

  /** Afterimage `i` of the `n` of a rewind, where the ship was `at`: the present fades first. */
  private fadeBack(aura: Aura, at: Been, i: number, n: number, color: Color): void {
    const mat = hullMaterial('holo', color),
      gone = 0.15 + ((n - i) / n) * 0.45;
    this.add(this.root, this.afterimage(aura, mat, at.x, at.y, at.a), [mat], 0.6, (k, dt) => {
      mat.uniforms.uTime.value += dt;
      const local = rampUp(k, 1 - gone + 0.01);
      mat.uniforms.uAlpha.value = (1 - local) * (0.35 + 0.65 * (1 - i / n));
    });
  }

  /** Vector pivot: a swoosh round the hull and attitude jets firing at nose and tail. */
  pivot(s: Ship, aura: Aura, turn: number, color: Color): void {
    this.playOver(aura, plane(SWOOSH, color, { uTurn: { value: turn } }), 1.5, 0.35);
    const size = aura.model.root.scale.x,
      side = turn > 0 ? 1 : -1;
    this.fireAttitudeJet(s, size, 0.9, side);
    this.fireAttitudeJet(s, size, -0.9, -side);
  }

  /** A jet on the hull, `along` of its radii ahead of its middle, blows to the left (`way` 1) or to the right (-1) of the ship. */
  private fireAttitudeJet(s: Ship, size: number, along: number, way: number): void {
    const c = Math.cos(s.angle),
      sn = Math.sin(s.angle);
    const x = s.x + c * along * size,
      y = s.y + sn * along * size;
    this.spawn({ x, y }, 10, '#e8f0ff', 30, 0.3, { vx: s.vx + -sn * way * 160, vy: s.vy + c * way * 160 });
  }

  /** Course reversal without turning: a shock front off the old course, and thrusters blasting back along it. */
  retroBurst(s: Ship, aura: Aura, color: Color): void {
    const size = aura.model.root.scale.x,
      moves = speedOf(s) > 0;
    // The ship already flies its new course, so the old one points the other way.
    const brake = this.planeAt(BRAKE, color, s, size * 2.4, 0.35);
    brake.rotation.z = moves ? angleOf(-s.vx, -s.vy) : s.angle;
    if (moves) for (const side of [-1, 1]) this.fireRetro(s, size, side);
  }

  /** The thruster on one side of a ship that has just reversed its course blasts back along the old one. */
  private fireRetro(s: Ship, size: number, side: number): void {
    const speed = speedOf(s),
      ux = -s.vx / speed,
      uy = -s.vy / speed;
    const x = s.x + uy * side * size * 0.7,
      y = s.y - ux * side * size * 0.7;
    this.spawn({ x, y }, 10, '#e8f0ff', 40, 0.35, { vx: s.vx + ux * 240, vy: s.vy + uy * 240 });
  }

  // ---------------------------------------------------------------- per frame

  /**
   * Fade one aura layer toward on or off, building it the first time it is
   * needed. Returns the layer while it shows (its level > 0), else null.
   */
  private lit(
    aura: Aura,
    key: string,
    on: boolean,
    dt: number,
    rate: number,
    make: () => Omit<Layer, 'level'>,
  ): Layer | null {
    let l = aura.layers.get(key);
    if (!l) {
      if (!on) return null;
      l = { ...make(), level: 0 };
      aura.layers.set(key, l);
    }
    l.level = approach(l.level, on ? 1 : 0, rate, dt);
    if (!on && l.level < 0.02) l.level = 0;
    l.obj.visible = l.level > 0;
    return l.level > 0 ? l : null;
  }

  /** A layer that shows for as long as a ship is under `kind`, flickering as it ends. */
  private status(
    aura: Aura,
    e: Ship,
    kind: StatusKind,
    { t, dt, hidden }: Showing,
    rate: number,
    make: () => Omit<Layer, 'level'>,
  ): Layer | null {
    const told = !(kind === 'invert' && e.status?.scramble > 0); // a scramble reverses the helm too
    const left = e.alive && told && !hidden ? (e.status?.[kind] ?? 0) : 0;
    const l = this.lit(aura, kind, left > 0, dt, rate, make);
    // Made anew the next time, from the hull as it is by then.
    if (!l) this.forget(aura, kind);
    if (!l) return null;
    const alpha = l.level * (left > 0 && left < ENDING && wave(t, 40) < 0 ? 0.35 : 1);
    for (const mat of l.mats) {
      mat.uniforms.uTime.value = t;
      mat.uniforms.uAlpha.value = alpha;
    }
    return l;
  }

  /** Take a status's look off its ship. */
  private forget(aura: Aura, kind: StatusKind): void {
    const l = aura.layers.get(kind);
    if (!l) return;
    aura.layers.delete(kind);
    l.obj.removeFromParent();
    for (const mat of l.mats) freeMaterial(mat);
    if (kind !== 'shutdown') return;
    for (const m of aura.blackout ?? []) m.removeFromParent();
    aura.blackout = undefined;
  }

  private readonly statusLooks: Readonly<Record<StatusKind, typeof this.showStatuses>> = {
    invert: this.showReversed,
    scramble: this.showScrambled,
    freeze: this.showFrozen,
    shutdown: this.showShutDown,
  };

  /** Copies of the hull on top of it, one in each colour. */
  private layCopies(model: AuraModel, look: HullLook, colors: Color[]): Omit<Layer, 'level'> {
    const g = new THREE.Group();
    const mats = colors.map((color) => {
      const mat = hullMaterial(look, color);
      const copy = this.hullCopy(model, mat, { inArena: false });
      copy.traverse((o) => void (o.renderOrder += OVER_PAINT)); // (a ship may be shut down too)
      copy.visible = true; // (the hull itself may be out of sight this frame, as one behind a Holo-field is now and then)
      g.add(copy);
      return mat;
    });
    model.root.add(g);
    return { obj: g, mats };
  }

  /** Controls reversed: a ghost of the hull rolls over and over, as if the ship were mirrored. */
  private showReversed(aura: Aura, e: Ship, showing: Showing): void {
    const flip = this.status(aura, e, 'invert', showing, 14, () => {
      const made = this.layCopies(aura.model, 'shell', [STATUS_COLORS.invert]);
      made.mats[0].uniforms.uColor.value.multiplyScalar(GHOST_GLOW);
      return made;
    });
    if (flip)
      for (const ghost of flip.obj.children)
        ghost.scale.set(FLIP_SIZE, FLIP_SIZE * wave(showing.t, FLIP_RATE, Math.PI / 2), FLIP_SIZE);
  }

  /** Scrambled: the picture tears, and two copies of the hull jump about. */
  private showScrambled(aura: Aura, e: Ship, showing: Showing): void {
    const torn = this.status(aura, e, 'scramble', showing, 14, () =>
      this.layCopies(aura.model, 'shell', GLITCH_COLORS),
    );
    const glitch = Math.floor(showing.t * GLITCH_RATE);
    if (!torn || aura.glitch === glitch) return;
    aura.glitch = glitch;
    for (const copy of torn.obj.children)
      copy.position.set((Math.random() - 0.5) * GLITCH_REACH, (Math.random() - 0.5) * GLITCH_REACH, 0.05);
  }

  /** Frozen: frost creeps over the hull, and icicles bristle out round it. */
  private showFrozen(aura: Aura, e: Ship, showing: Showing): void {
    const ice = this.status(aura, e, 'freeze', showing, 7, () => this.iceOver(aura.model));
    if (!ice) return;
    ice.mats[1].uniforms.uK.value = ice.level; // the frost grows in as the layer fades in, and shrinks as it fades out
    const spikes = ice.obj.children[0];
    spikes.scale.setScalar(2.5 * (0.6 + 0.4 * ice.level));
    spikes.rotation.z = -e.angle; // level on screen, however the ship came to be facing
    if (e.status.freeze > 0) this.shedIceDust(aura, e, showing.dt);
  }

  private iceOver(model: AuraModel): Omit<Layer, 'level'> {
    const g = new THREE.Group();
    const spikes = plane(ICICLES, STATUS_COLORS.freeze, {}, { covers: true });
    spikes.scale.setScalar(2.5);
    const frost = hullMaterial('frost', STATUS_COLORS.freeze);
    const hull = this.hullCopy(model, frost, { inArena: false });
    hull.visible = true;
    hull.scale.setScalar(1.05);
    g.add(spikes, hull);
    model.root.add(g);
    return { obj: g, mats: [spikes.material, frost] };
  }

  /** A little ice dust drifts off the hull into space. */
  private shedIceDust(aura: Aura, e: Ship, dt: number): void {
    const r = aura.model.root.scale.x;
    for (let n = aura.specks.frost.due(FROST_RATE, dt); n > 0; n--) {
      const a = Math.random() * FULL_TURN,
        x = e.x + Math.cos(a) * r * 0.8,
        y = e.y + Math.sin(a) * r * 0.8;
      this.spawn({ x, y }, 1, STATUS_COLORS.freeze, 25, 0.5, e);
    }
  }

  /** Shut down: the hull goes dark, and arcs sputter on it (the renderer adds the sparks). */
  private showShutDown(aura: Aura, e: Ship, showing: Showing): void {
    const dark = this.status(aura, e, 'shutdown', showing, 18, () => {
      const paint = hullMaterial('dead', '#0a0a10');
      aura.blackout = coverHull(aura.model, paint);
      // In step with each mesh it covers, some of which are drawn late, and under the flash of a hit.
      for (const m of aura.blackout) m.renderOrder = m.parent!.renderOrder;
      const arcs = plane(ARCS, STATUS_COLORS.shutdown);
      arcs.position.z = 1.2;
      arcs.renderOrder = OVER_PAINT;
      aura.model.root.add(arcs);
      return { obj: arcs, mats: [arcs.material, paint] };
    });
    for (const m of aura.blackout ?? []) m.visible = !!dark;
  }

  /**
   * Draw a ship's auras. Call after the renderer has posed the model and set
   * its flames. Returns true when this module drew the ship's buff, so the
   * renderer's halo is only for what it doesn't know. Status effects (reversed
   * controls, freeze, shutdown) are always drawn here, never with the halo.
   */
  ship(model: AuraModel, e: Ship, world: World, dt: number, revealed = false): boolean {
    const aura = this.auraOf(model, e, world),
      t = world.time;
    recordPath(aura, e, t);
    const look = e.alive && e.buff ? buffLook(e.buff.ab) : null,
      hidden = e.cloak > 0 && !revealed;
    this.showRam(aura, e, look === 'ram', t, dt);
    this.showBurn(aura, e, look === 'burn', t, dt);
    this.showHolo(aura, e, look === 'holo', t, dt);
    this.showHalt(aura, e, look === 'halt', t, dt);
    this.showStatuses(aura, e, { t, dt, hidden });
    this.showSpool(aura, e, t, dt);
    this.showShield(aura, e, { t, dt, hidden });
    this.showSideShields(aura, e, t, dt);
    this.showCloakHaze(aura, e, t, dt, revealed);
    this.fadeHullFlash(aura, t, dt);
    return look !== null;
  }

  /** The look of each status effect, none like another. A cloaked ship that isn't revealed shows none, which would give it away. */
  private showStatuses(aura: Aura, e: Ship, showing: Showing): void {
    for (const show of Object.values(this.statusLooks)) show.call(this, aura, e, showing);
  }

  /** What is kept for this ship, started afresh if its model is another than before. */
  private auraOf(model: AuraModel, e: Ship, world: World): Aura {
    let aura = this.auras.get(e.id);
    if (!aura || aura.model !== model) {
      aura = {
        model,
        seen: 0,
        layers: new Map(),
        history: [],
        lastTime: world.time,
        glitch: -1,
        specks: { ram: new Emission(), frost: new Emission(), spool: new Emission() },
      };
      this.auras.set(e.id, aura);
    }
    aura.seen = this.frame;
    aura.lastTime = world.time;
    return aura;
  }

  /** Ramming prow. */
  private showRam(aura: Aura, e: Ship, on: boolean, t: number, dt: number): void {
    const color = buffColor(e);
    const ram = this.lit(aura, 'ram', on, dt, 14, () => {
      const m = plane(RAM, color);
      m.position.set(1.05, 0, 0.6);
      m.scale.set(1.0, 1.35, 1);
      aura.model.root.add(m);
      return { obj: m, mats: [m.material] };
    });
    if (!ram) return;
    const { uTime, uColor, uAlpha } = ram.mats[0].uniforms;
    uTime.value = t;
    uColor.value.copy(hot(color, 1.2));
    uAlpha.value = ram.level * (0.7 + 0.3 * rampUp(speedOf(e), 300));
    if (on) for (let n = aura.specks.ram.due(RAM_RATE, dt); n > 0; n--) this.throwRamSpark(aura, e, color);
  }

  /** A spark flies off one side of the prow, and back along the ship. */
  private throwRamSpark(aura: Aura, e: Ship, color: Color): void {
    const r = aura.model.root.scale.x,
      c = Math.cos(e.angle),
      sn = Math.sin(e.angle),
      side = Math.random() < 0.5 ? 1 : -1;
    const x = e.x + (c * 1.0 - sn * 0.8 * side) * r,
      y = e.y + (sn * 1.0 + c * 0.8 * side) * r;
    this.spawn({ x, y }, 1, color, 40, 0.35, {
      vx: e.vx - c * 120 - sn * side * 60,
      vy: e.vy - sn * 120 + c * side * 60,
    });
  }

  /** Afterburner: longer flames with shock diamonds in them. */
  private showBurn(aura: Aura, e: Ship, on: boolean, t: number, dt: number): void {
    const color = buffColor(e),
      burn = this.lit(aura, 'burn', on, dt, 12, () => addDiamonds(aura.model, color));
    if (!burn) return;
    for (const mat of burn.mats) {
      mat.uniforms.uTime.value = t;
      mat.uniforms.uColor.value.copy(hot(color, 1.2));
      mat.uniforms.uAlpha.value = burn.level;
    }
    stretchFlames(aura.model, burn.level);
  }

  /** Holo-field: flickering holographic copies drifting about the real ship. */
  private showHolo(aura: Aura, e: Ship, on: boolean, t: number, dt: number): void {
    const color = buffColor(e),
      holo = this.lit(aura, 'holo', on, dt, 12, () => this.addHolograms(aura.model, color));
    if (!holo) return;
    holo.obj.children.forEach((copy, i) => {
      const ph = i * 2.1 + e.id,
        { ahead, side } = HOLO_PLACES[i];
      copy.position.set(ahead * wave(t, 2.3, ph), side + 0.35 * wave(t, 1.7, ph * 1.3), 0.1);
      const { uTime, uColor, uAlpha } = holo.mats[i].uniforms;
      uTime.value = t;
      uColor.value.copy(hot(color, 1.5));
      // Each copy blinks out now and then, so it is never clear which one is real.
      uAlpha.value = holo.level * (wave(t, 7, ph * 3) > -0.7 ? 0.8 : 0.1);
    });
  }

  private addHolograms(model: AuraModel, color: Color): Omit<Layer, 'level'> {
    const g = new THREE.Group();
    const mats = HOLO_PLACES.map(() => {
      const mat = hullMaterial('holo', color);
      g.add(this.hullCopy(model, mat, { inArena: false }));
      return mat;
    });
    model.root.add(g);
    return { obj: g, mats };
  }

  /** Gravitic halt: a bubble with clamps, ripples falling inward. */
  private showHalt(aura: Aura, e: Ship, on: boolean, t: number, dt: number): void {
    const color = buffColor(e),
      halt = this.lit(aura, 'halt', on, dt, 12, () => layOver(aura.model, HALT, color, 1, 1.75));
    if (!halt) return;
    const { uTime, uColor, uAlpha } = halt.mats[0].uniforms;
    uTime.value = t;
    uColor.value.copy(hot(color, 1.2));
    uAlpha.value = halt.level;
    halt.obj.scale.setScalar(1.75 * (0.85 + 0.15 * halt.level));
    halt.obj.rotation.z = -e.angle; // keep the clamps still while the ship turns inside
  }

  /** A teleport drive that spools up. */
  private showSpool(aura: Aura, e: Ship, t: number, dt: number): void {
    const spool = e.alive && e.spool ? e.spool : null,
      look = spool && spoolLook(spool.ab),
      progress = spool ? 1 - spool.t / Math.max(0.01, spool.ab.spoolTime) : 0;
    for (const [kind, body] of SPOOLS) {
      const l = this.lit(aura, kind, look === kind, dt, 20, () => layOver(aura.model, body, '#ffffff', 1.2, 2.4));
      if (!l) continue;
      const { uTime, uK, uColor, uAlpha } = l.mats[0].uniforms;
      uTime.value = t;
      if (spool) {
        uK.value = progress;
        uColor.value.copy(hot(spool.ab.color, 1.2));
      }
      uAlpha.value = l.level;
      l.obj.rotation.z = -e.angle;
    }
    if (spool) this.drawInLight(aura, e, spool.ab.color, progress, dt);
  }

  /** Specks of light fall in toward a ship that is `progress` of the way to its teleport. */
  private drawInLight(aura: Aura, e: Ship, color: Color, progress: number, dt: number): void {
    for (let n = aura.specks.spool.due(SPOOL_RATE * clamp01(SPOOL_START + progress), dt); n > 0; n--) {
      const a = Math.random() * FULL_TURN,
        d = aura.model.root.scale.x * (2 + Math.random()),
        v = d / 0.35;
      const x = e.x + Math.cos(a) * d,
        y = e.y + Math.sin(a) * d;
      this.spawn({ x, y }, 1, color, 5, 0.3, { vx: e.vx - Math.cos(a) * v, vy: e.vy - Math.sin(a) * v });
    }
  }

  /** Shield: a hex-lattice bubble that pops up, flickers as it runs out, and flares when hit. */
  private showShield(aura: Aura, e: Ship, { t, dt, hidden }: Showing): void {
    const { model } = aura,
      up = e.alive && e.shield > 0;
    model.shield.visible = false;
    const shield = this.lit(aura, 'shield', up, dt, up ? 18 : 8, () => {
      const mat = shieldMaterial(abilityOfType(e.cfg, 'shield')?.color ?? e.cfg.secondary?.color ?? '#88bbff');
      const m = new THREE.Mesh(new THREE.SphereGeometry(1.4, 40, 24), mat);
      model.root.add(m);
      return { obj: m, mats: [mat] };
    });
    if (!shield) return;
    const { uTime, uHit, uAlpha } = shield.mats[0].uniforms,
      dying = up && e.shield < 0.4 && wave(t, 50) < 0;
    uTime.value = t;
    uHit.value = drain(uHit.value, dt * 5);
    // Round a cloaked ship it is only a hint, or it would give the ship away.
    uAlpha.value = shield.level * (dying ? 0.35 : 1) * (hidden ? CLOAKED_SHIELD : 1);
    shield.obj.scale.setScalar(0.7 + 0.3 * shield.level + 0.05 * uHit.value);
    shield.obj.rotation.z = -e.angle;
  }

  /** A shield on each side: those parts of the same bubble, fainter as they are used up. */
  private showSideShields(aura: Aura, e: Ship, t: number, dt: number): void {
    const side = e.mode ? e.modeAb?.sideShield : undefined,
      holds = side && e.sideShield ? e.sideShield / Math.max(1, side.soaks) : 0;
    const plate = this.lit(aura, 'sideShield', e.alive && holds > 0, dt, holds > 0 ? 18 : 8, () =>
      addSideShields(aura.model, e.modeAb!.color, toRadians(side!.arc)),
    );
    if (!plate) return;
    const { uTime, uHit, uAlpha, uK } = plate.mats[0].uniforms;
    uTime.value = t;
    uHit.value = drain(uHit.value, dt * 5);
    if (holds > 0) uK.value = 0.7 + 1.5 * holds; // (as strong as it was, while it fades away)
    uAlpha.value = plate.level * uK.value;
  }

  /** Cloaked: only a faint heat-haze of the hull shows, stronger when moving. */
  private showCloakHaze(aura: Aura, e: Ship, t: number, dt: number, revealed: boolean): void {
    const haze = this.lit(aura, 'cloak', e.alive && e.cloak > 0, dt, 6, () => {
      const mat = hullMaterial('holo', abilityOfType(e.cfg, 'cloak')?.color ?? '#88ffcc');
      const g = this.hullCopy(aura.model, mat, { inArena: false });
      aura.model.root.add(g);
      return { obj: g, mats: [mat] };
    });
    if (!haze) return;
    // A cloaked ship drawn in full while paused (see Renderer.revealCloaked) shows no haze over its hull.
    if (revealed) {
      haze.obj.visible = false;
      return;
    }
    const { uTime, uAlpha } = haze.mats[0].uniforms;
    uTime.value = t;
    uAlpha.value = haze.level * (0.05 + 0.1 * rampUp(speedOf(e), 400)) * (0.7 + 0.3 * wave(t, 9, e.id));
    haze.obj.scale.setScalar(1 + 0.03 * wave(t, 13));
  }

  /** A hull flash (transform, decloak, teleport arrival) fading out. */
  private fadeHullFlash({ shell }: Aura, t: number, dt: number): void {
    if (!shell) return;
    shell.t += dt;
    const k = rampUp(shell.t, shell.dur),
      dissolves = shell.look === 'dissolve',
      { uTime, uK, uAlpha } = shell.mat.uniforms;
    uTime.value = t;
    uK.value = dissolves ? k : 0;
    uAlpha.value = dissolves ? 1 : 1 - k;
    for (const m of shell.meshes) m.visible = k < 1;
  }

  update(dt: number): void {
    this.frame++;
    this.transients = this.transients.filter((tr) => {
      tr.t += dt;
      const k = rampUp(tr.t, tr.dur);
      tr.tick(k, dt);
      if (k < 1) return true;
      this.endTransient(tr);
      return false;
    });
    // Forget ships that are gone.
    for (const [id, a] of this.auras) if (this.frame - a.seen > 2) this.auras.delete(id);
  }

  private endTransient(tr: Transient): void {
    tr.parent.remove(tr.obj);
    for (const m of tr.mats) freeMaterial(m);
  }

  /** The same ships, at another moment: every fade is over, and nobody has been anywhere yet. */
  cut(): void {
    this.clearTransients();
    for (const a of this.auras.values()) {
      endFades(a);
      a.history = [];
    }
  }

  /** Forget everything. The auras' parts are left on the ships' models, so throw those away too. */
  clear(): void {
    this.clearTransients();
    this.auras.clear();
  }

  private clearTransients(): void {
    for (const tr of this.transients) this.endTransient(tr);
    this.transients = [];
  }
}

/** Show a one-off effect `k` of the way through (0 to 1). */
function playOn(mat: FxMaterial, k: number, dt: number): void {
  mat.uniforms.uK.value = k;
  mat.uniforms.uTime.value += dt;
}

const shipOf = (world: World, id: number | undefined): Ship | undefined => world.ships.find((s) => s.id === id);

/** Forget where the ship has been in the last `seconds`, and return that. */
function takeBack(aura: Aura, seconds: number): Been[] {
  const now = aura.lastTime,
    path = aura.history.filter((h) => h.t >= now - seconds - 0.05);
  aura.history = aura.history.filter((h) => h.t < now - seconds - 0.05);
  return path;
}

/** Note where the ship is, 30 times a second, and forget where it was over six seconds ago. */
function recordPath({ history: h }: Aura, e: Ship, t: number): void {
  if (!h.length || t - h[h.length - 1].t >= 1 / 30) h.push({ t, x: e.x, y: e.y, a: e.angle });
  while (h.length && h[0].t < t - 6) h.shift();
}

/** Its buff's colour; white once that is over, as its look fades. */
const buffColor = (e: Ship): Color => e.buff?.ab.color ?? '#ffffff';

/** Shock diamonds in each of the hull's flames. */
function addDiamonds(model: AuraModel, color: Color): Omit<Layer, 'level'> {
  const g = new THREE.Group();
  const mats: FxMaterial[] = [];
  for (const f of model.flames) {
    const m = plane(DIAMONDS, color);
    const r = (f.geometry as THREE.ConeGeometry).parameters?.radius ?? 0.1;
    m.position.set(f.position.x - 1.3, f.position.y, f.position.z + 0.05);
    m.scale.set(1.3, Math.max(0.16, r * 3.6), 1);
    m.userData.fxSkip = true; // a flame, not hull: copies of the hull leave it out
    mats.push(m.material);
    g.add(m);
  }
  model.body.add(g);
  return { obj: g, mats };
}

/** Make the flames that the renderer has just set longer and a little wider, `level` (0 to 1) of the way to an afterburner's. */
function stretchFlames({ flames }: AuraModel, level: number): void {
  for (const f of flames) {
    f.scale.y *= 1 + 1.6 * level;
    f.scale.x *= 1 + 0.4 * level;
    f.scale.z *= 1 + 0.4 * level;
  }
}

/** A flat look that lies on the ship, `size` of its radii across its own and this high above it. */
function layOver(model: AuraModel, body: string, color: Color, height: number, size: number): Omit<Layer, 'level'> {
  const m = plane(body, color);
  m.position.z = height;
  m.scale.setScalar(size);
  model.root.add(m);
  return { obj: m, mats: [m.material] };
}

/** The parts of a shield's bubble that cover `arc` on each side of a ship. */
function addSideShields(model: AuraModel, color: Color, arc: Radians): Omit<Layer, 'level'> {
  const mat = shieldMaterial(color),
    shape = new THREE.SphereGeometry(SIDE_SHIELD_OUT, 40, 24, 0, arc),
    g = new THREE.Group();
  for (const way of [1, -1]) {
    const m = new THREE.Mesh(shape, mat),
      turn = new THREE.Group();
    m.rotation.x = Math.PI / 2; // (its poles up and down, so that the part cut out goes round the ship)
    turn.add(m);
    turn.rotation.z = (way * Math.PI) / 2 + Math.PI - arc / 2;
    g.add(turn);
  }
  model.root.add(g);
  return { obj: g, mats: [mat] };
}

/** Hide every look of a ship at once. */
function endFades({ layers, shell, blackout }: Aura): void {
  for (const l of layers.values()) {
    l.level = 0;
    l.obj.visible = false;
  }
  if (shell) {
    shell.t = shell.dur;
    for (const m of shell.meshes) m.visible = false;
  }
  for (const m of blackout ?? []) m.visible = false;
}
