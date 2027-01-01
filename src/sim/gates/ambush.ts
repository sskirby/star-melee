// Ambushes (WorldOptions.ambush): none of a side's ships are there at first. Then gates open on both sides of the others,
// for all to see, and the first ships of that side come through (Seat.arrives says when). Those after them come
// in anywhere, as in other fights (src/sim/gates/gates.ts, which opens the gates).

import { HALF_TURN, degrees, radians, toRadians, turned } from '../../maths/angles.ts';
import type { Rng } from '../../maths/util.ts';
import type { Point } from '../space/motion.ts';
import type { Ship } from '../world/entities.ts';
import type { AmbushPlan } from '../world/plans.ts';
import type { World } from '../world/world.ts';

/** How far off to the left or the right a gate may be, up or down: not straight above or below, where the screen has less room. */
const SLANT = toRadians(degrees(35));
/** How much further away a gate may be than `away`, as a share of that. */
const FURTHER = 0.25;

/** Somewhere for the gate of this ship: every other one of its side is on the other side of the ship that they are after. Null if they are after nobody any more. */
export function flank(world: World, s: Ship, { side, spec }: AmbushPlan, rng: Rng): Point | null {
  const prey = world.ships.find((one) => one.alive && one.side !== side);
  if (!prey) return null;
  const slant = radians((rng() * 2 - 1) * SLANT),
    across = world.placesInTeam[world.ships.indexOf(s)] % 2 ? turned(slant, HALF_TURN) : slant;
  return world.arena.pointFrom(prey, across, spec.away * (1 + rng() * FURTHER));
}
