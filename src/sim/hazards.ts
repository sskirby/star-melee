// What a star or a black hole throws at ships. Each runs the same cycle: a
// calm spell, a warning everyone can see for a few seconds, then the real
// thing. A star's solar flare is a wedge of fire whose front rolls outward and
// disables every ship it catches; a black hole's ion jets shoot out both ways
// along a slowly turning axis and push whatever falls in gravity away from it.
// Both burn up the drones they touch, on a hull or not, and the shots that can be shot down
// (missiles, mines), whoever's they are, but never hurt a ship. A planet has none.

import { FULL_TURN, HALF_TURN, angularRadius, normAngle, radians, toRadians, turnIn, turned } from '../maths/angles.ts';
import { Ray } from './ray.ts';
import { applyStatus } from './ships.ts';
import { dropLimpets, killDrone } from './drones.ts';
import { isLoose } from './common.ts';
import type { World } from './world.ts';
import type { IonJetConfig, SolarFlareConfig } from '../config/types.ts';
import type { Hazard, Point, Projectile } from './entities.ts';

/** How big a shot looks as it burns up, whatever its own size. */
const BURNT_SHOT_SIZE = 22;

/** The hazard a match's central body has, if any (stars flare, black holes jet). */
export function makeHazard(world: World): Hazard | null {
  const kind = world.theme.centralBody.kind;
  const cfg = configFor(world, kind);
  if (!cfg) return null;
  const calm = world.rng.range(cfg.interval[0], cfg.interval[1]);
  return {
    id: world.nextId++,
    kind: 'hazard',
    type: kind === 'star' ? 'flare' : 'jets',
    x: world.centralBody.x,
    y: world.centralBody.y,
    phase: 'calm',
    t: calm,
    duration: calm,
    // A flare picks its direction when it starts to build; the jets' axis starts anywhere and turns.
    angle: kind === 'star' ? radians(0) : normAngle(world.rng() * FULL_TURN),
    front: 0,
    caught: [],
    color: cfg.color,
    alive: true,
  };
}

/** What the config says of the hazard that a central body of this kind has, if any. */
function configFor(world: World, kind: string | undefined): SolarFlareConfig | IonJetConfig | undefined {
  if (kind === 'star') return world.game.centralBody.solarFlares;
  if (kind === 'blackHole') return world.game.centralBody.ionJets;
  return undefined;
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

function flareConfig(world: World): SolarFlareConfig {
  return world.game.centralBody.solarFlares!;
}
function jetConfig(world: World): IonJetConfig {
  return world.game.centralBody.ionJets!;
}

/** Move every hazard on by one step: phases, the flare's front, the jets' turning axis. */
export function advanceHazards(world: World): void {
  for (const h of world.hazards) {
    if (h.type === 'jets') precess(world, h);
    if (h.phase === 'firing' && h.type === 'jets') burnUp(world, h);
    if (h.phase === 'firing' && h.type === 'flare') {
      rollFront(world, h);
      continue;
    }
    h.t -= world.dt;
    if (h.t > 0) continue;
    if (h.phase === 'firing') {
      calm(world, h);
      continue;
    }
    const phase = h.phase === 'calm' ? 'warning' : 'firing';
    if (phase === 'warning') warn(world, h);
    else erupt(world, h);
    announce(world, h, phase);
  }
}

/** The jets' axis turns slowly. */
function precess(world: World, h: Hazard): void {
  h.angle = normAngle(turned(h.angle, turnIn(jetConfig(world).precessionDegreesPerSecond, world.dt)));
}

/** A flare's front rolls outward, until it has crossed its reach. */
function rollFront(world: World, h: Hazard): void {
  const f = flareConfig(world);
  h.front += f.speed * world.dt;
  catchInFlare(world, h, f);
  burnUp(world, h);
  if (h.front >= reachIn(world.arena, f.reach)) calm(world, h);
}

/** The warning starts, for all to see. */
function warn(world: World, h: Hazard): void {
  // A flare can erupt anywhere round the star; the jets keep to their axis.
  if (h.type === 'flare') h.angle = normAngle(world.rng() * FULL_TURN);
  const cfg = h.type === 'flare' ? flareConfig(world) : jetConfig(world);
  setPhase(h, 'warning', cfg.warning);
}

/** The real thing starts. */
function erupt(world: World, h: Hazard): void {
  h.front = world.centralBody.r;
  h.caught = [];
  // A flare lasts as long as its front takes to cross its reach.
  setPhase(
    h,
    'firing',
    h.type === 'jets'
      ? jetConfig(world).duration
      : (reachIn(world.arena, flareConfig(world).reach) - h.front) / flareConfig(world).speed,
  );
}

function announce(world: World, h: Hazard, phase: 'warning' | 'firing'): void {
  world.emit({
    type: 'hazard',
    hazard: h.type,
    phase,
    angle: h.angle,
    time: h.duration,
    x: h.x,
    y: h.y,
    color: h.color,
  });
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
  const d = world.arena.distance(h, b),
    f = flareConfig(world);
  const depth = Math.max(f.thickness, f.speed * world.dt); // at least as far as it moves in a step, so that it skips nothing
  return d + b.r >= h.front - depth && d - b.r <= h.front && inFlareWedge(world, h, b, b.r);
}

/**
 * Burn up every shot that can be shot down (missiles, mines, a nova bomb) and every drone in a firing hazard, latched on
 * or not, and every limpet on a hull. The bomb doesn't go off, so that a hazard hurts no ship. The crew aboard a drone is lost with it.
 */
function burnUp(world: World, h: Hazard): void {
  const caught = (b: Point & { r: number }) =>
    h.type === 'flare' ? inFlareFront(world, h, b) : inHazardPath(world, h, b, b.r);
  for (const p of world.projectiles) if (isLoose(p) && p.shootable && caught(p)) burnShot(world, h, p);
  for (const d of world.drones) if (d.alive && caught(d)) killDrone(world, d, true);
  for (const s of world.ships) if (s.alive) dropLimpets(world, s, caught);
}

/** A shot bursts in the fire, without going off. */
function burnShot(world: World, h: Hazard, p: Projectile): void {
  p.alive = false;
  world.emit({ type: 'explosion', x: p.x, y: p.y, size: BURNT_SHOT_SIZE, color: h.color, debris: true, what: 'shot' });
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
  if (h.type === 'flare')
    return (
      world.arena.distance(h, p) - radius <= reachIn(world.arena, flareConfig(world).reach) + margin &&
      inFlareWedge(world, h, p, radius + margin)
    );
  const j = jetConfig(world),
    reach = reachIn(world.arena, j.reach);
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
    const j = jetConfig(world),
      reach = reachIn(world.arena, j.reach);
    for (const ray of jetRays(world, h)) {
      const along = ray.along(p);
      if (along <= 0 || along >= reach || ray.aside(p) > j.width / 2) continue;
      const push = j.push * (1 - along / reach);
      acc.ax += ray.dirX * push;
      acc.ay += ray.dirY * push;
    }
  }
}
