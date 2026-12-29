// What a star or a black hole throws at ships. Each runs the same cycle: a
// calm spell, a warning everyone can see for a few seconds, then the real
// thing. A star's solar flare is a wedge of fire whose front rolls outward and
// disables every ship it catches; a black hole's ion jets shoot out both ways
// along a slowly turning axis and push whatever falls in gravity away from it.
// Both burn up the drones they touch, on a hull or not, and the shots that can be shot down
// (missiles, mines), whoever's they are, but never hurt a ship. A planet has none.

import { FULL_TURN, HALF_TURN, angularRadius, normAngle, radians, toRadians, turnIn, turned } from '../angles.ts';
import { Ray } from '../ray.ts';
import { applyStatus } from './ships.ts';
import { killDrone, limpetPlace } from './drones.ts';
import { isLoose } from './common.ts';
import type { World } from '../sim.ts';
import type { IonJetConfig, SolarFlareConfig } from '../types.ts';
import type { Hazard, Point, Ship } from '../entities.ts';

/** How big a shot looks as it burns up, whatever its own size. */
const BURNT_SHOT_SIZE = 22;
/** And a limpet, as big as any other drone. */
const BURNT_LIMPET_SIZE = 20;

/** The hazard a match's central body has, if any (stars flare, black holes jet). */
export function makeHazard(world: World): Hazard | null {
  const kind = world.theme.centralBody.kind;
  const cfg = kind === 'star' ? world.game.centralBody.solarFlares : kind === 'blackHole' ? world.game.centralBody.ionJets : undefined;
  if (!cfg) return null;
  const calm = world.rng.range(cfg.interval[0], cfg.interval[1]);
  return {
    id: world.nextId++, kind: 'hazard', type: kind === 'star' ? 'flare' : 'jets',
    x: world.centralBody.x, y: world.centralBody.y,
    phase: 'calm', t: calm, duration: calm,
    // A flare picks its direction when it starts to build; the jets' axis starts anywhere and turns.
    angle: kind === 'star' ? radians(0) : normAngle(world.rng() * FULL_TURN),
    front: 0, caught: [], color: cfg.color, alive: true,
  };
}

/**
 * How far a hazard really reaches: its configured reach, but never past the
 * arena's nearer edges. Beyond them distances are measured the short way
 * round, back toward the body, so a jet would push a ship back across the
 * edge it was pushed over, and a flare would miss what it is drawn over.
 */
export function reachIn(arena: { width: number; height: number }, reach: number): number {
  return Math.min(reach, Math.min(arena.width, arena.height) / 2);
}

function flareConfig(world: World): SolarFlareConfig { return world.game.centralBody.solarFlares!; }
function jetConfig(world: World): IonJetConfig { return world.game.centralBody.ionJets!; }

/** Move every hazard on by one step: phases, the flare's front, the jets' turning axis. */
export function updateHazards(world: World): void {
  for (const h of world.hazards) {
    const cfg = h.type === 'flare' ? flareConfig(world) : jetConfig(world);
    if (h.type === 'jets') h.angle = normAngle(turned(h.angle, turnIn(jetConfig(world).precessionDegreesPerSecond, world.dt)));
    if (h.phase === 'firing' && h.type === 'jets') burnUp(world, h);
    if (h.phase === 'firing' && h.type === 'flare') {
      const f = flareConfig(world);
      h.front += f.speed * world.dt;
      catchInFlare(world, h, f);
      burnUp(world, h);
      if (h.front >= reachIn(world.arena, f.reach)) calm(world, h);
      continue;
    }
    h.t -= world.dt;
    if (h.t > 0) continue;
    if (h.phase === 'firing') { calm(world, h); continue; }
    const phase = h.phase === 'calm' ? 'warning' : 'firing';
    if (phase === 'warning') {
      // A flare can erupt anywhere round the star; the jets keep to their axis.
      if (h.type === 'flare') h.angle = normAngle(world.rng() * FULL_TURN);
      setPhase(h, phase, cfg.warning);
    } else {
      h.front = world.centralBody.r;
      h.caught = [];
      // A flare lasts as long as its front takes to cross its reach.
      setPhase(h, phase, h.type === 'jets' ? jetConfig(world).duration : (reachIn(world.arena, flareConfig(world).reach) - h.front) / flareConfig(world).speed);
    }
    world.emit({ type: 'hazard', hazard: h.type, phase, angle: h.angle, time: h.duration, x: h.x, y: h.y, color: h.color });
  }
}

function setPhase(h: Hazard, phase: Hazard['phase'], seconds: number): void {
  h.phase = phase;
  h.t = h.duration = seconds;
}

function calm(world: World, h: Hazard): void {
  const cfg = h.type === 'flare' ? flareConfig(world) : jetConfig(world);
  setPhase(h, 'calm', world.rng.range(cfg.interval[0], cfg.interval[1]));
}

