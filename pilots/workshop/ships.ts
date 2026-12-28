// The ships of the workshop: those its authors may fly as often as they like, and those they are graded in and never hear of.
//
// Every kind of ability of the second list is in the first, but no ship is in both. Twelve are held back because the ship decides
// so much of a fight: with six, two pilots have to be about 17 points in a hundred apart before we can tell which is better, with twelve 12.

import { pairsOf } from '../bouts.ts';

export const PRACTICE_SHIPS = [
  'talon_interceptor', 'basilica_dreadnought', 'bastion_carrier', 'chrome_raider', 'concord_explorer', 'dawnstar_battleship', 'dominion_wedge', 'formic_breaker',
  'golden_improbability', 'grid_lightjet', 'iron_swarm', 'kharr_raptor', 'mire_leech', 'paradox_box', 'ragnarok_ark', 'red_marlin',
  'scrap_krusha', 'shard_lattice', 'singularity_frigate', 'starwing_brawler', 'stasis_warden', 'tomb_scythe', 'umbral_weaver', 'variable_kestrel',
] as const;

export const HELD_BACK_SHIPS = [
  'torch_corvette', 'wraithsong_corsair', 'hive_kraken', 'teardrop_probe', 'polite_disagreement', 'psion_arbiter',
  'fold_navigator', 'hex_bloom', 'nova_ascendant', 'ravager_hulk', 'veiled_crescent', 'zealot_lantern',
] as const;

/** Every two of the practice ships, in the order in which fights go through them. */
export const PRACTICE_PAIRS = pairsOf(PRACTICE_SHIPS);
/** Every two of those held back. */
export const HELD_BACK_PAIRS = pairsOf(HELD_BACK_SHIPS);
