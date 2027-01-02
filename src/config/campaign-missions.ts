// What a fight of the campaign is about besides beating its guards: those name a mission of config/missions.json (`guards.mission`), and say what it has
// differently there. The fights are set up from this (src/campaign/campaign-fight.ts), and the words on the map and the check of the config ask it too.

import type { CampaignConfig, CampaignGuards } from './campaign-types.ts';
import type { CampaignRules } from './campaign-rules.ts';
import { changedTasks } from './mission-rules.ts';
import { lookUp } from '../maths/util.ts';
import type { MissionArena, MissionTasks } from './mission-types.ts';

/** Where guards are met: at a place of the map, or in a quest. */
export type GuardedAt = 'place' | 'quest';
type TaskName = keyof MissionTasks;

/** Where each task can come up. A fight has one: the first of these that its mission has, and a ship to protect has its time to hold out as well. */
const COMES_UP: Readonly<Record<TaskName, readonly GuardedAt[]>> = {
  ward: ['quest'],
  tugOfWar: ['place', 'quest'],
  towJob: ['quest'],
  convoy: ['place'],
  holdOut: ['place', 'quest'],
};
export const TASKS = Object.keys(COMES_UP) as TaskName[];

/** Numbers of a task that only other modes go by: a campaign counts every transport, has one wreck, and opens no gate when the time is up. */
const NOT_IN_CAMPAIGN: { readonly [T in TaskName]?: readonly (keyof NonNullable<MissionTasks[T]>)[] } = {
  tugOfWar: ['wrecks'],
  towJob: ['wrecks', 'burned'],
  convoy: ['stop'],
  holdOut: ['exit'],
};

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
  missionWith(rules, guards, 'place');

/** ...and of those in a quest. */
export const missionInQuest = (rules: Rules, guards: Guards): CampaignMission | null =>
  missionWith(rules, guards, 'quest');

/** The mission that they name, with the task that it has there. Null if there is none (or no longer, after a tweak). */
function missionWith({ missions }: Rules, guards: Guards, at: GuardedAt): CampaignMission | null {
  const named = guards?.mission,
    mission = named && missions.find((m) => m.id === named.id);
  if (!mission) return null;
  const { first = 0, every = 0 } = { ...mission, ...named };
  return { tasks: taskOf(changedTasks(mission.tasks, named.tasks), at), arena: mission.arena, first, every };
}

/** What the fight is about, of all that the mission has. */
function taskOf(tasks: MissionTasks, at: GuardedAt): MissionTasks {
  const { holdOut } = tasks,
    isMet = (task: TaskName) => tasks[task] && canComeUp(task, at) && (task !== 'ward' || holdOut?.toTheEnd); // (nothing else would say when the ship is safe)
  const task = TASKS.find(isMet);
  if (task === 'ward') return { ward: tasks.ward, holdOut };
  return task ? { [task]: tasks[task] } : {};
}

export const canComeUp = (task: TaskName, at: GuardedAt): boolean => COMES_UP[task].includes(at);

/** Is there anything to do in it besides beating them? */
export const hasTask = (mission: CampaignMission | null): mission is CampaignMission =>
  !!mission && Object.keys(mission.tasks).length > 0;

/** Does a campaign go by this number of a mission's task (`tasks.convoy.stop`)? */
export function countsInCampaign(field: string): boolean {
  const [, task, number] = field.split('.');
  return !(lookUp(NOT_IN_CAMPAIGN, task) as readonly string[] | undefined)?.includes(number);
}

/** The ids of the missions that a campaign has. */
export const missionsNamedIn = ({ places, quests }: Pick<CampaignConfig, 'places' | 'quests'>): string[] =>
  [
    ...places.flatMap(({ options }) => options.map((o) => o.guards)),
    ...quests.list.flatMap(({ steps }) => steps.map((s) => s.fight?.guards)),
  ].flatMap((guards) => guards?.mission?.id ?? []);
