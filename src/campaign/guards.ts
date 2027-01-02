// The ships that guard the places of a campaign's map: rolling them, which option of a place they stand in the way of, and picking ships by their balance score.

import type { Rng } from '../maths/util.ts';
import type { CampaignConfig, CampaignGuards, CampaignOption, CampaignPlace } from '../config/campaign-types.ts';
import type { ShipConfig } from '../config/types.ts';
import type { Place } from './campaign.ts';

/** Which option of a place its ships guard, or -1 if there are none left. */
export const fightOf = (place: Place): number => place.guards.findIndex((g) => g.length > 0);

export const cheapest = (ships: readonly ShipConfig[]): ShipConfig =>
  ships.reduce((a, b) => (b.score < a.score ? b : a));

/** How far a ship's balance score is from the ones it may have. */
export const offScore = ({ score }: ShipConfig, [min, max]: readonly [number, number]): number =>
  Math.max(0, min - score, score - max);

/** Roll the ships that guard something this far (0 to 1) along the way to the flagship. */
export function rollGuards(
  { chance = 1, ships: [few, many], score, from }: CampaignGuards,
  near: number,
  { dominion }: CampaignConfig,
  ships: readonly ShipConfig[],
  rng: Rng,
): string[] {
  const come = rng() < chance,
    count = Math.round(few + (many - few) * near);
  const theirs = ships.filter((s) => (from ?? dominion).includes(s.id)),
    pool = theirs.length ? theirs : ships;
  const least = Math.min(...pool.map((s) => offScore(s, score))),
    fit = pool.filter((s) => offScore(s, score) === least);
  // (Rolled even if they don't come, so that a chance that is changed moves nothing else on the map.)
  const drawn = Array.from({ length: count }, () => fit[Math.floor(rng() * fit.length)].id);
  return come ? drawn : [];
}

/** The option whose guards are in the way of this one too: itself, but for one with the `same` as before. */
export const guardsOwner = (options: readonly CampaignOption[], i: number): number =>
  options[i].guards?.same && options[i - 1]?.guards ? guardsOwner(options, i - 1) : i;
/** Is it certain that an option is guarded, or may the player only be told that it could be? */
export const surelyGuarded = (options: readonly CampaignOption[], i: number): boolean => {
  const { guards } = options[guardsOwner(options, i)];
  return !!guards && (guards.chance ?? 1) >= 1;
};

/** Roll the ships that guard each option of a place. `near`: how near to the flagship it is, or how full the alarm is, from 0 to 1. */
export function guardsFor(
  { options }: CampaignPlace,
  near: number,
  rules: CampaignConfig,
  ships: readonly ShipConfig[],
  rng: Rng,
): string[][] {
  const all: string[][] = [];
  for (const [i, { guards }] of options.entries()) {
    const sharesGuards = guardsOwner(options, i) < i;
    if (guards) all.push(sharesGuards ? [...all[i - 1]] : rollGuards(guards, near, rules, ships, rng));
    else all.push([]);
  }
  return all;
}
