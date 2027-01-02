// What each kind of task answers about its fights (src/sim/missions/tasks.ts has them all), and how a fight is decided once one is over with.

import type { World } from '../world/world.ts';
import { SIZE } from '../gates/gates.ts';
import type { Side } from '../world/sides.ts';

export interface Task {
  /** Is there such a task in this fight? */
  isIn(world: World): boolean;
  /** Whose it is, or undefined if both sides are after the same. */
  side(world: World): Side | undefined;
  /** Does beating the others not win the fight? */
  mustBeDone(world: World): boolean;
  /** Who has won by it, `NO_SIDE` if it was lost for everyone, or undefined if it didn't decide the fight. */
  wonBy(world: World): Side | undefined;
  /** Can it not be done any more, whoever is left? (Without this: that never happens, or ends the fight by itself.) */
  hasFailed?(world: World): boolean;
  /** One step of it: once its time has come, decide the fight (`decideFor`), or open a way out. (Without this, it does so in its own turn.) */
  advance?(world: World): void;
}

/** The fight is decided for this side, as it has done its task or there is nothing left to do: its ships stay, and nothing destroys them any more. */
export function decideFor(world: World, side: Side): void {
  world.safeSide = side;
  sendOthersOff(world, side);
}

/** The fight is decided as it is, with only this side's ships still there: the others fly off, each through a gate that closes behind it. */
export function sendOthersOff(world: World, side: Side): void {
  world.decided = true;
  for (const s of world.ships) {
    if (!s.alive || s.side === side) continue;
    s.alive = false;
    s.flewOff = true;
    world.add(world.gates, { id: world.nextId++, kind: 'gate', player: s.player, x: s.x, y: s.y, r: s.r * SIZE, t: 0 });
    world.emit({ type: 'gate', player: s.player, x: s.x, y: s.y });
  }
}
