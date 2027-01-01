// Whether a ship can pay for an ability.

import type { Ability, BeamAbility, Slot } from '../../config/types.ts';
import { rampUp } from '../../maths/curves.ts';
import type { Ship } from '../world/entities.ts';
import type { World } from '../world/world.ts';

/**
 * Is this a beam that takes its energy evenly over the charge, so that a short one costs little? One that pours
 * the whole battery in (scalesWithEnergy) does that as its key goes down.
 */
export const paysWhileCharging = (ab: Ability): ab is BeamAbility =>
  ab.type === 'beam' && ab.firesOnRelease && ab.chargeTime > 0 && !ab.scalesWithEnergy;

/** A beam that pays as it charges needs the energy for this many seconds of that to start. */
const SHORT_CHARGE = 0.05;

/** There isn't the energy for this ability: say so if its key has only just gone down, not at every step of a held one. */
export function refuse(world: World, s: Ship, slot: Slot, { pressed }: { pressed: boolean }): void {
  if (pressed) world.emit({ type: 'refused', id: s.id, slot });
}

/** Is there the energy to use this ability now? For a held one, enough to run for a moment (TOO_SHORT, SHORT_CHARGE). */
export function hasEnergyFor(s: Ship, ab: Ability): boolean {
  if (paysWhileCharging(ab)) return s.energy >= ab.energyCost * rampUp(SHORT_CHARGE, ab.chargeTime);
  return s.energy >= (ab.type === 'channel' ? ab.drainPerSecond * TOO_SHORT : ab.energyCost);
}

/**
 * A held ability pressed with less than this many seconds of its drain in the battery tells the
 * player so, as a refused shot does. It still runs on what there is, but that is only a flicker.
 */
const TOO_SHORT = 0.25;
