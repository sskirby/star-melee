// Fights with a seat for an enemy ship that comes over, for the tests of it.
import { teamSeats, type Seat } from '../../../../src/sim/world/seats.ts';
import { Fight } from '../../../../src/sim/fight.ts';
import { byId, put, weightless } from '../arena.ts';
import type { FittedShip } from '../../../../src/config/types.ts';
import { OURS, THEIRS } from '../../../../src/sim/world/sides.ts';

const A = byId('iron_swarm'),
  B = byId('chrome_raider'),
  C = byId('talon_interceptor');

/** Two ships of the ark's against two of the enemy's three, the first of which is nearer. */
export function fight(
  theirs: FittedShip[] = [B, C, B],
  more: Partial<ConstructorParameters<typeof Fight>[2]> = {},
): Fight {
  const teamFleets = [[A, A], theirs],
    seats: Seat[] = [
      ...teamSeats(teamFleets, [OURS, OURS, THEIRS, THEIRS]),
      { ship: theirs[0], side: OURS, empty: true, turncoat: true },
    ];
  const w = new Fight(weightless, seats, { seed: 2, teamFleets, ...more });
  w.asteroids.length = 0;
  const places = [
    [-1500, 900],
    [-1500, 700],
    [-900, 900],
    [1500, -900],
  ] as const;
  places.forEach(([x, y], i) => put(w.ships[i], x, y, { invuln: 0 }));
  return w;
}
