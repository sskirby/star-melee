// The gauntlet: one player's ship finds its way over a map (src/gauntlet/gauntlet-map.ts) of ever stronger computer ships, missions and
// bosses (config/gauntlet.json). Crew carries over from fight to fight, and each win brings points and a choice of a repair
// or an upgrade, or two of them one after the other. Then the player picks the way on.
//
// The map, who comes and the seed of each fight follow from the run's seed and ship alone, not from how it is played.
// What a win offers also depends on the crew left and the upgrades already picked. So a run can be played
// again from its seed, the ship, the choices and the keys pressed. In the daily run (src/leaderboard/day.ts) the opponents are given.
//
// Pure TypeScript with no DOM, so the tests and tools run it in Node.

import { withShipIdsOfNow } from '../config/old-ship-ids.ts';
import { lookUp, makeRng, hashText } from '../maths/util.ts';
import { aceSkill, stopFight, type StopFight, type StopRules } from './gauntlet-fights.ts';
import { rollAces, rollMap, type GauntletMap, type Stop } from './gauntlet-map.ts';
import { rollOpponents } from './opponents.ts';
import {
  canGraft,
  graftId,
  graftOf,
  improved,
  signatureId,
  signatureOf,
  type Fitting,
} from '../fight-setup/improvements.ts';
import { crewAfterRefit } from '../fight-setup/crew.ts';
import { suits } from '../fight-setup/upgrades.ts';
import type {
  Config,
  FittedShip,
  GauntletConfig,
  GauntletFight,
  GauntletUpgrade,
  ShipConfig,
  StopKind,
  Skill,
} from '../config/types.ts';
import { rampUp } from '../maths/curves.ts';

/** What a win offers: crew back, or an upgrade. That may be the ship's signature, or the special of the ship just beaten in place of its own. */
export type Offer = { repair: number } | { upgrade: Fitting };

/** What a run goes by: what is said of a graft is the campaign's. */
export type RunConfig = StopRules;

/** How far apart the seeds of a run's fights are. */
const SEED_STEP = 7919;
/** Sets the draws of what a win offers apart from those of the fight before it. */
const OFFER_SEED = 0x5eed;

/** Rolls a number from 0 to 1 for the thing of this name: always the same one. */
type Draw = (what: string) => number;

/** One fight of a run: its rules, who comes, and where. */
export type RunFight = GauntletFight & { stop: Stop; ship: ShipConfig; seed: number; number: number };

export class GauntletRun {
  readonly seed: number;
  readonly rules: GauntletConfig;
  private readonly config: RunConfig;
  /** The ship as it was picked, without upgrades. */
  readonly base: ShipConfig;
  /** The ships that come, one for each column of the map: to a plain fight, or with a convoy or for a wreck. */
  readonly opponents: readonly ShipConfig[];
  /** The aces' ships, likewise. */
  readonly aces: readonly ShipConfig[];
  readonly map: GauntletMap;
  /** The stops it came by, with the one it is at or flies to next: the place of each in its column. */
  readonly path: number[] = [0];
  /** The ship as it flies now. */
  ship: FittedShip;
  crew: number;
  /** The upgrades picked so far, in order. */
  readonly upgrades: Fitting[] = [];
  /** How many repairs were picked. */
  repairs = 0;
  /** What was picked each time there was something to pick: which offer, or which way. */
  readonly picks: number[] = [];
  /** How many stops are behind it: fights won, missions flown and docks. */
  won = 0;
  points = 0;
  /** What the last stop was worth, and how much crew came back there. */
  gained = { points: 0, crew: 0 };
  /** What the last win offers, until one is taken. */
  offers: readonly Offer[] = [];
  /** How many more times it offers something, with the offers there are now. */
  picksLeft = 0;
  /** The stops to choose from next, by their place in their column, until one is taken. Empty while there is something else to pick, or if a win leaves only one way. */
  ways: readonly number[] = [];
  /** The last stop was a mission that came to nothing. */
  failed = false;
  /** The ship is gone. */
  lost = false;

  /** `opponents`: the ships that come, if they are not to be rolled (the daily run). `shared`: the map of a run for two, and the aces for this one of them. */
  constructor(
    ship: ShipConfig,
    config: RunConfig,
    seed: number,
    opponents?: readonly ShipConfig[],
    shared?: { map: GauntletMap; aces: readonly ShipConfig[] },
  ) {
    const { ships, gauntlet: rules } = config;
    this.seed = seed >>> 0;
    this.rules = rules;
    this.config = config;
    this.base = this.ship = ship;
    this.crew = ship.crew;
    this.opponents = opponents ?? rollOpponents(ship, ships, rules.fights, makeRng(this.seed));
    const fights = rules.fights.slice(0, this.opponents.length); // (of a daily run with more fights than the day has ships)
    this.map = shared?.map ?? rollMap({ ...rules, fights }, this.seed);
    this.aces = shared?.aces ?? rollAces(ships, { fights }, [ship, ...this.opponents], this.seed).map(([ace]) => ace);
  }

