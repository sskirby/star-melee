// What a melee between two teams can be about besides the last team flying: a tug of war for a wreck (src/sim/tug.ts), or a
// convoy that one team brings through and the other attacks (src/sim/convoy.ts). Which goal is picked is MatchFlow's to hold, and MeleeMode flies
// it. The numbers are in config/campaign.json (`goals`, `tugs`, `convoys`). No DOM, so the tests and tools run it in Node.

import { forPlayers } from './missions.ts';
import { TEAM_NAMES } from './sides.ts';
import { toGetAway } from './sim/convoy.ts';
import { towedIn, towerOf } from './sim/tug.ts';
import type { World, WorldOptions } from './sim.ts';
import type { CampaignConfig } from './types.ts';

export const GOAL_KINDS = ['last', 'tug', 'convoy'] as const;
export type GoalKind = (typeof GOAL_KINDS)[number];

/** What two teams fight about, and which of them (its side) attacks if it is a convoy. */
export interface GoalChoice { kind: GoalKind; attackers: number }

/** The last team with ships left wins, as in any melee. */
export const LAST_TEAM: GoalChoice = { kind: 'last', attackers: 0 };

type GoalRules = Pick<CampaignConfig, 'goals' | 'tugs' | 'convoys'>;

/** What a goal goes by, which has to be the same on every screen. */
export const goalRules = ({ goals, tugs, convoys }: CampaignConfig): GoalRules => ({ goals, tugs, convoys });

/** A choice that was kept, or that another browser sent: null if it is none. */
export function checkGoal(sent: unknown): GoalChoice | null {
  const { kind, attackers } = (sent ?? {}) as { [K in keyof GoalChoice]?: unknown }, known = GOAL_KINDS.find((k) => k === kind);
  return known && (attackers === 0 || attackers === 1) ? { kind: known, attackers } : null;
}

/** How many transports the attackers have to stop: never more than there are. */
const toStop = ({ stop, transports }: GoalRules['goals']['convoy']): number => Math.min(stop, transports);

/** What the fight has in it for this goal, with each player on one of these sides. (The more attackers, the more a transport takes, or it would be gone at once.) */
export function goalFight({ goals, tugs, convoys }: GoalRules, { kind, attackers }: GoalChoice, sides: readonly number[]): Pick<WorldOptions, 'tug' | 'convoy'> {
  if (kind === 'tug') return { tug: { side: 0, spec: tugs, wins: goals.tug.wrecks } };
  if (kind === 'convoy') return { convoy: { side: 1 - attackers, count: goals.convoy.transports, spec: { ...convoys, hp: forPlayers(goals.convoy.hp, sides.filter((s) => s === attackers).length) }, wins: toStop(goals.convoy) } };
  return {};
}

const some = (n: number, what: string): string => `${n} ${what}${n === 1 ? '' : 's'}`;

/** What to do, for the menu. */
export function goalIntro({ goals: { tug, convoy } }: Pick<GoalRules, 'goals'>, { kind, attackers }: GoalChoice): string {
  if (kind === 'tug') return `The first team to tow ${some(tug.wrecks, 'wreck')} through its own gate wins.`;
  if (kind === 'convoy') return `${TEAM_NAMES[1 - attackers]} brings ${some(convoy.transports, 'transport')} through. ${TEAM_NAMES[attackers]} wins by stopping ${toStop(convoy)}.`;
  return 'Whoever loses a ship flies the next one in the list. The last team with ships left wins.';
}

/** How the goal stands, over the fight, on two lines: for whoever is on side `own` (null: on both, or on neither), with these ships (players) flown from this screen. '' once it is decided. (Short, for the room between a phone's buttons.) */
export function goalText(world: World, own: number | null, here: readonly number[]): string {
  const [c] = world.convoys, [wreck] = world.hulks;
  if (world.held || world.endTimer !== null) return '';
  if (world.tug) {
    const score = `First to ${world.tug.wins}: blue ${towedIn(world, 0)}, orange ${towedIn(world, 1)}`, tower = wreck && towerOf(world, wreck);
    const doing = !tower ? 'Fly to the wreck to hook it' : own === null ? `${TEAM_NAMES[tower.side]} has the wreck` : tower.side !== own ? 'They have the wreck: stop them'
      : here.includes(tower.player) ? 'Tow it into your gate' : 'Your side tows it: cover them';
    return `${score}\n${doing}`;
  }
  if (!c) return '';
  const toDo = own === null ? some(c.count, 'transport') : own === c.side ? `Get ${some(toGetAway(c), 'transport')} away` : `Stop ${some(c.wins!, 'transport')}`;
  return `${toDo}\n${c.caught} stopped, ${c.away} got away`;
}

/** Why the fight ended as it did, if it was the goal that decided it. */
export function goalResult(world: World): string | null {
  const [c] = world.convoys;
  if (!world.held || world.winner === null) return null;
  if (world.tug) return `${some(towedIn(world, world.winner), 'wreck')} towed in, against ${towedIn(world, 1 - world.winner)}`;
  return c ? c.side === world.winner ? `${c.away} of ${c.count} transports got away` : `${c.caught} of ${c.count} transports stopped` : null;
}
