// What a melee between two teams can be about besides the last team flying: a tug of war for a wreck (src/sim/missions/tug.ts), a
// convoy that one team brings through and the other attacks (src/sim/missions/convoy.ts), or wrecks that fall, which one team tows out and the other lets burn up. Which goal is picked is MeleeSeating's to hold, and MeleeMode flies
// it. The numbers are in config/missions.json (`goals`, `tugs`, `convoys`). No DOM, so the tests and tools run it in Node.

import { counted } from '../maths/util.ts';
import { forPlayers } from '../fight-setup/missions.ts';
import { TEAM_NAMES } from '../sim/world/sides.ts';
import { toGetAway } from '../sim/world/task.ts';
import { towedIn, towerOf } from '../sim/missions/tug.ts';
import type { World, WorldOptions } from '../sim/world/world.ts';
import type { MissionsConfig } from '../config/types.ts';

export const GOAL_KINDS = ['last', 'tug', 'convoy', 'tow'] as const;
export type GoalKind = (typeof GOAL_KINDS)[number];

/** What two teams fight about, and which of them (its side) attacks, if they have different things to do (hasAttackers). */
export interface GoalChoice {
  kind: GoalKind;
  attackers: number;
}

/** The last team with ships left wins, as in any melee. */
export const LAST_TEAM: GoalChoice = { kind: 'last', attackers: 0 };

/** Does one team attack in it, and the other defend? */
export const hasAttackers = (kind: GoalKind): boolean => kind === 'convoy' || kind === 'tow';

type GoalRules = Pick<MissionsConfig, 'goals' | 'tugs' | 'convoys'>;

/** What a goal goes by, which has to be the same on every screen. */
export const goalRules = ({ goals, tugs, convoys }: MissionsConfig): GoalRules => ({ goals, tugs, convoys });

/** A choice that was kept, or that another browser sent: null if it is none. */
export function checkGoal(sent: unknown): GoalChoice | null {
  const { kind, attackers } = (sent ?? {}) as { [K in keyof GoalChoice]?: unknown },
    known = GOAL_KINDS.find((k) => k === kind);
  return known && (attackers === 0 || attackers === 1) ? { kind: known, attackers } : null;
}

/** How many transports the attackers have to stop: never more than there are. */
const toStop = ({ stop, transports }: GoalRules['goals']['convoy']): number => Math.min(stop, transports);

/** The same for the wrecks that have to burn up, and how many the others have to save so that there aren't enough left for that. */
const toBurn = ({ burned, wrecks }: GoalRules['goals']['tow']): number => Math.min(burned, wrecks),
  toSave = (tow: GoalRules['goals']['tow']): number => tow.wrecks - toBurn(tow) + 1;

/** What the fight has in it for this goal, with each player on one of these sides. (The more attackers, the more a transport takes, or it would be gone at once.) */
export function goalFight(
  { goals, tugs, convoys }: GoalRules,
  { kind, attackers }: GoalChoice,
  sides: readonly number[],
): Pick<WorldOptions, 'tug' | 'convoy'> {
  if (kind === 'tug') return { tug: { side: 0, spec: tugs, wins: goals.tug.wrecks } };
  if (kind === 'tow')
    return { tug: { side: 1 - attackers, spec: tugs, falls: true, wins: toSave(goals.tow), burns: toBurn(goals.tow) } };
  if (kind === 'convoy')
    return {
      convoy: {
        side: 1 - attackers,
        count: goals.convoy.transports,
        spec: { ...convoys, hp: forPlayers(goals.convoy.hp, sides.filter((s) => s === attackers).length) },
        wins: toStop(goals.convoy),
      },
    };
  return {};
}

/** What to do, for the menu. */
export function goalIntro(
  { goals: { tug, convoy, tow } }: Pick<GoalRules, 'goals'>,
  { kind, attackers }: GoalChoice,
): string {
  if (kind === 'tug') return `The first team to tow ${counted(tug.wrecks, 'wreck')} through its own gate wins.`;
  if (kind === 'convoy')
    return `${TEAM_NAMES[1 - attackers]} brings ${counted(convoy.transports, 'transport')} through. ${TEAM_NAMES[attackers]} wins by stopping ${toStop(convoy)}.`;
  if (kind === 'tow')
    return `${TEAM_NAMES[1 - attackers]} has to save ${counted(toSave(tow), 'falling wreck')}. ${TEAM_NAMES[attackers]} wins if ${toBurn(tow)} ${toBurn(tow) === 1 ? 'burns' : 'burn'} up.`;
  return 'Whoever loses a ship flies the next one in the list. The last team with ships left wins.';
}

/** How the goal stands, over the fight, on two lines: for whoever is on side `own` (null: on both, or on neither), with these ships (players) flown from this screen. '' once it is decided. (Short, for the room between a phone's buttons.) */
export function goalText(world: World, own: number | null, here: readonly number[]): string {
  if (world.held || world.endTimer !== null) return '';
  if (world.tug) return `${tugScore(world, world.tug)}\n${tugToDo(world, world.tug, own, here)}`;
  const [c] = world.convoys;
  return c ? `${convoyToDo(c, own)}\n${c.caught} stopped, ${c.away} got away` : '';
}

type Tug = NonNullable<World['tug']>;

const tugScore = (world: World, { side, wins, burns }: Tug): string =>
  burns
    ? `${towedIn(world, side)} of ${wins} saved, ${towedIn(world, 1 - side)} of ${burns} burned up`
    : `First to ${wins}: blue ${towedIn(world, 0)}, orange ${towedIn(world, 1)}`;

function tugToDo(world: World, tug: Tug, own: number | null, here: readonly number[]): string {
  const [wreck] = world.wrecks,
    tower = wreck && towerOf(world, wreck);
  if (!tower) return looseWreckToDo(tug, own);
  if (own === null) return `${TEAM_NAMES[tower.side]} has the wreck`;
  if (tower.side !== own) return 'They have the wreck: stop them';
  return here.includes(tower.player) ? 'Tow it into your gate' : 'Your side tows it: cover them';
}

/** ...about a wreck that nobody has. */
function looseWreckToDo({ side, burns }: Tug, own: number | null): string {
  if (!burns) return 'Fly to the wreck to hook it';
  if (own === null) return 'The wreck is falling';
  return own === side ? 'Hook the wreck before it falls' : 'Keep them off the wreck';
}

function convoyToDo(c: World['convoys'][number], own: number | null): string {
  if (own === null) return counted(c.count, 'transport');
  return own === c.side ? `Get ${counted(toGetAway(c), 'transport')} away` : `Stop ${counted(c.wins!, 'transport')}`;
}

/** Why the fight ended as it did, if it was the goal that decided it. */
export function goalResult(world: World): string | null {
  const { held, winner, tug } = world,
    [c] = world.convoys;
  if (!held || winner === null) return null;
  if (tug) return tugResult(world, tug, winner);
  if (!c) return null;
  return c.side === winner
    ? `${c.away} of ${c.count} transports got away`
    : `${c.caught} of ${c.count} transports stopped`;
}

function tugResult(world: World, { side, burns }: Tug, winner: number): string {
  const won = counted(towedIn(world, winner), 'wreck'),
    lost = towedIn(world, 1 - winner);
  if (!burns) return `${won} towed in, against ${lost}`;
  return winner === side ? `${won} saved, ${lost} burned up` : `${won} burned up, ${lost} saved`;
}
