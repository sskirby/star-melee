// What a stop of a gauntlet (src/gauntlet/gauntlet-map.ts) starts its fight with: who is in it, and what it is about. For one player, and
// for two side by side (src/gauntlet/coop.ts). The game, the job that plays sent runs again (src/leaderboard/gauntlet-replay.ts) and the tools all start from this.
//
// Pure TypeScript with no DOM, so the tests and tools run it in Node.

import type { Stop } from './gauntlet-map.ts';
import { forPlayers, missionFight, missionRules } from '../fight-setup/missions.ts';
import { teamSeats, type Seat } from '../sim/world/seats.ts';
import { Fight } from '../sim/fight.ts';
import { type WorldOptions } from '../sim/world/world.ts';
import { SKILLS } from '../config/skill.ts';
import type { Config, FittedShip, GauntletMission, ShipConfig, HazardLevel, Skill } from '../config/types.ts';
import type { MissionConfig } from '../config/mission-types.ts';
import { fightTheme, hazardsWith, type FightSetting } from '../fight-setup/fight-setting.ts';
import { RAID, TUG, type OwnMission } from '../config/reserved-ids.ts';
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

/** What the fight at this stop is started with. */
export function stopFight(config: StopRules, { mission }: Stop, fighters: Fighters): StopFight {
  const listed = mission && missionAt(config, mission);
  if (listed) return listedMission(config, listed, fighters);
  const own = mission && ownRulesOf(mission);
  if (own) return { ...sideAgainstSide(fighters), ...own.task(config, fighters.ours.length) };
  return fighters.ours.length === 1 ? oneAgainstOne(fighters) : sideAgainstSide(fighters);
}

/** One of the missions of config/missions.json, which brings its own enemies. */
function listedMission(config: StopRules, mission: MissionConfig, { ours, skill, hazards, seed }: Fighters): StopFight {
  const { seats, ...fight } = missionFight(
    rulesWith(config, mission),
    config.ships,
    { id: mission.id, level: skill },
    ours.map((o) => o.ship),
    ours.length,
    seed,
  );
  const flown = playerSeats(ours);
  return {
    ...fight,
    ...(mission.kind === 'holdOut' && holdOutAndLeave(config, mission)),
    seats: seats.map((seat, i) => ({ ...seat, ...flown[i] })),
    seed,
    hazards,
  };
}

/** The rules of the missions, with this one in place of the one with its id. */
const rulesWith = (config: StopRules, mission: MissionConfig) => ({
  ...missionRules(config),
  list: config.missions.list.map((m) => (m.id === mission.id ? mission : m)),
});

/** Alone against a stream of enemies nobody is saved by the clock: the way out still has to be reached. */
const holdOutAndLeave = (
  { campaign }: StopRules,
  { seconds }: MissionConfig,
): Pick<StopFight, 'holdOut' | 'wayOut'> => ({
  holdOut: { side: OURS, seconds: seconds!, exit: true },
  wayOut: campaign.retreat,
});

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

/** What a mission of the gauntlet's own is called, what to do in it, and what its fight is about. */
interface OwnRules {
  name: string;
  what(config: Pick<StopRules, 'gauntlet'>): string;
  task(config: StopRules, players: number): Pick<StopFight, 'convoy' | 'tug'>;
}

const OWN_RULES: Readonly<Record<OwnMission, OwnRules>> = {
  [RAID]: {
    name: 'Convoy raid',
    what: ({ gauntlet: { convoy } }) =>
      `Stop ${Math.min(convoy.stop, convoy.transports)} of ${convoy.transports} transports`,
    task: (config, players) => ({ convoy: convoyToRaid(config, players) }),
  },
  [TUG]: {
    name: 'Tug of war',
    what: () => 'Tow the wreck into your gate, before they tow it into theirs',
    task: ({ missions }) => ({ tug: { side: OURS, spec: missions.tugs } }),
  },
};

/** The rules of this mission if it is one of the gauntlet's own, or undefined if it is in config/missions.json. */
export const ownRulesOf = ({ id }: GauntletMission): OwnRules | undefined =>
  Object.hasOwn(OWN_RULES, id) ? OWN_RULES[id as OwnMission] : undefined;

/** The convoy that so many players are to stop. */
const convoyToRaid = ({ gauntlet: { convoy }, missions }: StopRules, players: number): StopFight['convoy'] => ({
  side: THEIRS,
  count: convoy.transports,
  spec: { ...missions.convoys, hp: forPlayers(convoy.hp, players) },
  wins: Math.min(convoy.stop, convoy.transports),
});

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
