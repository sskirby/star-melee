// What a fight of the campaign is about besides beating its guards: those name a mission of config/missions.json (`guards.mission`), and say what it has
// differently there. The fights are set up from this (src/campaign/campaign-fight.ts), and the words on the map and the check of the config ask it too.

import type { CampaignGuards } from './campaign-types.ts';
import type { CampaignRules } from './campaign-rules.ts';
import { changedTasks } from './mission-rules.ts';
import type { MissionArena, MissionTasks } from './mission-types.ts';

/** The tasks that a fight can have at a place of the map. */
export const PLACE_TASKS = ['convoy', 'holdOut', 'tugOfWar'] as const satisfies (keyof MissionTasks)[];
/** ...and in a quest. */
export const QUEST_TASKS = ['ward', 'holdOut', 'tugOfWar', 'towJob'] as const satisfies (keyof MissionTasks)[];

/** A mission as the campaign has it. */
export interface CampaignMission {
  tasks: MissionTasks;
  arena?: MissionArena;
  /** After how many seconds the first of the guards comes, and how many later each other one. At once, if left out. */
  first: number;
  every: number;
}

type Guards = Pick<CampaignGuards, 'mission'> | undefined;
type Rules = Pick<CampaignRules, 'missions'>;

/** The mission of those who guard something at a place. Null if they are only to be beaten. */
export const missionAtPlace = (rules: Rules, guards: Guards): CampaignMission | null =>
  missionWith(rules, guards, PLACE_TASKS);

/** ...and of those in a quest. */
export const missionInQuest = (rules: Rules, guards: Guards): CampaignMission | null =>
  missionWith(rules, guards, QUEST_TASKS);

/** The mission that they name, with no other tasks than these. Null if there is none (or no longer, after a tweak). */
function missionWith(
  { missions }: Rules,
  guards: Guards,
  possible: readonly (keyof MissionTasks)[],
): CampaignMission | null {
  const named = guards?.mission,
    mission = named && missions.find((m) => m.id === named.id);
  if (!mission) return null;
  const all = changedTasks(mission.tasks, named.tasks),
    tasks: MissionTasks = Object.fromEntries(possible.flatMap((task) => (all[task] ? [[task, all[task]]] : [])));
  if (!tasks.holdOut?.toTheEnd) delete tasks.ward; // (nothing would say when the ship is safe)
  const { first = 0, every = 0 } = { ...mission, ...named };
  return { tasks, arena: mission.arena, first, every };
}
