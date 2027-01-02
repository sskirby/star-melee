// The random teams of a melee: ships whose balance scores add up to at most a budget, in the order they fight in.
// Also how a fight ended, and the checks of teams and results that another browser sends.
//
// Pure TypeScript with no DOM, so the tests and tools run it in Node.

import type { Ship, World } from '../sim/world/world.ts';
import type { TeamsConfig } from '../config/types.ts';
import { chance } from '../maths/chance.ts';
import { OURS } from '../sim/world/sides.ts';

/** What rolling a team needs to know about a ship. */
export interface Scored {
  id: string;
  score: number;
}

/** The most ships a team can have: what the other player accepts online (checkTeam). */
export const MAX_TEAM_SHIPS = 64;
/** The most teams tried in one draw, whatever the rules ask for: an online host's could freeze the page. */
const MAX_DRAW_ATTEMPTS = 1000;

/**
 * A random team whose scores add up to at most `budget`.
 * Ships are rolled one at a time, at random from those that still fit, until
 * none fits or there are MAX_TEAM_SHIPS (with `allowDuplicates`, a repeat must be more than `duplicateGap`
 * places after the last copy of that ship). `rules.drawAttempts` teams are rolled and the
 * first one within `rules.drawSlack` points of the fullest is kept, so a budget is rarely left half spent,
 * and one that few teams fill exactly still gives different ships each time.
 * The order of the result is the order the ships fight in.
 * Returns ship ids.
 */
export function rollTeam(
  ships: Scored[],
  budget: number,
  rules: Partial<TeamsConfig>,
  rng: () => number = chance,
): string[] {
  return rerollTeam(ships, budget, rules, { team: [], kept: [] }, rng).team;
}

/** A team, and the places in it, lowest first, of the ships that its player keeps when they roll a new one. */
export interface KeptTeam {
  team: string[];
  kept: number[];
}

/**
 * Roll a new team as rollTeam does, around the ships kept from the last one. Those stay in their places if any of the teams
 * tried has enough others to fill the ones before them. Under a smaller budget or other rules they may not all fit: then the last ones go.
 * A team that several fly for has at least one ship for each of them (`least`), if it has to with more than the budget (leastTeam).
 */
export function rerollTeam(
  ships: Scored[],
  budget: number,
  rules: Partial<TeamsConfig>,
  from: KeptTeam,
  rng: () => number = chance,
  least = 1,
): KeptTeam {
  const scoreOf = new Map(ships.map((s) => [s.id, s.score])),
    keep = affordable(from, budget, scoreOf);
  const draw: Draw = { ships, budget, rules, least, keep, scoreOf, cheapest: Math.min(...ships.map((s) => s.score)) };
  const tried = rollSome(draw, rng);
  if (!tried.length && !keep.length) return { team: leastTeam(ships, rules, least), kept: [] };
  if (!tried.length)
    return rerollTeam(ships, budget, rules, { team: from.team, kept: keep.slice(0, -1).map((k) => k.at) }, rng, least);
  const inPlace = tried.filter((t) => t.kept.every((at, i) => at === keep[i].at)),
    { team, kept } = firstFullEnough(inPlace.length ? inPlace : tried, rules.drawSlack ?? 0);
  // A budget below the cheapest ship still gets one ship: a team can't be empty.
  if (!team.length && ships.length) return { team: [cheapestOf(ships).id], kept: [] };
  return { team, kept };
}

/** A ship that its player keeps, and its place in the last team. */
interface Kept {
  at: number;
  id: string;
}

/** What a team is rolled from, and by. */
interface Draw {
  ships: readonly Scored[];
  budget: number;
  rules: Partial<TeamsConfig>;
  least: number;
  keep: readonly Kept[];
  scoreOf: ReadonlyMap<string, number>;
  cheapest: number;
}

/** A team, whole or so far, and what its ships add up to. */
interface DrawnTeam extends KeptTeam {
  total: number;
}

