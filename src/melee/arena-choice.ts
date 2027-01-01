// What the players pick among the options of a mode for their next fights: how many hazards there are, or exactly which
// (src/sim/world/hazard-level.ts, src/sim/world/custom-hazards.ts), and a special rule that goes for every ship (game.json `arenaRules`).
// Online both players share one.

import { changedIn, checkCustom, type CustomHazards } from '../sim/world/custom-hazards.ts';
import { isHazardLevel, type Hazards } from '../sim/world/hazard-level.ts';
import { upgraded } from '../fight-setup/upgrades.ts';
import { makeRng } from '../maths/util.ts';
import type { Seat } from '../sim/world/seats.ts';
import type { ArenaRule, FittedShip, ShipConfig } from '../config/types.ts';
import { SURPRISE } from '../config/reserved-ids.ts';

export interface ArenaChoice {
  hazards: Hazards;
  /** The id of a rule, SURPRISE for another one in every fight, or null for the usual rules. */
  rule: string | null;
  /** The central body changes into another whenever a ship is lost, in a melee that the last one flying wins (src/sim/hazards/new-body.ts). Left out if it doesn't. */
  changing?: boolean;
  /** In an online gauntlet: today's run (src/leaderboard/day.ts), rather than ships of the players' own. Left out if not, and never remembered. */
  today?: boolean;
}

export const USUAL_ARENA: Readonly<ArenaChoice> = { hazards: 'normal', rule: null };

/** No id of a rule is longer than this, so that nobody sends a book. */
const LONGEST_ID = 100;

/** This choice, checked, or null if it makes no sense. (A rule that this config doesn't have is no rule: the other player's may, whose config is still on its way.) */
export function checkArena(v: unknown): ArenaChoice | null {
  const {
    hazards,
    rule = null,
    changing,
    today,
  } = (typeof v === 'object' && v ? v : {}) as { [K in keyof ArenaChoice]?: unknown };
  const checked = isHazardLevel(hazards) ? hazards : checkCustom(hazards);
  return checked && (rule === null || (typeof rule === 'string' && rule.length <= LONGEST_ID))
    ? { hazards: checked, rule, ...(changing === true && { changing }), ...(today === true && { today }) }
    : null;
}

/** Are these the same? `b` may be anything. */
export const sameArena = (a: ArenaChoice, b: unknown): boolean =>
  JSON.stringify(checkArena(a)) === JSON.stringify(checkArena(b));

export const isCustom = (hazards: Hazards): hazards is CustomHazards => typeof hazards === 'object';

/**
 * What a browser remembers once its player has changed `was` into `now`: only what they changed, as the rest may be the
 * other player's. `own` is what it remembered of the last pick and of the hazards picked one by one.
 */
export function ownArena(
  own: { arena: ArenaChoice; custom: CustomHazards },
  was: ArenaChoice,
  now: ArenaChoice,
): { arena: ArenaChoice; custom: CustomHazards } {
  const rule = now.rule === was.rule ? own.arena.rule : now.rule,
    changing = !!now.changing === !!was.changing ? own.arena.changing : now.changing;
  if (JSON.stringify(now.hazards) === JSON.stringify(was.hazards))
    return { arena: { ...own.arena, rule, changing }, custom: own.custom };
  if (!isCustom(now.hazards)) return { arena: { hazards: now.hazards, rule, changing }, custom: own.custom };
  const custom = isCustom(was.hazards) ? changedIn(own.custom, was.hazards, now.hazards) : now.hazards;
  return { arena: { hazards: custom, rule, changing }, custom };
}

/** Sets the draw of a surprise apart from a match's other draws. */
const RULE_SEED = 0x3f84d5b5;

/** The rule that a fight with this seed has, if any. */
export function ruleOf(rules: readonly ArenaRule[], rule: string | null, seed: number): ArenaRule | undefined {
  return rule === SURPRISE ? surpriseRule(rules, seed) : rules.find((r) => r.id === rule);
}

function surpriseRule(rules: readonly ArenaRule[], seed: number): ArenaRule | undefined {
  const draw = makeRng((seed ^ RULE_SEED) >>> 0);
  return rules[Math.floor(draw() * rules.length)];
}

/** This ship as the rule makes it. */
export const shipUnder = (rule: ArenaRule | null, ship: ShipConfig): ShipConfig =>
  rule ? upgraded(ship, rule.multiply) : ship;

/** The same seats and fleets, with every ship as the rule makes it. (One that is in both stays the same in both.) */
export function underRule<F extends readonly (readonly FittedShip[])[] | undefined>(
  rule: ArenaRule,
  seats: readonly Seat[],
  teamFleets: F,
): { seats: Seat[]; teamFleets: F } {
  const made = new Map<FittedShip, FittedShip>();
  const better = (ship: FittedShip): FittedShip => {
    if (!made.has(ship)) made.set(ship, shipUnder(rule, ship));
    return made.get(ship)!;
  };
  return {
    seats: seats.map((seat) => ({
      ...seat,
      ship: better(seat.ship),
      ...(seat.reserves && { reserves: seat.reserves.map(better) }),
    })),
    teamFleets: teamFleets?.map((fleet) => fleet.map(better)) as F,
  };
}
