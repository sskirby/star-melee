// Tug of war: a wreck drifts round the central body, and both sides are after it, each to tow it through its own gate (wreck.ts).
// Beating the others wins as well.

import type { TugPlan } from '../world/plans.ts';
import type { World } from '../world/world.ts';
import type { Task } from './task.ts';
import {
  bounceOffSolidBodies,
  bringInIfThroughGate,
  moveWreck,
  placeWreckAndGates,
  removeGoneWrecks,
  snapOrHook,
} from './wreck.ts';

export const tugOfWarTask: Task = {
  isIn: ({ tug }) => !!tug && !tug.falls,
  side: () => undefined,
  mustBeDone: () => false,
  wonBy: ({ towedBy }) => towedBy ?? undefined,
};

export const placeTugOfWar = (world: World, plan: TugPlan): void =>
  placeWreckAndGates(world, plan, new Set(world.sides));

/** One step of the wreck: who has it on a line, how it drifts, and whether it is through a gate. */
export function advanceTugOfWar(world: World): void {
  for (const h of world.wrecks) {
    snapOrHook(world, h);
    moveWreck(world, h);
    bounceOffSolidBodies(world, h);
    bringInIfThroughGate(world, h);
  }
  removeGoneWrecks(world);
}
