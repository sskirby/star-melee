// The computer pilot's rules for every type of ability. A new type of ability needs a file here (see rule.ts for what goes in
// one) and its name below, or this doesn't type-check.

import type { Ability, AbilityType } from '../config/types.ts';
import type { AbilityRules } from './rule.ts';
import { projectile } from './projectile.ts';
import { beam } from './beam.ts';
import { channel } from './channel.ts';
import { summon } from './summon.ts';
import { blink } from './blink.ts';
import { teleport } from './teleport.ts';
import { buff } from './buff.ts';
import { area } from './area.ts';
import { maneuver } from './maneuver.ts';
import { shield } from './shield.ts';
import { transform } from './transform.ts';
import { improbability } from './improbability.ts';
import { rewind } from './rewind.ts';
import { cloak } from './cloak.ts';

export const RULES: { readonly [T in AbilityType]: AbilityRules<Extract<Ability, { type: T }>> } = {
  projectile,
  beam,
  channel,
  summon,
  blink,
  teleport,
  buff,
  area,
  maneuver,
  shield,
  transform,
  improbability,
  rewind,
  cloak,
};
