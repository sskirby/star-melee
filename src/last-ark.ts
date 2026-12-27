// The wreck of the player's last ark, on the map of the campaign after one that they lost: a place with `insteadOf` in
// config/campaign.json, whose options say what is `left` in it. There is time to save one thing. A lost campaign stays in the
// browser until the next one begins, so nothing more than that is kept. The words are in src/campaign-words.ts.

import { hexDistance, type Hex } from './hex.ts';
import { nothing } from './quests.ts';
import type { Campaign, Outcome, Pilot, Place } from './campaign.ts';
import type { CampaignConfig, CampaignPlace, CampaignRefit, ShipConfig } from './types.ts';

/** What was aboard an ark that was lost. */
export interface LastArk {
  /** The best ace: a name, and the first perk if there was one. */
  ace?: Pilot;
  /** The ships (ids) that it could build, the best first. */
  blueprints: string[];
  /** Its rare parts (ids), the dearest first. */
  refits: string[];
}

/** What there is to save for an option: one of these. */
export interface Left { ace?: Pilot; ship?: ShipConfig; part?: CampaignRefit }

const wreckOf = ({ places }: CampaignConfig): CampaignPlace | undefined => places.find((p) => p.insteadOf !== undefined);

/** The better of two aces: the one with more wins. */
export const betterAce = (a: Pilot | undefined, b: Pilot): Pilot => (a && (a.wins ?? 0) >= (b.wins ?? 0) ? a : b);

/** What this campaign leaves for the next one to find. Nothing, unless it was lost. */
export function leftBy(c: Campaign): LastArk | undefined {
  const { state, rules, ships } = c;
  if (state.over !== 'lost' || !wreckOf(rules)) return undefined;
  const best = [...state.fallen ? [state.fallen] : [], ...state.waiting ?? []].reduce<Pilot | undefined>(betterAce, undefined);
  const score = (id: string) => ships.find((s) => s.id === id)!.score;
  return {
    ...(best ? { ace: { name: best.name, ...(best.perk ? { perk: best.perk } : {}) } } : {}),
    blueprints: state.blueprints.toSorted((a, b) => score(b) - score(a)),
    refits: c.refits.filter((r) => r.rare).sort((a, b) => b.metal - a.metal).map((r) => r.id),
  };
}

/** Put the wreck on a map, in the place of what the config says. `guards`: draws them, for how far along the way (0 to 1) it is. Returns whether there was a place for it. */
export function putWreck(rules: CampaignConfig, places: Place[], ark: Hex, flagship: Hex, guards: (kind: CampaignPlace, near: number) => string[][]): boolean {
  const kind = wreckOf(rules), place = kind && places.find((p) => p.kind === kind.insteadOf);
  if (!place) return false;
  const start = hexDistance(place, ark);
  Object.assign(place, { kind: kind.id, name: kind.names[0], guards: guards(kind, start / (start + hexDistance(place, flagship))) });
  return true;
}

/** What there is to save for this option of a place. Null if it is not about that, or there is nothing (any more) that the ark hasn't. */
export function leftAt(c: Campaign, place: Place, option: number): Left | null {
  const { lastArk, blueprints } = c.state, { left } = c.kindOf(place).options[option];
  if (!left || !lastArk || left === 'scrap') return null;
  if (left === 'ace') return lastArk.ace ? { ace: lastArk.ace } : null;
  if (left === 'blueprint') {
    const ship = c.ships.find((s) => s.id === lastArk.blueprints.find((id) => !blueprints.includes(id)));
    return ship ? { ship } : null;
  }
  const part = c.rules.refits.find((r) => r.id === lastArk.refits.find((id) => c.lacksPart(id)));
  return part ? { part } : null;
}

/** Is this option about something of the last ark's that isn't there? (Its scrap is only for whoever finds nothing else in it.) */
export function nothingLeft(c: Campaign, place: Place, option: number): boolean {
  const { options } = c.kindOf(place), { left } = options[option];
  return left === 'scrap' ? options.some((_, i) => leftAt(c, place, i)) : !!left && !leftAt(c, place, option);
}

/** Save it. An ace has the wins it takes to be one, and waits for a ship (`Campaign.board`). */
export function save(c: Campaign, { ace, ship, part }: Left): Outcome {
  const { state } = c;
  if (part) return c.fitPart(part.id);
  if (ship) {
    c.learnFrom(ship.id);
    return { ...nothing(), blueprints: [ship.id] };
  }
  const wins = c.winsForAce, [any] = c.perks;
  // (One who never got to choose a perk does so now: `board` draws them anew.)
  (state.waiting ??= []).push({ ...ace, wins, winsElsewhere: wins, ...(!ace!.perk && any ? { perks: [any.id] } : {}) });
  delete state.lastArk!.ace;
  return { ...nothing(), found: ace!.name };
}

/** Is this what could have been aboard? */
export const lastArkFits = ({ ace, blueprints, refits }: LastArk, { aceFits, shipIds, partIds }: { aceFits: (ace: Pilot) => boolean; shipIds: (ids: string[]) => boolean; partIds: (ids: string[]) => boolean }): boolean =>
  (ace === undefined || (typeof ace.name === 'string' && aceFits(ace))) && shipIds(blueprints) && partIds(refits);
