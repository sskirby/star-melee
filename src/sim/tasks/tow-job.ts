// Tow job: a wreck falls (TugPlan.falls), and only one side is after it. Its orbit is low and gets lower, and all that counts is to have
// it through that side's gate (wreck.ts) before it burns up. Beating the others doesn't win.
// Between two teams so many that burn up win it for the others (`burns`), and then beating the others wins as well.

import { kick } from '../space/motion.ts';
import type { Wreck } from '../world/entities.ts';
import type { TugPlan } from '../world/plans.ts';
import { NO_SIDE, type Side } from '../world/sides.ts';
import type { World } from '../world/world.ts';
import { sendOthersOff, type Task } from './task.ts';
import {
  bounceOffSolidBodies,
  bringInIfThroughGate,
  letGo,
  moveWreck,
  placeWreckAndGates,
  removeGoneWrecks,
  snapOrHook,
  towerOf,
  winOrPlaceNext,
} from './wreck.ts';

export const towJobTask: Task = {
  isIn: ({ tug }) => !!tug?.falls,
  side: ({ tug }) => tug!.side,
  mustBeDone: ({ tug }) => !tug!.burns,
  wonBy: (world) => {
    if (world.towedBy === null) return undefined;
    return world.towedBy === NO_SIDE ? opposingSide(world) : world.towedBy;
  },
};

export const placeTowJob = (world: World, plan: TugPlan): void => placeWreckAndGates(world, plan, [plan.side]);

/** One step of the wreck: who has it on a line, how it falls, and whether it has burned up or is through the gate. */
export function advanceTowJob(world: World): void {
  for (const h of world.wrecks) {
    snapOrHook(world, h);
    if (!towerOf(world, h)) loseSpeed(world, h);
    moveWreck(world, h);
    if (world.arena.touching(h, world.centralBody)) burnUp(world, h);
    else bounceOffSolidBodies(world, h);
    bringInIfThroughGate(world, h);
  }
  removeGoneWrecks(world);
}

/** What is left of the air up there slows it down, and so brings it down, unless somebody pulls. */
const loseSpeed = (world: World, h: Wreck): void => kick(h, h.vx, h.vy, -h.spec.drag * world.dt);

/** It has come down, and those who were to save it have nothing left to do here. */
function burnUp(world: World, h: Wreck): void {
  if (h.by !== null) letGo(world, h);
  h.alive = false;
  world.emit({ type: 'explosion', x: h.x, y: h.y, size: h.r * 4, color: h.spec.color, what: 'ship' });
  if (world.endTimer !== null) return;
  const { burns } = world.tug!,
    others = opposingSide(world);
  if (burns) {
    world.towed.push(others);
    winOrPlaceNext(world, others, burns);
  } else {
    world.towedBy = NO_SIDE;
    sendOthersOff(world, others);
  }
}

/** The side up against the one that is to save the wreck. */
const opposingSide = (world: World): Side => world.sides.find((side) => side !== world.tug!.side) ?? NO_SIDE;