/** Disable every ship the flare's front is passing over (once per flare). */
function catchInFlare(world: World, h: Hazard, f: SolarFlareConfig): void {
  for (const s of world.ships) {
    if (!s.alive || h.caught.includes(s.id)) continue;
    if (!inFlareFront(world, h, s)) continue;
    h.caught.push(s.id);
    applyStatus(world, s, { kind: 'shutdown', duration: f.disableSeconds }, h.color);
  }
}

/** Whether the front of an erupting flare is passing over `b`. */
function inFlareFront(world: World, h: Hazard, b: Point & { r: number }): boolean {
  const d = world.arena.distance(h, b), f = flareConfig(world);
  const depth = Math.max(f.thickness, f.speed * world.dt); // at least as far as it moves in a step, so that it skips nothing
  return d + b.r >= h.front - depth && d - b.r <= h.front && inFlareWedge(world, h, b, b.r);
}

/**
 * Burn up every shot that can be shot down (missiles, mines, a nova bomb) and every drone in a firing hazard, latched on
 * or not, and every limpet on a hull. The bomb doesn't go off, so that a hazard hurts no ship. The crew aboard a drone is lost with it.
 */
function burnUp(world: World, h: Hazard): void {
  const caught = (b: Point & { r: number }) => (h.type === 'flare' ? inFlareFront(world, h, b) : inHazardPath(world, h, b, b.r));
  for (const p of world.projectiles) {
    if (!isLoose(p) || !p.shootable || !caught(p)) continue;
    p.alive = false;
    world.emit({ type: 'explosion', x: p.x, y: p.y, size: BURNT_SHOT_SIZE, color: h.color, debris: true, what: 'shot' });
  }
  for (const d of world.drones) if (d.alive && caught(d)) killDrone(world, d, true);
  for (const s of world.ships) if (s.alive && s.limpets) burnLimpets(world, s, caught);
}

/** Burn the limpets off this hull that are caught. Those out of the hazard's path stay on. */
function burnLimpets(world: World, s: Ship, caught: (b: Point & { r: number }) => boolean): void {
  const left = s.limpets!.filter((l) => {
    const at = limpetPlace(world, s, l);
    if (!caught(at)) return true;
    world.emit({ type: 'explosion', x: at.x, y: at.y, size: BURNT_LIMPET_SIZE, color: l.hull, debris: true, what: 'drone' });
    return false;
  });
  if (left.length === s.limpets!.length) return;
  if (left.length) s.limpets = left; else delete s.limpets;
}

/** Whether something of `radius` at `p` is inside a flare's wedge (at any distance). */
export function inFlareWedge(world: World, h: Hazard, p: Point, radius: number): boolean {
  const d = world.arena.distance(h, p);
  const half = toRadians(flareConfig(world).spreadDegrees) / 2;
  return Math.abs(normAngle(world.arena.bearing(h, p) - h.angle)) <= half + angularRadius(radius, d);
}

/**
 * Whether something of `radius` at `p` is in a hazard's path: in a flare's
 * wedge and within its reach, or inside either jet. `margin` widens the path
 * on every side, for a pilot who wants room to spare.
 */
export function inHazardPath(world: World, h: Hazard, p: Point, radius: number, margin = 0): boolean {
  if (h.type === 'flare') return world.arena.distance(h, p) - radius <= reachIn(world.arena, flareConfig(world).reach) + margin && inFlareWedge(world, h, p, radius + margin);
  const j = jetConfig(world), reach = reachIn(world.arena, j.reach);
  return jetRays(world, h).some((ray) => {
    const along = ray.along(p);
    return along > 0 && along - radius <= reach + margin && ray.aside(p) - radius <= j.width / 2 + margin;
  });
}

/** The two jets, out from the black hole's centre both ways along their axis. */
function jetRays(world: World, h: Hazard): Ray[] {
  return [new Ray(world.arena, h.x, h.y, h.angle), new Ray(world.arena, h.x, h.y, turned(h.angle, HALF_TURN))];
}

/**
 * Add the push of any firing jets at `p` to the acceleration (ax, ay): away
 * from the black hole along the jet, strongest at its base and falling in a
 * straight line to nothing at its far end.
 */
export function addJetPush(world: World, p: Point, acc: { ax: number; ay: number }): void {
  for (const h of world.hazards) {
    if (h.type !== 'jets' || h.phase !== 'firing') continue;
    const j = jetConfig(world), reach = reachIn(world.arena, j.reach);
    for (const ray of jetRays(world, h)) {
      const along = ray.along(p);
      if (along <= 0 || along >= reach || ray.aside(p) > j.width / 2) continue;
      const push = j.push * (1 - along / reach);
      acc.ax += ray.dirX * push;
      acc.ay += ray.dirY * push;
    }
  }
}
