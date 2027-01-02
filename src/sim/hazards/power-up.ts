// Power-ups: after a calm spell one drifts in on an orbit close to the central body, about as
// far from one ship as from the other, and goes to whichever touches it first. Nobody can
// take it while it is still arriving, so both have time to see it and come. Left alone, it
// is gone after a while. A ship that comes near draws it in (pullRange), the nearest one if both do.
// What each kind does for a ship is up to its settings (game.json powerUps).
//
// It circles slower than anything else could out there (orbitSpeedMultiplier), so that a pilot can
// catch it: the central body pulls it only as hard as that speed needs. An ion jet or a
// singularity throws it about like everything else.
// Projectiles and asteroids pass through it, but for a claw on a chain, which brings it to its ship (src/sim/claw/claw.ts).

import type { PowerUpKind } from '../../config/types.ts';
import { FULL_TURN, radians } from '../../maths/angles.ts';
import { rollByWeight } from '../../maths/util.ts';
import { pullPerDistance } from '../space/motion.ts';
import type { Point } from '../space/motion.ts';
import { isWhole, orbitVelocity } from '../world/bodies.ts';
import type { EveryField, PowerUp, Ship } from '../world/entities.ts';
import type { World } from '../world/world.ts';

/** Places round the orbit to choose from: the one nearest to being as far from one ship as from the other is taken. */
const PLACES = 32;

/** How long until the next one starts to arrive, or the first of a duel. */
export function powerUpWait(world: World, { isFirst = false }: { isFirst?: boolean } = {}): number {
  const { firstInterval, interval } = world.game.powerUps,
    [least, most] = isFirst ? firstInterval : interval;
  return world.rng.range(least, most) / (world.theme.powerUps ?? 1);
}

/** One step of the wait for a power-up, and of the one that is here. */
export function advancePowerUps(world: World): void {
  const cfg = world.game.powerUps,
    { dt } = world;
  for (const p of world.powerUps) {
    if (!p.alive || p.carried) continue; // a claw has brought it home, or is about to (src/sim/claw/cargo.ts)
    driftPowerUp(world, p);
  }
  if (clearGone(world)) world.powerUpTimer = powerUpWait(world);
  // (Once a ship is lost there is nothing left to fight over.)
  if (!cfg.enabled || world.powerUps.some((p) => !p.sent) || world.endTimer !== null) return;
  world.powerUpTimer -= dt;
  if (world.powerUpTimer <= 0) spawnPowerUp(world);
}

/** A power-up flies on for a step: still arriving, or there for the taking until its time is up. */
function driftPowerUp(world: World, p: PowerUp): void {
  easePull(world, p);
  world.integrate(p, { gravity: true });
  if (isWhole(p)) {
    drawIn(world, p);
    const taker = whoTakes(world, p);
    if (taker) {
      take(world, p, taker);
      return;
    }
    p.t -= world.dt;
  } else {
    arrive(world, p);
  }
  if (p.t <= 0 || !world.clearOfSolidBodies(p, p.r)) {
    p.alive = false;
    world.emit({ type: 'powerUp', phase: 'gone', x: p.x, y: p.y, color: p.what.color });
  }
}

/** One that is on its way in is a step further there. */
function arrive(world: World, p: PowerUp): void {
  const { arrivalSeconds } = world.game.powerUps;
  p.presence = arrivalSeconds > 0 ? Math.min(1, p.presence + world.dt / arrivalSeconds) : 1;
}

/** Take the ones that are gone off the list. True if one of them was the world's own, so that the wait for the next starts. */
function clearGone(world: World): boolean {
  const gone = world.powerUps.filter((p) => !p.alive);
  if (gone.length) world.powerUps = world.powerUps.filter((p) => p.alive);
  return gone.some((p) => !p.sent);
}

/**
 * Take back the part of the central body's pull that a power-up on its slow orbit has no use for, or it
 * would fall: circling at a share of the usual speed takes that share, squared, of the pull.
 */
function easePull(world: World, p: PowerUp): void {
  const { arena, centralBody, dt } = world,
    share = world.game.powerUps.orbitSpeedMultiplier;
  const dx = arena.dx(p, centralBody),
    dy = arena.dy(p, centralBody);
  const unused =
    pullPerDistance(world.GM, dx * dx + dy * dy, world.game.physics.gravitySoftening) * (1 - share * share);
  p.vx -= dx * unused * dt;
  p.vy -= dy * unused * dt;
}

/**
 * Move a power-up toward the nearest ship in reach, the faster the nearer it is. That comes on top of its own
 * flight, which it goes on with if the ship leaves it behind: its velocity changes by as much as a circular orbit's does
 * between the two places, so that it circles on from the new one, and keeps whatever a jet or a singularity gave it.
 */
