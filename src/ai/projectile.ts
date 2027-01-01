// When the computer pilot fires, holds and lets go of a projectile weapon.

import { aimTargetOf } from '../sim/ship/targets.ts';
import { clamp } from '../maths/util.ts';
import {
  degrees,
  fromDegrees,
  normAngle,
  QUARTER_TURN,
  toRadians,
  within,
  type Degrees,
  type Radians,
} from '../maths/angles.ts';
import type { Ship, Projectile } from '../sim/world/world.ts';
import type { Point } from '../sim/space/motion.ts';
import type { Ability, ProjectileAbility, Slot } from '../config/types.ts';
import type { Moving } from '../sim/space/motion.ts';
import { abilityOfType } from '../config/abilities/index.ts';
import { goesAllRound, proximityOf } from '../config/abilities/projectile.ts';
import { courseOf, separationAfter, speedToward, timeOfClosestApproach } from '../sim/space/motion.ts';
import { isExposed, isLoose, isOwn } from '../sim/world/bodies.ts';
import { inRange } from '../sim/beam/targets.ts';
import { letGoShare, whirledAsteroids } from '../sim/claw/cargo.ts';
import { wallDist } from '../sim/field/wall.ts';
import { flyOn } from '../sim/ship/engine.ts';
import { projectileLifetime } from '../sim/projectile/volley.ts';
import { cos, hypot, sin } from '../maths/trig.ts';
import type { AbilityRules } from './rule.ts';
import type { Situation } from './situation.ts';
import {
  CHARGE_START_RANGES,
  CHARGE_START_AIM,
  lasts,
  guardLeft,
  tripsFrom,
  burns,
  isBeam,
  dogfightDistance,
  abilityRange,
  abilityReach,
} from './weapons.ts';
import { hostileWithin, steers } from './threats.ts';
import type { AIPilot } from './ai.ts';

/** With no enemy in range, it sets off its charge beside itself for a shot or drone within this share of what that clears. */
const FLAK_SHARE = 0.7;
/** Let go of a shot that charges while held at this share of its full charge, once lined up. */
const CHARGED_ENOUGH = 0.6;
/** Launch shots that orbit us with an enemy within this distance. */
const ORBIT_SHOT_DISTANCE = 1100;
/** Don't throw a bomb that hurts its owner at an enemy less than this beyond where its blast reaches us, nor if it would go off that near. */
const OWN_BLAST_ROOM = 60;
/** Open a singularity only on an enemy at least this far away: any nearer, and we fall into it as often as they do. */
const SINGULARITY_ROOM = 250;
/** Throw one that can be shot down only while the enemy's guns point this far from us: otherwise they hit it before it is clear of us. */
const GUNS_AWAY = fromDegrees(45);
/** A rock whirling on the claw is let fly at an enemy it would reach within this many seconds, passing this share of the way from its middle to a miss. */
const ROCK_FLIGHT_MAX = 1.2;
const ROCK_AIM = 0.7;
/** Step of the forecast of where a bomb goes off... */
const BOMB_FORECAST_STEP = 0.05;
/** ...and how far ahead that looks, however long the bomb lasts. */
const BOMB_LOOK_AHEAD_MAX = 6;
/** Throw a bomb with a proximity trigger if it should pass within this share of the distance that sets it off, so that a small turn doesn't save the enemy. */
const TRIP_AIM = 0.8;
/** Shots hit each other, or a light wall, when they pass this close (as in the simulation). */
const SHOT_TOUCH_ROOM = 2;
/** Burst a crystal when it is this close to the enemy's hull... */
const BURST_DISTANCE = 90;
/** ...open a storm when its middle is within this share of its radius of the enemy's hull... */
const STORM_OPEN_SHARE = 0.8;
/** ...or this long before it would expire. */
const BURST_BEFORE_END = 0.05;
/** Lay a mine with an enemy within this distance. */
const MINE_DISTANCE = 450;
/** Fire a gun whose shots go all round (goesAllRound) at an enemy's shot or drone up to this far beyond its range: they are on their way in. */
const WIDE_SHOT_MARGIN = 40;
/** A homing shot finds its own way when fired within this angle of the aim. */
const HOMING_AIM = fromDegrees(50);
/** How much of a shot's spread to count as extra room for our aim. */
const SPREAD_TOLERANCE_SHARE = 0.4;

