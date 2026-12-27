// What the players pick in the Arena panel for their next fights: how many hazards there are, or exactly which
// (src/hazard-level.ts, src/custom-hazards.ts), and a special rule that goes for every ship (game.json `arenaRules`).
// Online both players share one.

import { checkCustom, type CustomHazards } from './custom-hazards.ts';
import { isHazardLevel, type Hazards } from './hazard-level.ts';
import { upgraded } from './upgrades.ts';
import { makeRng } from './util.ts';
import type { Seat } from './seats.ts';
import type { ArenaRule, FittedShip } from './types.ts';

export interface ArenaChoice {
  hazards: Hazards;
  /** The id of a rule, SURPRISE for another one in every fight, or null for the usual rules. */
  rule: string | null;
}

/** In place of a rule's id: one of them is drawn for every fight. */
export const SURPRISE = 'surprise';

export const USUAL_ARENA: Readonly<ArenaChoice> = { hazards: 'normal', rule: null };

/** No id of a rule is longer than this, so that nobody sends a book. */
const LONGEST_ID = 100;

/** This choice, checked, or null if it makes no sense. (A rule that this config doesn't have is no rule: the other player's may, whose config is still on its way.) */
export function checkArena(v: unknown): ArenaChoice | null {
  const { hazards, rule = null } = (typeof v === 'object' && v ? v : {}) as { [K in keyof ArenaChoice]?: unknown };
  const checked = isHazardLevel(hazards) ? hazards : checkCustom(hazards);
  return checked && (rule === null || (typeof rule === 'string' && rule.length <= LONGEST_ID)) ? { hazards: checked, rule } : null;
}

/** Are these the same? `b` may be anything. */
export const sameArena = (a: ArenaChoice, b: unknown): boolean => JSON.stringify(checkArena(a)) === JSON.stringify(checkArena(b));

export const isCustom = (hazards: Hazards): hazards is CustomHazards => typeof hazards === 'object';

/** Sets the draw of a surprise apart from a match's other draws. */
const RULE_SEED = 0x3f84d5b5;

/** The rule that a fight with this seed has, if any. */
export function ruleOf(rules: readonly ArenaRule[], rule: string | null, seed: number): ArenaRule | undefined {
  return rule === SURPRISE ? rules[Math.floor(makeRng((seed ^ RULE_SEED) >>> 0)() * rules.length)] : rules.find((r) => r.id === rule);
}

/** The same seats and fleets, with every ship as the rule makes it. (One that is in both stays the same in both.) */
export function underRule<F extends readonly (readonly FittedShip[])[] | undefined>({ multiply }: ArenaRule, seats: readonly Seat[], teamFleets: F): { seats: Seat[]; teamFleets: F } {
  const made = new Map<FittedShip, FittedShip>();
  const better = (ship: FittedShip): FittedShip => { if (!made.has(ship)) made.set(ship, upgraded(ship, multiply)); return made.get(ship)!; };
  return {
    seats: seats.map((seat) => ({ ...seat, ship: better(seat.ship), ...(seat.reserves && { reserves: seat.reserves.map(better) }) })),
    teamFleets: teamFleets?.map((fleet) => fleet.map(better)) as F,
  };
}
