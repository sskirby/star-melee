// Battles with a seat for an enemy ship that comes over, for the tests of it.
import { teamSeats, type Seat } from '../../../src/sim/seats.ts';
import { World } from '../../../src/sim/sim.ts';
import { byId, weightless } from './arena.ts';
import type { FittedShip } from '../../../src/config/types.ts';

const A = byId('iron_swarm'),
  B = byId('chrome_raider'),
  C = byId('talon_interceptor');

/** Two ships of the ark's against two of the enemy's three, the first of which is nearer. */
export function battle(
  theirs: FittedShip[] = [B, C, B],
  more: Partial<ConstructorParameters<typeof World>[2]> = {},
): World {
  const teamFleets = [[A, A], theirs],
    seats: Seat[] = [...teamSeats(teamFleets, [0, 0, 1, 1]), { ship: theirs[0], side: 0, empty: true, turncoat: true }];
  const w = new World(weightless, seats, { seed: 2, teamFleets, ...more });
  w.asteroids.length = 0;
  for (const [i, [x, y]] of (
    [
      [-1500, 900],
      [-1500, 700],
      [-900, 900],
      [1500, -900],
    ] as const
  ).entries())
    Object.assign(w.ships[i], { x, y, vx: 0, vy: 0, invuln: 0 });
  return w;
}
