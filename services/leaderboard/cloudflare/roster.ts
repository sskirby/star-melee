// The ships and fights that the daily run is drawn from. (Cloudflare gets one file with all of this in it, so each ship is
// named here; a test tells if one is missing.)

import gauntlet from '../../../config/gauntlet.json' with { type: 'json' };
import ironSwarm from '../../../config/ships/iron_swarm.json' with { type: 'json' };
import chromeRaider from '../../../config/ships/chrome_raider.json' with { type: 'json' };
import gridLightjet from '../../../config/ships/grid_lightjet.json' with { type: 'json' };
import mireLeech from '../../../config/ships/mire_leech.json' with { type: 'json' };
import veiledCrescent from '../../../config/ships/veiled_crescent.json' with { type: 'json' };
import kharrRaptor from '../../../config/ships/kharr_raptor.json' with { type: 'json' };
import variableKestrel from '../../../config/ships/variable_kestrel.json' with { type: 'json' };
import concordExplorer from '../../../config/ships/concord_explorer.json' with { type: 'json' };
import starwingBrawler from '../../../config/ships/starwing_brawler.json' with { type: 'json' };
import psionArbiter from '../../../config/ships/psion_arbiter.json' with { type: 'json' };
import formicBreaker from '../../../config/ships/formic_breaker.json' with { type: 'json' };
import talonInterceptor from '../../../config/ships/talon_interceptor.json' with { type: 'json' };
import teardropProbe from '../../../config/ships/teardrop_probe.json' with { type: 'json' };
import shardLattice from '../../../config/ships/shard_lattice.json' with { type: 'json' };
import paradoxBox from '../../../config/ships/paradox_box.json' with { type: 'json' };
import goldenImprobability from '../../../config/ships/golden_improbability.json' with { type: 'json' };
import redMarlin from '../../../config/ships/red_marlin.json' with { type: 'json' };
import torchCorvette from '../../../config/ships/torch_corvette.json' with { type: 'json' };
import foldNavigator from '../../../config/ships/fold_navigator.json' with { type: 'json' };
import singularityFrigate from '../../../config/ships/singularity_frigate.json' with { type: 'json' };
import ravagerHulk from '../../../config/ships/ravager_hulk.json' with { type: 'json' };
import scrapKrusha from '../../../config/ships/scrap_krusha.json' with { type: 'json' };
import dawnstarBattleship from '../../../config/ships/dawnstar_battleship.json' with { type: 'json' };
import dominionWedge from '../../../config/ships/dominion_wedge.json' with { type: 'json' };
import umbralWeaver from '../../../config/ships/umbral_weaver.json' with { type: 'json' };
import wraithsongCorsair from '../../../config/ships/wraithsong_corsair.json' with { type: 'json' };
import bastionCarrier from '../../../config/ships/bastion_carrier.json' with { type: 'json' };
import tombScythe from '../../../config/ships/tomb_scythe.json' with { type: 'json' };
import hexBloom from '../../../config/ships/hex_bloom.json' with { type: 'json' };
import politeDisagreement from '../../../config/ships/polite_disagreement.json' with { type: 'json' };
import stasisWarden from '../../../config/ships/stasis_warden.json' with { type: 'json' };
import ragnarokArk from '../../../config/ships/ragnarok_ark.json' with { type: 'json' };
import novaAscendant from '../../../config/ships/nova_ascendant.json' with { type: 'json' };
import basilicaDreadnought from '../../../config/ships/basilica_dreadnought.json' with { type: 'json' };
import hiveKraken from '../../../config/ships/hive_kraken.json' with { type: 'json' };
import zealotLantern from '../../../config/ships/zealot_lantern.json' with { type: 'json' };
import type { GauntletFight, ShipConfig } from '../../../src/config/types.ts';

export const FIGHTS = gauntlet.fights as unknown as readonly Pick<GauntletFight, 'score'>[];
export const SHIPS: readonly Pick<ShipConfig, 'id' | 'score'>[] = [
  ironSwarm,
  chromeRaider,
  gridLightjet,
  mireLeech,
  veiledCrescent,
  kharrRaptor,
  variableKestrel,
  concordExplorer,
  starwingBrawler,
  psionArbiter,
  formicBreaker,
  talonInterceptor,
  teardropProbe,
  shardLattice,
  paradoxBox,
  goldenImprobability,
  redMarlin,
  torchCorvette,
  foldNavigator,
  singularityFrigate,
  ravagerHulk,
  scrapKrusha,
  dawnstarBattleship,
  dominionWedge,
  umbralWeaver,
  wraithsongCorsair,
  bastionCarrier,
  tombScythe,
  hexBloom,
  politeDisagreement,
  stasisWarden,
  ragnarokArk,
  novaAscendant,
  basilicaDreadnought,
  hiveKraken,
  zealotLantern,
];
