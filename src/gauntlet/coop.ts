// The gauntlet for two, at one keyboard, online (src/online/online-gauntlet.ts), or one player with a computer as wingman: both fly side by side against ever stronger pairs of computer ships. Each has a
// run of their own (src/gauntlet/gauntlet.ts) with its own crew, upgrades and offers, and the two are won and lost together:
// a ship that is lost in a fight its partner wins is towed home, and with both gone the run is over. They fly the same way over one
// map, on which both settle after each stop: if they can't agree, chance decides.
//
// Like a run for one, all of it follows from its seed, the ships, the choices and the keys pressed. No DOM, so the tests run it in Node.

import { GauntletRun, parseRuns, withRun, type Offer, type RunConfig, type RunRecord } from './gauntlet.ts';
import { stopFight, type StopFight } from './gauntlet-fights.ts';
import { rollAces, rollMap, type GauntletMap, type Stop } from './gauntlet-map.ts';
import { rollPairs } from './opponents.ts';
import { AIPilot } from '../ai/ai.ts';
import type { World } from '../sim/world/world.ts';
import { makeRng, hashText } from '../maths/util.ts';
import { parseList } from '../browser/saved-list.ts';
import { isSkill } from '../config/skill.ts';
import type { GauntletConfig, ShipConfig, HazardLevel, Skill } from '../config/types.ts';
import { OURS, type Side, THEIRS } from '../sim/world/sides.ts';
import { PLAYER_2, type PlayerNumber } from '../config/players.ts';

/** Which side each ship is on (src/sim/world/sides.ts) in a fight of two against two: the players', then the computer's. */
export const COOP_SIDES: readonly Side[] = [OURS, OURS, THEIRS, THEIRS];

/** What a computer that flies in a player's seat is called. */
export const WINGMAN = 'Computer wingman';

/**
 * Computers for all ships of a fight online, where one page flies them for everyone. The world's chance is the same on every screen, so they can't draw
 * from it, and each draws its own, so that one that takes a player's place halfway changes nothing for the others.
 */
export const pilotsApart = (world: World, { seats }: StopFight): AIPilot[] =>
  world.ships.map((s, i) =>
    Object.assign(new AIPilot(world, s, seats[i].skill), { rng: makeRng((world.seed + i) >>> 0) }),
  );

/** Sets the draw between two ways apart from those of what the computer picks. */
const WAY_SEED = 0x77a1;

/** One fight of it: against whom, and where. */
interface CoopFight {
  stop: Stop;
  ships: ShipConfig[];
  skill: Skill;
  hazards: HazardLevel;
  seed: number;
  number: number;
}

export class CoopRun {
  /** Each player's own part of it. */
  readonly runs: readonly [GauntletRun, GauntletRun];
  /** The offer or the way that each player has settled on, until both have. */
  readonly picked: (number | null)[] = [null, null];
  /** Whose ship was lost in the last fight, though the other's wasn't. */
  towed: readonly boolean[] = [false, false];
  /** How well the computer flies the second ship, if it does all along. Its upgrades are the player's to pick. */
  readonly wingman: Skill | undefined;
  private readonly config: RunConfig;

  /** `pairs`: who comes, two to a fight, if that is settled already (the run of a day). Otherwise they are rolled (rollPairs). */
  constructor(
    [a, b]: readonly ShipConfig[],
    config: RunConfig,
    seed: number,
    { pairs, wingman }: { pairs?: readonly ShipConfig[]; wingman?: Skill } = {},
  ) {
    const { ships, gauntlet: rules } = config;
    this.config = config;
    this.wingman = wingman;
    pairs ??= rollPairs([a, b], ships, rules.fights, makeRng(seed >>> 0));
    const fights = rules.fights.slice(0, pairs.length / 2), // (as in a run of one: GauntletRun)
      map = rollMap({ ...rules, fights }, seed >>> 0),
      aces = rollAces(ships, { fights }, [a, b, ...pairs], seed >>> 0, 2);
    // (The seeds differ, or both would be offered the same.)
    const run = (ship: ShipConfig, i: number) =>
      new GauntletRun(
        ship,
        config,
        i ? parseInt(hashText(`${seed} ${i}`), 16) : seed,
        pairs!.filter((_, k) => k % 2 === i),
        { map, aces: aces.map((two) => two[i]) },
      );
    this.runs = [run(a, 0), run(b, 1)];
  }

