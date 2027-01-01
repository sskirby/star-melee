// What a ship leaves behind it by itself: the mines and the fire that upgrades and signatures give it (Gear in src/config/types.ts).

import type { Gear } from '../../config/types.ts';
import { HALF_TURN, turned } from '../../maths/angles.ts';
import { drain } from '../../maths/curves.ts';
import type { Point } from '../space/motion.ts';
import type { Ship } from '../world/entities.ts';
import type { World } from '../world/world.ts';
import { spawnProjectile } from '../projectile/projectile.ts';
import type { ProjectileLaunch } from '../projectile/projectile.ts';

/** The colour of the mines that a ship leaves. */
export const MINE_COLOR = '#ffb347';
const MINE_RADIUS = 9;
const FIRE_COLOR = '#ff7a2a';

/** How far behind the hull a mine or a bit of fire is left. */
const BEHIND = 10;

/** Each step of a ship with gear, once it has moved: its timers, and the fire behind its engine. */
export function advanceGear(world: World, s: Ship): void {
  const g = s.gear!,
    { hotExhaust: fire } = s.cfg.gear!;
  g.mine = drain(g.mine, world.dt);
  g.fire = drain(g.fire, world.dt);
  if (!fire || !s.thrusting || g.fire > 0) return;
  g.fire = fire.every;
  leaveFire(world, s, fire);
}

/** A patch of burning exhaust is left behind the ship, where it stays until it has burnt out. */
function leaveFire(world: World, s: Ship, fire: NonNullable<Gear['hotExhaust']>): void {
  const at = behind(world, s, fire.radius);
  world.add(world.zones, {
    id: world.nextId++,
    kind: 'zone',
    owner: s,
    ...at,
    vx: 0,
    vy: 0,
    look: 'fire',
    radius: fire.radius,
    dps: 0,
    damage: fire.damage,
    shredsProjectiles: false,
    t: fire.lifetime,
    duration: fire.lifetime,
    acc: {},
    hit: {},
    color: FIRE_COLOR,
    alive: true,
  });
}

/** The point behind the ship where something this big just clears its hull. */
const behind = (world: World, s: Ship, radius: number): Point =>
  world.arena.pointFrom(s, s.angle, -(s.r + radius + BEHIND));

/** The ship used its special: it leaves a mine where it was, unless its last is too recent. The mine hangs there. */
export function layMine(world: World, s: Ship): void {
  const mine = s.cfg.gear?.mineLayer;
  if (!mine || s.gear!.mine > 0) return;
  const at = behind(world, s, MINE_RADIUS);
  if (!world.clearOfSolidBodies(at, MINE_RADIUS)) return; // (no room between the two)
  s.gear!.mine = mine.every;
  const ab: ProjectileLaunch['ab'] = {
    damage: mine.damage,
    radius: MINE_RADIUS,
    lifetime: mine.lifetime,
    triggerRadius: mine.triggerRadius,
    color: MINE_COLOR,
    look: 'mine',
    gravity: false,
    mass: 0,
    shootable: true,
  };
  spawnProjectile(world, s, { ...at, angle: turned(s.angle, HALF_TURN), speed: 0, ab, noFriendly: true });
}
