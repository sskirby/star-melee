// Abilities that make the ship better for a while.

import type { Ability, AbilityType, BuffAbility } from '../../config/types.ts';
import type { Ship } from '../world/entities.ts';
import type { World } from '../world/world.ts';
import { statMultiplier } from '../ship/engine.ts';
import { endCloak } from '../ship/status.ts';

/** Does using this type of ability take the cloak off? (A held beam does too, but by itself, as it burns: channel.ts.) */
const REVEALS: Readonly<Record<AbilityType, boolean>> = {
  projectile: true,
  beam: true,
  channel: false,
  shield: false,
  blink: false,
  teleport: false,
  rewind: false,
  summon: true,
  buff: false,
  area: false,
  cloak: false,
  maneuver: false,
  transform: false,
  gamble: false,
};

/** Spend what makes the ability just paid for hit harder, and return how many times as hard it hits. An attack takes the cloak off, and a beam that scales with energy takes the rest of the battery. */
export function spendForStrength(world: World, s: Ship, ab: Ability): number {
  // Attacking reveals a cloaked ship; the first shot hits harder.
  let mult = 1;
  const fires = !(ab.type === 'beam' && ab.firesOnRelease); // (or only starts to charge: see chargeBeam)
  if (fires && REVEALS[ab.type]) mult = endCloak(world, s);

  if (fires && ab.type !== 'transform') mult *= statMultiplier(s, 'damageMultiplier');
  if (ab.type === 'beam' && ab.scalesWithEnergy) {
    // Pours the whole battery in: damage grows with the energy spent.
    mult *= (ab.energyCost + s.energy) / Math.max(1e-6, ab.energyCost);
    world.useEnergy(s, s.energy);
  }
  return mult;
}

export function startBuff(world: World, s: Ship, ab: BuffAbility): void {
  s.buff = { ab, t: ab.duration };
  if (ab.zeroVelocity) {
    s.vx = 0;
    s.vy = 0;
  }
  world.emit({ type: 'buff', id: s.id, color: ab.color });
}
