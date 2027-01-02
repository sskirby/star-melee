// The missions that bring their own enemies (config/missions.json, those with `levels`): everyone is on one team, the blue one, and takes on
// something together, such as the flagship or a storm. What is there grows with the number of players. This makes a fight
// of a mission: the same on every screen for the same seed. A melee with PvE picked has them (MeleeSeating holds which one, and MeleeMode
// flies it), and so does the gauntlet. What there is to do in any mission: mission-plans.ts.
// No DOM, so the tests and tools run it in Node.

import { SKILLS } from '../config/skill.ts';
import { teamSeats, type Seat } from '../sim/world/seats.ts';
import { OURS, placesInTeam, type Side, THEIRS } from '../sim/world/sides.ts';
import type { World } from '../sim/world/world.ts';
import type { Config, FittedShip, ShipConfig, Skill } from '../config/types.ts';
import { type MissionWithEnemies, pveMissions } from '../config/mission-rules.ts';
import type { MissionConfig, MissionLevel, MissionsConfig, PerPlayer } from '../config/mission-types.ts';
import { upgraded } from './upgrades.ts';
import { makeRng, shuffled } from '../maths/util.ts';
import { forPlayers, missionPlans, type MissionPlans, type PlanRules, rolesAgainstComputer } from './mission-plans.ts';

/** Which mission, and how hard it is. */
export interface MissionChoice {
  id: string;
  level: Skill;
}

/** A mission's fight: who is in it, from the players on, and what it is about. */
export interface MissionFight extends MissionPlans {
  seats: (Seat & { side: Side })[];
  teamFleets: FittedShip[][];
}

/** What a mission goes by besides itself: the flagship is the campaign's, and so is the gate to leave by. */
type MissionRules = PlanRules & Pick<MissionsConfig, 'list'> & Pick<Config['campaign'], 'flagship'>;

/** All that the missions of a melee go by, which has to be the same on every screen. */
export const missionRules = ({
  missions: { list, convoys, tugs, wards },
  campaign: { flagship, retreat },
}: Pick<Config, 'missions' | 'campaign'>): MissionRules => ({ list, flagship, retreat, convoys, tugs, wards });

/** The picked one of the missions that everyone can take on together, or the first there is if it is gone (after a tweak). */
export function missionOf(missions: Pick<MissionsConfig, 'list'>, choice: MissionChoice | null): MissionWithEnemies {
  const all = pveMissions(missions);
  return all.find((m) => m.id === choice?.id) ?? all[0];
}

/** A choice that was kept, or that another browser sent: null if there is no such mission. */
export function checkMission(missions: Pick<MissionsConfig, 'list'>, sent: unknown): MissionChoice | null {
  const { id, level } = (sent ?? {}) as { [K in keyof MissionChoice]?: unknown };
  return pveMissions(missions).some((m) => m.id === id) && SKILLS.some((s) => s === level)
    ? { id: id as string, level: level as Skill }
    : null;
}

/** The picked mission's fight, for so many players, who fly these `ours` in turns. */
export const missionFight = (
  rules: MissionRules,
  ships: readonly ShipConfig[],
  choice: MissionChoice,
  ours: readonly FittedShip[],
  players: number,
  seed: number,
): MissionFight => fightOfMission(rules, ships, missionOf(rules, choice), { ours, players, level: choice.level, seed });

/** The same for any mission with its own enemies. */
export function fightOfMission(
  rules: Omit<MissionRules, 'list'>,
  ships: readonly ShipConfig[],
  mission: MissionWithEnemies,
  { ours, players, level: skill, seed }: { ours: readonly FittedShip[]; players: number; level: Skill; seed: number },
): MissionFight {
  const level = mission.levels[SKILLS.indexOf(skill)],
    boss = bossOf(mission, rules, ships),
    enemies: FittedShip[] = rollEnemies(ships, mission.score, count(level.ships, players), seed);
  const theirs = boss ? [bossFor(boss, level, players), ...enemies] : enemies,
    atOnce = Math.min(theirs.length, count(level.atOnce, players) + (boss ? 1 : 0));
  const teamFleets = [ours.slice(), theirs],
    rocks = level.rocks ? forPlayers(level.rocks, players) : 1;
  return {
    seats: missionSeats(mission, level.skill, boss, teamFleets, { players, atOnce }),
    teamFleets,
    ...missionPlans(mission, rules, ships, rolesAgainstComputer(mission, players), rocks),
  };
}

/** The one huge ship of a mission, if it has one. */
function bossOf(
  { flagship: isFlagship, monster, name }: MissionConfig,
  { flagship }: Pick<MissionRules, 'flagship'>,
  ships: readonly ShipConfig[],
): FittedShip | null {
  const byId = (id: string) => ships.find((s) => s.id === id) ?? ships[0];
  if (isFlagship) {
    const { fit } = flagship,
      of = byId(flagship.ship);
    return upgraded(
      {
        ...of,
        name: flagship.name,
        radius: fit.radius,
        mass: fit.mass,
        model: { ...of.model, type: 'flagship', scale: fit.size / fit.radius },
        flagship: fit,
      },
      flagship.multiply,
    );
  }
  if (!monster) return null;
  const of = byId(monster.ship);
  return { ...of, name, radius: of.radius * monster.size, mass: of.mass * monster.size };
}

/** So many enemies from the ships with such a score, or else those nearest to it: as many different ones as there are. */
function rollEnemies(
  ships: readonly ShipConfig[],
  [min, max]: readonly [number, number],
  n: number,
  seed: number,
): ShipConfig[] {
  const off = (s: ShipConfig) => Math.max(0, min - s.score, s.score - max),
    nearest = Math.min(...ships.map(off));
  const drawn = shuffled(
    ships.filter((s) => off(s) <= nearest),
    makeRng(seed),
  );
  return Array.from({ length: n }, (_, i) => drawn[i % drawn.length]);
}

const count = (n: PerPlayer | undefined, players: number): number => (n ? Math.round(forPlayers(n, players)) : 0);

/** The huge ship of a mission, as strong as it is for so many players. */
const bossFor = (boss: FittedShip, { crew, power }: MissionLevel, players: number): FittedShip =>
  upgraded(boss, {
    crew: crew ? forPlayers(crew, players) : 1,
    ...(power && { energy: forPlayers(power, players), regen: forPlayers(power, players) }),
  });

/** Who sits where at the start, so many of each side: the players, and then the enemies by name, some of whom come later. */
function missionSeats(
  { foe, first = 0, every }: MissionWithEnemies,
  skill: Skill,
  boss: FittedShip | null,
  teamFleets: FittedShip[][],
  { players, atOnce }: { players: number; atOnce: number },
): MissionFight['seats'] {
  const sides = [...Array<Side>(players).fill(OURS), ...Array<Side>(atOnce).fill(THEIRS)],
    places = placesInTeam(sides);
  const nameOf = (place: number) => (boss && !place ? boss.name : `${foe} ${place + (boss ? 0 : 1)}`);
  return teamSeats(teamFleets, sides).map((seat, i) =>
    seat.side === OURS
      ? seat
      : { ...seat, skill, name: nameOf(places[i]), ...(every !== undefined && { arrives: first + every * places[i] }) },
  );
}

/** Did the players do it? (A ship lost to the rocks, or everyone at once, is no draw here.) */
export const isDone = (world: Pick<World, 'winner'>): boolean => world.winner === OURS;
