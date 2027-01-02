// What config/missions.json means by itself: which missions bring their own enemies, which can be picked for a melee against the computer, and what each is
// about. A fight is made of one in src/fight-setup/missions.ts.

import { deepMerge } from '../maths/util.ts';
import type { MissionConfig, MissionsConfig, MissionTasks, TaskChanges } from './mission-types.ts';

/** A mission that brings its own enemies. */
export type MissionWithEnemies = MissionConfig & Required<Pick<MissionConfig, 'levels' | 'foe' | 'score'>>;

/** Does it bring its own enemies? */
export const bringsEnemies = (mission: MissionConfig): mission is MissionWithEnemies =>
  !!mission.levels && !!mission.foe && !!mission.score;

/** The missions that everyone in a melee can take on together. (There is always one, or the config is refused.) */
export const pveMissions = ({ list }: Pick<MissionsConfig, 'list'>): MissionWithEnemies[] =>
  list.filter(bringsEnemies).filter((m) => m.playedBy !== 'teams');

/** The missions that two teams can pick, by id, in the order of the menu. (Only these: the usage service takes no other word.) */
export const TEAM_MISSIONS = ['tug', 'convoy', 'tow'] as const;

/** A mission's tasks, with what a mode has in place of their numbers. Those of a task that the mission hasn't got count for nothing. */
export const changedTasks = (tasks: MissionTasks, changes: TaskChanges = {}): MissionTasks =>
  deepMerge(tasks, Object.fromEntries(Object.entries(changes).filter(([task]) => Object.hasOwn(tasks, task))));

/** What a mission is about, in one word: for what is said of it, and for the reports. */
export type MissionKind =
  'flagship' | 'monster' | 'protect' | 'storm' | 'holdOut' | 'convoy' | 'tugOfWar' | 'towJob' | 'fight';

export function kindOf({ flagship, monster, arena, tasks }: MissionConfig): MissionKind {
  if (tasks.ward) return 'protect';
  const task = (['tugOfWar', 'towJob', 'convoy', 'holdOut'] as const).find((t) => tasks[t]);
  if (task) return task === 'holdOut' && arena?.storm ? 'storm' : task;
  if (flagship) return 'flagship';
  return monster ? 'monster' : 'fight';
}
