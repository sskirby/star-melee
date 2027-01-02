// The wreck of the player's last ark, on the map of the campaign after one that they lost: a place with `insteadOf` in
// config/campaign.json, whose options say what is `left` in it. There is time to save one thing. A lost campaign stays in the
// browser until the next one begins, so nothing more than that is kept. The words are in src/campaign/campaign-words.ts.

import { hexDistance, type Hex } from '../maths/hex.ts';
import { newMods } from './ark-mods.ts';
import { nothing } from './quests.ts';
import type { Campaign, CampaignState, Outcome, Pilot, Place } from './campaign.ts';
import type { CampaignConfig, ArkMod, CampaignPlace } from '../config/campaign-types.ts';
import type { ShipConfig } from '../config/types.ts';
import { wreckOf } from '../config/campaign-rules.ts';
import { winsForAce } from './aces.ts';
import { learnBlueprint } from './blueprints.ts';

/** What was aboard an ark that was lost. */
export interface LastArk {
  /** The best ace: a name, and the first perk if there was one. */
  ace?: Pilot;
  /** The ships (ids) that it could build, the best first. */
  blueprints: string[];
  /** Its mods (ids), those of the highest level first. (One from before there were mods had rare parts, `refits`, which are mods as it loads.) */
  mods?: string[];
}

/** What there is to save for an option: one of these. */
export interface Left {
  ace?: Pilot;
  ship?: ShipConfig;
  mods?: ArkMod[];
}

/** What the fight for it calls those who have found it. */
export const SCAVENGERS = 'Scavengers';

/** The better of two aces: the one with more wins. */
export const betterAce = (a: Pilot | undefined, b: Pilot): Pilot => (a && (a.wins ?? 0) >= (b.wins ?? 0) ? a : b);

/** The best of these aces: the one with the most wins, and of several the one with the most perks, or whose name comes first. (So it is the same one in whatever order they are.) */
export const bestOf = <T extends Pilot>(aces: readonly T[]): T | undefined =>
  aces.toSorted(
    (a, b) =>
      (b.wins ?? 0) - (a.wins ?? 0) || (b.more?.length ?? 0) - (a.more?.length ?? 0) || (a.name! < b.name! ? -1 : 1),
  )[0];

/** What a campaign with this state leaves for the next one to find. Nothing, unless it was lost. (These rules may have come after it: whatever they don't have any more is left out.) */
export function leftBy(
  { over, fallen, waiting, quests, blueprints, mods = [] }: CampaignState,
  rules: CampaignConfig,
  ships: readonly ShipConfig[],
): LastArk | undefined {
  if (over !== 'lost' || !wreckOf(rules)) return undefined;
  // (Also one whose ship is away for a quest: they never heard that the ark was gone.)
  const aces = [
    ...(fallen ? [fallen] : []),
    ...(waiting ?? []),
    ...(quests ?? []).flatMap((q) => q.lent ?? q.entered ?? []).filter((s) => s.name),
  ];
  const best = aces.reduce<Pilot | undefined>(betterAce, undefined);
  return {
    ...(best ? { ace: { name: best.name, ...(best.perk ? { perk: best.perk } : {}) } } : {}),
    blueprints: ships
      .filter((s) => blueprints.includes(s.id))
      .sort((a, b) => b.score - a.score)
      .map((s) => s.id),
    ...(mods.length ? { mods: mods.toSorted((a, b) => b.level - a.level).map((m) => m.id) } : {}),
  };
}

/** Put the wreck on a map, in the place of what the config says. `guards`: rolls them, for how far along the way (0 to 1) it is. Returns whether there was a place for it. */
export function putWreck(
  { ace }: LastArk,
  rules: CampaignConfig,
  places: Place[],
  ark: Hex,
  flagship: Hex,
  guards: (kind: CampaignPlace, near: number) => string[][],
): boolean {
  const kind = wreckOf(rules),
    place = kind && places.find((p) => p.kind === kind.insteadOf);
  if (!place) return false;
  const start = hexDistance(place, ark);
  Object.assign(place, {
    kind: kind.id,
    name: kind.names[0],
    guards: guards(kind, start / (start + hexDistance(place, flagship))),
  });
  // (An ace who was a rival captain once is not also the one of this map, whom it has by the name of the place.)
  for (const p of places)
    if (p.name === ace?.name)
      p.name = rules.places.find((k) => k.id === p.kind)!.names.find((name) => name !== p.name) ?? p.name;
  return true;
}

/** What there is to save for this option of a place. Null if it is not about that, or there is nothing (any more) that the ark hasn't. */
export function leftInLastArk(c: Campaign, place: Place, option: number): Left | null {
  const { lastArk, blueprints } = c.state,
    { left } = c.kindOf(place).options[option];
  if (!lastArk) return null;
  if (left === 'ace' && lastArk.ace) return { ace: lastArk.ace };
  // (A tweak may have taken away a ship or a part since.)
  if (left === 'blueprint') {
    const ship = lastArk.blueprints
      .flatMap((id) => c.ships.find((s) => s.id === id && !blueprints.includes(id)) ?? [])
      .at(0);
    return ship ? { ship } : null;
  }
  const mods = left === 'mod' ? newMods(c, lastArk.mods ?? []) : [];
  return mods.length ? { mods } : null;
}

/** Is this option not to be had, for what is or isn't left in the last ark? One about something that isn't there, or its scrap while there is anything else in it. */
export function lastArkRulesOut(c: Campaign, place: Place, option: number): boolean {
  const { options } = c.kindOf(place),
    { left } = options[option];
  return left === 'scrap'
    ? options.some((_, i) => leftInLastArk(c, place, i))
    : !!left && !leftInLastArk(c, place, option);
}

/** Save it. */
export function save(c: Campaign, { ace, ship, mods }: Left): Outcome {
  if (mods) {
    (c.state.modOffers ??= []).push(mods.map((m) => m.id));
    return { ...nothing(), mods: true };
  }
  if (ship) {
    learnBlueprint(c, ship.id);
    return { ...nothing(), blueprints: [ship.id] };
  }
  saveAce(c, ace!);
  return { ...nothing(), found: ace!.name };
}
/** An ace from the wreck has the wins it takes to be one, and waits for a ship (`boardWaitingAces`, src/campaign/aces.ts). */
function saveAce(c: Campaign, ace: Pilot): void {
  const wins = winsForAce(c),
    [any] = c.perks,
    perk = c.perks.find((p) => p.id === ace.perk)?.id;
  // (One who never got to choose a perk, or whose perk is no more, does so now: `boardWaitingAces` rolls them anew.)
  const toChoose = any ? { perks: [any.id] } : {};
  (c.state.waiting ??= []).push({ name: ace.name, wins, winsElsewhere: wins, ...(perk ? { perk } : toChoose) });
}

/** Is this anything like what could have been aboard? (It may name what a tweak has taken away since: that is left out.) */
export function lastArkFits({ ace, blueprints, mods = [] }: LastArk): boolean {
  const names = (list: unknown[]) => list.every((id) => typeof id === 'string');
  return (
    (ace === undefined || (typeof ace.name === 'string' && names([ace.perk ?? '']))) && names(blueprints) && names(mods)
  );
}
