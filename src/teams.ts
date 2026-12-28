// Team battles: each player gets a random team of ships that fits their
// budget (the sum of the ships' balance scores), and the teams fight one duel
// at a time. The winner of a duel stays in, keeping the damage it took, and
// faces the next ship of the other team until one team has no ships left.
//
// Pure TypeScript with no DOM, so the tests and tools run it in Node.

import type { World } from './sim.ts';
import type { TeamsConfig } from './types.ts';
import { chance } from './chance.ts';

/** What team drawing needs to know about a ship. */
export interface Scored { id: string; score: number }

/** The most ships a team can have: what the other player accepts online (checkTeam). */
export const MAX_TEAM_SHIPS = 64;
/** The most teams tried in one draw, whatever the rules ask for: an online host's could freeze the page. */
const MAX_DRAW_ATTEMPTS = 1000;

/**
 * A random team whose scores add up to at most `budget`.
 * Ships are drawn one at a time, at random from those that still fit, until
 * none fits or there are MAX_TEAM_SHIPS (with `allowDuplicates`, a repeat must be more than `duplicateGap`
 * places after the last copy of that ship). `rules.drawAttempts` teams are drawn and the
 * first one within `rules.drawSlack` points of the fullest is kept, so a budget is rarely left half spent,
 * and one that few teams fill exactly still gives different ships each time.
 * The order of the result is the order the ships fight in.
 * Returns ship ids.
 */
export function drawTeam(ships: Scored[], budget: number, rules: Partial<TeamsConfig>, rng: () => number = chance): string[] {
  return redrawTeam(ships, budget, rules, { team: [], kept: [] }, rng).team;
}

/** A team, and the places in it, lowest first, of the ships that its player keeps when they draw a new one. */
export interface KeptTeam { team: string[]; kept: number[] }

/**
 * Draw a new team as drawTeam does, around the ships kept from the last one. Those stay in their places if any of the teams
 * tried has enough others to fill the ones before them. Under a smaller budget or other rules they may not all fit: then the last ones go.
 * A team that several fly for has at least one ship for each of them (`least`), if it has to with more than the budget (leastTeam).
 */
export function redrawTeam(ships: Scored[], budget: number, rules: Partial<TeamsConfig>, from: KeptTeam, rng: () => number = chance, least = 1): KeptTeam {
  const gap = rules.duplicateGap ?? 0, scoreOf = new Map(ships.map((s) => [s.id, s.score]));
  const keep = from.kept.map((at) => ({ at, id: from.team[at] })).filter((k) => scoreOf.has(k.id));
  while (keep.reduce((sum, k) => sum + scoreOf.get(k.id)!, 0) > budget + 1e-9) keep.pop(); // (a hair over may only be how decimal scores add up: teamFits says)
  const ids = keep.map((k) => k.id);
  const cheapest = Math.min(...ships.map((s) => s.score));
  const attempts = Math.min(MAX_DRAW_ATTEMPTS, Math.max(1, rules.drawAttempts ?? 1));
  const tried: (KeptTeam & { total: number })[] = [];
  for (let a = 0; a < attempts; a++) {
    let pool = rules.allowDuplicates ? ships.slice() : ships.filter((s) => !ids.includes(s.id));
    const team: string[] = [], kept: number[] = [];
    let total = 0; // (of the team so far)
    while (team.length < MAX_TEAM_SHIPS) {
      const next = keep[kept.length];
      // With duplicates allowed, a ship can't come back until `duplicateGap` other ships have fought, and can't come that shortly before one that is kept.
      const near = new Set(team.slice(Math.max(0, team.length - gap)));
      for (const k of keep.slice(kept.length)) if (k.at - team.length <= gap) near.add(k.id);
      // Added up in the same order as teamFits does it: scores in tenths round differently any other way.
      const toCome = keep.slice(kept.length).map((k) => scoreOf.get(k.id)!);
      // (Those that have to come after this one and the kept ones cost this much at least.)
      const spare = Math.max(0, least - team.length - 1 - toCome.length) * cheapest;
      const fits = next && next.at <= team.length ? [] : pool.filter((s) => toCome.reduce((sum, score) => sum + score, total + s.score) + spare <= budget && !near.has(s.id));
      if (!fits.length) {
        if (!next) break;
        kept.push(team.length);
        team.push(next.id);
        total += scoreOf.get(next.id)!;
        continue;
      }
      const s = fits[Math.floor(rng() * fits.length)];
      team.push(s.id);
      total += s.score;
      if (!rules.allowDuplicates) pool = pool.filter((x) => x !== s);
    }
    // (Kept ships can end up nearer to each other than two of a kind may be.)
    if (least > 1 ? teamFits(team, budget, ships, rules, least) : !keep.length || teamFits(team, budget, ships, rules)) tried.push({ team, kept, total });
  }
  if (!tried.length && !keep.length) return { team: leastTeam(ships, rules, least), kept: [] };
  if (!tried.length) return redrawTeam(ships, budget, rules, { team: from.team, kept: keep.slice(0, -1).map((k) => k.at) }, rng, least);
  const inPlace = tried.filter((t) => t.kept.every((at, i) => at === keep[i].at)), good = inPlace.length ? inPlace : tried;
  // (The 1e-9 is for decimal scores: 16.1 - 14.1 comes out a hair over 2.)
  const fullest = Math.max(...good.map((t) => t.total));
  const { team, kept } = good.find((t) => fullest - t.total <= (rules.drawSlack ?? 0) + 1e-9)!;
  // A budget below the cheapest ship still gets one ship: a team can't be empty.
  if (!team.length && ships.length) return { team: [ships.reduce((a, b) => (b.score < a.score ? b : a)).id], kept: [] };
  return { team, kept };
}

