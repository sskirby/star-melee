// The tasks of fights that are about more than beating the others: what each says of how such a fight ends and who has won it. TASKS
// has to have every kind, or the type check fails. A new one is set up by `Fight` and has its turn in `Fight.step`, from a file of its own beside this one.

import type { World } from '../world/world.ts';
import { convoyTask } from './convoy.ts';
import { holdOutTask } from './hold-out.ts';
import type { Task } from './task.ts';
import { towJobTask } from './tow-job.ts';
import { tugOfWarTask } from './tug-of-war.ts';
import { wardTask } from './ward.ts';
import { NO_SIDE, type Side } from '../world/sides.ts';

export type TaskKind = 'ward' | 'tugOfWar' | 'towJob' | 'convoy' | 'holdOut';

/** The first that a fight has is what it is about. (A ship to protect comes with a time to hold out.) */
const TASKS: Readonly<Record<TaskKind, Task>> = {
  ward: wardTask,
  tugOfWar: tugOfWarTask,
  towJob: towJobTask,
  convoy: convoyTask,
  holdOut: holdOutTask,
};
const KINDS = Object.keys(TASKS) as TaskKind[];

/** One step of what the fight is about: once its time has come the others are sent off, or a way out opens. (A wreck sees to that as it is brought in, or falls.) */
export const advanceTask = (world: World): void => taskOf(world)?.advance?.(world);

/** Is the fight decided: is the task done or failed, or only one side left? Where beating the others isn't enough, it goes on until nobody is left to do the task. */
export function isDecided(world: World): boolean {
  if (world.decided || taskFailed(world)) return true;
  const left = world.sidesLeft();
  return taskOf(world)?.mustBeDone(world) ? !left.includes(taskedSide(world)!) : left.length <= 1;
}

/** The side that has won the fight, now that it is over, or `NO_SIDE` if none has. */
export const wonBy = (world: World): Side =>
  taskOf(world)?.wonBy(world) ?? world.sidesLeft()[0] ?? escapedSide(world) ?? NO_SIDE;

/** With nobody left in the fight, those who flew out of it have outlived the others, and win unless there was a task that must be done. */
const escapedSide = (world: World): Side | undefined =>
  world.leaving !== null && !taskOf(world)?.mustBeDone(world) && world.ships.some((s) => s.flewOff)
    ? world.leaving
    : undefined;

/** Can the task not be done any more, whoever is left? */
export const taskFailed = (world: World): boolean => !!taskOf(world)?.hasFailed?.(world);

/** The side that has something else to do than beat the others. */
export const taskedSide = (world: World): Side | undefined => taskOf(world)?.side(world);

function taskOf(world: World): Task | undefined {
  const kind = taskKindOf(world);
  return kind && TASKS[kind];
}

/** What the fight is about, or undefined if only about beating the others. */
export const taskKindOf = (world: World): TaskKind | undefined => KINDS.find((kind) => TASKS[kind].isIn(world));
