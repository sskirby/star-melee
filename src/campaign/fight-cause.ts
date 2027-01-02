// What the fight of a campaign is for (its `Cause`): the place, the quest or the flagship, and who is fought there.

import type { Campaign, Cause, Place } from './campaign.ts';
import { fightOf } from './guards.ts';
import { SCAVENGERS } from './last-ark.ts';
import { stepOf } from './quests.ts';
import { captainsShip, duelOf } from './rival.ts';
import type { FittedShip } from '../config/types.ts';
import { sameHex } from '../maths/hex.ts';
import { questsOf, type QuestState } from './quest-state.ts';

/** The option of a place that a fight is about. `caught`: they came upon the ark, and not the ark upon them. */
export interface FoughtAt {
  place: Place;
  option: number;
  caught: boolean;
}

/** The place that a fight is about, and which of its options. Null for the flagship and for a quest. */
export function foughtAt(c: Campaign, cause: Cause): FoughtAt | null {
  if (cause === 'flagship' || 'quest' in cause) return null;
  if ('option' in cause) return { place: c.placeAt(c.state.ark)!, option: cause.option, caught: false };
  const place = c.state.places.find((p) => p.goal && sameHex(p, cause.caughtBy))!;
  return { place, option: fightOf(place), caught: true };
}

/** The quest that a fight is for, if it is for one. */
export function questOf(c: Campaign, cause: Cause): QuestState | null {
  return typeof cause === 'object' && 'quest' in cause ? questsOf(c).find((q) => q.id === cause.quest)! : null;
}

/** The ship of the rival captain whom a fight is with, if it is with one. */
export const captainFought = (c: Campaign, { place, option }: FoughtAt): FittedShip | null =>
  duelOf(c, place) === option ? captainsShip(c, place) : null;

/** The patrol that has caught the ark and has to be fought now. Null if there is none, and if it is the flagship. */
export function patrolThatCaught(c: Campaign): Place | null {
  const { fight } = c.state;
  return fight && typeof fight === 'object' && 'caughtBy' in fight ? foughtAt(c, fight)!.place : null;
}

/** Who the fight that is on is with, if they aren't the Dominion's: the name. True if they are. */
export function foeName(c: Campaign): string | true {
  const { fight } = c.state,
    at = fight && foughtAt(c, fight),
    quest = fight && questOf(c, fight);
  if (quest) return stepOf(c, quest).fight!.foe || true;
  if (!at) return true;
  if (at.place.after || captainFought(c, at) || c.isTrial(at.place, at.option)) return at.place.name;
  return c.kindOf(at.place).insteadOf === undefined ? true : SCAVENGERS;
}