/** The cheapest team of this many ships that the rules allow, for a budget that no other fits. (Where they leave too few kinds of ships, they repeat.) */
function leastTeam(ships: Scored[], rules: Partial<TeamsConfig>, least: number): string[] {
  const cheap = ships.slice().sort((a, b) => a.score - b.score), kinds = Math.min(cheap.length, rules.allowDuplicates ? (rules.duplicateGap ?? 0) + 1 : least);
  return Array.from({ length: least }, (_, i) => cheap[i % kinds].id);
}

/** Sum of the scores of a team of ship ids. */
export function teamScore(team: string[], shipById: (id: string) => Scored | undefined): number {
  return team.reduce((sum, id) => sum + (shipById(id)?.score ?? 0), 0);
}

/** A sum of scores, as shown: decimal scores add up with rounding noise (20.1 + 21.2 + 19.3 is 60.599999999999994). */
export const scoreText = (score: number): string => String(Number(score.toPrecision(12)));

/** One ship of a team. `crew`/`energy`: null = fresh and full; otherwise what it carries into its next duel. */
export interface TeamEntry { id: string; crew: number | null; energy: number | null; lost: boolean }

/** How a duel ended: each ship's crew (0 = destroyed) and energy. `failed`: the players (side 0) didn't do what their mission was, though they still have a ship. */
export interface DuelResult { crew: number[]; energy: (number | null)[]; failed?: true }

export interface DuelRecord { ships: string[]; crew: number[]; winner: number }

/**
 * The state of a team battle between two teams: who has fought, who is lost,
 * and how much crew the ship that is still in carries into its next duel.
 */
export class TeamMatch {
  rules: Partial<TeamsConfig>;
  teams: TeamEntry[][];
  /** Index of each team's ship that fights next. */
  next = [0, 0];
  /** One result per duel fought. */
  duels: DuelRecord[] = [];

  /** `teams`: two lists of ship ids, in fighting order. */
  constructor(teams: string[][], rules: Partial<TeamsConfig>) {
    this.rules = rules;
    this.teams = teams.map((t) => t.map((id) => ({ id, crew: null, energy: null, lost: false })));
  }

  get over(): boolean { return this.next.some((n, p) => n >= this.teams[p].length); }

  /** Team index that won, -1 if both ran out together, null while still going. */
  get winner(): number | null {
    if (!this.over) return null;
    const left = this.next.map((n, p) => n < this.teams[p].length);
    return left[0] ? 0 : left[1] ? 1 : -1;
  }

  /** The two ships of the next duel: each with the crew and energy it has left, where null means full. */
  nextDuel(): { id: string; crew: number | null; energy: number | null }[] {
    return this.teams.map((t, p) => { const { id, crew, energy } = t[this.next[p]]; return { id, crew, energy }; });
  }

  remaining(p: number): number { return this.teams[p].length - this.next[p]; }

