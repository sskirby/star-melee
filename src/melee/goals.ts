// What a melee between two teams can be about besides the last team flying: one of the missions that two teams can play (config/missions.json), such
// as a tug of war for a wreck, a convoy that one team brings through and the other attacks, or wrecks that fall, which one team
// tows out and the other lets burn up. Here is what is said of such a fight, and how it ends. What is in it: src/fight-setup/mission-plans.ts. Which goal is picked
// is MeleeSeating's to hold, and MeleeMode flies it. No DOM, so the tests and tools run it in Node.

import { counted } from '../maths/util.ts';
import {
  missionPlans,
  type MissionPlans,
  type PlanRules,
  toBurn,
  toSave,
  toStop,
} from '../fight-setup/mission-plans.ts';
import { BLUE_TEAM, ORANGE_TEAM, otherSide, type Side, TEAM_NAMES } from '../sim/world/sides.ts';
import { isDecidedOrEnding, toGetAway } from '../sim/world/task.ts';
import { taskKindOf, type TaskKind } from '../sim/tasks/tasks.ts';
import { towedIn, towerOf } from '../sim/tasks/wreck.ts';
import type { World } from '../sim/world/world.ts';
import type { MissionConfig, MissionsConfig, MissionTasks } from '../config/mission-types.ts';
import type { ShipConfig } from '../config/types.ts';

/** The last team flying wins, or the mission with this id. (Only these: the usage service takes no other word.) */
export const GOAL_KINDS = ['last', 'tug', 'convoy', 'tow'] as const;
export type GoalKind = (typeof GOAL_KINDS)[number];

/** What two teams fight about, and which of them (its side) attacks, if they have different things to do (`hasAttackers`). */
export interface GoalChoice {
  kind: GoalKind;
  attackers: Side;
}

/** The last team with ships left wins, as in any melee. */
export const LAST_TEAM: GoalChoice = { kind: 'last', attackers: BLUE_TEAM };

type Missions = Pick<MissionsConfig, 'list'>;

/** A choice that was kept, or that another browser sent: null if it is none. */
export function checkGoal(sent: unknown): GoalChoice | null {
  const { kind, attackers } = (sent ?? {}) as { [K in keyof GoalChoice]?: unknown },
    known = GOAL_KINDS.find((k) => k === kind),
    team = [BLUE_TEAM, ORANGE_TEAM].find((side) => side === attackers);
  return known && team !== undefined ? { kind: known, attackers: team } : null;
}

/** The goals that two teams can pick, in the order of the menu: those whose mission is there for them. */
export const goalKinds = (missions: Missions): GoalKind[] =>
  GOAL_KINDS.filter((kind) => kind === 'last' || missionOfGoal(missions, kind));

/** The mission of a goal. Undefined for the last team flying, or if it is gone or not for two teams (after a tweak). */
const missionOfGoal = ({ list }: Missions, kind: GoalKind): MissionConfig | undefined =>
  list.find((m) => m.id === kind && m.playedBy !== 'pve');

/** What the fight has in it for this goal, with each player on one of these sides. */
export function goalFight(
  rules: PlanRules & Missions,
  ships: readonly ShipConfig[],
  { kind, attackers }: GoalChoice,
  sides: readonly Side[],
): MissionPlans {
  const mission = missionOfGoal(rules, kind),
    attacking = sides.filter((s) => s === attackers).length;
  return mission ? missionPlans(mission, rules, ships, { attackers, attacking }) : {};
}

export const goalName = (missions: Missions, kind: GoalKind): string =>
  missionOfGoal(missions, kind)?.name ?? 'Last team';

/** What to do, for the menu. */
export function goalIntro(missions: Missions, { kind, attackers }: GoalChoice): string {
  const mission = missionOfGoal(missions, kind);
  if (!mission) return 'Whoever loses a ship flies the next one in the list. The last team with ships left wins.';
  return introOf(mission.tasks, attackers) ?? mission.text;
}

function introOf({ tugOfWar, convoy, towJob }: MissionTasks, attackers: Side): string | undefined {
  const attack = TEAM_NAMES[attackers],
    defend = TEAM_NAMES[otherSide(attackers)];
  if (tugOfWar) return `The first team to tow ${counted(tugOfWar.wrecks, 'wreck')} through its own gate wins.`;
  if (convoy)
    return `${defend} brings ${counted(convoy.transports, 'transport')} through. ${attack} wins by stopping ${toStop(convoy)}.`;
  if (!towJob) return undefined;
  const burns = toBurn(towJob);
  return `${defend} has to save ${counted(toSave(towJob), 'falling wreck')}. ${attack} wins if ${burns} ${burns === 1 ? 'burns' : 'burn'} up.`;
}

/** Does one team attack in it, and the other defend? */
export function hasAttackers(missions: Missions, kind: GoalKind): boolean {
  const mission = missionOfGoal(missions, kind);
  return !!mission && Object.keys(mission.tasks).some((task) => task !== 'tugOfWar');
}

