// What a stop of a gauntlet (src/gauntlet/gauntlet-map.ts) starts its fight with: who is in it, and what it is about. For one player, and
// for two side by side (src/gauntlet/coop.ts). The game, the job that plays sent runs again (src/leaderboard/gauntlet-replay.ts) and the tools all start from this.
//
// Pure TypeScript with no DOM, so the tests and tools run it in Node.

import type { Stop } from './gauntlet-map.ts';
import { missionPlans, rolesAgainstComputer } from '../fight-setup/mission-plans.ts';
import { bringsEnemies, type MissionWithEnemies } from '../config/mission-rules.ts';
import { fightOfMission, missionRules } from '../fight-setup/missions.ts';
import { teamSeats, type Seat } from '../sim/world/seats.ts';
import { Fight } from '../sim/fight.ts';
import { type WorldOptions } from '../sim/world/world.ts';
import { SKILLS } from '../config/skill.ts';
import type { Config, FittedShip, GauntletMission, ShipConfig, HazardLevel, Skill } from '../config/types.ts';
import type { MissionConfig } from '../config/mission-types.ts';
import { fightTheme, hazardsWith, type FightSetting } from '../fight-setup/fight-setting.ts';
import { deepMerge } from '../maths/util.ts';
import { OURS, THEIRS } from '../sim/world/sides.ts';

export type StopRules = Pick<Config, 'ships' | 'gauntlet' | 'campaign' | 'missions'>;

/** What the fight at a stop is started with, the players' seats first. */
export interface StopFight extends Pick<WorldOptions, 'teamFleets' | 'holdOut' | 'wayOut' | 'ward' | 'convoy' | 'tug'> {
  seats: Seat[];
  seed: number;
  hazards: HazardLevel;
  setting?: FightSetting;
}

/** Who fights there: the players, each with the crew they have left, and the ships that come for them. */
export interface Fighters {
  ours: readonly { ship: FittedShip; crew: number }[];
  foes: readonly ShipConfig[];
  skill: Skill;
  hazards: HazardLevel;
  seed: number;
}

/** The mission of config/missions.json that this one is, with what the gauntlet has in place of its own. Undefined if it is gone (after a tweak). */
export function missionAt(
  { missions: { list } }: Pick<StopRules, 'missions'>,
  { id, name, tasks, worth: _, ...levels }: GauntletMission,
): MissionConfig | undefined {
  const mission = list.find((m) => m.id === id);
  return (
    mission && {
      ...mission,
      name: name ?? mission.name,
      tasks: deepMerge(mission.tasks, tasks),
      ...(mission.levels && { levels: mission.levels.map((l) => ({ ...l, ...levels })) }),
    }
  );
}

/** What the fight at this stop is started with. */
export function stopFight(config: StopRules, { mission: at }: Stop, fighters: Fighters): StopFight {
  const mission = at && missionAt(config, at);
  if (!mission) return fighters.ours.length === 1 ? oneAgainstOne(fighters) : sideAgainstSide(fighters);
  return bringsEnemies(mission)
    ? againstItsEnemies(config, mission, fighters)
    : {
        ...sideAgainstSide(fighters),
        ...missionPlans(
          mission,
          missionRules(config),
          config.ships,
          rolesAgainstComputer(mission, fighters.ours.length),
        ),
      };
}

/** A mission that brings its own enemies, whoever would come otherwise. */
function againstItsEnemies(
  config: StopRules,
  mission: MissionWithEnemies,
  { ours, skill, hazards, seed }: Fighters,
): StopFight {
  const { seats, ...fight } = fightOfMission(missionRules(config), config.ships, mission, {
    ours: ours.map((o) => o.ship),
    players: ours.length,
    level: skill,
    seed,
  });
  const flown = playerSeats(ours);
  return { ...fight, seats: seats.map((seat, i) => ({ ...seat, ...flown[i] })), seed, hazards };
}

/** The players' seats: each with their ship and the crew it has left. */
const playerSeats = (ours: Fighters['ours']): Seat[] => ours.map(({ ship, crew }) => ({ ship, crew, human: true }));

const oneAgainstOne = ({ ours, foes, skill, seed, hazards }: Fighters): StopFight => ({
  seats: [...playerSeats(ours), { ship: foes[0], skill }],
  seed,
  hazards,
});

/** All the players on one side, and all that come for them on the other. */
function sideAgainstSide({ ours, foes, skill, seed, hazards }: Fighters): StopFight {
  const flown = playerSeats(ours),
    teamFleets = [ours.map((o) => o.ship), [...foes]],
    sides = [...ours.map(() => OURS), ...foes.map(() => THEIRS)];
  return {
    seats: teamSeats(teamFleets, sides).map((seat, i): Seat => ({ ...seat, ...(flown[i] ?? { skill }) })),
    seed,
    hazards,
    teamFleets,
  };
}

/** How good a pilot an ace is: one better than the others there. */
export const aceSkill = (skill: Skill): Skill => SKILLS[Math.min(SKILLS.length - 1, SKILLS.indexOf(skill) + 1)];

/** This fight, ready to be flown: the same as MatchFlow.newWorld makes of it. */
export function stopWorld(game: Config['game'], { seats, seed, hazards, setting, ...rules }: StopFight): Fight {
  return new Fight(game, seats, {
    ...rules,
    seed,
    hazardLevel: hazardsWith(hazards, setting),
    theme: fightTheme(game, hazardsWith(hazards, setting), seed, setting),
  });
}
