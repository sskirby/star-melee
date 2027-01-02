// How the Dominion's flagship fights (FittedShip.flagship): a ship several times the size of the others, in parts (src/sim/ship/flagship-hull.ts).
//
// The fight has three phases. In the first the flagship is behind its shield for as long as it has escorts, and only its
// nose gun fires. In the second the shield is down and all its guns fire. Once it is badly damaged, the shield comes back
// for a moment, and then it launches fighters from its hangar, if that is still there, and tries to ram.

import type { FlagshipFit } from '../../config/mission-types.ts';
import type { SummonAbility } from '../../config/types.ts';
import { degrees, normAngle, times, toRadians, turnIn, turned, within } from '../../maths/angles.ts';
import type { Radians } from '../../maths/angles.ts';
import { drain } from '../../maths/curves.ts';
import { aimAgainstDrift, turnToward } from '../space/motion.ts';
import type { Point } from '../space/motion.ts';
import type { Ray } from '../space/ray.ts';
import { clearLength, isCloaked } from '../world/bodies.ts';
import type { Part, Ship } from '../world/entities.ts';
import { PARTS } from '../world/parts.ts';
import type { World } from '../world/world.ts';
import { changePhase, fitFlagship, moveParts, partsOf } from '../ship/flagship-hull.ts';
import { spawnProjectile } from '../projectile/projectile.ts';
import { shootAlong, fromNose } from '../beam/beam.ts';
import { summon } from '../abilities/summon.ts';

/** How far behind its middle the hull ends. */
export const STERN = 0.75;

/** How far to each side of the way it faces a battery can fire: it can't hit what is right behind the flagship. */
const BATTERY_ARC = toRadians(degrees(85));
/** The nose gun starts to aim once it points this close to its target. */
const ON_TARGET = toRadians(degrees(6));

/** One step of every flagship, once the ships have moved: its phases, its guns and its hangar. */
export function advanceFlagships(world: World): void {
  for (const s of world.ships) if (s.alive && s.cfg.flagship && !s.flagship) fitFlagship(world, s);
  moveParts(world);
  for (const s of world.ships) {
    if (!s.alive || !s.flagship) continue;
    s.flagship.ram = drain(s.flagship.ram, world.dt);
    changePhase(world, s);
    if (s.status.shutdown > 0) {
      for (const p of partsOf(world, s)) p.aim = 0;
      continue;
    }
    for (const p of partsOf(world, s)) {
      const { kind } = PARTS[p.name];
      if (kind === 'nose' && s.flagship.phase < 3) aimNose(world, s, p);
      else if (kind === 'nose') p.aim = 0;
      else if (kind === 'battery' && s.flagship.phase > 1) fireBattery(world, s, p);
      else if (kind === 'hangar' && s.flagship.phase === 3) launchFighters(world, s);
    }
  }
}

/** The nearest enemy that this part can see, if its gun turns no further than `arc` from `middle`. */
function targetOf(world: World, p: Part, middle: Radians, arc: number, range: number): Ship | null {
  let best: Ship | null = null,
    nearest = range;
  for (const t of world.ships) {
    if (!t.alive || t.side === p.side || isCloaked(t) || !within(normAngle(world.arena.bearing(p, t) - middle), arc))
      continue;
    const d = world.arena.distance(p, t) - t.r;
    if (d < nearest) {
      nearest = d;
      best = t;
    }
  }
  return best;
}

/** The nose gun follows an enemy that is ahead, shows where it will fire for a while, and then fires a heavy beam there. */
function aimNose(world: World, s: Ship, p: Part): void {
  const { nose } = s.cfg.flagship!,
    { dt } = world,
    arc = toRadians(times(nose.arc, 0.5));
  const enemy = targetOf(world, p, s.angle, arc, nose.range);
  const withoutEnemy = p.aim > 0 ? p.angle : s.angle; // (once it aims it fires, whoever has got away)
  const wanted = enemy ? world.arena.bearing(p, enemy) : withoutEnemy;
  const off = normAngle(wanted - p.angle);
  p.angle = turnToward(p.angle, wanted, turnIn(p.aim > 0 ? nose.aimTurnRate : nose.turnRate, dt));
  keepInArc(p, s.angle, arc);
  if (p.aim > 0) {
    aimNoseThenFire(world, s, p);
    return;
  }
  p.rest = drain(p.rest, dt);
  if (p.rest > 0 || !enemy || !within(off, ON_TARGET) || s.energy < nose.energyCost) return;
  world.useEnergy(s, nose.energyCost);
  p.aim = nose.aimSeconds;
}

