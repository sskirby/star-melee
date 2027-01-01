// Drones: the step of one, and how it is lost. What each does on the way is in a file of its own here.

import type { DroneType } from '../../config/types.ts';
import type { Drone } from '../world/entities.ts';
import type { World } from '../world/world.ts';
import { board, goHome, ride } from './boarding.ts';
import { flyHome } from './docking.ts';
import { fly } from './flying.ts';

/** Can a decoy draw this drone off? Not one that has latched on already, is on its way home, or is a decoy itself. */
export function chasesDecoys(d: Drone): boolean {
  return !d.returning && !d.attached && d.type !== 'decoy';
}

/** One step in the life of a drone. */
export function advanceDrone(world: World, d: Drone): void {
  const dt = world.dt;
  if (d.type !== 'leech' || !d.attached) d.life -= dt; // (a leech stays on until it has had its fill)
  if (!d.owner.alive) {
    destroyDrone(world, d, false);
    return;
  }
  if (d.life <= 0) {
    // Crewed drones fly home when their time is up; the rest just expire.
    if (!d.ab.crewFromShip) {
      destroyDrone(world, d, false, LATCHING.has(d.type) && !d.attached && !d.returning);
      return;
    }
    if (d.attached) goHome(world, d, d.attached);
    d.returning = true;
  }
  if (d.returning) {
    flyHome(world, d);
    return;
  }
  if (d.type === 'decoy') {
    // A decoy just coasts, falling like a ship would, for enemy seekers to chase.
    world.integrate(d, true);
    return;
  }
  if (d.attached && (d.type === 'boarder' || d.type === 'leech')) {
    if (d.type === 'boarder') board(world, d, d.attached);
    else if (!d.attached.alive) destroyDrone(world, d, false);
    else ride(world, d, d.attached);
    return;
  }
  fly(world, d);
}

/** The drones that hold on to a ship of their own side, as it has just come over to them (src/sim/gates/turncoat.ts), let go: boarders go home with their crew. */
export function dropFriends(world: World): void {
  for (const d of world.drones) {
    if (!d.alive || !d.attached || d.attached.side !== d.owner.side) continue;
    if (d.ab.crewFromShip) {
      goHome(world, d, d.attached);
      d.returning = true;
    } else destroyDrone(world, d, false);
  }
}

/** `spent`: its time ran out before it got to do anything. */
export function destroyDrone(world: World, d: Drone, violent: boolean, spent = false): void {
  d.alive = false;
  if (violent) world.turns?.destroyed.add(d);
  world.emit({
    type: violent ? 'explosion' : 'fizzle',
    id: d.id,
    x: d.x,
    y: d.y,
    size: 20,
    color: d.color,
    debris: true,
    what: 'drone',
    ...(spent && { spent }),
  });
}

export const LATCHING = new Set<DroneType>(['leech', 'swarmer', 'boarder', 'limpet']); // drones that go for the hull itself
