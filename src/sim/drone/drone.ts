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
    fizzleDrone(world, d);
    return;
  }
  if (d.life <= 0) {
    // Crewed drones fly home when their time is up; the rest just expire.
    if (!d.ab.crewFromShip) {
      if (LATCHING.has(d.type) && !d.attached && !d.returning) runOut(world, d);
      else fizzleDrone(world, d);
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
    world.integrate(d, { gravity: true });
    return;
  }
  if (d.attached && (d.type === 'boarder' || d.type === 'leech')) {
    if (d.type === 'boarder') board(world, d, d.attached);
    else if (d.attached.alive) ride(world, d, d.attached);
    else fizzleDrone(world, d);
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
    } else fizzleDrone(world, d);
  }
}

/** It explodes, and counts as destroyed. */
export function destroyDrone(world: World, d: Drone): void {
  d.alive = false;
  world.turns?.destroyed.add(d);
  world.emit({ type: 'explosion', ...remainsOf(d) });
}

/** It goes out without exploding: its time is up, its ship is gone, it has had its fill, or it is thrown off or let go. */
export function fizzleDrone(world: World, d: Drone): void {
  d.alive = false;
  world.emit({ type: 'fizzle', ...remainsOf(d) });
}

/** Its time ran out before it got to do anything: it goes out without a sound. */
function runOut(world: World, d: Drone): void {
  d.alive = false;
  world.emit({ type: 'fizzle', ...remainsOf(d), spent: true });
}

const remainsOf = ({ id, x, y, color }: Drone) => ({ id, x, y, size: 20, color, debris: true, what: 'drone' }) as const;

export const LATCHING = new Set<DroneType>(['leech', 'swarmer', 'boarder', 'limpet']); // drones that go for the hull itself