  get won(): number {
    return this.runs[0].won;
  }
  get length(): number {
    return this.runs[0].length;
  }
  get cleared(): boolean {
    return this.runs[0].cleared;
  }
  get lost(): boolean {
    return this.runs[0].lost;
  }
  get over(): boolean {
    return this.runs[0].over;
  }
  get map(): GauntletMap {
    return this.runs[0].map;
  }
  get path(): readonly number[] {
    return this.runs[0].path;
  }
  get stop(): Stop {
    return this.runs[0].stop;
  }
  get next(): Stop | null {
    return this.runs[0].next;
  }
  get picksLeft(): number {
    return this.runs[0].picksLeft;
  }
  get rules(): GauntletConfig {
    return this.runs[0].rules;
  }
  get failed(): boolean {
    return this.runs[0].failed;
  }
  /** There is something to pick before the next fight. Both always have the same number of things to pick. */
  get choosing(): boolean {
    return this.runs[0].choosing;
  }
  /** The stops to choose from, once both have what they won: one choice for the two. */
  get ways(): readonly number[] {
    return this.runs[0].ways;
  }
  /** One score for the two. */
  get points(): number {
    return this.runs[0].points + this.runs[1].points;
  }
  /** What the last win was worth. */
  get gained(): number {
    return this.runs[0].gained.points + this.runs[1].gained.points;
  }

  /** The fight that is on or comes next; after the last, that one. */
  get fight(): CoopFight {
    return this.fightAt(this.runs[0].fight.number - 1, this.stop);
  }
  private fightAt(column: number, stop: Stop): CoopFight {
    const [{ ship, ...rest }, theirs] = this.runs.map((r) => r.fightAt(column, stop));
    return { ...rest, ships: [ship, theirs.ship] };
  }

  /** What that fight is started with, the players' seats first. */
  get start(): StopFight {
    return this.startOf(this.fight);
  }
  private startOf({ ships: foes, stop, ...fight }: CoopFight): StopFight {
    const start = stopFight(this.config, stop, { ...fight, ours: this.runs, foes });
    const skill = this.wingman;
    return skill
      ? {
          ...start,
          seats: start.seats.map((seat, i) =>
            i === PLAYER_2 ? { ...seat, human: false, skill, name: 'Wingman' } : seat,
          ),
        }
      : start;
  }

  /** How each fight that may be next is started. */
  get nextStarts(): StopFight[] {
    const { won, nextStops } = this.runs[0];
    return nextStops.filter((s) => s.kind !== 'dock').map((s) => this.startOf(this.fightAt(won, s)));
  }

  /** The fight is over, with this much crew left on each player's ship: 0 if it is lost. With both lost the run is, even if they took the others along. `failed`: their mission. */
  finishFight(crewLeft: readonly number[], { failed }: { failed?: boolean } = {}): void {
    if (this.over || this.choosing) return;
    const lost = this.runs.map((_, i) => crewLeft[i] <= 0),
      all = lost.every(Boolean);
    this.towed = lost.map((gone) => gone && !all);
    this.runs.forEach((r, i) => {
      const towed = this.towed[i];
      r.finishFight(towed ? crewOnceTowed(r) : crewLeft[i], { failed, towed });
    });
  }

  /** What player i can pick from, if it isn't the way. (If the next fight failed to start, the picks are made and only that is left to try again.) */
  offers(i: PlayerNumber): readonly Offer[] {
    if (this.ways.length) return [];
    const { offers } = this.runs[i];
    return offers.length ? offers : [{ repair: 0 }];
  }

  /** How many things player i can pick from now: offers or ways. */
  choices(i: PlayerNumber): number {
    return this.ways.length || this.offers(i).length;
  }

  /** Player i settles on one of them, or takes that back by picking it again. Returns whether both have settled: then each gets theirs, and it goes on. */
  pick(i: PlayerNumber, index: number): boolean {
    return this.settle(i, this.picked[i] === index ? null : index) && this.take() !== null;
  }

