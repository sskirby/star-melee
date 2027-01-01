// Fights that a side wins by lasting: enemies keep coming in through gates, and when the time is up those that are left
// fly off (WorldOptions.holdOut). Beating them all before that wins too, as anywhere, unless it is `toTheEnd`. Or a gate opens
// then that they have to reach (`exit`): the enemies stay, and whoever flies into it has done it.

import { secondsToHold } from '../world/task.ts';
import type { World } from '../world/world.ts';
import { SIZE } from '../gates/gates.ts';
import { callWayOut } from '../gates/way-out.ts';
import { wardLost } from './ward.ts';

/** Has the side that had to last and then reach its way out done that, with one ship of its own at least? */
export const gotOut = ({ holdOut, ships, seats }: Pick<World, 'holdOut' | 'ships' | 'seats'>): boolean =>
  !!holdOut?.exit && ships.some((s) => s.flewOff && s.side === holdOut.side && !seats[s.player].turncoat);

/** Is the fight decided: only one side is left, or it has lasted, or lost what it had to protect? In a campaign job with a convoy or a wreck that falls, once nobody is left to see to that, or it is through. */
export function isDecided(world: World): boolean {
  const left = world.sidesLeft(),
    { holdOut, held } = world;
  if (wardLost(world)) return true;
  if (world.convoys.length && !world.convoys[0].wins) return held || !left.includes(world.tasked!);
  if (world.tug?.falls && !world.tug.burns) return held || !left.includes(world.tug.side);
  return held || (left.length <= 1 && !(holdOut?.toTheEnd && left[0] === holdOut.side));
}

/** One step of it: once the time is up, and somebody has lasted, their enemies leave, each through a gate that closes behind it. Or their own way out opens. */
export function endHoldOut(world: World): void {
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
    s.flewOff = true;
    world.add(world.gates, { id: world.nextId++, kind: 'gate', player: s.player, x: s.x, y: s.y, r: s.r * SIZE, t: 0 });
    world.emit({ type: 'gate', player: s.player, x: s.x, y: s.y });
  }
}
