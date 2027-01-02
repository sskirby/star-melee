// What a fight has in it for a mission: its tasks, by the numbers that the mission gives them (config/missions.json), and its arena. Every
// mode that plays missions sets its fights up with this, so that a tug of war is the same everywhere. Who is in the fight: missions.ts beside this, or the mode.

import type { MissionArena, MissionConfig, MissionsConfig, MissionTasks, PerPlayer } from '../config/mission-types.ts';
import type { Config, ShipConfig } from '../config/types.ts';
import { lookOf } from '../sim/tasks/ward.ts';
import type { ConvoyPlan, HoldOut, TugPlan, WardPlan } from '../sim/world/plans.ts';
import { BLUE_TEAM, otherSide, OURS, type Side, THEIRS } from '../sim/world/sides.ts';
import type { WorldOptions } from '../sim/world/world.ts';
import type { FightSetting } from './fight-setting.ts';

/** What the numbers of a mission go on top of, and the gate that a side leaves by. */
export type PlanRules = Pick<MissionsConfig, 'convoys' | 'tugs' | 'wards'> & Pick<Config['campaign'], 'retreat'>;

/** Who does what in a fight: one side attacks what the other has to bring through, save or protect. */
export interface Roles {
  attackers: Side;
  /** How many players attack at the start. */
  attacking: number;
}

/** A mission's part of a fight. */
export interface MissionPlans extends Pick<WorldOptions, 'tug' | 'convoy' | 'ward' | 'holdOut' | 'wayOut'> {
  setting?: FightSetting;
}

/** What a fight has in it for this mission. `rocks`: how many times as many of them there are. */
export function missionPlans(
  { tasks, arena }: Pick<MissionConfig, 'tasks' | 'arena'>,
  rules: PlanRules,
  ships: readonly ShipConfig[],
  { attackers, attacking }: Roles,
  rocks = 1,
): MissionPlans {
  const { tugOfWar, towJob, convoy, ward, holdOut } = tasks,
    defenders = otherSide(attackers);
  return {
    ...(tugOfWar && { tug: tugOfWarPlan(tugOfWar, rules) }),
    ...(towJob && { tug: towJobPlan(towJob, rules, defenders) }),
    ...(convoy && { convoy: convoyPlan(convoy, rules, defenders, attacking) }),
    ...(ward && { ward: wardPlan({ ...rules.wards, ...ward }, ships, defenders, rocks) }),
    ...(holdOut && { holdOut: holdOutPlan(holdOut, defenders) }),
    ...(holdOut?.exit && { wayOut: rules.retreat }),
    ...(arena && { setting: settingOf(arena, rocks) }),
  };
}

/** Who does what where everyone is up against the computer: ours stop a convoy, and in anything else it is theirs who attack. */
export const rolesAgainstComputer = ({ tasks }: Pick<MissionConfig, 'tasks'>, players: number): Roles => ({
  attackers: tasks.convoy ? OURS : THEIRS,
  attacking: players,
});

const tugOfWarPlan = ({ wrecks, wreck }: TaskNumbers<'tugOfWar'>, { tugs }: PlanRules): TugPlan => ({
  side: BLUE_TEAM,
  spec: { ...tugs, ...wreck },
  wins: wrecks,
});

const towJobPlan = (towJob: TaskNumbers<'towJob'>, { tugs }: PlanRules, defenders: Side): TugPlan => ({
  side: defenders,
  spec: { ...tugs, ...towJob.wreck },
  falls: true,
  wins: toSave(towJob),
  burns: toBurn(towJob),
});

/** (The more attackers, the more a transport takes, or it would be gone at once.) */
const convoyPlan = (
  convoy: TaskNumbers<'convoy'>,
  { convoys }: PlanRules,
  defenders: Side,
  attacking: number,
): ConvoyPlan => ({
  side: defenders,
  count: convoy.transports,
  spec: { ...convoys, ...convoy.transport, ...(convoy.hp && { hp: forPlayers(convoy.hp, attacking) }) },
  wins: toStop(convoy),
});

/** The ship to protect, with rocks that come this many times as often. */
function wardPlan(spec: WardPlan['spec'], ships: readonly ShipConfig[], side: Side, rocks: number): WardPlan {
  const [slow, fast] = spec.rocks.every;
  return {
    side,
    spec: { ...spec, rocks: { ...spec.rocks, every: [slow / rocks, fast / rocks] } },
    look: lookOf(ships.find((s) => s.id === spec.ship) ?? ships[0]),
  };
}

const holdOutPlan = ({ seconds, toTheEnd, exit }: TaskNumbers<'holdOut'>, side: Side): HoldOut => ({
  side,
  seconds,
  ...(toTheEnd && { toTheEnd }),
  ...(exit && { exit }),
});

/** The arena of a mission, with this many times the rocks of its storm. */
const settingOf = ({ storm, ...arena }: MissionArena, rocks: number): FightSetting => ({
  ...arena,
  ...(storm && { storm: { ...storm, asteroids: storm.asteroids * rocks } }),
});

type TaskNumbers<K extends keyof MissionTasks> = NonNullable<MissionTasks[K]>;

/** How many transports the attackers have to stop: never more than there are. */
export const toStop = ({ stop, transports }: TaskNumbers<'convoy'>): number => Math.min(stop, transports);

/** The same for the wrecks that have to burn up. */
export const toBurn = ({ burned, wrecks }: TaskNumbers<'towJob'>): number => Math.min(burned, wrecks);

/** How many of them the others have to save, so that there aren't enough left for that. */
export const toSave = (towJob: TaskNumbers<'towJob'>): number => towJob.wrecks - toBurn(towJob) + 1;

/** How many there are for a team of this size. */
export const forPlayers = ({ one, more }: PerPlayer, players: number): number => one + more * (players - 1);