  /**
   * Read the result of a finished duel from its world: a ship that is alive, or
   * flew off as the fight was decided, keeps its crew, plus the crew still out in its crewed drones (they fly
   * home between duels).
   */
  static resultOf(world: World): DuelResult {
    const crew = world.ships.map((s) => {
      if (!s.alive && !s.left) return 0;
      let c = s.crew;
      for (const d of world.drones) if (d.alive && d.owner === s && d.ab.crewFromShip) c += Math.max(0, Math.round(d.crew));
      return Math.min(s.crewMax, Math.max(1, c)); // (crewMax last: the other player refuses more than that, see checkDuelResult)
    });
    const failed = world.winner !== 0 && world.ships.some((s, i) => s.side === 0 && crew[i] > 0);
    return { crew, energy: world.ships.map((s) => (s.alive ? Math.min(s.cfg.energy.max, Math.round(s.energy * 100) / 100) : 0)), ...(failed && { failed }) };
  }

  /**
   * Record a finished duel (see resultOf). `crew[p]` is what player p's ship
   * has left; 0 means it was destroyed and that team's next ship comes in.
   */
  record({ crew, energy = [] }: { crew: number[]; energy?: (number | null)[] }): DuelRecord {
    const ids = this.nextDuel().map((e) => e.id);
    crew.forEach((c, p) => {
      const e = this.teams[p][this.next[p]];
      if (c <= 0) { e.lost = true; e.crew = 0; e.energy = null; this.next[p]++; return; }
      e.crew = this.rules.survivorKeepsCrew === false ? null : c;
      e.energy = this.rules.survivorKeepsEnergy && energy[p] != null ? energy[p] : null;
    });
    const alive = crew.map((c) => c > 0);
    const winner = alive[0] && !alive[1] ? 0 : alive[1] && !alive[0] ? 1 : -1;
    const result = { ships: ids, crew: crew.slice(), winner };
    this.duels.push(result);
    return result;
  }
}

// ---------------------------------------------------------------- online checks
// Online, the other browser can send anything. These turn its messages into
// known-good values, or null to ignore the message, before the game uses them.

/** A team sent by the other player: 1 to `maxShips` known ship ids. */
export function checkTeam(team: unknown, isShip: (id: string) => boolean, maxShips = MAX_TEAM_SHIPS): string[] | null {
  if (!Array.isArray(team) || !team.length || team.length > maxShips) return null;
  return team.every((id) => typeof id === 'string' && isShip(id)) ? team.slice() : null;
}

/**
 * Could `drawTeam` have drawn this team for this budget under these rules?
 * Online, the other player's team must pass this, so a modified client can't
 * field a team worth more than its budget: scores add up to at most `budget`
 * (or a lone cheapest ship, when the budget is below every ship), and repeats
 * only where the rules allow them.
 * `team` is ship ids, already checked with checkTeam. `least`: as in redrawTeam.
 */
export function teamFits(team: string[], budget: number, ships: Scored[], rules: Partial<TeamsConfig>, least = 1): boolean {
  const byId = new Map(ships.map((s) => [s.id, s]));
  if (team.length < Math.max(1, least) || !team.every((id) => byId.has(id))) return false;
  if (least > 1 && String(team) === String(leastTeam(ships, rules, least))) return true;
  const gap = rules.duplicateGap ?? 0;
  for (let i = 0; i < team.length; i++) {
    const before = team.slice(0, i);
    if (!rules.allowDuplicates && before.includes(team[i])) return false;
    if (rules.allowDuplicates && before.slice(Math.max(0, i - gap)).includes(team[i])) return false;
  }
  if (teamScore(team, (id) => byId.get(id)) <= budget) return true;
  const cheapest = Math.min(...ships.map((s) => s.score));
  return team.length === 1 && byId.get(team[0])!.score === cheapest && cheapest > budget;
}

/**
 * The host's result for the duel in progress: crew and (optionally) energy
 * for both ships, crew from 0 to each ship's crewMax, energy from 0 to
 * each ship's battery size.
 * `limits` are for the two ships fighting.
 */
export function checkDuelResult(msg: unknown, limits: { crewMax: number; energyMax: number }[]): DuelResult | null {
  const m = msg as { crew?: unknown; energy?: unknown; failed?: unknown } | null | undefined;
  const ok = (a: unknown, max: (i: number) => number): a is number[] => Array.isArray(a) && a.length === limits.length
    && a.every((v, i) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= max(i));
  const crew = m?.crew;
  if (!ok(crew, (i) => limits[i].crewMax)) return null;
  const energy = m?.energy == null ? limits.map(() => null) : m.energy;
  if (m?.energy != null && !ok(energy, (i) => limits[i].energyMax)) return null;
  return { crew: crew.slice(), energy: (energy as (number | null)[]).slice(), ...(m?.failed === true && { failed: true }) };
}
