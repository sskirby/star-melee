// The first ship of a side that is lost in a fight comes back (WorldOptions.phoenix): through a gate like any that comes next, before
// the others of its fleet, with a part of its crew. It is the ark's phoenix core that does it, in the campaign.

import type { FittedShip } from '../../config/types.ts';
import type { PhoenixPlan } from '../world/plans.ts';
import { isGuest } from '../world/seats.ts';
import type { World } from '../world/world.ts';

/** Once a ship of theirs is lost, that is the one. Of two at once, the first of its side. */
export function markReturning(world: World): void {
  if (!world.phoenix || world.risen) return;
  const lost = world.ships.find(
    (s) => s.side === world.phoenix!.side && !isGuest(world.seats[s.player]) && !s.alive && !s.flewOff && !s.onCall,
  );
  if (lost) world.risen = lost.returns = true;
}

/** The crew that a ship like this comes back with. */
export const returningCrew = ({ crew }: FittedShip, { crewShare }: PhoenixPlan): number =>
  Math.max(1, Math.ceil(crew * crewShare));