export const projectile: AbilityRules<ProjectileAbility> = {
  first: (pilot, ab, _, { slot, affordable }) => {
    const { ship: s, world: w } = pilot;
    return ab.flakAtHome && !inRange(w, s, w.enemyOf(s), ab.range ?? 0)
      ? affordable && !s.prev[slot] && wantFlak(pilot, s.r + ab.flakAtHome * FLAK_SHARE)
      : undefined;
  },
  atTransport: (_, ab) => (ab.tether || ab.spawnAt === 'enemy' ? false : undefined),
  wasted: (pilot, ab, sit, { slot, guard, gap }) => {
    const s = pilot.ship;
    if (s.heldProjectile[slot] || s.holdCharge?.slot === slot) return false; // it is in flight, or charging: see wantShot
    // A burst all round is also for shots and drones.
    if (goesAllRound(ab) && hostileWithin(pilot, abilityRange(s, ab) + WIDE_SHOT_MARGIN)) return false;
    // Knives circle us until an enemy is near.
    if (ab.orbit && gap >= ab.orbit.strikeRange && guard <= (projectileLifetime(s, ab) || Infinity)) return false;
    // One that we charge is worth letting go of a while after we start.
    return stoppedByShield(pilot, ab, sit, ab.holdCharge ? ab.holdCharge.maxTime * CHARGED_ENOUGH : 0);
  },
  want: (pilot, ab, sit, { slot, affordable }) => wantShot(pilot, slot, ab, sit, affordable),
};

/** Fire (or keep holding) a projectile weapon? */
function wantShot(pilot: AIPilot, slot: Slot, ab: ProjectileAbility, sit: Situation, affordable: boolean): boolean {
  const w = pilot.world,
    s = pilot.ship;
  const { enemy, distance } = sit;
  if (ab.holdCharge) return wantChargedShot(pilot, slot, ab, sit, affordable);
  if (ab.spawnAt === 'enemy') return affordable && !!enemy && distance < (ab.range ?? 0);
  if (ab.orbit) return affordable && !!enemy && distance < ORBIT_SHOT_DISTANCE;
  if (ab.explode?.hurtsOwner && enemy && distance < ab.explode.radius + s.r + OWN_BLAST_ROOM) return false; // too close to throw a nova
  if (ab.burstOnRelease) {
    // Hold while our crystal or storm flies; let go when it is next to the enemy.
    const mine = w.projectiles.find((p) => isOwn(p, s, ab));
    if (mine) return mine.age < mine.lifetime - BURST_BEFORE_END && !reached(pilot, mine, ab, enemy);
    // Our shot is gone but the key is still down: let go so the next press fires.
    if (s.heldProjectile[slot]) return false;
  }
  if (ab.tether && w.projectiles.some((p) => isOwn(p, s, ab))) return !s.prev[slot] && rockWouldHit(pilot, ab, enemy); // (a fresh press lets it fly)
  if (!enemy || !affordable) return false;
  if (ab.well?.coreRadius && distance < SINGULARITY_ROOM) return false; // it would pull us in as well
  if (ab.tether && s.tether) return false; // already hooked: save the energy
  if (ab.triggerRadius) return distance < MINE_DISTANCE;
  const range = abilityRange(s, ab);
  // A wide burst: fire when anything hostile is in its range.
  if (goesAllRound(ab)) return hostileWithin(pilot, range + WIDE_SHOT_MARGIN) || distance < range + enemy.r;
  if (hitsHarderSoon(pilot, distance) && s.energy < s.cfg.energy.max) return false; // the energy is worth more there, unless the battery is full
  return distance < range && wouldFindEnemy(pilot, ab, enemy, sit) && !bombsUs(pilot, ab, enemy);
}

/** Start to charge a shot that is fired when its key is let go, or go on charging it? */
function wantChargedShot(
  pilot: AIPilot,
  slot: Slot,
  ab: ProjectileAbility,
  sit: Situation,
  affordable: boolean,
): boolean {
  const s = pilot.ship,
    { enemy, distance } = sit,
    range = abilityRange(s, ab);
  if (s.holdCharge?.slot === slot) return !!enemy && !worthLettingGo(pilot, ab, s.holdCharge.t, enemy, sit);
  if (s.heldProjectile[slot]) return false;
  return affordable && !!enemy && distance < range * CHARGE_START_RANGES && sit.aimedWithin(CHARGE_START_AIM);
}

/** Has this shot charged for long enough (`t` seconds so far), and would it hit the enemy? */
const worthLettingGo = (pilot: AIPilot, ab: ProjectileAbility, t: number, enemy: Ship, sit: Situation): boolean =>
  t / ab.holdCharge!.maxTime >= CHARGED_ENOUGH &&
  sit.aimedWithin(sit.hitTolerance(pilot.minimumAim.chargedShot, enemy.r)) &&
  sit.distance < abilityRange(pilot.ship, ab) &&
  !stoppedByShield(pilot, ab, sit);

