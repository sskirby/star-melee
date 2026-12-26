// The gauntlet: one player's ship against a line of ever stronger computer ships (config/gauntlet.json).
// Crew carries over from fight to fight, and each win brings points and a choice of a repair or an upgrade.
//
// Who comes and the seed of each fight follow from the run's seed and ship alone, not from how it is played.
// What a win offers also depends on the crew left and the upgrades already picked. So a run can be played
// again from its seed, the ship, the choices and the keys pressed. In the daily run (src/day.ts) the opponents are given.
//
// Pure TypeScript with no DOM, so the tests and tools run it in Node.

import { makeRng } from './util.ts';
import { times } from './angles.ts';
import { hashText } from './net.ts';
import { drawOpponents } from './opponents.ts';
import type { HazardLevel } from './hazard-level.ts';
import type { Seat } from './seats.ts';
import { canBank, canSwing } from './sim/gear.ts';
import type { Ability, Config, FittedShip, GauntletConfig, GauntletFight, GauntletUpgrade, ShipConfig, UpgradeStats } from './types.ts';

/** What a win offers: crew back, or an upgrade. */
export type Offer = { repair: number } | { upgrade: GauntletUpgrade };

/** How far apart the seeds of a run's fights are. */
const SEED_STEP = 7919;
/** Sets the draws of what a win offers apart from those of the fight before it. */
const OFFER_SEED = 0x5eed;

export class GauntletRun {
  readonly seed: number;
  readonly rules: GauntletConfig;
  /** The ship as it was picked, without upgrades. */
  readonly base: ShipConfig;
  /** The ships that come, one for each fight. */
  readonly opponents: readonly ShipConfig[];
  /** The ship as it flies now. */
  ship: FittedShip;
  crew: number;
  /** The upgrades picked so far, in order. */
  readonly upgrades: GauntletUpgrade[] = [];
  /** How many repairs were picked. */
  repairs = 0;
  /** Which offer was taken after each win. */
  readonly picks: number[] = [];
  won = 0;
  points = 0;
  /** What the last win was worth, and how much crew came back with it. */
  gained = { points: 0, crew: 0 };
  /** What the last win offers, until one is taken. */
  offers: readonly Offer[] = [];
  /** The ship is gone. */
  lost = false;

  /** `opponents`: the ships that come, if they are not to be drawn (the daily run). */
  constructor(ship: ShipConfig, ships: readonly ShipConfig[], rules: GauntletConfig, seed: number, opponents?: readonly ShipConfig[]) {
    this.seed = seed >>> 0;
    this.rules = rules;
    this.base = this.ship = ship;
    this.crew = ship.crew;
    this.opponents = opponents ?? drawOpponents(ship, ships, rules.fights, makeRng(this.seed));
  }

  get length(): number { return Math.min(this.rules.fights.length, this.opponents.length); }
  /** Every fight is won. */
  get cleared(): boolean { return this.won >= this.length; }
  get over(): boolean { return this.lost || this.cleared; }
  /** The fight that is on or comes next; after the last, that one. */
  get fight(): GauntletFight & { ship: ShipConfig; seed: number; number: number } {
    const i = Math.min(this.won, this.length - 1);
    return { ...this.rules.fights[i], ship: this.opponents[i], seed: (this.seed + (i + 1) * SEED_STEP) >>> 0, number: i + 1 };
  }

  /** What that fight is started with, the player's seat first. */
  get start(): { seats: [Seat, Seat]; seed: number; hazards: HazardLevel } {
    const { ship, seed, skill, hazards } = this.fight;
    return { seats: [{ ship: this.ship, crew: this.crew, human: true }, { ship, skill }], seed, hazards };
  }

  /** The fight is over, with this much crew left: 0 if the ship is lost, and with it the run, even if it took the other along. */
  record(crewLeft: number): void {
    if (this.over || this.offers.length) return;
    this.crew = crewLeft;
    if (crewLeft <= 0) { this.lost = true; return; }
    const points = this.worth(crewLeft);
    const { seed } = this.fight;
    this.points += points;
    this.won++;
    this.gained = { points, crew: this.cleared ? 0 : this.heal(this.rules.crewBackPerWin) };
    if (!this.cleared) this.offers = this.drawOffers((seed ^ OFFER_SEED) >>> 0);
  }

