// Firing beams, and those that are charged first.

import type { BeamAbility, Slot } from '../../config/types.ts';
import { turned } from '../../maths/angles.ts';
import type { Body, Ship } from '../world/entities.ts';
import type { World } from '../world/world.ts';
import { paysWhileCharging, refuse } from '../ship/energy.ts';
import { statMultiplier } from '../ship/engine.ts';
import { swing } from '../ship/gear.ts';
import { endSalvos, endCloak } from '../ship/status.ts';
import { fireBeam } from '../beam/beam.ts';

/**
 * A beam that is charging goes off when its time is up. One that fires on release (firesOnRelease) waits for its key
 * to be let go, and comes to nothing if that is too soon. It takes its energy bit by bit as it charges (paysWhileCharging),
 * and comes to nothing as well once the battery can't pay for the next bit.
 */
export function chargeBeam(world: World, s: Ship, held: boolean): void {
  const { charging } = s;
  if (!charging) return;
  const { ab } = charging,
    waits = ab.firesOnRelease;
  if (!waits || held) {
    if (paysWhileCharging(ab) && charging.t > 0 && !payForCharge(world, s, ab, charging)) return;
    charging.t -= world.dt;
    if (charging.t > CHARGED) return;
    charging.t = 0;
    if (waits) return;
  }
  s.charging = null;
  if (charging.t > 0) return;
  fireChargedBeam(world, s, ab, charging.mult ?? 1);
}
/** Less left to charge than this is only rounding. */
const CHARGED = 1e-9;

/** This step's share of the energy of a beam that pays as it charges. False if the battery can't pay it: the beam comes to nothing. */
function payForCharge(world: World, s: Ship, ab: BeamAbility, charging: NonNullable<Ship['charging']>): boolean {
  const cost = ab.energyCost * Math.min(1, world.dt / ab.chargeTime, charging.t / ab.chargeTime);
  if (s.energy < cost - CHARGED) {
    s.charging = null;
    s.ranDry[charging.slot] = true;
    refuse(world, s, charging.slot, { pressed: true });
    return false;
  }
  world.useEnergy(s, Math.min(cost, s.energy));
  return true;
}

/** A beam that has charged goes off, `chargeMult` times as hard as it says. */
function fireChargedBeam(world: World, s: Ship, ab: BeamAbility, chargeMult: number): void {
  // (Letting go is the attack, as with a charged projectile.)
  const mult = ab.firesOnRelease
    ? chargeMult * (endCloak(world, s) * statMultiplier(s, 'damageMultiplier'))
    : chargeMult;
  // A beam fed by the whole battery is wider as well as harder-hitting.
  fireBeam(world, s, ab, turned(s.angle, swing(s, ab)), { mult, width: (ab.width ?? 3) * Math.sqrt(mult) });
}

/** A beam's key went down: it starts to charge, to sweep, or goes off at once. */
export function startBeam(world: World, s: Ship, aims: Body[], ab: BeamAbility, slot: Slot, mult: number): void {
  if (ab.chargeTime > 0 || ab.firesOnRelease) {
    endSalvos(s);
    s.charging = { ab, slot, t: ab.chargeTime, mult };
    world.emit({ type: 'charge', id: s.id, slot, time: ab.chargeTime, color: ab.color });
  } else if (ab.sweepArc > 0)
    s.sweep = { ab, t: 0, hit: new Set(), mult, ...(s.cfg.gear?.swing ? { off: swing(s, ab) } : {}) };
  else if (ab.autoAim) fireAtEach(world, s, aims, ab, mult);
  else fireBeam(world, s, ab, turned(s.angle, swing(s, ab)), { mult });
}

/** A beam for each of these. They leave alone what one before them has hit: they pass a ship that dodged, and one in the way is hurt only once. */
function fireAtEach(world: World, s: Ship, aims: Body[], ab: BeamAbility, mult: number): void {
  const off = swing(s, ab),
    hitSet = new Set<number>(),
    dodged = new Set<number>();
  for (const aim of aims) fireBeam(world, s, ab, turned(world.arena.bearing(s, aim), off), { hitSet, dodged, mult });
}
