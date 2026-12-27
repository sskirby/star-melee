// The gauntlet for two, at one keyboard or online (src/online.ts): both fly side by side against ever stronger pairs of computer ships. Each has a
// run of their own (src/gauntlet.ts) with its own crew, upgrades and offers, and the two are won and lost together:
// a ship that is lost in a fight its partner wins is towed home, and with both gone the run is over.
//
// Like a run for one, all of it follows from its seed, the ships, the choices and the keys pressed. No DOM, so the tests run it in Node.

import { GauntletRun, parseRuns, withRun, type Offer, type RunConfig, type RunRecord } from './gauntlet.ts';
import { hashText } from './net.ts';
import { drawOpponents } from './opponents.ts';
import { makeRng } from './util.ts';
import { teamSeats, type Seat } from './seats.ts';
import type { HazardLevel } from './hazard-level.ts';
import type { Skill } from './skill.ts';
import type { FittedShip, ShipConfig } from './types.ts';

/** Which side each ship of a fight is on (src/sides.ts): the players', then the computer's. */
export const COOP_SIDES: readonly number[] = [0, 0, 1, 1];

export class CoopRun {
  /** Each player's own part of it. */
  readonly runs: readonly [GauntletRun, GauntletRun];
  /** The offer that each player has settled on, until both have. */
  readonly picked: (number | null)[] = [null, null];
  /** Whose ship was lost in the last fight, though it was won. */
  towed: readonly boolean[] = [false, false];

  /** The pairs are drawn as the ships of a run for one are, without either player's own, from the same scores. */
  constructor([a, b]: readonly ShipConfig[], config: RunConfig, seed: number) {
    const { ships, gauntlet: rules } = config;
    const others = ships.filter((s) => s.id !== b.id);
    const pairs = drawOpponents(a, others.length ? others : ships, rules.fights.flatMap((f) => [f, f]), makeRng(seed >>> 0));
    // (The seeds differ, or both would be offered the same.)
    const run = (ship: ShipConfig, i: number) => new GauntletRun(ship, config, i ? parseInt(hashText(`${seed} ${i}`), 16) : seed, pairs.filter((_, k) => k % 2 === i));
    this.runs = [run(a, 0), run(b, 1)];
  }

  get won(): number { return this.runs[0].won; }
  get length(): number { return this.runs[0].length; }
  get cleared(): boolean { return this.runs[0].cleared; }
  get lost(): boolean { return this.runs[0].lost; }
  get over(): boolean { return this.runs[0].over; }
  /** One score for the two. */
  get points(): number { return this.runs[0].points + this.runs[1].points; }
  /** What the last win was worth. */
  get gained(): number { return this.runs[0].gained.points + this.runs[1].gained.points; }

  /** The fight that is on or comes next; after the last, that one. */
  get fight(): { ships: ShipConfig[]; skill: Skill; hazards: HazardLevel; seed: number; number: number } {
    const { ship, ...rest } = this.runs[0].fight;
    return { ...rest, ships: [ship, this.runs[1].fight.ship] };
  }

  /** What that fight is started with, the players' seats first. */
  get start(): { seats: Seat[]; seed: number; hazards: HazardLevel; teamFleets: FittedShip[][] } {
    const { ships, seed, skill, hazards } = this.fight, teamFleets = [this.runs.map((r) => r.ship), ships];
    const seats = teamSeats(teamFleets, COOP_SIDES).map((seat, i): Seat => (seat.side ? { ...seat, skill } : { ...seat, crew: this.runs[i].crew, human: true }));
    return { seats, seed, hazards, teamFleets };
  }

  /** The fight is over, with this much crew left on each player's ship: 0 if it is lost. With both lost the run is, even if they took the others along. */
  record(crewLeft: readonly number[]): void {
    if (this.over || this.runs.some((r) => r.offers.length)) return;
    const lost = this.runs.map((_, i) => crewLeft[i] <= 0), all = lost.every(Boolean);
    this.towed = lost.map((gone) => gone && !all);
    this.runs.forEach((r, i) => r.record(this.towed[i] ? Math.max(1, Math.ceil(r.ship.crew * r.rules.towedCrew)) : crewLeft[i]));
  }

  /** What player i can pick from. (If the next fight failed to start, the picks are made and only that is left to try again.) */
  offers(i: number): readonly Offer[] { return this.runs[i].offers.length ? this.runs[i].offers : [{ repair: 0 }]; }

  /** Player i settles on an offer, or takes that back by picking it again. Returns whether both have settled: then each gets theirs, and the next fight is on. */
  pick(i: number, index: number): boolean { return this.settle(i, this.picked[i] === index ? null : index) && this.take() !== null; }

  /** Player i settles on this offer, or on none yet. False if there is no such offer. */
  settle(i: number, index: number | null): boolean {
    if (index !== null && !this.offers(i)[index]) return false;
    this.picked[i] = index;
    return true;
  }

  /** Each gets what they have settled on, once both have: which offers those were. Null before that. */
  take(): [number, number] | null {
    const [a, b] = this.picked;
    if (a === null || b === null) return null;
    [a, b].forEach((index, i) => { this.runs[i].take(index); this.picked[i] = null; });
    return [a, b];
  }

  /** What a computer flying for player i settles on: repairs with less than half its crew left, else any of the rest. Never a graft: it may be flying for somebody who comes back, and wants their own special. */
  computersPick(i: number): number {
    const { crew, ship, seed, won } = this.runs[i], offers = this.offers(i), repairs = offers.findIndex((o) => 'repair' in o);
    const rest = offers.flatMap((o, k) => (k === repairs || ('upgrade' in o && o.upgrade.graft) ? [] : [k]));
    return crew < ship.crew / 2 || !rest.length ? Math.max(0, repairs) : rest[Math.floor(makeRng((seed + won) >>> 0)() * rest.length)];
  }
}

// ---------------------------------------------------------------- best runs

/** A run for two as the list of best runs keeps it: player 1's ship and what they picked, with player 2's beside it. */
export interface CoopRecord extends RunRecord { partner: Pick<RunRecord, 'ship' | 'upgrades' | 'repairs'> }

/** What the list keeps of a run that began `at`. */
export function coopRecord({ runs, points, won, length }: CoopRun, at: number): CoopRecord {
  const [own, partner] = runs.map(({ base, upgrades, repairs }) => ({ ship: base.id, upgrades: upgrades.map((u) => u.id), repairs }));
  return { at, points, won, of: length, ...own, partner };
}

/** The list with this run in it, as withRun has it. What it has of this run already only makes way for more of it: online the host says which run it is. */
export const withCoopRun = (runs: readonly CoopRecord[], run: CoopRecord): CoopRecord[] =>
  (runs.some((r) => r.at === run.at && r.won > run.won) ? [...runs] : withRun(runs, run) as CoopRecord[]); // (it only sorts what it is given)

/** The runs in a saved list, without whatever makes no sense in it. */
export function parseCoopRuns(text: string | null): CoopRecord[] {
  let saved: unknown;
  try { saved = JSON.parse(text ?? 'null'); } catch { saved = null; }
  if (!Array.isArray(saved)) return [];
  return saved.flatMap((r: Partial<CoopRecord> | null) => {
    const [own] = parseRuns(JSON.stringify([r])), [theirs] = parseRuns(JSON.stringify([{ at: r?.at, points: r?.points, won: r?.won, of: r?.of, ...r?.partner }]));
    return own && theirs ? [{ ...own, partner: { ship: theirs.ship, upgrades: theirs.upgrades, repairs: theirs.repairs } }] : [];
  }).reduce<CoopRecord[]>(withCoopRun, []);
}
