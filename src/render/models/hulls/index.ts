// Every hull style, by the name a ship's `model.type` uses. Each is built in its own
// file here (see kit.ts for the contract and shared helpers). To add one: write
// src/render/models/hulls/<type>.ts, add it below and in src/config/hull-names.ts, and use <type> in a ship file. Preview it at
// /tools/model-gallery.html?only=<ship id>.

import { cruiser } from './cruiser.ts';
import { carrier } from './carrier.ts';
import { crescent } from './crescent.ts';
import { crystal } from './crystal.ts';
import { alien } from './alien.ts';
import { saucer } from './saucer.ts';
import { organic } from './organic.ts';
import { raptor } from './raptor.ts';
import { fighter } from './fighter.ts';
import { swarm } from './swarm.ts';
import { dart } from './dart.ts';
import { raider } from './raider.ts';
import { cathedral } from './cathedral.ts';
import { scrapper } from './scrapper.ts';
import { wraith } from './wraith.ts';
import { scythe } from './scythe.ts';
import { kraken } from './kraken.ts';
import { lantern } from './lantern.ts';
import { corvette } from './corvette.ts';
import { cylinder } from './cylinder.ts';
import { frigate } from './frigate.ts';
import { warden } from './warden.ts';
import { paradox } from './paradox.ts';
import { battleship } from './battleship.ts';
import { swingwing } from './swingwing.ts';
import { hammerhead } from './hammerhead.ts';
import { egg } from './egg.ts';
import { petals } from './petals.ts';
import { pebble } from './pebble.ts';
import { crest } from './crest.ts';
import { hulk } from './hulk.ts';
import { marlin } from './marlin.ts';
import { droplet } from './droplet.ts';
import { monitor } from './monitor.ts';
import { rings } from './rings.ts';
import { neon } from './neon.ts';
import { flagship } from './flagship.ts';
import type { HullBuilder } from './kit.ts';
import type { HullType } from '../../../config/hull-names.ts';

export const HULLS: Record<HullType, HullBuilder> = {
  cruiser,
  carrier,
  crescent,
  crystal,
  alien,
  saucer,
  organic,
  raptor,
  fighter,
  swarm,
  dart,
  raider,
  cathedral,
  scrapper,
  wraith,
  scythe,
  kraken,
  lantern,
  corvette,
  cylinder,
  frigate,
  warden,
  paradox,
  battleship,
  swingwing,
  hammerhead,
  egg,
  petals,
  pebble,
  crest,
  hulk,
  marlin,
  droplet,
  monitor,
  rings,
  neon,
  flagship,
};