  /** What winning this fight with `crewLeft` is worth. Upgrades don't count against the ship. */
  private worth(crewLeft: number): number {
    const { win, skill, crewLeft: bonus } = this.rules.points, { fight } = this;
    // (Scores can be 0 in a mod.)
    const odds = Math.max(1, fight.ship.score) / Math.max(1, this.base.score);
    return Math.round(win * skill[fight.skill] * odds * (1 + bonus * Math.min(1, crewLeft / this.ship.crew)));
  }

  /** How much crew this share of the full crew would bring back now. */
  private missing(share: number): number {
    return Math.max(0, Math.min(this.ship.crew - this.crew, Math.ceil(this.ship.crew * share)));
  }

  private heal(share: number): number {
    const back = this.missing(share);
    this.crew += back;
    return back;
  }

  /** The upgrades come in an order of their own for each seed, whatever was picked before or is new in the game: players with the same seed are offered the same, but for what they can't take any more. */
  private drawOffers(seed: number): Offer[] {
    const place = new Map(this.rules.upgrades.map((u) => [u, makeRng(parseInt(hashText(`${seed} ${u.id}`), 16))()]));
    const pool = this.rules.upgrades.filter((u) => this.upgrades.filter((taken) => taken.id === u.id).length < u.limit && suits(this.ship, u)).sort((a, b) => place.get(a)! - place.get(b)!);
    const repair = this.missing(this.rules.repair);
    const offers: Offer[] = repair ? [{ repair }] : [];
    offers.push(...pool.slice(0, Math.max(0, this.rules.choices - offers.length)).map((upgrade) => ({ upgrade })));
    // (Nothing left to offer: the run still has to go on.)
    return offers.length ? offers : [{ repair: 0 }];
  }

  /** Take one of the offers, on to the next fight. Returns whether there was one to take. */
  take(index: number): boolean {
    const offer = this.offers[index];
    if (!offer) return false;
    this.offers = [];
    this.picks.push(index);
    if ('repair' in offer) {
      this.crew += offer.repair;
      if (offer.repair) this.repairs++;
      return true;
    }
    this.upgrades.push(offer.upgrade);
    const before = this.ship.crew;
    this.ship = withUpgrade(this.ship, offer.upgrade);
    const { crew, crewMax = crew } = this.ship;
    this.crew = Math.max(1, Math.min(crewMax, this.crew + Math.max(0, crew - before)));
    return true;
  }
}

/** Tells whether two configs have the same gauntlet: its rules, and the game's and the ships'. */
export const rulesHash = ({ game, ships, gauntlet }: Pick<Config, 'game' | 'ships' | 'gauntlet'>): string => hashText(JSON.stringify({ game, ships, gauntlet }));

/** What these upgrades come to together: the product of their multipliers, for each stat they touch. */
export function combined(upgrades: readonly GauntletUpgrade[]): UpgradeStats {
  const all: UpgradeStats = {};
  for (const { multiply = {} } of upgrades) {
    for (const stat of Object.keys(multiply) as (keyof UpgradeStats)[]) all[stat] = (all[stat] ?? 1) * (multiply[stat] ?? 1);
  }
  return all;
}

/** Whether an upgrade does what it says for this ship: a main gun to change, a shot to bounce, a special to leave mines with. */
export function suits({ primary, secondary }: ShipConfig, { multiply, fit = {} }: GauntletUpgrade): boolean {
  if (fit.swing && !(primary && canSwing(primary))) return false; // or the cheaper gun would come without its price
  return Object.keys(multiply ?? {}).some((stat) => stat !== 'primaryCost' || !!primary) || !!fit.hotExhaust || !!fit.ram || !!fit.swing
    || (!!fit.bankShot && [primary, secondary].some((ab) => !!ab && canBank(ab)))
    || (!!fit.mineLayer && !!secondary);
}

/** A copy of the ship with an upgrade built in. */
export function withUpgrade(ship: FittedShip, { multiply, fit }: Pick<GauntletUpgrade, 'multiply' | 'fit'>): FittedShip {
  const better = multiply ? upgraded(ship, multiply) : ship;
  return fit ? { ...better, gear: { ...better.gear, ...fit } } : better;
}