/** A gun turns no further than `arc` from `middle`, also as the ship turns under it. */
function keepInArc(p: Part, middle: Radians, arc: Radians): void {
  const swung = normAngle(p.angle - middle);
  if (!within(swung, arc)) p.angle = turned(middle, times(arc, Math.sign(swung)));
}

/** The nose gun shows where it will fire, and then fires there. */
function aimNoseThenFire(world: World, s: Ship, p: Part): void {
  p.aim = drain(p.aim, world.dt);
  if (p.aim > 0) return;
  const { damage, range, width, color, restSeconds } = s.cfg.flagship!.nose;
  p.rest = restSeconds;
  shootAlong(world, s, { damage, range, width, color, look: 'ion', pierces: false }, partLine(world, p), p.angle);
}

/** The line that the nose gun's beam would go along now, from its muzzle. */
export const partLine = (world: World, p: Part): Ray => fromNose(world, p, p.angle);
/** How far that beam gets: the central body stops it. */
export const partReach = (world: World, p: Part): number => {
  const { range } = p.owner.cfg.flagship!.nose;
  return clearLength(world, partLine(world, p), range);
};
/** Could that beam hit a thing here, with `room` round it? */
export const isInNoseLine = (world: World, p: Part, { x, y, r }: Point & { r: number }, room: number): boolean =>
  p.alive &&
  p.aim > 0 &&
  partLine(world, p).entry({ x, y }, r + p.owner.cfg.flagship!.nose.width / 2 + room, partReach(world, p)) !== null;

/** A battery fires a fan of bolts at the nearest enemy on its side of the ship. */
function fireBattery(world: World, s: Ship, p: Part): void {
  const { battery: b } = s.cfg.flagship!,
    middle = facingOf(s, p);
  const enemy = targetOf(world, p, middle, BATTERY_ARC, b.range);
  p.rest = drain(p.rest, world.dt);
  p.angle = enemy
    ? aimAgainstDrift(world.arena.dx(p, enemy), world.arena.dy(p, enemy), s.vx - enemy.vx, s.vy - enemy.vy, b.speed)
    : middle;
  if (!enemy || p.rest > 0 || s.energy < b.energyCost) return;
  world.useEnergy(s, b.energyCost);
  p.rest = b.every;
  fireFan(world, s, p);
}

/** The middle of what a battery can fire at. */
const facingOf = (s: Ship, p: Part): Radians => turned(s.angle, toRadians(degrees(PARTS[p.name as 'port'].faces)));

/** A battery's bolts, spread round the way it points. */
function fireFan(world: World, s: Ship, p: Part): void {
  const { battery: b } = s.cfg.flagship!;
  for (let i = 0; i < b.shots; i++) {
    const a = turned(p.angle, times(toRadians(b.spread), b.shots > 1 ? i / (b.shots - 1) - 0.5 : 0));
    spawnProjectile(world, s, {
      ...world.arena.pointFrom(p, a, p.r * 0.6),
      angle: a,
      speed: b.speed,
      vx: s.vx,
      vy: s.vy,
      noFriendly: true,
      ab: {
        damage: b.damage,
        radius: 4,
        lifetime: b.range / b.speed,
        color: b.color,
        look: 'bolt',
        gravity: false,
        mass: 0,
      },
    });
  }
  world.emit({ type: 'ability', id: s.id, slot: 'primary', ability: 'projectile', look: 'bolt' });
}

function launchFighters(world: World, s: Ship): void {
  const f = s.flagship!,
    { hangar } = s.cfg.flagship!;
  f.launch = drain(f.launch, world.dt);
  if (f.launch > 0) return;
  f.launch = hangar.every;
  const count = Math.min(hangar.count, hangar.maxActive - countFighters(world, s));
  if (count > 0) summon(world, s, fighters(s.cfg.flagship!, count));
}

/** What the hangar launches, as an ability: this many fighters at once. */
function fighters(
  { hangar: { crew, seconds, speed, turnRate, damage, fireCooldown, color } }: FlagshipFit,
  count: number,
): SummonAbility {
  return {
    type: 'summon',
    energyCost: 0,
    drone: 'fighter',
    count,
    maxActive: 0,
    droneCrew: crew,
    droneLifetime: seconds,
    droneRadius: 7,
    speed,
    turnRate,
    damage,
    fireCooldown,
    drainPerSecond: 0,
    drainTotal: 0,
    crewPerSecond: 0,
    boardTime: 0,
    captives: false,
    crewFromShip: false,
    recall: false,
    color,
  };
}

/** How many fighters it has out. (Those that were subverted are the enemy's.) */
const countFighters = (world: World, s: Ship): number =>
  world.drones.filter((d) => d.alive && d.type === 'fighter' && d.owner === s).length;
