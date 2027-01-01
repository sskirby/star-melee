// The missions of a melee with PvE picked: everyone is on one team, the blue one, and takes on something together, such as the
// flagship or a storm (config/missions.json, `list`). What is there grows with the number of players. This makes a fight
// of a mission: the same on every screen for the same seed. MeleeSeating holds which one is picked, and MeleeMode flies it.
// No DOM, so the tests and tools run it in Node.

import { lookOf } from '../sim/missions/ward.ts';
import { SKILLS } from '../config/skill.ts';
import { teamSeats, type Seat } from '../sim/world/seats.ts';
import { placesInTeam } from '../sim/world/sides.ts';
import type { World, WorldOptions } from '../sim/world/world.ts';
import type {
  Config,
  FittedShip,
  MissionConfig,
  MissionsConfig,
  PerPlayer,
  ShipConfig,
  Skill,
} from '../config/types.ts';
import { upgraded } from './upgrades.ts';
import { makeRng, shuffled } from '../maths/util.ts';
import type { BattleSetting } from './battle-setting.ts';

/** Which mission, and how hard it is. */
export interface MissionChoice {
  id: string;
  level: Skill;
}

/** A mission's fight: who is in it, from the players on, and what it is about. */
export interface MissionFight extends Pick<WorldOptions, 'holdOut' | 'ward'> {
  seats: (Seat & { side: number })[];
  teamFleets: FittedShip[][];
  setting?: BattleSetting;
}

/** The side that the players are on, and that of whatever they are up against. */
export const OURS = 0,
  THEIRS = 1;

type MissionRules = Pick<MissionsConfig, 'list' | 'wards'> & Pick<Config['campaign'], 'flagship'>;

/** What a mission goes by, which has to be the same on every screen. The flagship is the campaign's. */
export const missionRules = ({
  missions: { list, wards },
  campaign: { flagship },
}: Pick<Config, 'missions' | 'campaign'>): MissionRules => ({ list, flagship, wards });

/** The picked mission, or the first there is if it is gone (after a tweak). */
export const missionOf = ({ list }: Pick<MissionsConfig, 'list'>, choice: MissionChoice | null): MissionConfig =>
  list.find((m) => m.id === choice?.id) ?? list[0];

/** A choice that was kept, or that another browser sent: null if there is no such mission. */
export function checkMission({ list }: Pick<MissionsConfig, 'list'>, sent: unknown): MissionChoice | null {
  const { id, level } = (sent ?? {}) as { [K in keyof MissionChoice]?: unknown };
  return list.some((m) => m.id === id) && SKILLS.some((s) => s === level)
    ? { id: id as string, level: level as Skill }
    : null;
}

/** How many there are for a team of this size. */
export const forPlayers = ({ one, more }: PerPlayer, players: number): number => one + more * (players - 1);
const count = (n: PerPlayer | undefined, players: number): number => (n ? Math.round(forPlayers(n, players)) : 0);

/** So many enemies from the ships with such a score, or else those nearest to it: as many different ones as there are. */
function drawEnemies(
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

/** The one huge ship of a mission, if it has one. */
function bossOf(
  { kind, monster, name }: MissionConfig,
  { flagship }: MissionRules,
  ships: readonly ShipConfig[],
): FittedShip | null {
  const byId = (id: string) => ships.find((s) => s.id === id) ?? ships[0];
  if (kind === 'flagship') {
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
  if (kind !== 'monster' || !monster) return null;
  const of = byId(monster.ship);
  return { ...of, name, radius: of.radius * monster.size, mass: of.mass * monster.size };
}

/** The fight of this mission for so many players, who fly these `ours` in turns. */
export function missionFight(
  rules: MissionRules,
  ships: readonly ShipConfig[],
  choice: MissionChoice,
  ours: readonly FittedShip[],
  players: number,
  seed: number,
): MissionFight {
  const mission = missionOf(rules, choice),
    { kind, seconds = 0, first = 0, every } = mission;
  const level = mission.levels[SKILLS.indexOf(choice.level)],
    { skill } = level;
  const boss = bossOf(mission, rules, ships),
    enemies: FittedShip[] = drawEnemies(ships, mission.score, count(level.ships, players), seed);
  const theirs = boss
    ? [
        upgraded(boss, {
          crew: level.crew ? forPlayers(level.crew, players) : 1,
          ...(level.power && { energy: forPlayers(level.power, players), regen: forPlayers(level.power, players) }),
        }),
        ...enemies,
      ]
    : enemies;
  const teamFleets = [ours.slice(), theirs],
    atOnce = Math.min(theirs.length, count(level.atOnce, players) + (boss ? 1 : 0));
  const sides = [...Array<number>(players).fill(OURS), ...Array<number>(atOnce).fill(THEIRS)],
    places = placesInTeam(sides);
  const nameOf = (place: number) => (boss && !place ? boss.name : `${mission.foe} ${place + (boss ? 0 : 1)}`);
  const seats = teamSeats(teamFleets, sides).map((seat, i): MissionFight['seats'][number] =>
    seat.side === OURS
      ? seat
      : { ...seat, skill, name: nameOf(places[i]), ...(every !== undefined && { arrives: first + every * places[i] }) },
  );
  const fight: MissionFight = { seats, teamFleets },
    rocks = level.rocks ? forPlayers(level.rocks, players) : 1;
  const holdOut = { side: OURS, seconds, toTheEnd: true };
  switch (kind) {
    case 'flagship':
    case 'monster':
      return fight;
    case 'holdOut':
      return { ...fight, holdOut };
    case 'storm':
      return {
        ...fight,
        holdOut,
        setting: {
          shower: true,
          ...(mission.storm && { storm: { ...mission.storm, asteroids: mission.storm.asteroids * rocks } }),
        },
      };
    case 'protect': {
      const { wards: spec } = rules,
        [slow, fast] = spec.rocks.every;
      // (Round a planet: a star's flares would hide what is marked.)
      return {
        ...fight,
        holdOut,
        setting: { body: 'planet', shower: true },
        ward: {
          side: OURS,
          spec: { ...spec, rocks: { ...spec.rocks, every: [slow / rocks, fast / rocks] } },
          look: lookOf(ships.find((s) => s.id === spec.ship) ?? ships[0]),
        },
      };
    }
  }
}

/** Did the players do it? (A ship lost to the rocks, or everyone at once, is no draw here.) */
export const isDone = (world: Pick<World, 'winner'>): boolean => world.winner === OURS;
