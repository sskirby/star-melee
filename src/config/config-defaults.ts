// What the game fills in for settings a ship's file leaves out (normalizeShip in src/config/config.ts).
// A setting with a default here is one the file may leave out: the JSON schemas are made from
// this too (`mise run docs`). The other config files have no defaults in the code: what a tweak
// removes from one comes back from the file the game ships with (fillIn in src/config/schema.ts).

import { ABILITIES, ABILITY_TYPES } from './abilities/index.ts';
import type { Ability, AbilityType } from './types.ts';

export const SHIP_DEFAULTS = {
  score: 10,
  crew: 12,
  energy: { max: 16, regenPerSecond: 2 },
  mass: 6,
  radius: 15,
  thrust: 250,
  maxSpeed: 300,
  turnRate: 200,
  model: { type: 'fighter', color: '#cccccc', accent: '#ff5533', engine: '#ff9944', scale: 1 },
  ai: { preferredRange: 250 },
};

/** Each ability type's defaults (from its file in src/config/abilities/). */
export const ABILITY_DEFAULTS = Object.fromEntries(ABILITY_TYPES.map((t) => [t, ABILITIES[t].defaults])) as {
  [T in AbilityType]: Omit<Extract<Ability, { type: T }>, 'type'>;
};

/** A bursting shot's shards. */
export const BURST_DEFAULTS = { count: 8, damage: 1, speed: 300, lifetime: 0.5 };
