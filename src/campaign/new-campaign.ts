// What a campaign starts with: the map that is rolled for its seed, with the places, the flagship and the last ark's wreck, and the ark's stores, mods and fleet.
// `Campaign.start` (src/campaign/campaign.ts) puts them together.

import { hexDistance, hexesOf, type Hex } from '../maths/hex.ts';
import { clamp, makeRng, shuffled, type Rng } from '../maths/util.ts';
import { settleFactions } from './factions.ts';
import { type LastArk, putWreck } from './last-ark.ts';
import { ArkPowers } from './ark-powers.ts';
import { aboardOf, type ModAboard } from './ark-mods.ts';
import { rollTerrain } from './terrain.ts';
import type { CampaignConfig, CampaignPlace, CampaignStart } from '../config/campaign-types.ts';
import type { ShipConfig } from '../config/types.ts';
import { type CampaignRules, FIRST_START, weakensFlagship } from '../config/campaign-rules.ts';
import { rollGuards, guardsFor, cheapest } from './guards.ts';
import type { Place } from './campaign.ts';

/** How often a map is rolled again if its places are too close to each other. */
const REROLLS = { most: 80, least: 5 };
/** A map that has more hexes, or places, is rolled again less often than that: each time takes as long as this many of both, multiplied, do. */
const REROLL_WORK = 260_000;
export const rerollsOf = (hexes: number, places: number): number =>
  clamp(Math.floor(REROLL_WORK / (hexes * Math.max(1, places))), REROLLS.least, REROLLS.most);
/** Sets the draw of who has found the wreck of the last ark apart from those of the map. */
const WRECK_SEED = 0x1a5a;

/** What is the same in the state of every campaign that starts. */
export const blankState = () => ({
  version: 1 as const,
  turn: 1,
  moved: 0,
  acted: false,
  grows: true as const,
  sized: true as const,
  seen: [],
  noticed: [],
  fight: null,
  fights: 0,
  over: null,
});

/** The map that this seed gives, with all that is on it: the ark, places, factions, terrain, the flagship with its escorts, and the wreck of the `last` ark if there is one. */
export function rollMap(
  rules: CampaignRules,
  ships: readonly ShipConfig[],
  seed: number,
  patron?: string,
  last?: LastArk,
) {
  const rng = makeRng(seed),
    { ark, flagship } = rollArkAndFlagship(rules, rng);
  const places = rollSpacedPlaces(rules, ships, ark, flagship, rng),
    escorts = rollGuards(rules.flagship.escorts, rng(), rules, ships, rng);
  const factions = settleFactions(rules, places, seed, patron);
  // (The wreck's guards are rolled by themselves, so that it changes no other roll.)
  const hasWreck =
    !!last &&
    putWreck(last, rules, places, ark, flagship, (kind, near) =>
      guardsFor(kind, near, rules, ships, makeRng(seed + WRECK_SEED)),
    );
  return {
    width: rules.map.width,
    ark,
    from: ark,
    flagship,
    escorts,
    places,
    terrain: rollTerrain(rules, places, ark, flagship, seed),
    ...(hasWreck ? { lastArk: structuredClone(last) } : {}),
    ...(factions.length ? { factions } : {}),
  };
}

/** What the ark sets off with at this start: its stores, its mods and its fleet, with the blueprints of those ships, and how alarmed the Dominion is. */
export function outfit(rules: CampaignRules, ships: readonly ShipConfig[], from: CampaignStart) {
  const mods = aboardOf(
      rules,
      [...new Set(from.mods)].map((id) => ({ id, level: 1 })),
    ),
    fleet = startingFleet(rules, ships, from, mods);
  return {
    metal: from.metal,
    crew: from.crew,
    alarm: from.alarm ?? 0,
    fleet: fleet.map(({ id, crew }) => ({ id, crew })),
    blueprints: [...new Set(fleet.map((s) => s.id))],
    mods: mods.map(({ mod: { id }, level }) => ({ id, level })),
    ...(from.id === FIRST_START ? {} : { start: from.id }),
  };
}

/** Where the ark starts, at the left in the middle rows, and where the flagship is, at the right. */
function rollArkAndFlagship({ map: { width, height } }: CampaignConfig, rng: Rng): { ark: Hex; flagship: Hex } {
  const ark = { row: Math.floor(rng.range(height * 0.3, height * 0.7)), col: 1 };
  const flagship = { row: Math.floor(rng.range(1, height - 1)), col: width - 2 };
  return { ark, flagship };
}

/** The ships that a campaign sets off with, as many as its ark has docks for. The cheapest there is, if there are none of those. */
function startingFleet(
  { ark }: CampaignConfig,
  ships: readonly ShipConfig[],
  from: CampaignStart,
  mods: readonly ModAboard[],
): ShipConfig[] {
  const docks = ark.docks + new ArkPowers(mods.map((m) => m.does)).added('docks'),
    mine = from.ships.flatMap((id) => ships.find((s) => s.id === id) ?? []).slice(0, docks);
  return mine.length ? mine : [cheapest(ships)];
}

