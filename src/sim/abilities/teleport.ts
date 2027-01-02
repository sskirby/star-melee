// Teleports that take a moment to spool up, and the teleport back.

import type { Color, ImprobabilityAbility, Slot, TeleportAbility } from '../../config/types.ts';
import type { Radians } from '../../maths/angles.ts';
import type { Point } from '../space/motion.ts';
import type { Ship, Zone } from '../world/entities.ts';
import { onceAllHaveActed } from '../world/turns.ts';
import type { World } from '../world/world.ts';
import { endSalvos } from '../ship/status.ts';
import { enemyToSeek } from '../ship/targets.ts';
import { openWayBack, wayBackOf } from '../field/tear.ts';
import { layMine } from './gear.ts';

/** The teleport drive starts up: the ship teleports once it is ready (switchOn, src/sim/turn/turn.ts). */
export function spoolUp(world: World, s: Ship, ab: TeleportAbility): void {
  endSalvos(s);
  s.spool = { ab, t: ab.spoolTime ?? 0 };
  world.emit({ type: 'spool', id: s.id, x: s.x, y: s.y, time: ab.spoolTime ?? 0, color: ab.color });
}

/** Put a ship somewhere else at once. A light wall it is laying starts afresh there, rather than stretching across the teleport. */
export function teleportTo(s: Ship, to: Point): void {
  s.x = to.x;
  s.y = to.y;
  s.wallLast = null;
}

/** Put a ship where its teleport goes, once the others have worked out theirs. */
function land(
  world: World,
  s: Ship,
  to: Point,
  color: Color,
  by: TeleportAbility | ImprobabilityAbility,
  { open = true }: { open?: boolean } = {},
): void {
  onceAllHaveActed(world, () => {
    const { x: fromX, y: fromY } = s;
    if (by.type === 'teleport' && by.wayBack > 0 && open) openWayBack(world, s, s, by);
    teleportTo(s, to);
    world.emit({ type: 'teleport', id: s.id, fromX, fromY, x: s.x, y: s.y, color, by });
  });
}

/** Where a teleport to behind something at `at`, its nose at `angle`, lands; null if that is too near the central body or a singularity. */
export function spotBehind(world: World, s: Ship, at: Point, angle: Radians, back: number): Point | null {
  const spot = world.arena.pointFrom(at, angle, -back);
  return world.clearOfSolidBodies(spot, s.r + 30) ? spot : null;
}

/** Teleport somewhere else, as `ab` says; `by` is the ability that did it. A cloaked enemy is not there to teleport behind, or away from. */
export function teleport(world: World, s: Ship, ab: TeleportSpec, by: TeleportAbility | ImprobabilityAbility): void {
  const enemy = enemyToSeek(world, s);
  if (ab.destination === 'behindEnemy' && enemy) {
    // To just behind the enemy. The ship keeps its own velocity and facing, so a teleport that isn't set up drifts out of place, or points the wrong way.
    const spot = spotBehind(world, s, enemy, enemy.angle, ab.behindDistance ?? 220);
    if (spot) {
      land(world, s, spot, ab.color, by);
      return;
    }
  }
  land(world, s, spotAwayFrom(world, s, enemy, ab.minDistanceFromEnemy ?? 0) ?? s, ab.color, by);
}

/** A random spot clear of the central body and singularities, at least `apart` from the enemy. Of some tries, the farthest from it if none is. */
function spotAwayFrom(world: World, s: Ship, enemy: Ship | null, apart: number): Point | null {
  let best: Point | null = null,
    bestScore = -Infinity;
  for (let i = 0; i < 40; i++) {
    const c = {
      x: world.rng.range(-world.arena.width / 2, world.arena.width / 2),
      y: world.rng.range(-world.arena.height / 2, world.arena.height / 2),
    };
    if (!world.clearOfSolidBodies(c, s.r + 120)) continue;
    const de = enemy ? world.arena.distance(c, enemy) : Infinity;
    const ok = de >= apart;
    const score = (ok ? 1e6 : 0) + Math.min(de, 5000) - i;
    if (score > bestScore) {
      bestScore = score;
      best = c;
    }
    if (ok) break;
  }
  return best;
}

/** Spool the drive up to teleport back to where the last teleport set off from. The way stays open until then. */
export function spoolBack(world: World, s: Ship, way: Zone, slot: Slot, ab: TeleportAbility): void {
  endSalvos(s);
  if (slot === 'secondary') layMine(world, s);
  s.cd[slot] = world.repeatInterval[slot];
  way.t = Math.max(way.t, ab.spoolTime + 2 * world.dt);
  s.spool = { ab, t: ab.spoolTime, back: { x: way.x, y: way.y } };
  world.emit({ type: 'spool', id: s.id, x: s.x, y: s.y, time: ab.spoolTime, color: ab.color });
}

/** Come out where the last teleport set off from: right beside it, if there is a singularity by now. The ship keeps its own velocity and facing, as ever, and the way is closed. */
export function teleportBack(world: World, s: Ship, ab: TeleportAbility, to: Point): void {
  const way = wayBackOf(world, s, ab);
  if (way) way.alive = false;
  land(world, s, outOfSolidBodies(world, s, to), ab.color, ab, { open: false });
}

/** The spot itself, or one right beside the central body or singularity that the ship would be inside there. */
function outOfSolidBodies(world: World, s: Ship, spot: Point): Point {
  const inside = world.solidBodies().find((b) => world.arena.distance(spot, b) <= b.r + s.r);
  return inside ? world.arena.pointFrom(inside, world.arena.bearing(inside, spot), inside.r + s.r + 10) : spot;
}

/** Where a teleport goes (a teleport drive, or an improbable teleport). */
type TeleportSpec = Pick<TeleportAbility, 'destination' | 'color'> & Partial<Omit<TeleportAbility, 'type'>>;
