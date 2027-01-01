// The name of every hull style, which a ship's `model.type` picks from. Apart from the hulls
// themselves (src/render/models/hulls/index.ts), so that checking a config doesn't load three.js.

export const HULL_TYPES = [
  'cruiser',
  'carrier',
  'crescent',
  'crystal',
  'alien',
  'saucer',
  'organic',
  'raptor',
  'fighter',
  'swarm',
  'dart',
  'raider',
  'cathedral',
  'scrapper',
  'wraith',
  'scythe',
  'kraken',
  'covenant',
  'corvette',
  'heighliner',
  'frigate',
  'warden',
  'paradox',
  'battleship',
  'valkyrie',
  'asgard',
  'improbable',
  'thargoid',
  'culture',
  'protoss',
  'reaver',
  'marlin',
  'droplet',
  'monitor',
  'andromeda',
  'lightjet',
  'flagship',
] as const;
export type HullType = (typeof HULL_TYPES)[number];
export const isHullType = (type: string): type is HullType => (HULL_TYPES as readonly string[]).includes(type);
/** The hull that shows by its shape which of its two modes a ship is in. */
export const TRANSFORMING_HULL: HullType = 'valkyrie';
/** What a ship gets if its `model.type` is none of these. */
export const FALLBACK_HULL: HullType = 'fighter';