/** How a fight over this goal went, for the reports. */
export function goalEnding(world: World, { attackers }: GoalChoice): string {
  const kind = taskKindOf(world),
    ending = kind && TOLD[kind]?.ending;
  if (!world.decided || !ending) return 'fleet-lost';
  return world.winner === attackers ? ending.attackersWon : ending.attackersLost;
}

/** How each kind of task is told where two teams fight over it: as it stands, over the fight on two lines, and why the fight ended so. Null for those that no two teams have. */
const TOLD: Readonly<Record<TaskKind, TaskTold | null>> = {
  tugOfWar: {
    stands: (world, own, here) => `${tugScore(world)}\n${wreckToDo(world, own, here, 'Fly to the wreck to hook it')}`,
    result: (world, winner) => tugResult(world, winner),
    ending: { attackersWon: 'towed', attackersLost: 'towed' },
  },
  towJob: {
    stands: (world, own, here) => `${towJobScore(world)}\n${wreckToDo(world, own, here, fallingToDo(world, own))}`,
    result: (world, winner) => towJobResult(world, winner),
    ending: { attackersWon: 'burned', attackersLost: 'saved' },
  },
  convoy: {
    stands: ({ convoys: [c] }, own) => `${convoyToDo(c, own)}\n${c.caught} stopped, ${c.away} got away`,
    result: ({ convoys: [c] }, winner) =>
      c.side === winner
        ? `${c.away} of ${c.count} transports got away`
        : `${c.caught} of ${c.count} transports stopped`,
    ending: { attackersWon: 'stopped', attackersLost: 'got-away' },
  },
  ward: null,
  holdOut: null,
};

/** `own`: the side to tell it to (null: both, or neither), with these ships (players) flown from this screen. (Short, for the room between a phone's buttons.) */
interface TaskTold {
  stands(world: World, own: Side | null, here: readonly number[]): string;
  result(world: World, winner: Side): string;
  /** What the reports call a fight that it decided: with the attackers as the winners, or not. */
  ending: { attackersWon: string; attackersLost: string };
}

/** How the goal stands, for whoever is on side `own` with the ships `here` (TaskTold). '' once it is decided. */
export const goalText = (world: World, own: Side | null, here: readonly number[]): string =>
  isDecidedOrEnding(world) ? '' : (toldOf(world)?.stands(world, own, here) ?? '');

/** Why the fight ended as it did, if it was the goal that decided it. */
export const goalResult = (world: World): string | null =>
  world.decided && world.winner !== null ? (toldOf(world)?.result(world, world.winner) ?? null) : null;

function toldOf(world: World): TaskTold | null {
  const kind = taskKindOf(world);
  return kind ? TOLD[kind] : null;
}

const tugScore = (world: World): string =>
  `First to ${world.tug!.wins}: blue ${towedIn(world, BLUE_TEAM)}, orange ${towedIn(world, ORANGE_TEAM)}`;

function towJobScore(world: World): string {
  const { side, wins, burns } = world.tug!;
  return `${towedIn(world, side)} of ${wins} saved, ${towedIn(world, otherSide(side))} of ${burns} burned up`;
}

/** What to do about the wreck: `loose` while nobody has it. */
function wreckToDo(world: World, own: Side | null, here: readonly number[], loose: string): string {
  const [wreck] = world.wrecks,
    tower = wreck && towerOf(world, wreck);
  if (!tower) return loose;
  if (own === null) return `${TEAM_NAMES[tower.side]} has the wreck`;
  if (tower.side !== own) return 'They have the wreck: stop them';
  return here.includes(tower.player) ? 'Tow it into your gate' : 'Your side tows it: cover them';
}

/** ...about one that falls, while nobody has it. */
function fallingToDo({ tug }: World, own: Side | null): string {
  if (own === null) return 'The wreck is falling';
  return own === tug!.side ? 'Hook the wreck before it falls' : 'Keep them off the wreck';
}

function convoyToDo(c: World['convoys'][number], own: Side | null): string {
  if (own === null) return counted(c.count, 'transport');
  return own === c.side ? `Get ${counted(toGetAway(c), 'transport')} away` : `Stop ${counted(c.wins!, 'transport')}`;
}

const countedWrecks = (world: World, side: Side): string => counted(towedIn(world, side), 'wreck');

const tugResult = (world: World, winner: Side): string =>
  `${countedWrecks(world, winner)} towed in, against ${towedIn(world, otherSide(winner))}`;

function towJobResult(world: World, winner: Side): string {
  const lost = towedIn(world, otherSide(winner));
  return winner === world.tug!.side
    ? `${countedWrecks(world, winner)} saved, ${lost} burned up`
    : `${countedWrecks(world, winner)} burned up, ${lost} saved`;
}
