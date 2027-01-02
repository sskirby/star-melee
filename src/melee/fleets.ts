// The two teams of a melee before they fight: who is on which side, and each side's one fleet of ships, which its players
// take turns to fly. MeleeSeating holds them (`crowd`, `fleets`), and says who may change what.

import { rerollTeam, teamFits, type KeptTeam } from '../fight-setup/teams.ts';
import { BLUE_TEAM, ORANGE_TEAM, otherSide, type Side, sideNumber, TEAMS } from '../sim/world/sides.ts';
import type { ShipConfig, TeamsConfig } from '../config/types.ts';
import { isInt, isNum } from '../maths/util.ts';

/** The ships of a player, or of a team that shares them, and what they may cost. */
export interface Fleet {
  budget: number;
  team: string[];
  /** Which ships of the team stay when a new one is rolled, by their places. Counts only for the team it was said of (`of`): keptOf. */
  keep?: { of: string; places: number[] };
}

/** ...of one side: `extra` is how much more it may spend than the other by hand, a handicap. */
export interface SideFleet extends Fleet {
  extra: number;
}

/** One who has a seat, and their side once they have one. */
interface Seated {
  human: boolean;
  side?: Side;
}

/** The places in this team of the ships that stay when it is rolled again, lowest first. */
export const keptOf = ({ keep, team }: Fleet): number[] => (keep?.of === String(team) ? keep.places : []);

/** Keep the ship at this place, or let go of it again: whichever it isn't, unless it is said. */
export function toggleKept(fleet: Fleet, at: number, keep = !keptOf(fleet).includes(at)): void {
  const others = keptOf(fleet).filter((k) => k !== at);
  fleet.keep = { of: String(fleet.team), places: keep ? [...others, at].sort((a, b) => a - b) : others };
}

/** Roll a new random team that fits the budget, around the ships that are kept, with at least one ship for each of `players`. */
export function rollFleet(fleet: Fleet, ships: ShipConfig[], rules: TeamsConfig, players = 1): void {
  const from: KeptTeam = { team: fleet.team, kept: keptOf(fleet) },
    { team, kept } = rerollTeam(ships, fleet.budget, rules, from, undefined, players);
  fleet.team = team;
  fleet.keep = { of: String(team), places: kept };
}

/** How many of them are on each side. */
export const sideSizes = (crowd: readonly Seated[]): number[] =>
  TEAMS.map((_, side) => crowd.filter((p) => p.side === side).length);

/**
 * Give everyone a side who has none: at one keyboard (`together`) people start as partners, and anyone else joins the
 * smaller team. A computer makes way if that left one team two players short, and no team is left empty.
 */
export function takeSides(crowd: Seated[], together: boolean): void {
  const joined = seatLatecomers(crowd, together);
  evenOut(crowd, joined);
}

/** A side for everyone who has none. Returns whether there was anyone. */
function seatLatecomers(crowd: Seated[], together: boolean): boolean {
  const partners = crowd.find((p) => p.human && p.side !== undefined)?.side ?? BLUE_TEAM;
  let joined = false;
  for (const p of crowd) {
    if (p.side !== undefined) continue;
    const [blue, orange] = sideSizes(crowd),
      smaller = orange < blue ? ORANGE_TEAM : BLUE_TEAM;
    p.side = together && p.human ? partners : smaller;
    joined = true;
  }
  return joined;
}

/** Somebody changes sides if a team is empty, or two players short because someone has just `joined`: a computer if there is one. */
function evenOut(crowd: Seated[], joined: boolean): void {
  const [blue, orange] = sideSizes(crowd),
    larger = orange > blue ? ORANGE_TEAM : BLUE_TEAM,
    more = Math.abs(blue - orange);
  if (crowd.length < 2 || (blue && orange && !(joined && more > 1))) return;
  const mover = crowd.findLast((p) => p.side === larger && !p.human) ?? (blue && orange ? undefined : crowd.at(-1));
  if (mover) mover.side = otherSide(larger);
}

/** What both sides may spend: as much as the players of the larger one would in a melee without teams, if that is allowed. */
export const usualBudget = (crowd: readonly Seated[], { defaultBudget, maxBudget }: TeamsConfig): number =>
  Math.min(maxBudget, defaultBudget * Math.max(...sideSizes(crowd)));

/** ...and one of them with this much extra, within the limits: at least what a player alone has to for each of its players. */
export const sideBudget = (crowd: readonly Seated[], side: Side, extra: number, rules: TeamsConfig): number =>
  Math.max(
    rules.minBudget * Math.max(1, sideSizes(crowd)[side]),
    Math.min(rules.maxBudget, usualBudget(crowd, rules) + extra),
  );

/** These sides' fleets (both, or only the first if there is no other) as they should be for these players: those that still fit stay as they are. */
export function fitFleets(
  fleets: readonly SideFleet[],
  crowd: readonly Seated[],
  ships: ShipConfig[],
  rules: TeamsConfig,
): SideFleet[] {
  const sizes = sideSizes(crowd);
  return fleets.map((old, side) => {
    const { extra } = old,
      budget = sideBudget(crowd, sideNumber(side), extra, rules);
    if (budget === old.budget && teamFits(old.team, budget, ships, rules, sizes[side])) return old;
    const fleet: SideFleet = { team: old.team, keep: old.keep, extra, budget };
    rollFleet(fleet, ships, rules, sizes[side]);
    return fleet;
  });
}

/** The fleets that this page kept over a reload, or null if they make no sense. */
export function checkFleets(saved: unknown): SideFleet[] | null {
  if (!Array.isArray(saved) || saved.length > TEAMS.length) return null;
  const isTeam = (v: unknown): v is string[] => Array.isArray(v) && v.every((id) => typeof id === 'string');
  const fleets = saved.map((f: { [K in keyof SideFleet]?: unknown } | null): SideFleet | null => {
    if (!isNum(f?.budget) || !isNum(f.extra) || !isTeam(f.team)) return null;
    const { budget, extra, team } = f,
      keep = f.keep as { of?: unknown; places?: unknown } | undefined;
    const kept = typeof keep?.of === 'string' && Array.isArray(keep.places) && keep.places.every(isInt);
    return { budget, extra, team, ...(kept && { keep: keep as SideFleet['keep'] }) };
  });
  return fleets.every((f) => f !== null) ? fleets : null;
}
