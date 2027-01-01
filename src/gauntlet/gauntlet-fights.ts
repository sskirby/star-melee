// What a stop of a gauntlet (src/gauntlet/gauntlet-map.ts) starts its fight with: who is in it, and what it is about. For one player, and
// for two side by side (src/gauntlet/coop.ts). The game, the job that plays sent runs again (src/leaderboard/gauntlet-replay.ts) and the tools all start from this.
//
// Pure TypeScript with no DOM, so the tests and tools run it in Node.

import type { Stop } from './gauntlet-map.ts';
import { forPlayers, missionFight, missionRules, OURS, THEIRS } from '../fight-setup/missions.ts';
import { teamSeats, type Seat } from '../sim/world/seats.ts';
import { Fight } from '../sim/fight.ts';
import { type WorldOptions } from '../sim/world/world.ts';
import { SKILLS } from '../config/skill.ts';
import type {
  Config,
  FittedShip,
  GauntletMission,
  MissionConfig,
  ShipConfig,
  HazardLevel,
  Skill,
} from '../config/types.ts';
import { battleTheme, hazardsWith, type BattleSetting } from '../fight-setup/battle-setting.ts';
import { RAID, TUG } from '../config/reserved-ids.ts';

export type StopRules = Pick<Config, 'ships' | 'gauntlet' | 'campaign' | 'missions'>;

/** What the fight at a stop is started with, the players' seats first. */
export interface StopFight extends Pick<WorldOptions, 'teamFleets' | 'holdOut' | 'wayOut' | 'ward' | 'convoy' | 'tug'> {
  seats: Seat[];
  seed: number;
  hazards: HazardLevel;
  setting?: BattleSetting;
}

/** Who fights there: the players, each with the crew they have left, and the ships that come for them. */
export interface Fighters {
  ours: readonly { ship: FittedShip; crew: number }[];
  foes: readonly ShipConfig[];
  skill: Skill;
  hazards: HazardLevel;
  seed: number;
}

/** The mission of config/missions.json that this one is, with what the gauntlet has in place of its own. Undefined if it is gone (after a tweak), or the gauntlet's own. */
export function missionAt(
  { missions: { list } }: Pick<StopRules, 'missions'>,
  { id, seconds, worth: _, ...levels }: GauntletMission,
): MissionConfig | undefined {
  const mission = list.find((m) => m.id === id);
  return (
    mission && {
      ...mission,
      ...(seconds !== undefined && { seconds }),
      levels: mission.levels.map((l) => ({ ...l, ...levels })),
    }
  );
}

export function stopFight(
  config: StopRules,
  { mission }: Stop,
  { ours, foes, skill, hazards, seed }: Fighters,
): StopFight {
  const flown = ours.map(({ ship, crew }): Seat => ({ ship, crew, human: true })),
    players = ours.length;
  const { convoy } = config.gauntlet,
    { convoys, tugs, list } = config.missions,
    special = mission && missionAt(config, mission);
  if (mission && special) {
    const rules = { ...missionRules(config), list: list.map((m) => (m.id === special.id ? special : m)) };
    const { seats, ...fight } = missionFight(
      rules,
      config.ships,
      { id: special.id, level: skill },
      ours.map((o) => o.ship),
      players,
      seed,
    );
    // (Alone against a stream of enemies nobody is saved by the clock: the way out still has to be reached.)
    const leaves = special.kind === 'holdOut' && {
      holdOut: { side: OURS, seconds: special.seconds!, exit: true },
      wayOut: config.campaign.retreat,
    };
    return { ...fight, ...leaves, seats: seats.map((seat, i) => ({ ...seat, ...flown[i] })), seed, hazards };
  }
  const raid = mission?.id === RAID,
    tug = mission?.id === TUG;
  if (!raid && !tug && players === 1) return { seats: [...flown, { ship: foes[0], skill }], seed, hazards };
  const teamFleets = [ours.map((o) => o.ship), [...foes]],
    sides = [...ours.map(() => OURS), ...foes.map(() => THEIRS)];
  return {
    seats: teamSeats(teamFleets, sides).map((seat, i): Seat => ({ ...seat, ...(flown[i] ?? { skill }) })),
    seed,
    hazards,
    teamFleets,
    ...(raid && {
      convoy: {
        side: THEIRS,
        count: convoy.transports,
        spec: { ...convoys, hp: forPlayers(convoy.hp, players) },
        wins: Math.min(convoy.stop, convoy.transports),
      },
    }),
    ...(tug && { tug: { side: OURS, spec: tugs } }),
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
    theme: battleTheme(game, hazardsWith(hazards, setting), seed, setting),
  });
}