function drawIn(world: World, p: PowerUp): void {
  const { arena, centralBody, dt } = world,
    { pullRange, pullSpeed } = world.game.powerUps;
  // (A cloaked ship draws none, or it would show the enemy where that ship is.)
  const near = nearestShip(world, p, (s) => s.cloak <= 0);
  if (!near || near.gap <= 0 || near.gap >= pullRange || pullSpeed === 0) return;
  const { ship, gap } = near,
    distance = arena.distance(p, ship);
  const step = Math.min(pullSpeed * (1 - gap / pullRange) * dt, distance);
  // Never down into the central body, for a ship that skims past below: it slides round above the surface instead.
  const lowest = Math.min(arena.distance(centralBody, p), centralBody.r + 2 * p.r);
  const before = orbitVelocity(world, p);
  arena.shift(p, (arena.dx(p, ship) / distance) * step, (arena.dy(p, ship) / distance) * step);
  if (arena.distance(centralBody, p) < lowest) arena.placeFrom(p, centralBody, arena.bearing(centralBody, p), lowest);
  const after = orbitVelocity(world, p);
  p.vx += after.vx - before.vx;
  p.vy += after.vy - before.vy;
}

/** A power-up starts to arrive: `what` it is, or one rolled by weight. Null if the config has none to give. */
export function spawnPowerUp(world: World, what: PowerUpKind | null = rollKind(world)): PowerUp | null {
  if (!what) {
    world.powerUpTimer = powerUpWait(world);
    return null;
  }
  const cfg = world.game.powerUps,
    body = world.centralBody;
  const distance = body.r * world.rng.range(cfg.orbitRadii[0], cfg.orbitRadii[1]);
  const { x, y } = fairSpot(world, distance);
  const p: EveryField<PowerUp> = {
    id: world.nextId++,
    kind: 'powerUp',
    what,
    x,
    y,
    ...orbitVelocity(world, { x, y }),
    r: cfg.radius,
    presence: 0,
    t: cfg.lifetime,
    duration: cfg.lifetime,
    alive: true,
    carried: undefined,
    sent: undefined,
  };
  world.add(world.powerUps, p);
  world.emit({ type: 'powerUp', phase: 'arriving', x, y, color: what.color });
  return p;
}

function rollKind(world: World): PowerUpKind | null {
  const { kinds } = world.game.powerUps;
  const given = kinds.filter((k) => k.weight > 0);
  return given.length ? rollByWeight(world.rng, given, (k) => k.weight)! : null;
}

/** Somewhere `distance` from the central body, about as far from every ship, and not on a singularity (if there is anywhere else). */
function fairSpot(world: World, distance: number): Point {
  const start = world.rng();
  let best: Point | null = null,
    least = Infinity;
  const onWell = (at: Point) =>
    world.wells.some((w) => w.r > 0 && world.arena.touching({ ...at, r: world.game.powerUps.radius }, w));
  for (let i = 0; i < PLACES; i++) {
    const spot = world.arena.pointFrom(world.centralBody, radians((start + i / PLACES) * FULL_TURN), distance);
    const far = world.ships.filter((s) => s.alive).map((s) => world.arena.distance(s, spot));
    const unfair = Math.max(...far) - Math.min(...far) + (onWell(spot) ? world.arena.width : 0);
    if (!best || unfair < least) {
      best = spot;
      least = unfair;
    }
  }
  return best!;
}

/** The ship that touches it, the nearer one if both do. */
function whoTakes(world: World, p: PowerUp): Ship | null {
  const near = nearestShip(world, p);
  return near && world.arena.touching(near.ship, p) ? near.ship : null;
}

/** The living ship whose hull is nearest to it, of those that `counts`, and the gap between the two. */
function nearestShip(
  world: World,
  p: PowerUp,
  counts: (s: Ship) => boolean = () => true,
): { ship: Ship; gap: number } | null {
  let near: { ship: Ship; gap: number } | null = null;
  for (const ship of world.ships) {
    if (!ship.alive || !counts(ship)) continue;
    const gap = world.arena.distance(ship, p) - ship.r - p.r;
    if (!near || gap < near.gap) near = { ship, gap };
  }
  return near;
}

/** The ship has it: what that does for it. */
export function take(world: World, p: PowerUp, s: Ship): void {
  p.alive = false;
  const { what } = p;
  // A share of its full crew, so that it is worth as much to a small ship as to a big one.
  if (what.crewShare) s.crew = Math.min(s.crewMax, s.crew + Math.max(1, Math.round(s.cfg.crew * what.crewShare)));
  if (what.energyShare) s.energy = Math.min(s.cfg.energy.max, s.energy + s.cfg.energy.max * what.energyShare);
  if (what.shieldSeconds) s.shield = Math.max(s.shield, what.shieldSeconds);
  const lasts = what.seconds || what.shieldSeconds;
  if (lasts) s.boost = { what, t: lasts, duration: lasts };
  world.emit({ type: 'powerUp', phase: 'taken', id: s.id, x: p.x, y: p.y, color: what.color });
}
