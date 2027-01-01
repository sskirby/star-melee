// Battles that a side wins by lasting: enemies keep coming in through gates, and when the time is up those that are left
// fly off (WorldOptions.holdOut). Beating them all before that wins too, as anywhere, unless it is `toTheEnd`. Or a gate opens
// then that they have to reach (`exit`): the enemies stay, and whoever flies into it has done it.

import { SIZE } from './gates.ts';
import { callWayOut } from './way-out.ts';
import { wardLost } from './ward.ts';
import type { World } from './sim.ts';

/** Which side has to last, and for how many seconds: also with no enemy left, if it goes on `toTheEnd`. `exit`: when the time is up its way out opens (WorldOptions.wayOut), which it still has to reach. */
export interface HoldOut {
  side: number;
  seconds: number;
  toTheEnd?: boolean;
  exit?: boolean;
}

/** Has the side that had to last and then reach its way out done that, with one ship of its own at least? */
export const gotOut = ({ holdOut, ships, seats }: Pick<World, 'holdOut' | 'ships' | 'seats'>): boolean =>
  !!holdOut?.exit && ships.some((s) => s.left && s.side === holdOut.side && !seats[s.player].turncoat);

/** Is the fight decided: only one side is left, or it has lasted, or lost what it had to protect? In a campaign job with a convoy or a wreck that falls, once nobody is left to see to that, or it is through. */
export function isDecided(world: World): boolean {
  const left = world.sidesLeft(),
    { holdOut, held } = world;
  if (wardLost(world)) return true;
  if (world.convoys.length && !world.convoys[0].wins) return held || !left.includes(world.tasked!);
  if (world.tug?.falls && !world.tug.burns) return held || !left.includes(world.tug.side);
  return held || (left.length <= 1 && !(holdOut?.toTheEnd && left[0] === holdOut.side));
}

/** How many seconds there are still to last, or null if that is not what the fight is about, or it is over. */
export const secondsToHold = ({
  holdOut,
  held,
  time,
  endTimer,
}: Pick<World, 'holdOut' | 'held' | 'time' | 'endTimer'>): number | null =>
  !holdOut || held || endTimer !== null ? null : Math.max(0, holdOut.seconds - time);

/** One step of it: once the time is up, and somebody has lasted, their enemies leave, each through a gate that closes behind it. Or their own way out opens. */
export function updateHoldOut(world: World): void {
  const { holdOut } = world;
  if (!holdOut || secondsToHold(world) !== 0 || wardLost(world) || !world.sidesLeft().includes(holdOut.side)) return;
  if (holdOut.exit) callWayOut(world, holdOut.side);
  else flyOff(world, holdOut.side);
}

/** This side has done what it came for, and the ships of the others leave. */
export function flyOff(world: World, side: number): void {
  world.held = true;
  for (const s of world.ships) {
    if (!s.alive || s.side === side) continue;
    s.alive = false;
    s.left = true;
    world.add(world.gates, { id: world.nextId++, kind: 'gate', player: s.player, x: s.x, y: s.y, r: s.r * SIZE, t: 0 });
    world.emit({ type: 'gate', player: s.player, x: s.x, y: s.y });
  }
}