/** The ships kept from the last team, without the last ones if they cost more than the budget. */
function affordable({ team, kept }: KeptTeam, budget: number, scoreOf: ReadonlyMap<string, number>): Kept[] {
  const keep = kept.map((at) => ({ at, id: team[at] })).filter((k) => scoreOf.has(k.id));
  while (keep.reduce((sum, k) => sum + scoreOf.get(k.id)!, 0) > budget + 1e-9) keep.pop(); // (a hair over may only be how decimal scores add up: teamFits says)
  return keep;
}

const cheapestOf = (ships: readonly Scored[]): Scored => ships.reduce((a, b) => (b.score < a.score ? b : a));

/** The teams that came out of as many tries as the rules ask for, without those that they don't allow. */
function rollSome(draw: Draw, rng: () => number): DrawnTeam[] {
  const attempts = Math.min(MAX_DRAW_ATTEMPTS, Math.max(1, draw.rules.drawAttempts ?? 1)),
    tried: DrawnTeam[] = [];
  for (let a = 0; a < attempts; a++) {
    const drawn = rollOnce(draw, rng);
    if (isAllowed(draw, drawn)) tried.push(drawn);
  }
  return tried;
}

/** Do the rules allow this team? (Kept ships can end up nearer to each other than two of a kind may be, and one that several fly for can be too small.) */
function isAllowed({ ships, budget, rules, least, keep }: Draw, { team }: DrawnTeam): boolean {
  if (least > 1) return teamFits(team, budget, ships, rules, least);
  return !keep.length || teamFits(team, budget, ships, rules);
}

/** One try at a team: ships at random round those that are kept, until no other fits. */
function rollOnce(draw: Draw, rng: () => number): DrawnTeam {
  const { ships, rules, keep, scoreOf } = draw,
    drawn: DrawnTeam = { team: [], kept: [], total: 0 };
  let pool = rules.allowDuplicates ? ships : ships.filter((s) => !keep.some((k) => k.id === s.id));
  while (drawn.team.length < MAX_TEAM_SHIPS) {
    const next = keep.at(drawn.kept.length),
      fits = next && next.at <= drawn.team.length ? [] : pool.filter(canComeNext(draw, drawn));
    if (fits.length) {
      const s = fits[Math.floor(rng() * fits.length)];
      drawn.team.push(s.id);
      drawn.total += s.score;
      if (!rules.allowDuplicates) pool = pool.filter((x) => x !== s);
    } else if (next) {
      drawn.kept.push(drawn.team.length);
      drawn.team.push(next.id);
      drawn.total += scoreOf.get(next.id)!;
    } else break;
  }
  return drawn;
}

/** Which ships can be the next of this team: those that leave enough of the budget for the ones that have to come after, and that don't come too soon after another of their kind, or before one. */
function canComeNext(
  { budget, rules, least, keep, scoreOf, cheapest }: Draw,
  { team, kept, total }: DrawnTeam,
): (s: Scored) => boolean {
  const gap = rules.duplicateGap ?? 0,
    keptToCome = keep.slice(kept.length);
  // With duplicates allowed, a ship can't come back until `duplicateGap` other ships have fought, and can't come that shortly before one that is kept.
  const near = new Set(team.slice(Math.max(0, team.length - gap)));
  for (const k of keptToCome) if (k.at - team.length <= gap) near.add(k.id);
  // Added up in the same order as teamFits does it: scores in tenths round differently any other way.
  const toCome = keptToCome.map((k) => scoreOf.get(k.id)!);
  // (Those that have to come after this one and the kept ones cost this much at least.)
  const spare = Math.max(0, least - team.length - 1 - toCome.length) * cheapest;
  return (s) => toCome.reduce((sum, score) => sum + score, total + s.score) + spare <= budget && !near.has(s.id);
}

/** The first of these teams that is within `slack` points of the fullest. */
function firstFullEnough(teams: readonly DrawnTeam[], slack: number): DrawnTeam {
  const fullest = Math.max(...teams.map((t) => t.total));
  return teams.find((t) => fullest - t.total <= slack + 1e-9)!; // (for decimal scores: 16.1 - 14.1 comes out a hair over 2)
}