  get length(): number {
    return Math.min(this.rules.fights.length, this.opponents.length);
  }
  /** The upgrades that are on the ship now: of several grafts only the last. */
  get fitted(): readonly Fitting[] {
    const last = this.upgrades.findLastIndex((u) => u.graft);
    return this.upgrades.filter((u, i) => !u.graft || i === last);
  }
  /** Every stop is behind it. */
  get cleared(): boolean {
    return this.won >= this.length;
  }
  get over(): boolean {
    return this.lost || this.cleared;
  }
  /** There is something to pick before the next fight: an offer, or the way. */
  get choosing(): boolean {
    return this.offers.length > 0 || this.ways.length > 0;
  }
  /** The column of the stop it is at, or was at last while the way on isn't picked. */
  private get at(): number {
    return Math.min(this.won, this.path.length - 1, this.length - 1);
  }
  /** That stop. */
  get stop(): Stop {
    return this.map[this.at][this.path[this.at]];
  }
  /** Where it goes next, if there is no choice of that: the stop it flies to, or the only one that a way leads to from here. */
  get next(): Stop | null {
    if (this.over) return null;
    const last = Math.max(0, this.won - 1),
      { to } = this.map[last][this.path[last]],
      place = this.path[this.won] ?? (to.length === 1 ? to[0] : undefined);
    return place === undefined ? null : this.map[this.won][place];
  }

  /** Who comes to a stop of this column, and how good a pilot. */
  foeAt(column: number, kind: StopKind): { ship: ShipConfig; skill: Skill } {
    const { skill } = this.rules.fights[column];
    return kind === 'ace'
      ? { ship: this.aces[column], skill: aceSkill(skill) }
      : { ship: this.opponents[column], skill };
  }

  /** The fight at that stop. */
  get fight(): RunFight {
    return this.fightAt(this.at, this.stop);
  }
  /** The fight at a stop of this column. */
  fightAt(at: number, stop: Stop): RunFight {
    return {
      ...this.rules.fights[at],
      ...this.foeAt(at, stop.kind),
      stop,
      seed: (this.seed + (at + 1) * SEED_STEP) >>> 0,
      number: at + 1,
    };
  }

  /** What that fight is started with, the player's seat first. */
  get start(): StopFight {
    return this.startOf(this.fight);
  }
  private startOf({ ship, stop, ...fight }: RunFight): StopFight {
    return stopFight(this.config, stop, { ...fight, ours: [this], foes: [ship] });
  }

  /** The stops that may be next: those to choose from, or the only one there is a way to. */
  get nextStops(): Stop[] {
    if (this.ways.length) return this.ways.map((k) => this.map[this.won][k]);
    return this.next ? [this.next] : [];
  }
  /** How each fight that may be next is started. */
  get nextStarts(): StopFight[] {
    return this.nextStops.filter((s) => s.kind !== 'dock').map((s) => this.startOf(this.fightAt(this.won, s)));
  }

  /** The fight is over, with this much crew left: 0 if the ship is lost, and with it the run, even if it took the other along. `failed`: its mission, which then brings nothing, but for the crew that comes back to a ship that was `towed` home, or it could hardly fly on. */
  finishFight(crewLeft: number, { failed = false, towed = false }: { failed?: boolean; towed?: boolean } = {}): void {
    if (this.over || this.choosing) return;
    this.crew = crewLeft;
    if (crewLeft <= 0) {
      this.lost = true;
      return;
    }
    this.failed = failed;
    const points = failed ? 0 : this.worth(crewLeft),
      { kind } = this.stop;
    this.points += points;
    this.won++;
    this.gained = { points, crew: this.cleared || (failed && !towed) ? 0 : this.heal(this.rules.crewBackPerWin) };
    if (this.cleared) return;
    this.picksLeft = !failed && kind !== 'dock' ? this.rules.picks[kind] : 0;
    this.goOn();
  }

  /** On to what comes next: something more to pick, the choice of a way, or the only stop there is a way to. */
  private goOn(): void {
    if (this.picksLeft) {
      this.offers = this.rollOffers();
      return;
    }
    const { to } = this.stop;
    // (With nothing won there is nothing else to stop for, so then the way is always picked, if there is only one too.)
    if (to.length > 1 || this.failed || this.stop.kind === 'dock') this.ways = to;
    else this.goTo(to[0]);
  }

