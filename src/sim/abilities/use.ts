// Using an ability: whether a ship can, what it pays, and what pressing, holding and releasing the key does. Each ability type does its work in a
// file of its own here, but for a shield, which is only a time. What the abilities are and their settings: src/config/abilities/.

import { endsOnRelease } from '../../config/abilities/projectile.ts';
import { TRANSFORMING_HULL } from '../../config/hull-names.ts';
import type { Ability, AbilityType, Slot } from '../../config/types.ts';
import { countActive, isLoose, isOwn } from '../world/bodies.ts';
import type { Body, Ship } from '../world/entities.ts';
import { onceAllHaveActed } from '../world/turns.ts';
import type { World } from '../world/world.ts';
import { hasEnergyFor, paysWhileCharging, refuse } from '../ship/energy.ts';
import { runOut } from '../projectile/projectile.ts';
import { wayBackOf } from '../field/tear.ts';
import { autoTargets } from '../beam/targets.ts';
import { releaseWhirled, whirledAsteroids } from '../claw/cargo.ts';
import { pulse } from './area.ts';
import { startBeam } from './beam.ts';
import { blink } from './blink.ts';
import { spendForStrength, startBuff } from './buff.ts';
import { cloak } from './cloak.ts';
import { layMine } from './gear.ts';
import { improbable } from './improbability.ts';
import { maneuver } from './maneuver.ts';
import { fireGun, flakAtHome, hasTarget } from './projectile.ts';
import { rewind } from './rewind.ts';
import { hasMaxActive, canRecall, recall, shortOfHands, summon } from './summon.ts';
import { spoolBack, spoolUp } from './teleport.ts';
import { transform } from './transform.ts';

/** Spooling up a teleport, or charging a beam that goes off by itself: a ship can use nothing else until that is done. One that its pilot holds leaves the other ability free. */
export const isBusy = (s: Ship): boolean => !!s.spool || (!!s.charging && !s.charging.ab.firesOnRelease);

/**
 * Whether an ability answers its key as far as energy goes: it is running (which may take the battery down to
 * nothing), a held projectile is out there to burst or open on release, a claw has asteroids to let fly, fighters can be called back, there is a way to teleport back, or there is the energy to use it. One cut out for want of
 * energy doesn't, for as long as its key is still held. A beam that pays as it charges answers with less, but counts only with the energy to fire.
 */
export function isPowered(world: World, s: Ship, slot: Slot): boolean {
  const ab = s.cfg[slot];
  if (!ab || isUnderWay(s, slot, ab) || hasMoreToDo(world, s, slot, ab)) return true;
  if (s.prev[slot] && s.ranDry[slot]) return false;
  return paysWhileCharging(ab) ? s.energy >= ab.energyCost : hasEnergyFor(s, ab);
}

/** Is this held ability running, or a projectile or beam charging under its key? */
const isUnderWay = (s: Ship, slot: Slot, ab: Ability): boolean =>
  s.channel === ab || s.holdCharge?.slot === slot || (s.charging?.slot === slot && s.charging.ab.firesOnRelease);

/** Is there something out there that the key acts on without more energy: a held projectile, asteroids on a claw, fighters to call back or a way to teleport back? */
function hasMoreToDo(world: World, s: Ship, slot: Slot, ab: Ability): boolean {
  if (ab.type === 'projectile' && ab.burstOnRelease && s.heldProjectile[slot] && countActive(world, s, ab)) return true;
  if (ab.type === 'projectile' && ab.tether && whirledAsteroids(world, s, ab).length) return true;
  if (ab.type === 'summon' && canRecall(world, s, ab)) return true;
  return ab.type === 'teleport' && !!wayBackOf(world, s, ab);
}

/** The mode that this ability has the ship in, to be told in words: '' if the hull shows it by its shape, and undefined for other abilities. */
export function modeToTell(s: Ship, slot: Slot): string | undefined {
  const ab = s.cfg[slot];
  if (ab?.type !== 'transform') return undefined;
  return s.cfg.model.type === TRANSFORMING_HULL ? '' : ab.modes[s.mode];
}

/** Pay for an ability. False if it can't be used yet, or there isn't the energy. */
export function tryPay(world: World, s: Ship, slot: Slot, ab: Ability, pressed = justPressed(s, slot)): boolean {
  if (!hasEnergyFor(s, ab)) {
    refuse(world, s, slot, { pressed });
    return false;
  }
  if (s.cd[slot] > 0) return false;
  if (!paysWhileCharging(ab)) world.useEnergy(s, ab.energyCost); // (else see chargeBeam)
  // A transformation flips once per press, so it needs no slower rate to keep one press from
  // using it twice, and a quick second press to flip back should count.
  s.cd[slot] = world.repeatInterval[ab.type === 'transform' ? 'primary' : slot];
  return true;
}

