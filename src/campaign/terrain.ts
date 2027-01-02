// What lies between the places of the campaign's map: stars, black holes, nebulas and the like (config/campaign.json,
// `terrain`). Here is where it lies and how it drifts. The arena of a fight in it: src/fight-setup/fight-setting.ts. What it does to the ark is
// in the rules of a turn (src/campaign/campaign.ts), and what to the Dominion's ships where they go (src/campaign/dominion.ts), by the fields
// of `CampaignTerrain` (src/config/campaign-types.ts): to add a kind that does what others do already, the config is enough.

import { hexDistance, hexesOf, hexToward, sameHex, WAY_COUNT, type Hex } from '../maths/hex.ts';
import { makeRng, shuffled, type Rng } from '../maths/util.ts';
import type { CampaignConfig, CampaignTerrain } from '../config/campaign-types.ts';
import { isSolid } from '../config/campaign-rules.ts';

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

/** Lay the config's terrain around what is on the map already. */
export function rollTerrain(
  { terrain, map }: CampaignConfig,
  taken: readonly Hex[],
  ark: Hex,
  flagship: Hex,
  seed: number,
): Terrain[] {
  const rng = makeRng((seed ^ TERRAIN_SEED) >>> 0),
    all: Terrain[] = [],
    solid: Hex[] = [];
  const along = (h: Hex) => hexDistance(h, ark) / (hexDistance(h, ark) + hexDistance(h, flagship)),
    isIn = (h: Hex, [from, to]: readonly [number, number]) => along(h) >= from && along(h) <= to;
  const isFree = (h: Hex) =>
      hexDistance(h, ark) > CLEAR && !sameHex(h, flagship) && !all.some((t) => t.hexes.some((o) => sameHex(o, h))),
    standsAlone = (h: Hex) => !taken.some((o) => sameHex(o, h)) && !solid.some((o) => hexDistance(o, h) < 2);
  // (Solid ones first, while there is room, and never two side by side: that could shut the ark in.)
  for (const kind of [...terrain].sort((a, b) => Number(isSolid(b)) - Number(isSolid(a)))) {
    for (let i = 0; i < kind.count; i++) {
      const open = shuffled(hexesOf(map), rng).filter(
          (h) => isFree(h) && isIn(h, kind.where) && (!isSolid(kind) || standsAlone(h)),
        ),
        hexes = spread(kind, open, rng);
      if (!hexes.length) continue;
      if (isSolid(kind)) solid.push(...hexes);
      all.push({ kind: kind.id, hexes, ...(kind.drifts && !isSolid(kind) ? { heading: rng() < 0.5 ? 1 : -1 } : {}) });
    }
  }
  return all;
}

/** The hexes that terrain of this kind lies on, of those that are open. */
function spread(kind: CampaignTerrain, open: readonly Hex[], rng: Rng): Hex[] {
  if (kind.leads) return pairOf(open);
  return isSolid(kind) ? open.slice(0, 1) : grow(open, kind.hexes, kind.look === 'belt', rng);
}

/** Two hexes far from each other. None if there is no such pair. */
function pairOf([first, ...others]: readonly Hex[]): Hex[] {
  const far = others.sort((a, b) => hexDistance(b, first) - hexDistance(a, first))[0];
  return far && hexDistance(far, first) > CLEAR ? [first, far] : [];
}

/** So many hexes side by side: in a band that winds a little if `long`, or else in a heap. */
function grow(free: readonly Hex[], count: number, long: boolean, rng: Rng): Hex[] {
  const hexes = free.slice(0, 1),
    way = Math.floor(rng() * WAY_COUNT);
  while (hexes.length && hexes.length < count) {
    const next = (h: Hex) => free.find((f) => sameHex(f, h)),
      end = hexes.at(-1)!;
    const beside = long
      ? [0, 1, WAY_COUNT - 1].map((turn) => hexToward(end, (way + turn) % WAY_COUNT))
      : hexes.flatMap((h) => Array.from({ length: WAY_COUNT }, (_, w) => hexToward(h, w)));
    const open = shuffled(beside, rng)
      .flatMap((h) => next(h) ?? [])
      .filter((h) => !hexes.includes(h));
    if (!open.length) break;
    // (A heap grows where it touches itself most.)
    const touches = (h: Hex) => hexes.filter((o) => hexDistance(o, h) === 1).length;
    hexes.push(long ? open[0] : open.sort((a, b) => touches(b) - touches(a))[0]);
  }
  return hexes;
}

/** Where this is after a turn. Once it has left the map it comes in again on the other side, in other rows. */
export function drifted(
  t: Terrain,
  kind: CampaignTerrain,
  { width, height }: { width: number; height: number },
  rng: Rng,
): Terrain {
  const { heading } = t,
    { drifts } = kind;
  if (!heading || !drifts || isSolid(kind)) return t;
  const moved = t.hexes.map(({ row, col }) => ({ row, col: col + heading * drifts })),
    isOnMap = moved.some((h) => h.col >= 0) && moved.some((h) => h.col < width);
  return { ...t, hexes: isOnMap ? moved : comeInAgain(moved, heading, width, height, rng) };
}

/** What has left the map on one side, on its first hexes of the other. */
function comeInAgain(hexes: readonly Hex[], heading: 1 | -1, width: number, height: number, rng: Rng): Hex[] {
  const cols = hexes.map((h) => h.col),
    rows = hexes.map((h) => h.row);
  const over = heading > 0 ? -Math.max(...cols) : width - 1 - Math.min(...cols),
    top = Math.min(...rows),
    high = Math.max(...rows) - top;
  // (By an even number of rows, or every second one would be half a hex off.)
  const choices = Math.floor((height - 1 - high - (top & 1)) / 2) + 1,
    down = choices > 0 ? 2 * Math.floor(rng() * choices) + (top & 1) - top : 0;
  return hexes.map(({ row, col }) => ({ row: row + down, col: col + over }));
}

/** Is this terrain that these rules could have laid? May throw if it is nothing like it. */
export const terrainFits = (terrain: readonly Terrain[], kinds: readonly CampaignTerrain[]): boolean =>
  terrain.every(
    (t) =>
      kinds.some((k) => k.id === t.kind) &&
      t.hexes.length > 0 &&
      t.hexes.every((h) => Number.isSafeInteger(h.row) && Number.isSafeInteger(h.col)) &&
      [undefined, 1, -1].includes(t.heading),
  );
