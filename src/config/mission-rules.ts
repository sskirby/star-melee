// What config/missions.json means by itself: which missions bring their own enemies, which can be picked for a melee against the computer, and what each is
// about. A fight is made of one in src/fight-setup/missions.ts.

import type { MissionConfig, MissionsConfig } from './mission-types.ts';

/** A mission that brings its own enemies. */
export type MissionWithEnemies = MissionConfig & Required<Pick<MissionConfig, 'levels' | 'foe' | 'score'>>;

/** Does it bring its own enemies? */
export const bringsEnemies = (mission: MissionConfig): mission is MissionWithEnemies =>
  !!mission.levels && !!mission.foe && !!mission.score;

/** The missions that everyone in a melee can take on together. (There is always one, or the config is refused.) */
export const pveMissions = ({ list }: Pick<MissionsConfig, 'list'>): MissionWithEnemies[] =>
  list.filter(bringsEnemies).filter((m) => m.playedBy !== 'teams');

/** What a mission is about, in one word: for what is said of it, and for the reports. */
export type MissionKind =
  'flagship' | 'monster' | 'protect' | 'storm' | 'holdOut' | 'convoy' | 'tugOfWar' | 'towJob' | 'fight';

export function kindOf({ flagship, monster, arena, tasks }: MissionConfig): MissionKind {
  if (flagship) return 'flagship';
  if (monster) return 'monster';
  if (tasks.ward) return 'protect';
  if (arena?.storm) return 'storm';
  return (['holdOut', 'convoy', 'tugOfWar', 'towJob'] as const).find((task) => tasks[task]) ?? 'fight';
}
