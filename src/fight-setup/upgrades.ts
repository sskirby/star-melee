// What an upgrade makes of a ship: its stats multiplied, or something new built in. The gauntlet's upgrades (config/gauntlet.json),
// the campaign's improvements (src/fight-setup/improvements.ts) and its harder enemies (src/campaign/factions.ts, src/campaign/rival.ts) all go through here.

import { times } from '../maths/angles.ts';
import { canBank, canSwing } from '../sim/gear.ts';
import type { Ability, FittedShip, GauntletUpgrade, ShipConfig, UpgradeStats } from '../config/types.ts';

/** What these upgrades come to together: the product of their multipliers, for each stat they touch. */
export function combined(upgrades: readonly GauntletUpgrade[]): UpgradeStats {
  const all: UpgradeStats = {};
  for (const { multiply = {} } of upgrades) {
    for (const stat of Object.keys(multiply) as (keyof UpgradeStats)[])
      all[stat] = (all[stat] ?? 1) * (multiply[stat] ?? 1);
  }
  return all;
}

/** Whether an upgrade does what it says for this ship: a main gun to change, a shot to bounce, a special to leave mines with. */
export function suits({ primary, secondary }: ShipConfig, { multiply, fit = {} }: GauntletUpgrade): boolean {
  if (fit.swing && !(primary && canSwing(primary))) return false; // or the cheaper gun would come without its price
  return (
    Object.keys(multiply ?? {}).some((stat) => stat !== 'primaryCost' || !!primary) ||
    !!fit.hotExhaust ||
    !!fit.ram ||
    !!fit.swing ||
    (!!fit.bankShot && [primary, secondary].some((ab) => !!ab && canBank(ab))) ||
    (!!fit.mineLayer && !!secondary)
  );
}

/** A copy of the ship with an upgrade built in. */
export function withUpgrade(
  ship: FittedShip,
  { multiply, fit }: Pick<GauntletUpgrade, 'multiply' | 'fit'>,
): FittedShip {
  const better = multiply ? upgraded(ship, multiply) : ship;
  return fit ? { ...better, gear: { ...better.gear, ...fit } } : better;
}

/** A copy of the ship with its stats multiplied. */
export function upgraded(ship: FittedShip, m: UpgradeStats): FittedShip {
  const crewed = (crew: number) => Math.max(1, Math.round(crew * (m.crew ?? 1)));
  const copy: FittedShip = {
    ...ship,
    crew: crewed(ship.crew),
    ...(ship.crewMax !== undefined ? { crewMax: crewed(ship.crewMax) } : {}),
    energy: {
      max: Math.round(ship.energy.max * (m.energy ?? 1)),
      regenPerSecond: ship.energy.regenPerSecond * (m.regen ?? 1),
    },
    thrust: ship.thrust * (m.thrust ?? 1),
    maxSpeed: ship.maxSpeed * (m.maxSpeed ?? 1),
    turnRate: times(ship.turnRate, m.turnRate ?? 1),
  };
  for (const slot of ['primary', 'secondary'] as const) {
    const ab = ship[slot],
      cost = (m.abilityCost ?? 1) * (slot === 'primary' ? (m.primaryCost ?? 1) : 1);
    if (ab && cost !== 1) copy[slot] = cheaper(ab, cost);
  }
  if (ship.flagship && m.abilityCost !== undefined) {
    const { nose, battery } = ship.flagship;
    copy.flagship = {
      ...ship.flagship,
      nose: { ...nose, energyCost: nose.energyCost * m.abilityCost },
      battery: { ...battery, energyCost: battery.energyCost * m.abilityCost },
    };
  }
  return copy;
}

/** The ability with everything it takes from the ship's energy multiplied, and what it gives back. */
function cheaper(ab: Ability, by: number): Ability {
  const energyCost = ab.energyCost * by;
  if (ab.type === 'channel') return { ...ab, energyCost, drainPerSecond: ab.drainPerSecond * by };
  if (ab.type === 'beam') return { ...ab, energyCost, glowCost: ab.glowCost * by };
  if (ab.type !== 'projectile') return { ...ab, energyCost };
  const { holdCharge, returns } = ab;
  return {
    ...ab,
    energyCost,
    ...(holdCharge?.drainPerSecond
      ? { holdCharge: { ...holdCharge, drainPerSecond: holdCharge.drainPerSecond * by } }
      : {}),
    ...(returns?.refund ? { returns: { ...returns, refund: returns.refund * by } } : {}),
  };
}