/** `pressed` is true on the step the key went down (for transformations, and for telling the player there isn't the energy). */
export function useAbility(world: World, s: Ship, slot: Slot, pressed = true): boolean {
  const ab = s.cfg[slot];
  if (!ab) return false;
  if (isBusy(s)) return false;
  if (s.charging && (s.charging.slot === slot || ab.type === 'beam')) return false; // one beam at a time

  // One that ran the battery dry waits for a new press, or for the energy to charge all the way.
  if (paysWhileCharging(ab)) {
    if (pressed || s.energy >= ab.energyCost) s.ranDry[slot] = false;
    if (s.ranDry[slot]) return false;
  }

  // Abilities that last a while can't be renewed early: a held key fires
  // again only once the current one has run out.
  if (isStillRunning(s, slot, ab)) return false;
  if (ab.type === 'projectile' && ab.tether) {
    if (pressed && releaseWhirled(world, s, ab)) return true;
    if (s.tether) return false;
  }
  if (ab.type === 'teleport') {
    const back = wayBackOf(world, s, ab);
    if (back) {
      if (pressed && s.cd[slot] <= 0) spoolBack(world, s, back, slot, ab);
      return pressed;
    }
    // One that can go back takes a new press each time: a key still down as it lands neither teleports on nor undoes the way back.
    if (ab.wayBack > 0 && !pressed) return false;
  }
  if (ab.type === 'summon' && canRecall(world, s, ab)) {
    if (pressed) recall(world, s, ab);
    return pressed;
  }
  if ((ab.type === 'projectile' || ab.type === 'summon') && hasMaxActive(world, s, ab)) return false;
  // Crewed drones take their crew from the ship, and a ship won't launch its last hands.
  if (ab.type === 'summon' && shortOfHands(world, s, ab)) return false;
  // A transformation flips once per press; holding the key doesn't flicker it.
  if (ab.type === 'transform' && !pressed) return false;
  // What needs a target (projectiles beamed in beside the enemy, auto-aimed lasers) wastes no energy without one.
  if (ab.type === 'projectile' && !hasTarget(world, s, ab)) return pressed && flakAtHome(world, s, slot, ab);
  let aims: Body[] = [];
  if (ab.type === 'beam' && ab.autoAim) {
    aims = autoTargets(world, s, ab);
    if (!aims.length) return false;
  }
  if (!tryPay(world, s, slot, ab, pressed)) return false;

  const mult = spendForStrength(world, s, ab);

  // What changes the ship waits for the others to switch theirs on. (An improbability sees to that itself.)
  const use = () => {
    doAbility(world, s, aims, slot, ab, mult);
  };
  if (changesShip(ab) && ab.type !== 'improbability') onceAllHaveActed(world, use);
  else use();
  return true;
}

/** Is what this ability did last still going on: a cloak, a shield, a buff, a sweeping beam or a salvo? */
function isStillRunning(s: Ship, slot: Slot, ab: Ability): boolean {
  // A cloak comes off by attacking or when it runs out, never by its own key.
  if (ab.type === 'cloak') return s.cloak > 0;
  if (ab.type === 'shield') return s.shield > 0;
  if (ab.type === 'buff') return !!s.buff;
  if (ab.type === 'beam') return !!s.sweep;
  return ab.type === 'projectile' && !!s.salvo[slot];
}

/** Does this type of ability change the ship itself, or where it is? */
const CHANGES_SHIP: Readonly<Record<AbilityType, boolean>> = {
  projectile: false,
  beam: false,
  channel: false,
  shield: true,
  blink: true,
  teleport: true,
  rewind: true,
  summon: false,
  buff: true,
  area: false,
  cloak: true,
  maneuver: true,
  transform: true,
  improbability: true,
};

/** Abilities that change the ship itself, or where it is: they come before every ship's attacks (see takeTurns). */
export const changesShip = (ab: Ability): boolean => CHANGES_SHIP[ab.type];

/** What an ability does, once it is paid for. `aims`: what an auto-aimed beam locked on to. */
function doAbility(world: World, s: Ship, aims: Body[], slot: Slot, ab: Ability, mult: number): void {
  if (slot === 'secondary') layMine(world, s); // (first, as a teleport leaves it where the ship was)
  switch (ab.type) {
    case 'projectile':
      fireGun(world, s, ab, slot, { mult });
      break;
    case 'beam':
      startBeam(world, s, aims, ab, slot, mult);
      break;
    case 'shield':
      s.shield = ab.duration;
      break;
    case 'blink':
      blink(world, s, ab);
      break;
    case 'summon':
      summon(world, s, ab);
      break;
    case 'buff':
      startBuff(world, s, ab);
      break;
    case 'area':
      pulse(world, s, ab);
      break;
    case 'cloak':
      cloak(world, s, ab);
      break;
    case 'maneuver':
      maneuver(world, s, ab);
      break;
    case 'rewind':
      rewind(world, s, ab);
      break;
    case 'transform':
      transform(world, s, ab);
      break;
    case 'improbability':
      improbable(world, s, ab);
      break;
    case 'teleport':
      spoolUp(world, s, ab);
      break;
    case 'channel':
      break; // held: `attack` (src/sim/turn/turn.ts) runs these through channel(), never through here
    // Every type has its case above, or this doesn't type-check.
    default:
      console.warn(`Unknown ability type "${(ab satisfies never as Ability).type}" on ${s.cfg.id}`);
  }
  world.emit({ type: 'ability', id: s.id, slot, ability: ab.type });
}

export function release(world: World, s: Ship, slot: Slot): void {
  const ab = s.cfg[slot];
  if (ab?.type === 'projectile' && endsOnRelease(ab)) {
    // (They burst, or open what they carry, even if they are shot down in the same step.)
    const out = world.projectiles.filter((p) => isLoose(p) && isOwn(p, s, ab));
    onceAllHaveActed(world, () => {
      for (const p of out) runOut(world, p);
    });
  }
}

/** Whether a key went down in this step. */
export const justPressed = (s: Ship, slot: Slot) => !s.prev[slot] && !s.heldOver?.[slot];
