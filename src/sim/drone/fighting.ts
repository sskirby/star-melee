// Drones that shoot: fighters on the attack or on guard.

import { turnIn } from '../../maths/angles.ts';
import type { Radians } from '../../maths/angles.ts';
import { cos, hypot, sin } from '../../maths/trig.ts';
import { aimAgainstDrift, courseOf, setCourse, speedOf, speedToward, turnToward } from '../space/motion.ts';
import { isCloaked, isExposed, isLoose, paceOf } from '../world/bodies.ts';
import type { Drone, Projectile, SolidBody, Target } from '../world/entities.ts';
import type { World } from '../world/world.ts';
import { homingTargetOf } from '../ship/targets.ts';
import { spawnProjectile } from '../projectile/projectile.ts';
import { circling, turnAwayFromSolidBody, roundSolidBodies } from './flying.ts';

/** How fast a fighter's bolt leaves it, on top of the fighter's own speed. */
const FIGHTER_BOLT_SPEED = 600;
/** How long that bolt lasts, in seconds. */
const FIGHTER_BOLT_LIFETIME = 0.6;

/** A fighter shoots at a target nearer than this, if the bolt can reach it. */
const FIGHTER_RANGE = 320;
/** What flies home to its mothership, or round it, does this many times its speed, if that is faster than its own. */
export const HOME_SPEED = 1.3;

/** Fire a fighter's bolt at a target in range, if its gun is ready. `lead`: ahead of the target, to where it will be. */
export function shootAt(
  world: World,
  d: Drone,
  target: Target | Projectile,
  { lead = false }: { lead?: boolean } = {},
): void {
  const ax = world.arena.dx(d, target),
    ay = world.arena.dy(d, target);
  const pace = paceOf(world, target),
    vx = target.vx * pace,
    vy = target.vy * pace;
  const angle = lead
    ? aimAgainstDrift(ax, ay, d.vx - vx, d.vy - vy, FIGHTER_BOLT_SPEED)
    : aimAgainstDrift(ax, ay, d.vx, d.vy, FIGHTER_BOLT_SPEED);
  if (d.fireCd > 0 || !boltReaches(d, { r: target.r, vx, vy }, ax, ay, angle)) return;
  d.fireCd = d.ab.fireCooldown;
  fireBolt(world, d, angle);
}

function fireBolt(world: World, d: Drone, angle: Radians): void {
  spawnProjectile(world, d.owner, {
    x: d.x,
    y: d.y,
    angle,
    speed: FIGHTER_BOLT_SPEED,
    vx: d.vx,
    vy: d.vy,
    ab: {
      damage: d.ab.damage,
      radius: 2.5,
      lifetime: FIGHTER_BOLT_LIFETIME,
      color: d.ab.color,
      look: 'bolt',
      gravity: false,
      mass: 0,
    },
    noFriendly: true,
  });
}

/** A fighter called back circles its mothership, and shoots at what comes near: missiles and drones before ships. */
export function guard(world: World, d: Drone): void {
  const { arena } = world,
    home = d.owner;
  d.fireCd -= world.dt;
  const [tx, ty] = circling(d, home, arena.dx(d, home), arena.dy(d, home));
  // (Fast enough to keep up with its mothership.)
  const speed = Math.max(d.ab.speed, speedOf(home) * HOME_SPEED),
    turn = turnIn(d.ab.turnRate, world.dt);
  const heading =
    turnAwayFromSolidBody(world, d, speed) ?? turnToward(courseOf(d), roundSolidBodies(world, d, tx, ty), turn);
  const threat = nearestShootableThreat(world, d) ?? homingTargetOf(world, home, d);
  if (threat && !isCloaked(threat)) shootAt(world, d, threat, { lead: true });
  setCourse(d, heading, speed);
  d.angle = heading;
  world.integrate(d, { gravity: false });
}

/** The enemy missile or drone nearest to this fighter, of those that it can shoot down and that are up to something. */
function nearestShootableThreat(world: World, d: Drone): Target | Projectile | null {
  let best: Target | Projectile | null = null,
    bestD = FIGHTER_RANGE;
  const consider = (t: Drone | Projectile) => {
    const distance = world.arena.distance(d, t);
    if (t.owner.side !== d.owner.side && distance < bestD) {
      bestD = distance;
      best = t;
    }
  };
  for (const p of world.projectiles) if (isLoose(p) && (p.shootable || p.stoppedByShots)) consider(p);
  for (const e of world.drones) if (isExposed(e) && !e.returning && e.type !== 'decoy') consider(e);
  return best;
}

/** Is the target, (ax, ay) away, in range of a bolt fired at `angle`, and not drawing away too fast for it to get there in its lifetime? */
function boltReaches(
  d: Drone,
  target: Pick<Target, 'r' | 'vx' | 'vy'>,
  ax: number,
  ay: number,
  angle: Radians,
): boolean {
  const distance = hypot(ax, ay);
  if (distance >= FIGHTER_RANGE) return false;
  const vx = d.vx + cos(angle) * FIGHTER_BOLT_SPEED - target.vx,
    vy = d.vy + sin(angle) * FIGHTER_BOLT_SPEED - target.vy;
  return distance - target.r <= speedToward(vx, vy, ax, ay, Math.max(distance, 1)) * FIGHTER_BOLT_LIFETIME;
}

/** The central body and the singularities, the nearest first. */
export const nearestFirst = (world: World, d: Drone): SolidBody[] =>
  world.solidBodies().sort((a, b) => world.arena.distance(d, a) - a.r - world.arena.distance(d, b) + b.r);
