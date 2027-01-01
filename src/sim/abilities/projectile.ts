// Firing guns: shots, salvos, and shots that are charged first.

import type { ProjectileAbility, Slot } from '../../config/types.ts';
import { isExposed, isLoose } from '../world/bodies.ts';
import type { Ship } from '../world/entities.ts';
import { afterTurns } from '../world/turns.ts';
import type { World } from '../world/world.ts';
import { statMultiplier } from '../ship/engine.ts';
import { endCloak } from '../ship/status.ts';
import { visibleQuarry } from '../ship/targets.ts';
import { strikeAt } from '../projectile/circling.ts';
import { fireProjectiles, shotLifetime } from '../projectile/volley.ts';
import { killDrone } from '../drone/drone.ts';
import { inRange } from '../beam/targets.ts';
import { isWithin } from './area.ts';
import { layMine } from './gear.ts';
import { allOut } from './summon.ts';
import { isBusy, spend } from './use.ts';

type HoldCharge = NonNullable<ProjectileAbility['holdCharge']>;

/**
 * A shot charged while the key is held (holdCharge {maxTime, drainPerSecond, maxMultiplier}):
 * the press pays energyCost, holding feeds it more energy for up to maxTime, and
 * letting go fires it with damage (and size) scaled by how long it charged.
 */
export function chargeShot(world: World, s: Ship, ab: ProjectileAbility, slot: Slot, held: boolean): void {
  const ch = s.holdCharge;
  if (ch && ch.slot === slot) {
    if (held) feedCharge(world, s, ch, ab.holdCharge!);
    else fireCharged(world, s, ab, slot, ch.t);
  } else if (held) startCharge(world, s, ab, slot);
}

/** The key is still down: a step's more energy goes into the shot, while it has time left to charge and the battery has it. */
function feedCharge(world: World, s: Ship, ch: NonNullable<Ship['holdCharge']>, hc: HoldCharge): void {
  const step = Math.min(world.dt, hc.maxTime - ch.t);
  const cost = (hc.drainPerSecond ?? 0) * step;
  if (step > 0 && s.energy >= cost) {
    world.useEnergy(s, cost);
    ch.t += step;
  }
}

/** The key was let go: the shot goes off, as hard and big as the `charged` seconds make it. */
function fireCharged(world: World, s: Ship, ab: ProjectileAbility, slot: Slot, charged: number): void {
  const hc = ab.holdCharge!;
  s.holdCharge = null;
  if (!hasTarget(world, s, ab)) {
    world.emit({ type: 'fizzle', x: s.x, y: s.y, color: ab.color });
    return;
  }
  const k = hc.maxTime > 0 ? charged / hc.maxTime : 1;
  const m = 1 + ((hc.maxMultiplier ?? 1) - 1) * k;
  // (Let go of in the middle of a jump or a charging beam, only its first volley comes out.)
  fireShots(
    world,
    s,
    ab,
    slot,
    m * endCloak(world, s) * statMultiplier(s, 'damageMultiplier'),
    Math.sqrt(m),
    !isBusy(s),
  );
  if (slot === 'secondary') layMine(world, s);
  world.emit({ type: 'ability', id: s.id, slot, ability: ab.type, look: ab.look, charge: k });
}

/** The key went down: the press is paid for, and the shot starts to charge, if the ship can fire it now. */
function startCharge(world: World, s: Ship, ab: ProjectileAbility, slot: Slot): void {
  if (s.heldShot[slot] || isBusy(s) || s.salvo[slot] || allOut(world, s, ab) || !hasTarget(world, s, ab)) return;
  if (!spend(world, s, slot, ab)) return;
  s.heldShot[slot] = true; // (A cloak stays on while it charges: letting go is the attack.)
  s.holdCharge = { ab, slot, t: 0 };
  world.emit({ type: 'charge', id: s.id, slot, time: ab.holdCharge!.maxTime, color: ab.color });
}

/** Whether there is an enemy to beam this shot in beside, for one that needs that. */
export function hasTarget(world: World, s: Ship, ab: ProjectileAbility): boolean {
  return ab.spawnAt !== 'enemy' || inRange(world, s, world.enemyOf(s), ab.range ?? 0);
}

/** Fire a projectile weapon that has been paid for: one volley, or the first of a burst of them (salvo) if it is to be `whole`. */
export function fireShots(
  world: World,
  s: Ship,
  ab: ProjectileAbility,
  slot: Slot,
  mult: number,
  size = 1,
  whole = true,
): void {
  const lifetime = shotLifetime(s, ab);
  fireProjectiles(world, s, ab, mult, size, 0, lifetime);
  if (ab.salvo && ab.salvo.count > 1 && whole)
    s.salvo[slot] = { ab, left: ab.salvo.count - 1, t: ab.salvo.interval, mult, size, lifetime };
}

/**
 * The rest of a slot's burst: each volley goes where the nose points by now. It ends early if the ship has all the
 * shots out it may or (for shots beamed in beside the enemy) loses its target. See also endBursts.
 */
export function continueSalvo(world: World, s: Ship, slot: Slot): void {
  const burst = s.salvo[slot];
  if (!burst) return;
  const { ab } = burst;
  burst.t -= world.dt;
  while (burst.left > 0 && burst.t <= 0) {
    if (allOut(world, s, ab) || !hasTarget(world, s, ab)) {
      burst.left = 0;
      break;
    }
    fireProjectiles(world, s, ab, burst.mult, burst.size, ab.salvo!.count - burst.left, burst.lifetime);
    world.emit({ type: 'ability', id: s.id, slot, ability: ab.type, goesOn: true });
    burst.left--;
    burst.t += ab.salvo!.interval;
    s.cd[slot] = world.repeatInterval[slot]; // the next burst keeps its distance from this one's last round
  }
  if (burst.left <= 0) s.salvo[slot] = null;
}

/** A shot for an enemy that is out of range goes off beside the ship instead (flakAtHome): that destroys the enemy shots and drones near it, but not those on its hull. Returns whether it did. */
export function flakAtHome(world: World, s: Ship, slot: Slot, ab: ProjectileAbility): boolean {
  if (!ab.flakAtHome || !spend(world, s, slot, ab)) return false;
  const radius = s.r + ab.flakAtHome;
  if (slot === 'secondary') layMine(world, s);
  world.emit({ type: 'pulse', x: s.x, y: s.y, radius, color: ab.color, look: 'plain' });
  world.emit({ type: 'ability', id: s.id, slot, ability: ab.type, look: ab.look });
  // (By the second round, shots let go to burst have burst.)
  afterTurns(world, () => shredNear(world, s, radius), 2);
  return true;
}

/** Destroy the enemy shots (but a claw, which is on its ship's chain) and drones within `radius` of the ship. */
function shredNear(world: World, s: Ship, radius: number): void {
  for (const p of world.projectiles)
    if (isLoose(p) && !p.tether && p.owner.side !== s.side && isWithin(world, s, p, radius)) {
      p.alive = false;
      world.emit({ type: 'fizzle', x: p.x, y: p.y, color: p.color });
    }
  for (const d of world.drones)
    if (isExposed(d) && d.owner.side !== s.side && isWithin(world, s, d, radius)) killDrone(world, d, true);
}

/** Everything that circles this ship breaks off at the enemy nearest to it, or a decoy, however far away that is. It stays if there is none to see. */
export function throwKnives(world: World, s: Ship): void {
  for (const p of world.projectiles) {
    if (!p.alive || p.owner !== s || !p.orbit || p.launched) continue;
    const t = visibleQuarry(world, s, p);
    if (t) strikeAt(world, p, t);
  }
}