  /** Fly to this stop of the next column. A dock is no fight: it brings crew back, and the way goes on from there. */
  private goTo(place: number): void {
    this.ways = [];
    this.path.push(place);
    if (this.stop.kind !== 'dock') return;
    this.failed = false;
    this.gained = { points: 0, crew: this.heal(this.rules.dock) };
    this.won++;
    if (!this.cleared) this.goOn();
  }

  /** What winning this fight with `crewLeft` is worth. Upgrades don't count against the ship. */
  private worth(crewLeft: number): number {
    return this.worthOf(this.at, this.stop, rampUp(crewLeft, this.ship.crew));
  }

  /** What it is worth to win at a stop of this column, with such a share of the crew left. */
  worthOf(column: number, stop: Stop, share = 0): number {
    const { win, skill: worth, crewLeft: bonus } = this.rules.points,
      { ship, skill } = this.foeAt(column, stop.kind);
    // (Scores can be 0 in a mod.)
    const odds = Math.max(1, stop.mission?.worth ?? ship.score) / Math.max(1, this.base.score);
    return Math.round(win * worth[skill] * odds * (1 + bonus * share));
  }

  /** How much crew a dock would bring back now. */
  get dockCrew(): number {
    return this.missing(this.rules.dock);
  }
  /** Can it still win its signature? */
  get maySign(): boolean {
    return this.signature !== null;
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

  /** What there is to pick after this win: crew back if any is missing, then upgrades, and a graft besides. */
  private rollOffers(): Offer[] {
    const draw = this.offerDraws(),
      repair = this.missing(this.rules.repair),
      graft = this.offeredGraft(draw);
    const offers: Offer[] = repair ? [{ repair }] : [];
    const room = Math.max(0, this.rules.choices - offers.length);
    offers.push(
      ...this.offeredUpgrades(draw)
        .slice(0, room)
        .map((upgrade) => ({ upgrade })),
    );
    // (Nothing left to offer: the run still has to go on, and nobody has to take the graft.)
    if (!offers.length) offers.push({ repair: 0 });
    return graft ? [...offers, { upgrade: graft }] : offers;
  }

  /** The draws for these offers, from 0 to 1: one for each thing that may be offered, by its name, whatever else there is. */
  private offerDraws(): Draw {
    const { stop, seed: fightSeed } = this.fight,
      picked = stop.kind === 'dock' ? 0 : this.rules.picks[stop.kind] - this.picksLeft,
      seed = ((fightSeed ^ OFFER_SEED) >>> 0) + picked;
    return (what) => makeRng(parseInt(hashText(`${seed} ${what}`), 16))();
  }

  /** What may be offered, the first of it first: the signature if it is rolled, then the upgrades that the ship can still take. */
  private offeredUpgrades(draw: Draw): Fitting[] {
    const signature = this.offeredSignature(draw),
      upgrades = this.inDrawnOrder(draw).filter((u) => this.canTake(u));
    return signature ? [signature, ...upgrades] : upgrades;
  }

  /** The upgrades come in an order of their own for each seed, whatever was picked before or is new in the game: players with the same seed are offered the same, but for what they can't take any more. */
  private inDrawnOrder(draw: Draw): GauntletUpgrade[] {
    const place = new Map(this.rules.upgrades.map((u) => [u, draw(u.id)]));
    return [...this.rules.upgrades].sort((a, b) => place.get(a)! - place.get(b)!);
  }

  /** Is this upgrade of use to the ship, and not picked as often as it can be? */
  private canTake(upgrade: GauntletUpgrade): boolean {
    const taken = this.upgrades.filter((u) => u.id === upgrade.id).length;
    return taken < upgrade.limit && suits(this.ship, upgrade);
  }

  /** The ship's signature, if it can still have that and it is rolled. A mission always offers it. */
  private offeredSignature(draw: Draw): Fitting | null {
    const isOffered = this.stop.kind === 'mission' || draw('signature:') < this.rules.signature;
    return isOffered ? this.signature : null;
  }

  /** The special of the ship just beaten, if it is of use and rolled. */
  private offeredGraft(draw: Draw): Fitting | null {
    const { beaten } = this;
    return beaten && draw('graft:') < this.rules.graft ? this.graftOf(beaten) : null;
  }

  /** The ship's signature, if it can still have that: not if it changes a special that a graft has replaced. */
  private get signature(): Fitting | null {
    const own = signatureOf(this.base),
      { fitted } = this;
    return own && !fitted.some((u) => u.signature || (u.graft && own.signature!.change.secondary)) ? own : null;
  }

  /** The ship that was beaten at the last stop, whose special can be had: none in a mission, but a boss that is a ship grown huge. */
  private get beaten(): ShipConfig | undefined {
    const { stop, ship } = this.fight,
      { list } = this.config.missions,
      { ships } = this.config;
    if (stop.kind !== 'boss') return stop.mission ? undefined : ship;
    const monster = list.find((m) => m.id === stop.mission!.id)?.monster;
    return monster && ships.find((s) => s.id === monster.ship);
  }

  /** The special of the ship just beaten, in place of the one there is now, a graft too. Null if that is no use to this ship, or its signature needs its own special. */
  private graftOf(beaten: ShipConfig): Fitting | null {
    const one = graftOf(beaten, lookUp(this.config.campaign.blueprints.grafts.does, beaten.id));
    if (!one || !this.hasUseFor(one)) return null;
    return { ...one, description: `${one.description}In place of your ${this.ship.secondary!.name || 'special'}` };
  }

  private hasUseFor(graft: Fitting): boolean {
    const others = this.fitted.filter((u) => !u.graft),
      hasItNow = this.fitted.some((u) => u.id === graft.id),
      needsItsOwn = others.some((u) => u.signature?.change.secondary);
    return !hasItNow && !needsItsOwn && canGraft(this.base, others, graft);
  }

  /** Take one of the offers, or one of the ways if there are none, and go on. Returns whether there was one to take. */
  take(index: number): boolean {
    const offer = this.offers[index],
      way = this.offers.length ? undefined : this.ways[index];
    if (!offer && way === undefined) return false;
    this.picks.push(index);
    if (offer) this.accept(offer);
    else this.goTo(way!);
    return true;
  }

  private accept(offer: Offer): void {
    this.offers = [];
    this.picksLeft--;
    if ('repair' in offer) this.repair(offer.repair);
    else this.fit(offer.upgrade);
    this.goOn();
  }

  private repair(crew: number): void {
    this.crew += crew;
    if (crew) this.repairs++;
  }

  /** Builds this into the ship. If it has room for more crew then, they come along. */
  private fit(upgrade: Fitting): void {
    this.upgrades.push(upgrade);
    const before = this.ship.crew;
    this.ship = improved(this.base, this.fitted);
    const { crew: bunks, crewMax: most } = this.ship;
    this.crew = crewAfterRefit(this.crew, { bunks, before, most });
  }
}

/** The upgrade that a list of best runs calls this, if there still is one. */
export function upgradeById(
  { ships, gauntlet }: Pick<RunConfig, 'ships' | 'gauntlet'>,
  id: string,
): Fitting | undefined {
  const signed = ships.find((s) => signatureId(s.id) === id),
    from = ships.find((s) => graftId(s.id) === id);
  return (
    gauntlet.upgrades.find((u) => u.id === id) ?? (signed ? signatureOf(signed) : from && graftOf(from)) ?? undefined
  );
}

/** Tells whether two configs have the same gauntlet: its rules, the game's and the ships' (their signatures too), the grafts, the missions and what they take from the campaign. */
export const rulesHash = ({
  game,
  ships,
  gauntlet,
  missions,
  campaign: {
    blueprints: { grafts },
    flagship,
    retreat,
  },
}: RunConfig & Pick<Config, 'game'>): string =>
  hashText(JSON.stringify({ game, ships, gauntlet, missions, grafts, flagship, retreat }));

// ---------------------------------------------------------------- best runs

/** A run as the list of best runs keeps it. */
export interface RunRecord {
  /** When it began, which tells runs apart. */
  at: number;
  ship: string;
  points: number;
  /** How many stops it got behind it. */
  won: number;
  /** How many there were on its way. */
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
  return [...runs.filter((r) => r.at !== run.at), run]
    .sort((a, b) => b.points - a.points || a.at - b.at)
    .slice(0, BEST_RUNS);
}

/** The runs in a saved list, without whatever makes no sense in it. */
export function parseRuns(text: string | null): RunRecord[] {
  const saved = parsed(text);
  if (!Array.isArray(saved)) return [];
  return saved.flatMap((r: Partial<RunRecord> | null) => savedRun(r) ?? []).reduce<RunRecord[]>(withRun, []);
}

/** What this JSON says, or null if it is none. */
function parsed(text: string | null): unknown {
  try {
    return JSON.parse(withShipIdsOfNow(text ?? 'null'));
  } catch {
    return null;
  }
}

/** A run as it was saved, or null if it makes no sense. Upgrades or repairs that make none count as none. */
function savedRun(r: Partial<RunRecord> | null): RunRecord | null {
  if (!r || typeof r.ship !== 'string' || !isCount(r.at) || !isCount(r.points) || !isCount(r.won) || !isCount(r.of))
    return null;
  return {
    at: r.at,
    ship: r.ship,
    points: r.points,
    won: r.won,
    of: r.of,
    upgrades: areIds(r.upgrades) ? r.upgrades : [],
    repairs: isCount(r.repairs) ? r.repairs : 0,
  };
}

const isCount = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 0;
const areIds = (list: unknown): list is string[] => Array.isArray(list) && list.every((id) => typeof id === 'string');