/** Would this shot, fired now, get to the enemy, as far as our aim goes? */
const wouldFindEnemy = (pilot: AIPilot, ab: ProjectileAbility, enemy: Ship, sit: Situation): boolean =>
  within(shotOff(pilot, ab, sit), shotTolerance(pilot, ab, enemy, sit)) ||
  (!!ab.aimsItself && enemy.cloak <= 0) ||
  willTrip(pilot, ab, enemy);

/** How far off the aim of this shot can be. */
function shotTolerance(pilot: AIPilot, ab: ProjectileAbility, enemy: Ship, sit: Situation): number {
  if (ab.homing) return HOMING_AIM;
  // A storm needn't hit: it is enough that it opens over the target.
  const size = ab.zone ? enemy.r + ab.zone.radius * STORM_OPEN_SHARE : enemy.r;
  return sit.hitTolerance(pilot.minimumAim.shot, size) + toRadians(ab.spread ?? degrees(0)) * SPREAD_TOLERANCE_SHARE;
}

/**
 * Is our crystal, storm or singularity where it should be let go: next to what it flies at (not a singularity), or (not a crystal) past it? That is the
 * enemy, or a decoy that draws the shot. While the enemy is cloaked, the shot flies on toward where it was.
 */
export function reached(pilot: AIPilot, shot: Projectile, ab: ProjectileAbility, enemy: Ship | null): boolean {
  const { arena } = pilot.world;
  const lure = aimTargetOf(pilot.world, pilot.ship, shot);
  const target = lure?.kind === 'drone' ? lure : enemy;
  if (!target) return false;
  const near = ab.zone ? ab.zone.radius * STORM_OPEN_SHARE : BURST_DISTANCE;
  // (One that opens a well should hit: it does its damage then, and opens there anyway.)
  if (!ab.well && arena.distance(shot, target) <= near + target.r) return true;
  const past = isPast(pilot, shot, target);
  // (Nor is a well past an enemy that draws away ahead of it: it would open on our own nose.)
  return ab.well
    ? past && !within(normAngle(arena.bearing(shot, target) - courseOf(shot)), QUARTER_TURN)
    : !!ab.zone && past;
}

/** Is this shot as near to its target as it will come, if both keep drifting as they do now? */
function isPast({ world: { arena } }: AIPilot, shot: Moving, target: Moving): boolean {
  const dx = arena.dx(shot, target),
    dy = arena.dy(shot, target);
  return timeOfClosestApproach(dx, dy, target.vx - shot.vx, target.vy - shot.vy) <= 0;
}

/** Does this pilot lead with this gun by itself, whatever its nose is turned for? Only at a level that leads exactly, and for a gun that has to be pointed. (A storm's lead is every level's: Situation.stormOff.) */
export function hasOwnLead(pilot: AIPilot, ab: Ability | undefined): ab is ProjectileAbility {
  return (
    pilot.level.leadsExactly &&
    ab?.type === 'projectile' &&
    !ab.homing &&
    !ab.sides?.length &&
    !ab.holdCharge &&
    !ab.zone &&
    !ab.orbit &&
    !ab.aimsItself &&
    !ab.triggerRadius &&
    ab.spawnAt !== 'enemy' &&
    !goesAllRound(ab)
  );
}

/** How far this gun is from where it should point: from its own lead, as its shots may be slower or faster than those of the weapon that the nose is turned for (a storm's: Situation.stormOff), or else from that one's. */
function shotOff(pilot: AIPilot, ab: ProjectileAbility, sit: Situation): Radians {
  if (ab.zone && sit.stormOff !== undefined) return sit.stormOff;
  return sit.target && hasOwnLead(pilot, ab) ? normAngle(pilot.leadFor(ab, sit.target) - pilot.ship.angle) : sit.aimOff;
}

/** Are we on our way in, to change there to a mode that hits harder? */
function hitsHarderSoon(pilot: AIPilot, distance: number): boolean {
  const s = pilot.ship,
    change = abilityOfType(s.cfg, 'transform');
  return !!change && !s.mode && change.damageMultiplier > 1 && distance >= dogfightDistance(s);
}

