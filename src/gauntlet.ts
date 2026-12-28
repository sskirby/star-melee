// The gauntlet: one player's ship against a line of ever stronger computer ships (config/gauntlet.json).
// Crew carries over from fight to fight, and each win brings points and a choice of a repair or an upgrade.
//
// Who comes and the seed of each fight follow from the run's seed and ship alone, not from how it is played.
// What a win offers also depends on the crew left and the upgrades already picked. So a run can be played
// again from its seed, the ship, the choices and the keys pressed. In the daily run (src/day.ts) the opponents are given.
//
// Pure TypeScript with no DOM, so the tests and tools run it in Node.

import { makeRng } from './util.ts';
import { hashText } from './net.ts';
import { drawOpponents } from './opponents.ts';
import type { HazardLevel } from './hazard-level.ts';
import type { Seat } from './seats.ts';
import { asFitting, canGraft, graftId, graftOf, improved, signatureId, type Fitting } from './improvements.ts';
import { suits } from './upgrades.ts';
import type { Config, FittedShip, GauntletConfig, GauntletFight, ShipConfig } from './types.ts';
import { rampUp } from './curves.ts';

/** What a win offers: crew back, or an upgrade. That may be the ship's signature, or the special of the ship just beaten in place of its own. */
export type Offer = { repair: number } | { upgrade: Fitting };

/** What a run goes by: the signatures and what is said of a graft are the campaign's. */
export type RunConfig = Pick<Config, 'ships' | 'gauntlet' | 'campaign'>;

/** How far apart the seeds of a run's fights are. */
const SEED_STEP = 7919;
/** Sets the draws of what a win offers apart from those of the fight before it. */
const OFFER_SEED = 0x5eed;

export class GauntletRun {
  readonly seed: number;
  readonly rules: GauntletConfig;
  private readonly campaign: RunConfig['campaign'];
  /** The ship as it was picked, without upgrades. */
  readonly base: ShipConfig;
  /** The ships that come, one for each fight. */
  readonly opponents: readonly ShipConfig[];
  /** The ship as it flies now. */
  ship: FittedShip;
  crew: number;
  /** The upgrades picked so far, in order. */
  readonly upgrades: Fitting[] = [];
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
  constructor(ship: ShipConfig, { ships, gauntlet: rules, campaign }: RunConfig, seed: number, opponents?: readonly ShipConfig[]) {
    this.seed = seed >>> 0;
    this.rules = rules;
    this.campaign = campaign;
    this.base = this.ship = ship;
    this.crew = ship.crew;
    this.opponents = opponents ?? drawOpponents(ship, ships, rules.fights, makeRng(this.seed));
  }

  get length(): number { return Math.min(this.rules.fights.length, this.opponents.length); }
  /** The upgrades that are on the ship now: of several grafts only the last. */
  get fitted(): readonly Fitting[] {
    const last = this.upgrades.findLastIndex((u) => u.graft);
    return this.upgrades.filter((u, i) => !u.graft || i === last);
  }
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
    const { seed, ship: beaten } = this.fight;
    this.points += points;
    this.won++;
    this.gained = { points, crew: this.cleared ? 0 : this.heal(this.rules.crewBackPerWin) };
    if (!this.cleared) this.offers = this.drawOffers((seed ^ OFFER_SEED) >>> 0, beaten);
  }

  /** What winning this fight with `crewLeft` is worth. Upgrades don't count against the ship. */
  private worth(crewLeft: number): number {
    const { win, skill, crewLeft: bonus } = this.rules.points, { fight } = this;
    // (Scores can be 0 in a mod.)
    const odds = Math.max(1, fight.ship.score) / Math.max(1, this.base.score);
    return Math.round(win * skill[fight.skill] * odds * (1 + bonus * rampUp(crewLeft, this.ship.crew)));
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
  private drawOffers(seed: number, beaten: ShipConfig): Offer[] {
    const draw = (what: string): number => makeRng(parseInt(hashText(`${seed} ${what}`), 16))();
    const place = new Map(this.rules.upgrades.map((u) => [u, draw(u.id)]));
    const pool = this.rules.upgrades.filter((u) => this.upgrades.filter((taken) => taken.id === u.id).length < u.limit && suits(this.ship, u)).sort((a, b) => place.get(a)! - place.get(b)!);
    const repair = this.missing(this.rules.repair);
    const offers: Offer[] = repair ? [{ repair }] : [];
    const signature = draw('signature:') < this.rules.signature ? this.signature : null, graft = draw('graft:') < this.rules.graft ? this.graftOf(beaten) : null;
    offers.push(...[...(signature ? [signature] : []), ...pool].slice(0, Math.max(0, this.rules.choices - offers.length)).map((upgrade) => ({ upgrade })));
    // (Nothing left to offer: the run still has to go on, and nobody has to take the graft.)
    if (!offers.length) offers.push({ repair: 0 });
    return graft ? [...offers, { upgrade: graft }] : offers;
  }

  /** The ship's signature, if it can still have that: not if it changes a special that a graft has replaced. */
  private get signature(): Fitting | null {
    const own = this.campaign.signatures.find((s) => s.ship === this.base.id), { fitted } = this;
    return own && !fitted.some((u) => u.signature || (u.graft && own.change.secondary)) ? asFitting(own) : null;
  }

  /** The special of the ship just beaten, in place of the one there is now, a graft too. Null if that is no use to this ship, or its signature needs its own special. */
  private graftOf(beaten: ShipConfig): Fitting | null {
    const one = graftOf(beaten, this.campaign.blueprints.grafts.does[beaten.id]), others = this.fitted.filter((u) => !u.graft);
    if (!one || this.fitted.some((u) => u.id === one.id) || others.some((u) => u.signature?.change.secondary) || !canGraft(this.base, others, one)) return null;
    return { ...one, description: `${one.description}In place of your ${this.ship.secondary!.name || 'special'}` };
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
    this.ship = improved(this.base, this.fitted);
    const { crew, crewMax = crew } = this.ship;
    this.crew = Math.max(1, Math.min(crewMax, this.crew + Math.max(0, crew - before)));
    return true;
  }
}

/** The upgrade that a list of best runs calls this, if there still is one. */
export function upgradeById({ ships, gauntlet, campaign }: RunConfig, id: string): Fitting | undefined {
  const signature = campaign.signatures.find((s) => signatureId(s.ship) === id), from = ships.find((s) => graftId(s.id) === id);
  return gauntlet.upgrades.find((u) => u.id === id) ?? (signature ? asFitting(signature) : from && graftOf(from)) ?? undefined;
}

/** Tells whether two configs have the same gauntlet: its rules, the game's and the ships', and the signatures and grafts. */
export const rulesHash = ({ game, ships, gauntlet, campaign: { signatures, blueprints: { grafts } } }: RunConfig & Pick<Config, 'game'>): string => hashText(JSON.stringify({ game, ships, gauntlet, signatures, grafts }));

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
