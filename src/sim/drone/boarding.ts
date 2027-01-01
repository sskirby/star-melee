// Drones that go onto a hull: leeches, and parties that board a ship and bring their crew home.

import { angleOf, toRadians } from '../../maths/angles.ts';
import { setCourse } from '../space/motion.ts';
import type { Drone, Ship } from '../world/entities.ts';
import type { World } from '../world/world.ts';
import { damageShip, isGuarded } from '../ship/hull.ts';
import { holdOn, placeOn } from '../ship/limpets.ts';
import { destroyDrone } from './drone.ts';
import { nearestFirst } from './fighting.ts';
import { clearOfHull, wayOffSolidBodies } from './flying.ts';

/** Latch on to the hull here. */
export function latchTo(world: World, d: Drone, s: Ship): void {
  [d.offX, d.offY] = holdOn(world, s, d);
}

/** A limpet's work is done as it touches a hull: it becomes a part of that ship, whatever happens to the one that sent it, until a flare or a jet burns it off or an asteroid hits it. A shield, or a hull that is full of them, throws it off. */
export function clampOn(world: World, d: Drone, s: Ship): void {
  const does = d.ab.limpet,
    on = s.limpets ?? [];
  if (!does || isGuarded(s) || on.length >= does.most) {
    destroyDrone(world, d, false);
    return;
  }
  const [x, y] = holdOn(world, s, d);
  s.limpets = [
    ...on,
    { id: d.id, does, x, y, r: d.r, player: d.owner.player, hull: (d.launcher ?? d.owner).cfg.model.color },
  ];
  d.alive = false;
  world.emit({ type: 'impact', id: s.id, x: d.x, y: d.y, color: d.color });
}

/** Stay where it latched on to the hull, nose to it, moving and turning with the ship. */
export function ride(world: World, d: Drone, t: Ship): void {
  const [x, y] = placeOn(t, d);
  world.arena.place(d, t.x + x, t.y + y);
  d.vx = t.vx;
  d.vy = t.vy;
  d.angle = angleOf(-x, -y);
}

/** A latched boarder fights through the enemy's decks, then goes home with whoever is left (at once, if the ship blows up), and with those it took captive. */
export function board(world: World, d: Drone, t: Ship): void {
  if (!t.alive) {
    goHome(world, d, t);
    return;
  }
  ride(world, d, t);
  killCrew(world, d, t);
  d.drain -= world.dt;
  if (d.drain <= 0) goHome(world, d, t);
}

/** The boarders kill the crew a whole one at a time, and take them captive if that is what they came for. */
function killCrew(world: World, d: Drone, t: Ship): void {
  d.acc += d.ab.crewPerSecond * world.dt;
  const whole = Math.floor(d.acc);
  if (whole > 0) {
    const before = t.crew;
    d.acc -= whole;
    damageShip(world, t, whole, d.x, d.y, null, undefined, true, d.owner);
    if (d.ab.captives && t.crew < before) d.captives = (d.captives ?? 0) + before - t.crew;
  }
}

export function goHome(world: World, d: Drone, t: Ship): void {
  letGo(world, d, t);
  d.returning = true;
}

/** Come off the hull it latched on to, and push clear so it isn't still touching it. */
function letGo(world: World, d: Drone, t: Ship): void {
  d.attached = null;
  const [x, y] = placeOn(t, d);
  let away = angleOf(x, y);
  world.arena.placeFrom(d, t, away, clearOfHull(world, d, t, away));
  // With the central body or a singularity nearer than the drone's turning circle is wide, off the side away from it instead.
  const circle = (2 * d.ab.speed) / Math.max(1e-6, toRadians(d.ab.turnRate)),
    near = nearestFirst(world, d).filter((b) => world.arena.touching(d, b, circle));
  if (near.length) {
    away = wayOffSolidBodies(world, d, t, near);
    world.arena.placeFrom(d, t, away, clearOfHull(world, d, t, away));
  }
  setCourse(d, away, d.ab.speed);
}

/**
 * Latched leeches drain the enemy's energy until each has had all it came for, however long that takes on an empty battery.
 * Those on one hull share what there is, so that it doesn't matter which of them is first in the list.
 */
export function leechesDrain(world: World): void {
  for (const t of world.ships) {
    const on = world.drones.filter((d) => d.alive && d.type === 'leech' && d.attached === t);
    if (!on.length) continue;
    const wants = (d: Drone) => Math.min(d.drain, d.ab.drainPerSecond * world.dt),
      all = on.reduce((sum, d) => sum + wants(d), 0);
    const share = all > t.energy ? t.energy / all : 1;
    for (const d of on) {
      d.drain -= wants(d) * share;
      if (d.drain <= 0) destroyDrone(world, d, false);
    }
    t.energy = Math.max(0, t.energy - all);
  }
}
