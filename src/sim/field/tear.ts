// The tears a teleport leaves, and the way back through one.

import type { TearConfig } from '../../config/abilities/maneuver.ts';
import type { TeleportAbility } from '../../config/abilities/teleport.ts';
import type { Point } from '../space/motion.ts';
import type { Ship, Zone } from '../world/entities.ts';
import type { World } from '../world/world.ts';

/** Seconds a tear takes to close, also when a newer one takes its place. */
export const TEAR_CLOSES = 0.35;

/** Tear spacetime open where the ship is. The oldest of its tears closes if there would be too many. */
export function tearOpen(world: World, s: Ship, tear: TearConfig): void {
  const open = world.zones.filter((z) => z.pace !== undefined && z.owner === s && z.t > TEAR_CLOSES);
  for (const z of open.slice(0, Math.max(0, open.length + 1 - tear.most))) z.t = TEAR_CLOSES;
  world.add(world.zones, {
    id: world.nextId++,
    kind: 'zone',
    owner: s,
    x: s.x,
    y: s.y,
    vx: 0,
    vy: 0,
    look: 'tear',
    radius: tear.radius,
    dps: 0,
    damage: 0,
    shredsProjectiles: false,
    pace: tear.pace,
    t: tear.duration,
    duration: tear.duration,
    acc: {},
    hit: {},
    color: tear.color,
    alive: true,
  });
}

/** How much wider than the ship the mark of its way back is. */
const WAY_BACK_SIZE = 1.5;

/** The place that this ship may still teleport back to with this ability (wayBack), if there is one. */
export const wayBackOf = (world: World, s: Ship, ab: TeleportAbility): Zone | undefined =>
  ab.wayBack > 0 ? world.zones.find((z) => z.alive && z.look === 'wayBack' && z.owner === s) : undefined;

/** Leave a way back open here for a while, in place of any other. */
export function openWayBack(world: World, s: Ship, at: Point, ab: TeleportAbility): void {
  for (const z of world.zones) if (z.look === 'wayBack' && z.owner === s) z.alive = false;
  world.add(world.zones, {
    id: world.nextId++,
    kind: 'zone',
    owner: s,
    x: at.x,
    y: at.y,
    vx: 0,
    vy: 0,
    look: 'wayBack',
    radius: s.r * WAY_BACK_SIZE,
    dps: 0,
    damage: 0,
    shredsProjectiles: false,
    t: ab.wayBack,
    duration: ab.wayBack,
    acc: {},
    hit: {},
    color: ab.color,
    alive: true,
  });
}
