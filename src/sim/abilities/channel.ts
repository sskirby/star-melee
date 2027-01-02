// Abilities that go on for as long as the key is held: burning, a tractor beam, laying a light wall.

import type { ChannelAbility, Slot } from '../../config/types.ts';
import { radians, turned } from '../../maths/angles.ts';
import type { Radians } from '../../maths/angles.ts';
import { exp, hypot } from '../../maths/trig.ts';
import { kick } from '../space/motion.ts';
import type { Ship } from '../world/entities.ts';
import { onceAllHaveActed } from '../world/turns.ts';
import type { World } from '../world/world.ts';
import { hasEnergyFor, refuse } from '../ship/energy.ts';
import { statMultiplier } from '../ship/engine.ts';
import { decloak } from '../ship/status.ts';
import { enemyToSeek } from '../ship/targets.ts';
import { fireBeam } from '../beam/beam.ts';
import { HELD_LOOK, trackedTarget } from '../beam/targets.ts';
import { layMine } from './gear.ts';

/**
 * Held abilities, which drain energy for as long as the key is down: a light
 * wall laid behind the ship (trail), a burning beam (damagePerSecond), or a
 * tractor beam or stasis web. A battery that can't pay for a step cuts the ability
 * out. A key still held brings it back once there is combat.heldRestartSeconds of
 * drain in the battery (or it is full), so it doesn't flicker on every drop of
 * regen; a fresh press (`pressed`: the key went down on this step) brings it back on
 * whatever there is. A ship with one in each slot runs one at a time (see `attack` in src/sim/turn/turn.ts).
 */
export function channel(world: World, s: Ship, ab: ChannelAbility, slot: Slot, held: boolean, pressed: boolean): void {
  const running = s.channel === ab; // rather than the other slot's
  if (running) {
    s.channel = null;
    s.tractorTarget = null;
  }
  const cost = ab.drainPerSecond * world.dt;
  if (pressed && !hasEnergyFor(s, ab)) refuse(world, s, slot, { pressed: true });
  if (pressed || canRestart(world, s, ab)) s.ranDry[slot] = false;
  if (held && s.energy < cost) s.ranDry[slot] = true;
  if (!held || s.ranDry[slot]) return;
  world.useEnergy(s, cost);
  if (!running) s.wallLast = s.channelBounce = null; // a wall and a bank shot start afresh
  s.channel = ab;
  if (slot === 'secondary') layMine(world, s);
  s.tractorTarget = null;
  if (ab.trail) layWall(world, s, ab);
  else if (ab.damagePerSecond > 0) burn(world, s, ab);
  else tractor(world, s, ab);
}

/** Is there the energy for a held ability that ran the battery dry to start again under a key still down? */
const canRestart = (world: World, s: Ship, ab: ChannelAbility): boolean =>
  s.energy >= Math.min(s.cfg.energy.max, ab.drainPerSecond * world.heldRestartSeconds);

/** A held beam burns whatever is in front of the ship, as long as it is held. One that tracks (trackArc) swings to stay on an enemy there. */
function burn(world: World, s: Ship, ab: ChannelAbility): void {
  if (s.cloak > 0) onceAllHaveActed(world, () => decloak(world, s));
  const whole = payOutDamage(world, s, ab);
  const { type: _, ...beam } = ab;
  s.channelAim = trackedTarget(world, s, ab)?.aim ?? radians(0);
  let bounced = false;
  const onBounce = (angle: Radians, length: number, on: number | null) => {
    bounced = true;
    // (The same object for as long as it bounces, which is what is drawn between steps.)
    s.channelBounce = Object.assign(s.channelBounce ?? {}, { angle, length, on });
  };
  s.channelLength = fireBeam(
    world,
    s,
    { ...beam, look: beam.look ?? HELD_LOOK, damage: 1 },
    turned(s.angle, s.channelAim),
    {
      mult: whole,
      emit: false,
      onBounce,
      onStop: (on) => {
        s.channelOn = on;
      },
    },
  );
  if (!bounced) s.channelBounce = null;
}

/**
 * The damage a held beam does in this step. It is paid out in whole crew as it builds up. What is left over on release
 * counts toward the next press, so that short presses are worth the energy they take.
 */
function payOutDamage(world: World, s: Ship, ab: ChannelAbility): number {
  s.channelAcc += ab.damagePerSecond * statMultiplier(s, 'damageMultiplier') * world.dt;
  const whole = Math.floor(s.channelAcc);
  s.channelAcc -= whole;
  return whole;
}

/** A tractor beam or stasis web: lock on to the enemy in range and pull it in (pullForce), slow it (drag) or both. */
function tractor(world: World, s: Ship, ab: ChannelAbility): void {
  const t = enemyToSeek(world, s);
  if (!t) return;
  const dx = world.arena.dx(t, s),
    dy = world.arena.dy(t, s);
  const d = hypot(dx, dy);
  if (d > ab.range || d < s.r + t.r + 5) return;
  s.tractorTarget = t;
  const { vx, vy } = t;
  onceAllHaveActed(world, () => {
    // Stasis web: the target loses speed as if it flew through syrup.
    if (ab.drag) kick(t, vx, vy, exp(-ab.drag * world.dt) - 1);
    if (!ab.pullForce) return;
    // (dx, dy) points from the target to the ship: the target is drawn along it,
    // and by Newton's third law the puller is tugged the other way.
    kick(t, dx / d, dy / d, (ab.pullForce / t.mass) * world.dt);
    kick(s, dx / d, dy / d, -(ab.pullForce / s.mass) * world.dt);
  });
}

/**
 * A light wall (channel with trail {duration, damage}): while held, the ship
 * lays a glowing wall behind it. Enemy ships that fly through take `damage`,
 * enemy projectiles and drones that hit it are destroyed, and that stretch of wall
 * goes with them.
 */
export function layWall(world: World, s: Ship, ab: ChannelAbility): void {
  const tr = ab.trail!;
  const { x: sx, y: sy } = world.arena.pointFrom(s, s.angle, -s.r); // the ship's tail
  if (!s.wallLast) {
    s.wallLast = [sx, sy];
    return;
  }
  const [lx, ly] = s.wallLast;
  const dx = world.arena.shortX(sx - lx),
    dy = world.arena.shortY(sy - ly);
  if (hypot(dx, dy) < (tr.spacing ?? 14)) return;
  world.add(world.walls, {
    id: world.nextId++,
    kind: 'wall',
    owner: s,
    x: lx,
    y: ly,
    dx,
    dy,
    t: tr.duration,
    duration: tr.duration,
    damage: tr.damage,
    color: ab.color,
    alive: true,
  });
  s.wallLast = [sx, sy];
}