/** Roll the places of a map, again for as long as some are too close to each other, and after a few times packed. */
function rollSpacedPlaces(
  rules: CampaignConfig,
  ships: readonly ShipConfig[],
  ark: Hex,
  flagship: Hex,
  rng: Rng,
): Place[] {
  const { width, height, spacing } = rules.map,
    isCrowded = (all: Place[]) =>
      all.some((p, i) => [ark, flagship, ...all.slice(0, i)].some((o) => hexDistance(p, o) < spacing));
  let places = rollPlaces(rules, ships, ark, flagship, rng);
  const rerolls = rerollsOf(width * height, places.length);
  for (let again = 0; again < rerolls && isCrowded(places); again++)
    places = rollPlaces(rules, ships, ark, flagship, rng, again >= rerolls / 4);
  return places;
}

/** A hex of a map that is being rolled: how far `along` the way from the ark (0) to the flagship (1) it is, and how much `room` there is around it: how far the nearest thing on the map is. */
type Spot = Hex & { along: number; room: number };

/** Put the config's places on the map. `packed`: each where it leaves the most room for those to come. */
function rollPlaces(
  rules: CampaignConfig,
  ships: readonly ShipConfig[],
  ark: Hex,
  flagship: Hex,
  rng: Rng,
  packed = false,
): Place[] {
  const places: Place[] = [],
    homes: Hex[] = [],
    spots = spotsOf(rules, ark, flagship);
  for (const kind of kindsToPlace(rules, rng)) {
    const names = shuffled(kind.names, rng);
    for (let i = 0; i < kind.count; i++) {
      const open = shuffled(
          spots.filter((h) => h.room > 0),
          rng,
        ),
        at = spotFor(rules, kind, open, homes, packed);
      if (!at) return places; // (the map is full)
      if (isHomeworld(rules, kind)) homes.push(at);
      places.push({
        row: at.row,
        col: at.col,
        kind: kind.id,
        name: names[i % names.length],
        ours: false,
        guards: guardsFor(kind, at.along, rules, ships, rng),
      });
      for (const h of spots) h.room = Math.min(h.room, hexDistance(h, at)); // (kept up to date, as working it out anew for each place is slow)
    }
  }
  return places;
}

function spotsOf({ map }: CampaignConfig, ark: Hex, flagship: Hex): Spot[] {
  return hexesOf(map).map((h) => {
    const start = hexDistance(h, ark),
      end = hexDistance(h, flagship);
    return { ...h, along: start / (start + end), room: Math.min(start, end) };
  });
}

/**
 * The kinds of places that a map has, in the order that they are put on it: homeworlds come first, as they need the most room. The rare ones,
 * of which it has a few, come last: where there is little room left, the others have found theirs. They are only rolled then, so that the draws of the others stay as they are.
 */
function* kindsToPlace(rules: CampaignConfig, rng: Rng): Generator<CampaignPlace> {
  // (Of those that weaken the flagship too, which ones there are differs. The wreck of the last ark comes later: src/campaign/last-ark.ts.)
  const kinds = rules.places.filter((k) => k.insteadOf === undefined),
    worlds = shuffled(
      kinds.filter((k) => weakensFlagship(k) && !k.rare),
      rng,
    ).slice(0, rules.map.worlds);
  const common = kinds.filter((k) => !k.rare && (!weakensFlagship(k) || worlds.includes(k)));
  yield* common.filter((k) => isHomeworld(rules, k));
  yield* common.filter((k) => !isHomeworld(rules, k));
  yield* shuffled(
    kinds.filter((k) => k.rare),
    rng,
  ).slice(0, rules.map.rare);
}
const isHomeworld = ({ factions }: Pick<CampaignConfig, 'factions'>, kind: CampaignPlace): boolean =>
  !!kind.homeworld && factions.list.length > 0;

/** Where a place of this kind goes, of the hexes that are `open`, in the order they were rolled. With no room as far apart as they should be, or at the right distance, anywhere will do. Undefined if there is none. */
function spotFor(
  { map: { spacing }, factions }: CampaignConfig,
  kind: CampaignPlace,
  open: readonly Spot[],
  homes: readonly Hex[],
  packed: boolean,
): Spot | undefined {
  const [from, to] = kind.where,
    hasRoom = (h: Spot) => h.room >= spacing,
    inRange = open.filter((h) => h.along >= from && h.along <= to),
    roomy = inRange.filter(hasRoom);
  // (Each homeworld has space of its own around it.)
  const away = isHomeworld({ factions }, kind)
    ? roomy.find((h) => homes.every((o) => hexDistance(h, o) >= factions.apart))
    : undefined;
  return away ?? (packed ? leastTaken(roomy, open.filter(hasRoom), spacing) : roomy[0]) ?? inRange[0] ?? open[0];
}

/** The hex that leaves the most of those with room free for others. */
function leastTaken<T extends Hex>(from: readonly T[], roomy: readonly Hex[], spacing: number): T | undefined {
  const taken = new Map(from.map((h) => [h, roomy.filter((o) => hexDistance(h, o) < spacing).length]));
  return from.reduce<T | undefined>((best, h) => (best && taken.get(best)! <= taken.get(h)! ? best : h), undefined);
}
