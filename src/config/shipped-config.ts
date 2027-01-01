// The config files the game ships with, bundled with its code. Players' tweaks go on top (src/config/tweaks.ts).
//
// Imports are written out, as Vite and plain Node both have to follow them: a new file in config/ is
// added here, to the imports and to FILES. unit/src/config/shipped-config.test.ts fails for one that is forgotten.

import campaign from '../../config/campaign.json' with { type: 'json' };
import controls from '../../config/controls.json' with { type: 'json' };
import game from '../../config/game.json' with { type: 'json' };
import gauntlet from '../../config/gauntlet.json' with { type: 'json' };
import missions from '../../config/missions.json' with { type: 'json' };
import net from '../../config/net.json' with { type: 'json' };
import sound from '../../config/sound.json' with { type: 'json' };
import teams from '../../config/teams.json' with { type: 'json' };
import shipList from '../../config/ships/index.json' with { type: 'json' };
import basilica_dreadnought from '../../config/ships/basilica_dreadnought.json' with { type: 'json' };
import bastion_carrier from '../../config/ships/bastion_carrier.json' with { type: 'json' };
import chrome_raider from '../../config/ships/chrome_raider.json' with { type: 'json' };
import concord_explorer from '../../config/ships/concord_explorer.json' with { type: 'json' };
import dawnstar_battleship from '../../config/ships/dawnstar_battleship.json' with { type: 'json' };
import dominion_wedge from '../../config/ships/dominion_wedge.json' with { type: 'json' };
import fold_navigator from '../../config/ships/fold_navigator.json' with { type: 'json' };
import formic_breaker from '../../config/ships/formic_breaker.json' with { type: 'json' };
import golden_improbability from '../../config/ships/golden_improbability.json' with { type: 'json' };
import grid_lightjet from '../../config/ships/grid_lightjet.json' with { type: 'json' };
import hex_bloom from '../../config/ships/hex_bloom.json' with { type: 'json' };
import hive_kraken from '../../config/ships/hive_kraken.json' with { type: 'json' };
import iron_swarm from '../../config/ships/iron_swarm.json' with { type: 'json' };
import kharr_raptor from '../../config/ships/kharr_raptor.json' with { type: 'json' };
import mire_leech from '../../config/ships/mire_leech.json' with { type: 'json' };
import nova_ascendant from '../../config/ships/nova_ascendant.json' with { type: 'json' };
import paradox_box from '../../config/ships/paradox_box.json' with { type: 'json' };
import polite_disagreement from '../../config/ships/polite_disagreement.json' with { type: 'json' };
import psion_arbiter from '../../config/ships/psion_arbiter.json' with { type: 'json' };
import ragnarok_ark from '../../config/ships/ragnarok_ark.json' with { type: 'json' };
import ravager_hulk from '../../config/ships/ravager_hulk.json' with { type: 'json' };
import red_marlin from '../../config/ships/red_marlin.json' with { type: 'json' };
import scrap_krusha from '../../config/ships/scrap_krusha.json' with { type: 'json' };
import shard_lattice from '../../config/ships/shard_lattice.json' with { type: 'json' };
import singularity_frigate from '../../config/ships/singularity_frigate.json' with { type: 'json' };
import starwing_brawler from '../../config/ships/starwing_brawler.json' with { type: 'json' };
import stasis_warden from '../../config/ships/stasis_warden.json' with { type: 'json' };
import talon_interceptor from '../../config/ships/talon_interceptor.json' with { type: 'json' };
import teardrop_probe from '../../config/ships/teardrop_probe.json' with { type: 'json' };
import tomb_scythe from '../../config/ships/tomb_scythe.json' with { type: 'json' };
import torch_corvette from '../../config/ships/torch_corvette.json' with { type: 'json' };
import umbral_weaver from '../../config/ships/umbral_weaver.json' with { type: 'json' };
import variable_kestrel from '../../config/ships/variable_kestrel.json' with { type: 'json' };
import veiled_crescent from '../../config/ships/veiled_crescent.json' with { type: 'json' };
import wraithsong_corsair from '../../config/ships/wraithsong_corsair.json' with { type: 'json' };
import zealot_lantern from '../../config/ships/zealot_lantern.json' with { type: 'json' };
import type { Json, ReadJson } from './types.ts';

const SHIPS: Record<string, Json> = {
  basilica_dreadnought,
  bastion_carrier,
  chrome_raider,
  concord_explorer,
  dawnstar_battleship,
  dominion_wedge,
  fold_navigator,
  formic_breaker,
  golden_improbability,
  grid_lightjet,
  hex_bloom,
  hive_kraken,
  iron_swarm,
  kharr_raptor,
  mire_leech,
  nova_ascendant,
  paradox_box,
  polite_disagreement,
  psion_arbiter,
  ragnarok_ark,
  ravager_hulk,
  red_marlin,
  scrap_krusha,
  shard_lattice,
  singularity_frigate,
  starwing_brawler,
  stasis_warden,
  talon_interceptor,
  teardrop_probe,
  tomb_scythe,
  torch_corvette,
  umbral_weaver,
  variable_kestrel,
  veiled_crescent,
  wraithsong_corsair,
  zealot_lantern,
};

const FILES = new Map<string, Json>([
  ...Object.entries({ campaign, controls, game, gauntlet, missions, net, sound, teams }).map(
    ([name, file]) => [`config/${name}.json`, file] as const,
  ),
  ['config/ships/index.json', shipList],
  ...Object.entries(SHIPS).map(([id, ship]) => [`config/ships/${id}.json`, ship] as const),
]);

/** The ids of the game's own ships. */
export const SHIPPED_SHIPS: readonly string[] = shipList.ships;

/** Reads a config file as the game ships with it: a copy, for the reader to change. Throws if the game has no such file. */
export const readShipped: ReadJson = (path) => {
  if (!FILES.has(path)) throw new Error(`The game has no file ${path}`);
  return structuredClone(FILES.get(path));
};
