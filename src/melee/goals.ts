// What a melee between two teams can be about besides the last team flying: a tug of war for a wreck (src/sim/tasks/tug-of-war.ts), a
// convoy that one team brings through and the other attacks (src/sim/tasks/convoy.ts), or wrecks that fall, which one team tows
// out and the other lets burn up (src/sim/tasks/tow-job.ts). Which goal is picked is MeleeSeating's to hold, and MeleeMode flies
// it. The numbers are in config/missions.json (`goals`, `tugs`, `convoys`). No DOM, so the tests and tools run it in Node.

import { counted } from '../maths/util.ts';
import { forPlayers } from '../fight-setup/missions.ts';
import { BLUE_TEAM, ORANGE_TEAM, otherSide, type Side, TEAM_NAMES } from '../sim/world/sides.ts';
import { isDecidedOrEnding, toGetAway } from '../sim/world/task.ts';
import { taskKindOf, type TaskKind } from '../sim/tasks/tasks.ts';
import { towedIn, towerOf } from '../sim/tasks/wreck.ts';
import type { World, WorldOptions } from '../sim/world/world.ts';
import type { MissionsConfig } from '../config/mission-types.ts';

export type GoalKind = 'last' | 'tug' | 'convoy' | 'tow';

/** What two teams fight about, and which of them (its side) attacks, if they have different things to do (Goal.hasAttackers). */
export interface GoalChoice {
  kind: GoalKind;
  attackers: Side;
}

/** The last team with ships left wins, as in any melee. */
export const LAST_TEAM: GoalChoice = { kind: 'last', attackers: BLUE_TEAM };

type GoalRules = Pick<MissionsConfig, 'goals' | 'tugs' | 'convoys'>;

/** What a goal goes by, which has to be the same on every screen. */
export const goalRules = ({ goals, tugs, convoys }: MissionsConfig): GoalRules => ({ goals, tugs, convoys });

/** A choice that was kept, or that another browser sent: null if it is none. */
export function checkGoal(sent: unknown): GoalChoice | null {
  const { kind, attackers } = (sent ?? {}) as { [K in keyof GoalChoice]?: unknown },
    known = GOAL_KINDS.find((k) => k === kind),
    team = [BLUE_TEAM, ORANGE_TEAM].find((side) => side === attackers);
  return known && team !== undefined ? { kind: known, attackers: team } : null;
}

/** How many transports the attackers have to stop: never more than there are. */
const toStop = ({ stop, transports }: GoalRules['goals']['convoy']): number => Math.min(stop, transports);

/** The same for the wrecks that have to burn up, and how many the others have to save so that there aren't enough left for that. */
const toBurn = ({ burned, wrecks }: GoalRules['goals']['tow']): number => Math.min(burned, wrecks),
  toSave = (tow: GoalRules['goals']['tow']): number => tow.wrecks - toBurn(tow) + 1;

interface Goal {
  name: string;
  /** Does one team attack in it, and the other defend? */
  hasAttackers: boolean;
  /** What the fight has in it for this goal, with each player on one of these sides. */
  fight(rules: GoalRules, attackers: Side, sides: readonly Side[]): Pick<WorldOptions, 'tug' | 'convoy'>;
  /** What to do, for the menu. */
  intro(goals: GoalRules['goals'], attackers: Side): string;
  /** What the reports call a fight that it decided: with the attackers as the winners, or not. */
  ending: { attackersWon: string; attackersLost: string };
}

/** The goals, in the order of the menu. */
export const GOALS: Readonly<Record<GoalKind, Goal>> = {
  last: {
    name: 'Last team',
    hasAttackers: false,
    fight: () => ({}),
    intro: () => 'Whoever loses a ship flies the next one in the list. The last team with ships left wins.',
    ending: { attackersWon: 'fleet-lost', attackersLost: 'fleet-lost' },
  },
  tug: {
    name: 'Tug of war',
    hasAttackers: false,
    fight: ({ goals, tugs }) => ({ tug: { side: BLUE_TEAM, spec: tugs, wins: goals.tug.wrecks } }),
    intro: ({ tug }) => `The first team to tow ${counted(tug.wrecks, 'wreck')} through its own gate wins.`,
    ending: { attackersWon: 'towed', attackersLost: 'towed' },
  },
  convoy: {
    name: 'Convoy',
    hasAttackers: true,
    // (The more attackers, the more a transport takes, or it would be gone at once.)
    fight: ({ goals, convoys }, attackers, sides) => ({
      convoy: {
        side: otherSide(attackers),
        count: goals.convoy.transports,
        spec: { ...convoys, hp: forPlayers(goals.convoy.hp, sides.filter((s) => s === attackers).length) },
        wins: toStop(goals.convoy),
      },
    }),
    intro: ({ convoy }, attackers) =>
      `${TEAM_NAMES[otherSide(attackers)]} brings ${counted(convoy.transports, 'transport')} through. ${TEAM_NAMES[attackers]} wins by stopping ${toStop(convoy)}.`,
    ending: { attackersWon: 'stopped', attackersLost: 'got-away' },
  },
  tow: {
    name: 'Tow job',
    hasAttackers: true,
    fight: ({ goals, tugs }, attackers) => ({
      tug: { side: otherSide(attackers), spec: tugs, falls: true, wins: toSave(goals.tow), burns: toBurn(goals.tow) },
    }),
    intro: ({ tow }, attackers) =>
      `${TEAM_NAMES[otherSide(attackers)]} has to save ${counted(toSave(tow), 'falling wreck')}. ${TEAM_NAMES[attackers]} wins if ${toBurn(tow)} ${toBurn(tow) === 1 ? 'burns' : 'burn'} up.`,
    ending: { attackersWon: 'burned', attackersLost: 'saved' },
  },
};
export const GOAL_KINDS = Object.keys(GOALS) as GoalKind[];

export const goalFight = (
  rules: GoalRules,
  { kind, attackers }: GoalChoice,
  sides: readonly Side[],
): ReturnType<Goal['fight']> => GOALS[kind].fight(rules, attackers, sides);

export const goalIntro = ({ goals }: Pick<GoalRules, 'goals'>, { kind, attackers }: GoalChoice): string =>
  GOALS[kind].intro(goals, attackers);

/** How each kind of task is told where two teams fight over it: as it stands, over the fight on two lines, and why the fight ended so. Null for those that no two teams have. */
const TOLD: Readonly<Record<TaskKind, TaskTold | null>> = {
  tugOfWar: {
    stands: (world, own, here) => `${tugScore(world)}\n${wreckToDo(world, own, here, 'Fly to the wreck to hook it')}`,
    result: (world, winner) => tugResult(world, winner),
  },
  towJob: {
    stands: (world, own, here) => `${towJobScore(world)}\n${wreckToDo(world, own, here, fallingToDo(world, own))}`,
    result: (world, winner) => towJobResult(world, winner),
  },
  convoy: {
    stands: ({ convoys: [c] }, own) => `${convoyToDo(c, own)}\n${c.caught} stopped, ${c.away} got away`,
    result: ({ convoys: [c] }, winner) =>
      c.side === winner
        ? `${c.away} of ${c.count} transports got away`
        : `${c.caught} of ${c.count} transports stopped`,
  },
  ward: null,
  holdOut: null,
};

/** `own`: the side to tell it to (null: both, or neither), with these ships (players) flown from this screen. (Short, for the room between a phone's buttons.) */
interface TaskTold {
  stands(world: World, own: Side | null, here: readonly number[]): string;
  result(world: World, winner: Side): string;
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