/** The cheapest team of this many ships that the rules allow, for a budget that no other fits. (Where they leave too few kinds of ships, they repeat.) */
function leastTeam(ships: readonly Scored[], rules: Partial<TeamsConfig>, least: number): string[] {
  const cheap = ships.slice().sort((a, b) => a.score - b.score),
    kinds = Math.min(cheap.length, rules.allowDuplicates ? (rules.duplicateGap ?? 0) + 1 : least);
  return Array.from({ length: least }, (_, i) => cheap[i % kinds].id);
}

/** Sum of the scores of a team of ship ids. */
export function teamScore(team: string[], shipById: (id: string) => Scored | undefined): number {
  return team.reduce((sum, id) => sum + (shipById(id)?.score ?? 0), 0);
}

/** A sum of scores, as shown: decimal scores add up with rounding noise (20.1 + 21.2 + 19.3 is 60.599999999999994). */
export const scoreText = (score: number): string => String(Number(score.toPrecision(12)));

/** How a fight ended: each ship's crew (0 = destroyed). `failed`: the players (side 0) didn't do what their mission was, though they still have a ship. */
export interface DuelResult {
  crew: number[];
  failed?: true;
}

/**
 * Read the result of a finished fight from its world: a ship that is alive,
 * or flew off as the fight was decided, keeps its crew, plus the crew still out in its crewed drones (they fly
 * home once it is over).
 */
export function resultOf(world: World): DuelResult {
  const crew = world.ships.map((s) => crewLeft(world, s));
  const failed = world.winner !== OURS && world.ships.some((s, i) => s.side === OURS && crew[i] > 0);
  return { crew, ...(failed && { failed }) };
}

/** The crew that this ship keeps, its drones included: 0 if it was lost. */
function crewLeft(world: World, s: Ship): number {
  if (!s.alive && !s.flewOff) return 0;
  let crew = s.crew;
  for (const d of world.drones)
    if (d.alive && d.owner === s && d.ab.crewFromShip) crew += Math.max(0, Math.round(d.crew));
  return Math.min(s.crewMax, Math.max(1, crew)); // (crewMax last: the other player refuses more than that, see checkDuelResult)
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
 * Could `rollTeam` have come up with this team for this budget under these rules?
 * Online, the other player's team must pass this, so a modified client can't
 * field a team worth more than its budget: scores add up to at most `budget`
 * (or a lone cheapest ship, when the budget is below every ship), and repeats
 * only where the rules allow them.
 * `team` is ship ids, already checked with checkTeam. `least`: as in rerollTeam.
 */
export function teamFits(
  team: string[],
  budget: number,
  ships: readonly Scored[],
  rules: Partial<TeamsConfig>,
  least = 1,
): boolean {
  const byId = new Map(ships.map((s) => [s.id, s]));
  if (team.length < Math.max(1, least) || !team.every((id) => byId.has(id))) return false;
  if (least > 1 && String(team) === String(leastTeam(ships, rules, least))) return true;
  if (team.some((_, i) => repeatsTooSoon(team, i, rules))) return false;
  if (teamScore(team, (id) => byId.get(id)) <= budget) return true;
  const cheapest = Math.min(...ships.map((s) => s.score));
  return team.length === 1 && byId.get(team[0])!.score === cheapest && cheapest > budget;
}

/** Is the ship in this place of the team one that comes before it, nearer than the rules allow, if they do at all? */
function repeatsTooSoon(
  team: readonly string[],
  i: number,
  { allowDuplicates, duplicateGap = 0 }: Partial<TeamsConfig>,
): boolean {
  const before = team.slice(allowDuplicates ? Math.max(0, i - duplicateGap) : 0, i);
  return before.includes(team[i]);
}

/** The host's result for the fight in progress: crew for each ship, from 0 to its `crewMax`. */
export function checkDuelResult(msg: unknown, limits: { crewMax: number }[]): DuelResult | null {
  const { crew, failed } = (msg ?? {}) as { crew?: unknown; failed?: unknown };
  if (!Array.isArray(crew) || crew.length !== limits.length) return null;
  return crew.every((v, i) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= limits[i].crewMax)
    ? { crew: crew.slice(), ...(failed === true && { failed }) }
    : null;
}
