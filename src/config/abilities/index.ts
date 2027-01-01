// Every ability type, by name. Each lives in its own file here (see kind.ts for
// what one provides). To add an ability type: write src/config/abilities/<type>.ts, add
// its interface to the Ability union in src/config/types.ts and its kind to ABILITIES
// below, then make the simulation carry it out (useAbility in src/sim/abilities/use.ts) and
// the computer pilot use it (a file in src/ai/, listed in src/ai/rules.ts). Both fail to type-check until they do.

import { projectile } from './projectile.ts';
import { beam } from './beam.ts';
import { channel } from './channel.ts';
import { shield } from './shield.ts';
import { blink } from './blink.ts';
import { teleport } from './teleport.ts';
import { rewind } from './rewind.ts';
import { summon } from './summon.ts';
import { buff } from './buff.ts';
import { area } from './area.ts';
import { cloak } from './cloak.ts';
import { maneuver } from './maneuver.ts';
import { transform } from './transform.ts';
import { improbability } from './improbability.ts';
import { short } from '../../maths/util.ts';
import type { AbilityKind, CardRow, FieldInfo } from './kind.ts';
import type { Ability, AbilityType, ShipConfig, Slot } from '../types.ts';

export type { AbilityKind, CardRow, FieldInfo } from './kind.ts';

export const ABILITIES: { [T in AbilityType]: AbilityKind<Extract<Ability, { type: T }>> } = {
  projectile,
  beam,
  channel,
  shield,
  blink,
  teleport,
  rewind,
  summon,
  buff,
  area,
  cloak,
  maneuver,
  transform,
  improbability,
};

export const ABILITY_TYPES = Object.keys(ABILITIES) as AbilityType[];

export const SLOTS: readonly Slot[] = ['primary', 'secondary'];

/** The ship's first ability of `type` (primary before secondary), typed as that ability. */
export function abilityOfType<T extends AbilityType>(
  cfg: Pick<ShipConfig, Slot>,
  type: T,
): Extract<Ability, { type: T }> | undefined {
  for (const slot of SLOTS) {
    const ab = cfg[slot];
    if (ab?.type === type) return ab as Extract<Ability, { type: T }>;
  }
  return undefined;
}

/** All of the ship's abilities of `type`. */
export const abilitiesOfType = <T extends AbilityType>(
  cfg: Pick<ShipConfig, Slot>,
  type: T,
): Extract<Ability, { type: T }>[] =>
  SLOTS.flatMap((slot) => (cfg[slot]?.type === type ? [cfg[slot] as Extract<Ability, { type: T }>] : []));

/** What a field of an ability of this type is for, or undefined if it has no such field. */
export function abilityField(type: string, field: string): FieldInfo<unknown, unknown> | undefined {
  const kind = Object.hasOwn(ABILITIES, type) ? ABILITIES[type as AbilityType] : undefined;
  const fields = kind?.fields as Record<string, FieldInfo<unknown, unknown>> | undefined;
  return fields && Object.hasOwn(fields, field) ? fields[field] : undefined;
}

/** What using an ability takes from the battery, in a few characters: "9", "8/s" while its key is held, "2+" if it can take more. Empty if it is free. */
export function energyPrice(ab: Ability): string {
  if (ab.type === 'channel') return ab.drainPerSecond ? `${short(ab.drainPerSecond)}/s` : '';
  const more =
    (ab.type === 'projectile' && !!ab.holdCharge?.drainPerSecond && ab.holdCharge.maxTime > 0) ||
    (ab.type === 'beam' && ab.scalesWithEnergy);
  return ab.energyCost || more ? `${short(ab.energyCost)}${more ? '+' : ''}` : '';
}

/** The ability's lines on a ship's stat card (after its energy cost), in the order its file lists the fields. */
export function cardRows(ab: Ability): CardRow[] {
  const rows: CardRow[] = [];
  const values = ab as unknown as Record<string, unknown>;
  for (const [field, info] of Object.entries(ABILITIES[ab.type].fields) as [string, FieldInfo<Ability, unknown>][]) {
    const v = values[field];
    if (v === undefined || v === null) continue;
    if (info.card) rows.push(...info.card(v, ab));
    else if (info.label && typeof v !== 'object' && !isOff(field, v)) rows.push([info.label, v, info.unit]);
  }
  return rows;
}

/** A setting that is switched off, so the stat card leaves it out. */
const isOff = (field: string, v: unknown) =>
  v === undefined || v === false || v === 0 || (field.endsWith('Multiplier') && v === 1);
