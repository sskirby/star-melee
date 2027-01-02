// Fights that a side wins by lasting: enemies keep coming in through gates, and when the time is up those that are left
// fly off (WorldOptions.holdOut). Beating them all before that wins too, as anywhere, unless it is `toTheEnd`. Or a gate opens
// then that they have to reach (`exit`): the enemies stay, and whoever flies into it has done it.

import { secondsToHold } from '../world/task.ts';
import type { World } from '../world/world.ts';
import { callWayOut } from '../gates/way-out.ts';
import { decideFor, type Task } from './task.ts';

export const holdOutTask: Task = {
  isIn: ({ holdOut }) => !!holdOut,
  side: ({ holdOut }) => holdOut!.side,
  mustBeDone: ({ holdOut }) => !!holdOut!.toTheEnd,
  wonBy: (world) => (world.decided || gotOut(world) ? world.holdOut!.side : undefined),
  advance: endHoldOut,
};

/** Has the side that had to last and then reach its way out done that, with one ship of its own at least? */
export const gotOut = ({ holdOut, ships, seats }: Pick<World, 'holdOut' | 'ships' | 'seats'>): boolean =>
  !!holdOut?.exit && ships.some((s) => s.flewOff && s.side === holdOut.side && !seats[s.player].turncoat);

/** Once the time is up, and somebody has lasted, their enemies leave. Or their own way out opens. */
export function endHoldOut(world: World): void {
  const { side, exit } = world.holdOut!;
  if (secondsToHold(world) !== 0 || !world.sidesLeft().includes(side)) return;
  if (exit) callWayOut(world, side);
  else decideFor(world, side);
}