/** A copy of the ship with its stats multiplied. */
export function upgraded(ship: FittedShip, m: UpgradeStats): FittedShip {
  const crewed = (crew: number) => Math.max(1, Math.round(crew * (m.crew ?? 1)));
  const copy: FittedShip = {
    ...ship,
    crew: crewed(ship.crew),
    ...(ship.crewMax !== undefined ? { crewMax: crewed(ship.crewMax) } : {}),
    energy: { max: Math.round(ship.energy.max * (m.energy ?? 1)), regenPerSecond: ship.energy.regenPerSecond * (m.regen ?? 1) },
    thrust: ship.thrust * (m.thrust ?? 1),
    maxSpeed: ship.maxSpeed * (m.maxSpeed ?? 1),
    turnRate: times(ship.turnRate, m.turnRate ?? 1),
  };
  for (const slot of ['primary', 'secondary'] as const) {
    const ab = ship[slot], cost = (m.abilityCost ?? 1) * (slot === 'primary' ? m.primaryCost ?? 1 : 1);
    if (ab && cost !== 1) copy[slot] = cheaper(ab, cost);
  }
  if (ship.flagship && m.abilityCost !== undefined) {
    const { nose, battery } = ship.flagship;
    copy.flagship = { ...ship.flagship, nose: { ...nose, energyCost: nose.energyCost * m.abilityCost }, battery: { ...battery, energyCost: battery.energyCost * m.abilityCost } };
  }
  return copy;
}

/** The ability with everything it takes from the ship's energy multiplied, and what it gives back. */
function cheaper(ab: Ability, by: number): Ability {
  const energyCost = ab.energyCost * by;
  if (ab.type === 'channel') return { ...ab, energyCost, drainPerSecond: ab.drainPerSecond * by };
  if (ab.type === 'beam') return { ...ab, energyCost, glowCost: ab.glowCost * by };
  if (ab.type !== 'projectile') return { ...ab, energyCost };
  const { holdCharge, returns } = ab;
  return {
    ...ab, energyCost,
    ...(holdCharge?.drainPerSecond ? { holdCharge: { ...holdCharge, drainPerSecond: holdCharge.drainPerSecond * by } } : {}),
    ...(returns?.refund ? { returns: { ...returns, refund: returns.refund * by } } : {}),
  };
}

// ---------------------------------------------------------------- best runs

/** A run as the list of best runs keeps it. */
export interface RunRecord {
  /** When it began, which tells runs apart. */
  at: number;
  ship: string;
  points: number;
  won: number;
  /** How many fights it could have won. */
  of: number;
  /** The ids of the upgrades picked, in order. */
  upgrades: string[];
  /** How many repairs were picked. */
  repairs: number;
}

/** How many runs the list keeps. */
export const BEST_RUNS = 10;

/** The list with this run in it, best first, in place of what it said of the same run before. */
export function withRun(runs: readonly RunRecord[], run: RunRecord): RunRecord[] {
  return [...runs.filter((r) => r.at !== run.at), run].sort((a, b) => b.points - a.points || a.at - b.at).slice(0, BEST_RUNS);
}

/** The runs in a saved list, without whatever makes no sense in it. */
export function parseRuns(text: string | null): RunRecord[] {
  let saved: unknown;
  try { saved = JSON.parse(text ?? 'null'); } catch { saved = null; }
  if (!Array.isArray(saved)) return [];
  const count = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 0;
  const ids = (list: unknown): list is string[] => Array.isArray(list) && list.every((id) => typeof id === 'string');
  return saved.flatMap((r: Partial<RunRecord> | null) => (r && typeof r.ship === 'string' && count(r.at) && count(r.points) && count(r.won) && count(r.of)
    ? [{ at: r.at, ship: r.ship, points: r.points, won: r.won, of: r.of, upgrades: ids(r.upgrades) ? r.upgrades : [], repairs: count(r.repairs) ? r.repairs : 0 }] : [])).reduce<RunRecord[]>(withRun, []);
}