/** Would a rock that our claw whirls round us hit the enemy, let go now? */
function rockWouldHit(pilot: AIPilot, ab: ProjectileAbility, enemy: Ship | null): boolean {
  if (!enemy || enemy.cloak > 0) return false;
  const w = pilot.world;
  const rocks = whirledAsteroids(w, pilot.ship, ab),
    slowed = letGoShare(w, rocks);
  return rocks.some((a) => {
    const dx = w.arena.dx(a, enemy),
      dy = w.arena.dy(a, enemy),
      rvx = enemy.vx - a.vx * slowed,
      rvy = enemy.vy - a.vy * slowed;
    const t = timeOfClosestApproach(dx, dy, rvx, rvy);
    return t > 0 && t < ROCK_FLIGHT_MAX && separationAfter(dx, dy, rvx, rvy, t) < (a.r + enemy.r) * ROCK_AIM;
  });
}

/** Would this bomb, thrown now, pass near enough to the enemy for its proximity trigger, once we are out of its blast? */
export function willTrip(pilot: AIPilot, ab: ProjectileAbility, enemy: Ship): boolean {
  const near = proximityOf(ab);
  if (!near || ab.homing || ab.drift) return false;
  const w = pilot.world,
    s = pilot.ship,
    { arena } = w,
    step = BOMB_FORECAST_STEP;
  const bomb = thrownNow(pilot, ab),
    us = { x: s.x, y: s.y, vx: s.vx, vy: s.vy },
    them = { x: enemy.x, y: enemy.y, vx: enemy.vx, vy: enemy.vy },
    falls = !pilot.isTransport(enemy);
  for (let t = step; t < Math.min(projectileLifetime(s, ab) || Infinity, BOMB_LOOK_AHEAD_MAX); t += step) {
    w.integrate(bomb, { gravity: ab.gravity, seconds: step });
    flyOn(w, us, { gravity: true, seconds: step });
    flyOn(w, them, { gravity: falls, seconds: step });
    if (w.solidBodies().some((b) => lasts(b, t) && arena.touching({ ...bomb, r: ab.radius }, b))) return false;
    const clear = !ab.explode!.hurtsOwner || arena.distance(bomb, us) > ab.explode!.radius + s.r;
    if (clear && t > w.game.combat.projectileArmTime && arena.distance(bomb, them) < (near + enemy.r) * TRIP_AIM)
      return true;
  }
  return false;
}

/** Where a shot fired now would start, and how fast. (Takes it to leave the nose, straight ahead.) */
function thrownNow(pilot: AIPilot, ab: ProjectileAbility): Moving & { speed: number } {
  const s = pilot.ship,
    ownSpeed = ab.inheritVelocity ? (ab.inheritFraction ?? 1) : 0;
  return {
    ...pilot.world.arena.pointFrom(s, s.angle, s.r),
    vx: s.vx * ownSpeed + cos(s.angle) * ab.speed,
    vy: s.vy * ownSpeed + sin(s.angle) * ab.speed,
    speed: ab.speed,
  };
}

/**
 * Would the blast of this bomb, thrown now, catch us too? Either because an enemy can shoot it down on the
 * way, or because it meets something (or runs out of time) while we are near, if everything keeps drifting
 * as it does now. (Takes it to leave the nose, straight ahead. Its proximity trigger never catches us: it waits until we are clear.)
 */
export function bombsUs(pilot: AIPilot, ab: ProjectileAbility, enemy: Ship): boolean {
  if (!ab.explode?.hurtsOwner) return false;
  const shots = shotsThatStop(pilot, ab);
  // A shot that steers comes for us, so it crosses the bomb's path.
  return shots.some(steers) || enemyCanShootDown(pilot, ab, enemy) || blastCatchesUs(pilot, ab, shots);
}

/** Can shots stop this bomb? (Beams destroy any.) */
const canBeShot = (ab: ProjectileAbility): boolean => !!(ab.shootable || ab.stoppedByShots);

/** The enemy shots that would stop this bomb, or set it off, if they met. */
const shotsThatStop = ({ world, ship }: AIPilot, ab: ProjectileAbility): Projectile[] =>
  world.projectiles.filter(
    (p) =>
      isLoose(p) &&
      p.owner.side !== ship.side &&
      (canBeShot(ab) || p.destroysProjectiles || (!ab.fuse && (p.shootable || p.stoppedByShots))),
  );

/** Is there an enemy, this one or another near enough to where it would go off, that can shoot this bomb down? */
function enemyCanShootDown(pilot: AIPilot, ab: ProjectileAbility, enemy: Ship): boolean {
  const { arena } = pilot.world;
  return pilot
    .visibleEnemies()
    .some((e) =>
      gunsBear(pilot, e, e === enemy ? undefined : arena.distance(pilot.ship, e) - ab.explode!.radius, !canBeShot(ab)),
    );
}

