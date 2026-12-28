// What lies between the places of the campaign's map: stars, black holes, nebulas and the like (config/campaign.json,
// `terrain`). Here is where it lies, how it drifts, and the arena of a battle in it. What it does to the ark is
// in the rules of a turn (src/campaign.ts), and what to the Dominion's ships where they go (src/dominion.ts), by the fields
// of `CampaignTerrain` (src/types.ts): to add a kind that does what others do already, the config is enough.

import { hazardMultiplier, MOST_ASTEROIDS, withHazardLevel, type Hazards } from './hazard-level.ts';
import { hexDistance, hexesOf, hexToward, sameHex, WAY_COUNT, type Hex } from './hex.ts';
import { rollTheme, type Theme } from './theme.ts';
import { makeRng, shuffled, type Rng } from './util.ts';
import type { CampaignConfig, CampaignTerrain, GameConfig, StormConfig } from './types.ts';

/** One star, one pair of black holes, one nebula... on the map. */
export interface Terrain {
  /** Which of the config's kinds it is. */
  kind: string;
  /** Where it lies. What drifts may be off the map in part. */
  hexes: Hex[];
  /** Which way it drifts: 1 to the right, -1 to the left. */
  heading?: 1 | -1;
}

/** Sets where terrain lies apart from the other draws of a campaign. */
const TERRAIN_SEED = 0x7e2a;
/** How many hexes the ark's start is kept clear of it. */
const CLEAR = 2;

/** Nobody can stay in such a hex: it is a body, or leads away. */
export const isSolid = (kind: CampaignTerrain): boolean => !!kind.blocks || !!kind.leads;

/** Lay the config's terrain around what is on the map already. */
export function drawTerrain({ terrain, map }: CampaignConfig, taken: readonly Hex[], ark: Hex, flagship: Hex, seed: number): Terrain[] {
  const rng = makeRng((seed ^ TERRAIN_SEED) >>> 0), all: Terrain[] = [], solid: Hex[] = [];
  const along = (h: Hex) => hexDistance(h, ark) / (hexDistance(h, ark) + hexDistance(h, flagship));
  // (Solid ones first, while there is room, and never two side by side: that could shut the ark in.)
  for (const kind of [...terrain].sort((a, b) => Number(isSolid(b)) - Number(isSolid(a)))) {
    for (let i = 0; i < kind.count; i++) {
      const free = shuffled(hexesOf(map), rng).filter((h) => hexDistance(h, ark) > CLEAR && !sameHex(h, flagship) && !all.some((t) => t.hexes.some((o) => sameHex(o, h)))
        && along(h) >= kind.where[0] && along(h) <= kind.where[1] && (!isSolid(kind) || (![...taken].some((o) => sameHex(o, h)) && !solid.some((o) => hexDistance(o, h) < 2))));
      const hexes = kind.leads ? pairOf(free) : isSolid(kind) ? free.slice(0, 1) : grow(free, kind.hexes, kind.look === 'belt', rng);
      if (!hexes.length) continue;
      if (isSolid(kind)) solid.push(...hexes);
      all.push({ kind: kind.id, hexes, ...(kind.drifts && !isSolid(kind) ? { heading: rng() < 0.5 ? 1 : -1 } : {}) });
    }
  }
  return all;
}

/** Two hexes far from each other. None if there is no such pair. */
function pairOf([first, ...others]: Hex[]): Hex[] {
  const far = others.sort((a, b) => hexDistance(b, first) - hexDistance(a, first))[0];
  return far && hexDistance(far, first) > CLEAR ? [first, far] : [];
}

/** So many hexes side by side: in a band that winds a little if `long`, or else in a heap. */
function grow(free: readonly Hex[], count: number, long: boolean, rng: Rng): Hex[] {
  const hexes = free.slice(0, 1), way = Math.floor(rng() * WAY_COUNT);
  while (hexes.length && hexes.length < count) {
    const next = (h: Hex) => free.find((f) => sameHex(f, h)), end = hexes.at(-1)!;
    const beside = long ? [0, 1, WAY_COUNT - 1].map((turn) => hexToward(end, (way + turn) % WAY_COUNT)) : hexes.flatMap((h) => Array.from({ length: WAY_COUNT }, (_, w) => hexToward(h, w)));
    const open = shuffled(beside, rng).flatMap((h) => next(h) ?? []).filter((h) => !hexes.includes(h));
    if (!open.length) break;
    // (A heap grows where it touches itself most.)
    const touches = (h: Hex) => hexes.filter((o) => hexDistance(o, h) === 1).length;
    hexes.push(long ? open[0] : open.sort((a, b) => touches(b) - touches(a))[0]);
  }
  return hexes;
}

