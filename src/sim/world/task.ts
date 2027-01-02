// How the task of a fight stands, if it has one: how long there is still to hold out, and who has won by the convoy.

import { huntersOf } from './bodies.ts';
import type { Convoy } from './entities.ts';
import type { World } from './world.ts';
import type { Side } from './sides.ts';

/** In a fight between two teams: how many have to get away for the convoy's side to win. */
export const toGetAway = ({ count, wins = 0 }: Convoy): number => count - wins + 1;

/** ...and the side that has won so, once one has. */
export function convoyWonBy(world: World): Side | undefined {
  const [c] = world.convoys;
  if (!c?.wins) return undefined;
  if (c.caught >= c.wins) return huntersOf(world, c);
  return c.away >= toGetAway(c) ? c.side : undefined;
}

/** How many seconds there are still to last, or null if that is not what the fight is about, or it is over. */
export const secondsToHold = ({
  holdOut,
  decided,
  time,
  endTimer,
}: Pick<World, 'holdOut' | 'decided' | 'time' | 'endTimer'>): number | null =>
  !holdOut || decided || endTimer !== null ? null : Math.max(0, holdOut.seconds - time);