/** Something in the forecast of a bomb that would set it off: how near its middle, and for how many seconds yet. */
interface Obstacle extends Moving {
  speed?: number;
  reach: number;
  left: number;
  falls: boolean;
  ship: boolean;
}

/** Would this bomb go off near us, on the first of all there is in its way (these `shots` too), or at the end of its time? */
function blastCatchesUs(pilot: AIPilot, ab: ProjectileAbility, shots: readonly Projectile[]): boolean {
  const w = pilot.world,
    s = pilot.ship;
  const bomb = thrownNow(pilot, ab),
    us = { x: s.x, y: s.y, vx: s.vx, vy: s.vy },
    inTheWay = obstacles(pilot, ab, shots),
    walls = w.walls.filter((wall) => wall.owner.side !== s.side);
  const step = BOMB_FORECAST_STEP,
    lookAhead = Math.min(projectileLifetime(s, ab), BOMB_LOOK_AHEAD_MAX);
  for (let t = 0, stopped = false; t < lookAhead && !stopped; t += step) {
    stopped =
      inTheWay.some((b) => t <= b.left && meetsSoon(pilot, bomb, b)) ||
      walls.some((wall) => t <= wall.t && wallDist(w, wall, bomb) < ab.radius + SHOT_TOUCH_ROOM);
    w.integrate(bomb, { gravity: ab.gravity, seconds: step });
    flyOn(w, us, { gravity: true, seconds: step });
    for (const b of inTheWay) {
      if (b.ship) flyOn(w, b, { gravity: b.falls, seconds: step });
      else w.integrate(b, { gravity: b.falls, seconds: step });
    }
  }
  return w.arena.distance(bomb, us) < ab.explode!.radius + s.r + OWN_BLAST_ROOM;
}

/** All that this bomb could go off on, as it is now: bodies, these `shots` and clouds of flak, and unless it is on a timer, and flies on through those, enemies and rocks. */
function obstacles({ world: w, ship: s }: AIPilot, ab: ProjectileAbility, shots: readonly Projectile[]): Obstacle[] {
  const drifting = (
    b: Moving & { speed?: number },
    r: number,
    { falls, left = Infinity, isShip = false }: { falls: boolean; left?: number; isShip?: boolean },
  ) => ({
    speed: b.speed,
    x: b.x,
    y: b.y,
    vx: b.vx,
    vy: b.vy,
    reach: r + ab.radius,
    falls,
    left,
    ship: isShip,
  });
  return [
    ...w.solidBodies().map((b) => drifting(b, b.r, { falls: false, left: b.kind === 'well' ? b.t : Infinity })),
    ...shots.map((p) =>
      drifting(p, p.r + SHOT_TOUCH_ROOM, { falls: p.gravity, left: p.lifetime ? p.lifetime - p.age : Infinity }),
    ),
    ...w.zones
      .filter((z) => z.shredsProjectiles && z.owner.side !== s.side)
      .map((z) => drifting(z, z.radius, { falls: false, left: z.t })),
    ...(ab.fuse ? [] : w.hostileTargets(s)).map((b) =>
      drifting(b, b.r, {
        falls: b.kind === 'ship' || (b.kind === 'drone' && b.type === 'decoy'),
        isShip: b.kind === 'ship',
      }),
    ), // other drones fly
    ...(ab.fuse ? [] : w.solidAsteroids()).map((a) => drifting(a, a.r, { falls: true })),
  ];
}

/** Do they touch within the next step of the forecast? (A fast shot can be past it by the end of one.) */
function meetsSoon({ world: { arena } }: AIPilot, bomb: Moving, b: Obstacle): boolean {
  const dx = arena.dx(bomb, b),
    dy = arena.dy(bomb, b),
    rvx = b.vx - bomb.vx,
    rvy = b.vy - bomb.vy;
  const nearest = clamp(timeOfClosestApproach(dx, dy, rvx, rvy), 0, BOMB_FORECAST_STEP);
  return separationAfter(dx, dy, rvx, rvy, nearest) < b.reach;
}