/** Where this is after a turn. Once it has left the map it comes in again on the other side, in other rows. */
export function drifted(t: Terrain, kind: CampaignTerrain, { width, height }: { width: number; height: number }, rng: Rng): Terrain {
  const { heading } = t, { drifts } = kind;
  if (!heading || !drifts || isSolid(kind)) return t;
  const moved = t.hexes.map(({ row, col }) => ({ row, col: col + heading * drifts })), cols = moved.map((h) => h.col), rows = moved.map((h) => h.row);
  if (Math.max(...cols) >= 0 && Math.min(...cols) < width) return { ...t, hexes: moved };
  const over = heading > 0 ? -Math.max(...cols) : width - 1 - Math.min(...cols), top = Math.min(...rows), high = Math.max(...rows) - top;
  // (By an even number of rows, or every second one would be half a hex off.)
  const choices = Math.floor((height - 1 - high - (top & 1)) / 2) + 1, down = choices > 0 ? 2 * Math.floor(rng() * choices) + (top & 1) - top : 0;
  return { ...t, hexes: moved.map(({ row, col }) => ({ row: row + down, col: col + over })) };
}

/** What the terrain around a battle makes of its arena. */
export type BattleSetting = Pick<NonNullable<CampaignTerrain['battle']>, 'body' | 'asteroids'> & { /** The rocks fly in from outside, all one way. */ shower?: boolean; /** Power-ups come this many times as often. */ powerUps?: number; /** The rocks come as a shower that gets worse and worse. */ storm?: StormConfig };

/** Hazards picked one by one, without what goes against the battle: a storm has rocks of its own, and it is round the body it needs. */
export const hazardsWith = (hazards: Hazards, { body, storm }: BattleSetting = {}): Hazards =>
  (typeof hazards === 'object' ? { ...hazards, ...(body && { centre: body }), ...(storm && { asteroids: 'normal' }) } : hazards);

/** The arena of a battle in terrain: the same as anywhere (rollTheme), but around a star or a black hole, or with more asteroids or power-ups. Undefined if there is nothing special about it. */
export function battleTheme(game: GameConfig, hazards: Hazards, seed: number, { body, asteroids = 1, shower, powerUps = 1, storm }: BattleSetting = {}): Theme | undefined {
  if (!body && asteroids === 1 && !shower && powerUps === 1 && !storm) return undefined;
  const { variety, asteroids: rocks, ...rest } = withHazardLevel(game, hazards), kinds = variety.centralBodyTypes.filter((t) => !body || (t.kind ?? 'planet') === body);
  const count = rocks.count.map((n) => Math.min(MOST_ASTEROIDS, Math.round(n * asteroids))) as typeof rocks.count;
  const theme = rollTheme({ ...rest, variety: { ...variety, centralBodyTypes: kinds.length ? kinds : variety.centralBodyTypes }, asteroids: { ...rocks, count, ...(shower || storm ? { layout: 'shower' as const } : {}) } }, seed);
  return { ...theme, ...(powerUps === 1 ? {} : { powerUps }), ...(storm ? { storm: { ...storm, asteroids: Math.max(1, storm.asteroids / asteroids / hazardMultiplier(game, hazards)) } } : {}) };
}

/** Is this terrain that these rules could have laid? May throw if it is nothing like it. */
export const terrainFits = (terrain: readonly Terrain[], kinds: readonly CampaignTerrain[]): boolean => terrain.every((t) =>
  kinds.some((k) => k.id === t.kind) && t.hexes.length > 0 && t.hexes.every((h) => Number.isSafeInteger(h.row) && Number.isSafeInteger(h.col)) && [undefined, 1, -1].includes(t.heading));