  /** Player i settles on this one, or on none yet. False if there is no such thing. */
  settle(i: PlayerNumber, index: number | null): boolean {
    if (index !== null && !(Number.isInteger(index) && index >= 0 && index < this.choices(i))) return false;
    this.picked[i] = index;
    return true;
  }

  /** Player i has settled on none of them yet. */
  unsettle(i: PlayerNumber): void {
    this.picked[i] = null;
  }

  /** Each gets what they have settled on, once both have: which those were. Of two ways it is one, rolled by the seed: the same on every screen. Null before that. */
  take(): [number, number] | null {
    const [a, b] = this.picked;
    if (a === null || b === null) return null;
    const way = this.ways.length ? this.oneWay(a, b) : null;
    [a, b].forEach((index, i) => {
      this.runs[i].take(way ?? index);
      this.picked[i] = null;
    });
    return [a, b];
  }

  /** Which of the ways that the two have settled on they fly. */
  private oneWay(a: number, b: number): number {
    const draw = makeRng((this.runs[0].seed ^ WAY_SEED) + this.won)();
    return draw < 0.5 ? a : b;
  }

  /** What a computer flying for player i settles on, of what a win offers: repairs with less than half its crew left, else any of the rest. Never a graft: it may be flying for somebody who comes back, and wants their own special. */
  computersPick(i: PlayerNumber): number {
    const { crew, ship, seed, won } = this.runs[i],
      offers = this.offers(i),
      repairs = offers.findIndex((o) => 'repair' in o);
    const rest = offers.flatMap((o, k) => (k === repairs || ('upgrade' in o && o.upgrade.graft) ? [] : [k]));
    return crew < ship.crew / 2 || !rest.length
      ? Math.max(0, repairs)
      : rest[Math.floor(makeRng((seed + won) >>> 0)() * rest.length)];
  }
}

/** The crew with which a ship that was lost comes home behind its partner. */
const crewOnceTowed = ({ ship, rules }: GauntletRun): number => Math.max(1, Math.ceil(ship.crew * rules.towedCrew));

// ---------------------------------------------------------------- best runs

/** A run for two as the list of best runs keeps it: player 1's ship and what they picked, with player 2's beside it. */
export interface CoopRecord extends RunRecord {
  partner: Pick<RunRecord, 'ship' | 'upgrades' | 'repairs'> & {
    /** The computer flew it, as wingman: how well. */
    computer?: Skill;
  };
}

/** What the list keeps of a run that began `at`. */
export function coopRecord({ runs, points, won, length, wingman }: CoopRun, at: number): CoopRecord {
  const [own, partner] = runs.map(({ base, upgrades, repairs }) => ({
    ship: base.id,
    upgrades: upgrades.map((u) => u.id),
    repairs,
  }));
  return { at, points, won, of: length, ...own, partner: { ...partner, ...(wingman && { computer: wingman }) } };
}

/** The list with this run in it, as withRun has it. What it has of this run already only makes way for more of it: online the host says which run it is. */
export const withCoopRun = (runs: readonly CoopRecord[], run: CoopRecord): CoopRecord[] =>
  runs.some((r) => r.at === run.at && r.won > run.won) ? [...runs] : (withRun(runs, run) as CoopRecord[]); // (it only sorts what it is given)

/** The runs in a saved list, without whatever makes no sense in it. */
export const parseCoopRuns = (text: string | null): CoopRecord[] =>
  (parseList(text) as (Partial<CoopRecord> | null)[])
    .flatMap((r) => asCoopRecord(r) ?? [])
    .reduce<CoopRecord[]>(withCoopRun, []);

/** One run of a saved list, or null if it makes no sense. */
function asCoopRecord(r: Partial<CoopRecord> | null): CoopRecord | null {
  // (Each player's side is checked as a run of one.)
  const { at, points, won, of, partner } = r ?? {},
    [own] = parseRuns(JSON.stringify([r])),
    [theirs] = parseRuns(JSON.stringify([{ at, points, won, of, ...partner }]));
  if (!own || !theirs) return null;
  const { ship, upgrades, repairs } = theirs,
    computer = partner?.computer;
  return { ...own, partner: { ship, upgrades, repairs, ...(isSkill(computer) && { computer }) } };
}