/** Can the enemy hit something coming from us without turning far? It can turn its guns that far (or its nose) in the time a bomb takes to get clear of us. With `distance`, only what reaches that far counts, and with `beamsOnly`, only beams, which destroy any shot. */
function gunsBear(pilot: AIPilot, enemy: Ship, distance?: number, beamsOnly = false): boolean {
  const offNose = normAngle(pilot.world.arena.bearing(enemy, pilot.ship) - enemy.angle);
  const bears = (side: Degrees) => within(normAngle(offNose - toRadians(side)), GUNS_AWAY);
  return [enemy.cfg.primary, enemy.cfg.secondary].some((ab) => {
    if (beamsOnly && !isBeam(ab) && !burns(ab)) return false;
    if (distance !== undefined && (ab?.type === 'area' ? ab.radius : abilityReach(enemy, ab) || -Infinity) < distance)
      return false;
    if (ab?.type === 'beam' && ab.autoAim) return true;
    if (ab?.type === 'area' && ab.subvert) return true; // it turns the bomb round
    if (ab?.type === 'projectile' && goesAllRound(ab)) return true;
    return ab?.type === 'projectile' && !!ab.sides?.length ? ab.sides.some(bears) : bears(degrees(0));
  });
}

/** Is there a shot or drone this near to clear away? (Not a claw: that is on its ship's chain.) */
function wantFlak(pilot: AIPilot, within: number): boolean {
  const w = pilot.world,
    s = pilot.ship,
    near = (e: Point) => w.arena.distance(s, e) < within;
  return (
    w.projectiles.some((p) => isLoose(p) && !p.tether && p.owner.side !== s.side && near(p)) ||
    w.drones.some((d) => isExposed(d) && d.owner.side !== s.side && near(d))
  );
}

/** Would a shot at our target, this many seconds from now, do its harm while the enemy's shield is still up? (Not if we aim at a decoy.) */
function stoppedByShield(pilot: AIPilot, ab: ProjectileAbility, sit: Situation, wait = 0): boolean {
  const { enemy, target } = sit;
  if (!enemy || ab.tether || ab.well) return false;
  // A bomb on a timer goes off at the end of it, whatever it meets.
  if (ab.fuse || ab.spawnAt === 'enemy')
    return (
      (target === enemy || ab.spawnAt === 'enemy') &&
      guardLeft(enemy) > wait + (projectileLifetime(pilot.ship, ab) || Infinity)
    );
  return target === enemy && guardLeft(enemy) > wait + flightTime(pilot, ab, enemy);
}

/** How long a shot fired straight at this enemy takes to get to it, or to where its trigger goes off, if we both keep drifting as we do now. */
export function flightTime(pilot: AIPilot, ab: ProjectileAbility, enemy: Ship): number {
  const trips = timeToReach(pilot, ab, enemy, tripsFrom(ab));
  if (!proximityOf(ab) || !ab.explode?.hurtsOwner) return trips;
  // Its trigger waits until we are out of the blast, unless it touches the enemy first.
  const clear = ab.explode.radius / Math.max(1, ab.speed);
  return Math.max(trips, Math.min(clear, timeToReach(pilot, ab, enemy, 0)));
}

/** How long until a shot fired straight at this enemy is this near its hull. */
function timeToReach(pilot: AIPilot, ab: ProjectileAbility, enemy: Ship, near: number): number {
  const { arena } = pilot.world,
    s = pilot.ship;
  const dx = arena.dx(s, enemy),
    dy = arena.dy(s, enemy),
    distance = Math.max(1, hypot(dx, dy));
  const gap = Math.max(0, distance - s.r - enemy.r - near);
  const fleeing = speedToward(enemy.vx, enemy.vy, dx, dy, distance);
  const launch =
    ab.speed + (ab.inheritVelocity ? speedToward(s.vx, s.vy, dx, dy, distance) * (ab.inheritFraction ?? 1) : 0);
  const engine = ab.homing ?? ab.drift;
  const start = ab.homing ? Math.min(launch, ab.homing.maxSpeed) : launch; // (a mine may start faster than its engine could push it)
  if (!engine || engine.acceleration <= 0 || start >= engine.maxSpeed) return gap / Math.max(1, start - fleeing);
  // One with an engine speeds up to its top speed, and then keeps that.
  const speedingUp = (engine.maxSpeed - start) / engine.acceleration;
  const covered = ((start + engine.maxSpeed) / 2 - fleeing) * speedingUp;
  if (covered < gap) return speedingUp + (gap - covered) / Math.max(1, engine.maxSpeed - fleeing);
  const closing = start - fleeing; // gap = closing * t + acceleration / 2 * t * t
  return (Math.sqrt(closing * closing + 2 * engine.acceleration * gap) - closing) / engine.acceleration;
}
