// Using abilities: what pressing, holding and releasing a key does for each
// ability type. What the abilities are and their settings: src/config/abilities/.

import { spawnAsteroid } from './asteroids.ts';
import { degrees, HALF_TURN, normAngle, radians, toRadians, turned, type Radians } from '../maths/angles.ts';
import { courseOf, kick, setCourse, speedOf, turnCourse } from './motion.ts';
import { Ray } from './ray.ts';
import { abilityOfType } from '../config/abilities/index.ts';
import { endsOnRelease } from '../config/abilities/projectile.ts';
import { letFly, whirledRocks } from './claw.ts';
import { TRAIL_STEP, afterTurns, withAttacks, isCloaked, isExposed, isLoose, isOwn, type JumpSpec } from './common.ts';
import { shotLifetime, statMultiplier, applyStatus, decloak, justPressed } from './ships.ts';
import { fireProjectiles, runOut, shootDown, strikeAt } from './projectiles.ts';
import { layMine, swing } from './gear.ts';
import { fireBeam, inRange, autoTargets, trackedTarget, HELD_LOOK } from './beams.ts';
import { damageAsteroid } from './damage.ts';
import { killDrone, visibleQuarry } from './drones.ts';
import { openWayBack, tearOpen, wayBackOf } from './fields.ts';
import { hullId } from './flagship.ts';
import { TRANSFORMING_HULL } from '../config/hull-names.ts';
import { cos, exp, hypot, sin } from '../maths/trig.ts';
import type { World } from './world.ts';
import type {
  Ability,
  AreaAbility,
  BeamAbility,
  BlinkAbility,
  BuffAbility,
  ChannelAbility,
  CloakAbility,
  Color,
  ImprobabilityAbility,
  ManeuverAbility,
  ProjectileAbility,
  RewindAbility,
  Slot,
  SummonAbility,
  TeleportAbility,
  TransformAbility,
} from '../config/types.ts';
import type { Asteroid, Body, Drone, EveryField, Point, Projectile, Ship, Target, Zone } from './entities.ts';
import { rampUp } from '../maths/curves.ts';
import { drawByWeight } from '../maths/util.ts';

type HoldCharge = NonNullable<ProjectileAbility['holdCharge']>;
type Improbability = ImprobabilityAbility['effects'][number]['kind'];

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

/** Spooling up a jump, or charging a beam that goes off by itself: a ship can use nothing else until that is done. One that its pilot holds leaves the other ability free. */
const isBusy = (s: Ship): boolean => !!s.spool || (!!s.charging && !s.charging.ab.firesOnRelease);

/** Whether there is an enemy to beam this shot in beside, for one that needs that. */
function hasTarget(world: World, s: Ship, ab: ProjectileAbility): boolean {
  return ab.spawnAt !== 'enemy' || inRange(world, s, world.enemyOf(s), ab.range ?? 0);
}

/**
 * A beam that is charging goes off when its time is up. One that fires on release (firesOnRelease) waits for its key
 * to be let go, and comes to nothing if that is too soon. It takes its energy bit by bit as it charges (paysByCharge),
 * and comes to nothing as well once the battery can't pay for the next bit.
 */
export function chargeBeam(world: World, s: Ship, held: boolean): void {
  const { charging } = s;
  if (!charging) return;
  const { ab } = charging,
    waits = ab.firesOnRelease;
  if (!waits || held) {
    if (paysByCharge(ab) && charging.t > 0 && !payForCharge(world, s, ab, charging)) return;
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
    refuse(world, s, charging.slot, true);
    return false;
  }
  world.useEnergy(s, Math.min(cost, s.energy));
  return true;
}

/** A beam that has charged goes off, `mult` times as hard as it says. */
function fireChargedBeam(world: World, s: Ship, ab: BeamAbility, mult: number): void {
  if (ab.firesOnRelease) mult *= endCloak(world, s) * statMultiplier(s, 'damageMultiplier'); // (letting go is the attack, as with a charged shot)
  // A beam fed by the whole battery is wider as well as harder-hitting.
  fireBeam(world, s, ab, turned(s.angle, swing(s, ab)), { mult, width: (ab.width ?? 3) * Math.sqrt(mult) });
}

/**
 * Is this a beam that takes its energy evenly over the charge, so that a short one costs little? One that pours
 * the whole battery in (scalesWithEnergy) does that as its key goes down.
 */
const paysByCharge = (ab: Ability): ab is BeamAbility =>
  ab.type === 'beam' && ab.firesOnRelease && ab.chargeTime > 0 && !ab.scalesWithEnergy;

/** A beam that pays as it charges needs the energy for this many seconds of that to start. */
const SHORT_CHARGE = 0.05;

/** An attack takes the ship's cloak off, if it has one on, and hits this many times as hard for coming out of it. */
function endCloak(world: World, s: Ship): number {
  if (!(s.cloak > 0)) return 1;
  afterTurns(world, () => decloak(world, s)); // for the enemy, it is hidden until it has fired
  return abilityOfType(s.cfg, 'cloak')?.firstShotMultiplier ?? 1;
}

/** Fire a projectile weapon that has been paid for: one volley, or the first of a burst of them (salvo) if it is to be `whole`. */
function fireShots(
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

/** Stop firing: on a cloak, a jump or a charging beam, and when it shuts down or dies. */
export function endBursts(s: Ship): void {
  s.salvo.primary = s.salvo.secondary = null;
}

/** There isn't the energy for this ability: say so if its key has only just gone down, not at every step of a held one. */
function refuse(world: World, s: Ship, slot: Slot, pressed: boolean): void {
  if (pressed) world.emit({ type: 'refused', id: s.id, slot });
}

/** Is there the energy to use this ability now? For a held one, enough to run for a moment (TOO_SHORT, SHORT_CHARGE). */
function hasEnergyFor(s: Ship, ab: Ability): boolean {
  if (paysByCharge(ab)) return s.energy >= ab.energyCost * rampUp(SHORT_CHARGE, ab.chargeTime);
  return s.energy >= (ab.type === 'channel' ? ab.drainPerSecond * TOO_SHORT : ab.energyCost);
}

/**
 * Whether an ability answers its key as far as energy goes: it is running (which may take the battery down to
 * nothing), a held shot is out there to burst or open on release, a claw has rocks to let fly, fighters can be called back, there is a way to jump back, or there is the energy to use it. One cut out for want of
 * energy doesn't, for as long as its key is still held. A beam that pays as it charges answers with less, but counts only with the energy to fire.
 */
export function isPowered(world: World, s: Ship, slot: Slot): boolean {
  const ab = s.cfg[slot];
  if (!ab || isUnderWay(s, slot, ab) || hasMoreToDo(world, s, slot, ab)) return true;
  if (s.prev[slot] && s.ranDry[slot]) return false;
  return paysByCharge(ab) ? s.energy >= ab.energyCost : hasEnergyFor(s, ab);
}

/** Is this held ability running, or a shot or beam charging under its key? */
const isUnderWay = (s: Ship, slot: Slot, ab: Ability): boolean =>
  s.channel === ab || s.holdCharge?.slot === slot || (s.charging?.slot === slot && s.charging.ab.firesOnRelease);

/** Is there something out there that the key acts on without more energy: a held shot, rocks on a claw, fighters to call back or a way to jump back? */
function hasMoreToDo(world: World, s: Ship, slot: Slot, ab: Ability): boolean {
  if (ab.type === 'projectile' && ab.burstOnRelease && s.heldShot[slot] && countActive(world, s, ab)) return true;
  if (ab.type === 'projectile' && ab.tether && whirledRocks(world, s, ab).length) return true;
  if (ab.type === 'summon' && canRecall(world, s, ab)) return true;
  return ab.type === 'teleport' && !!wayBackOf(world, s, ab);
}

/** The mode that this ability has the ship in, to be told in words: '' if the hull shows it by its shape, and undefined for other abilities. */
export function modeToTell(s: Ship, slot: Slot): string | undefined {
  const ab = s.cfg[slot];
  return ab?.type !== 'transform' ? undefined : s.cfg.model.type === TRANSFORMING_HULL ? '' : ab.modes[s.mode];
}

/** Pay for an ability. False if it can't be used yet, or there isn't the energy. */
export function spend(world: World, s: Ship, slot: Slot, ab: Ability, pressed = justPressed(s, slot)): boolean {
  if (!hasEnergyFor(s, ab)) {
    refuse(world, s, slot, pressed);
    return false;
  }
  if (s.cd[slot] > 0) return false;
  if (!paysByCharge(ab)) world.useEnergy(s, ab.energyCost); // (else see chargeBeam)
  // A transformation flips once per press, so it needs no slower rate to keep one press from
  // using it twice, and a quick second press to flip back should count.
  s.cd[slot] = world.repeatInterval[ab.type === 'transform' ? 'primary' : slot];
  return true;
}

/** Is what this ability did last still going on: a cloak, a shield, a buff, a sweeping beam or a burst of shots? */
function isStillRunning(s: Ship, slot: Slot, ab: Ability): boolean {
  // A cloak comes off by attacking or when it runs out, never by its own key.
  if (ab.type === 'cloak') return s.cloak > 0;
  if (ab.type === 'shield') return s.shield > 0;
  if (ab.type === 'buff') return !!s.buff;
  if (ab.type === 'beam') return !!s.sweep;
  return ab.type === 'projectile' && !!s.salvo[slot];
}

/** How many times as hard the ability just paid for hits. An attack takes the cloak off, and a beam that scales with energy takes the rest of the battery. */
function boostAttack(world: World, s: Ship, ab: Ability): number {
  // Attacking reveals a cloaked ship; the first shot hits harder.
  let mult = 1;
  const fires = !(ab.type === 'beam' && ab.firesOnRelease); // (or only starts to charge: see chargeBeam)
  if (fires && ['projectile', 'beam', 'summon'].includes(ab.type)) mult = endCloak(world, s);

  if (fires && ab.type !== 'transform') mult *= statMultiplier(s, 'damageMultiplier');
  if (ab.type === 'beam' && ab.scalesWithEnergy) {
    // Pours the whole battery in: damage grows with the energy spent.
    mult *= (ab.energyCost + s.energy) / Math.max(1e-6, ab.energyCost);
    world.useEnergy(s, s.energy);
  }
  return mult;
}

/** `pressed` is true on the step the key went down (for transformations, and for telling the player there isn't the energy). */
export function useAbility(world: World, s: Ship, slot: Slot, pressed = true): boolean {
  const ab = s.cfg[slot];
  if (!ab) return false;
  if (isBusy(s)) return false;
  if (s.charging && (s.charging.slot === slot || ab.type === 'beam')) return false; // one beam at a time

  // One that ran the battery dry waits for a new press, or for the energy to charge all the way.
  if (paysByCharge(ab)) {
    if (pressed || s.energy >= ab.energyCost) s.ranDry[slot] = false;
    if (s.ranDry[slot]) return false;
  }

  // Abilities that last a while can't be renewed early: a held key fires
  // again only once the current one has run out.
  if (isStillRunning(s, slot, ab)) return false;
  if (ab.type === 'projectile' && ab.tether) {
    if (pressed && letFly(world, s, ab)) return true;
    if (s.tether) return false;
  }
  if (ab.type === 'teleport') {
    const back = wayBackOf(world, s, ab);
    if (back) {
      if (pressed && s.cd[slot] <= 0) spoolBack(world, s, slot, ab, back);
      return pressed;
    }
    // One that can go back takes a new press each time: a key still down as it lands neither folds on nor undoes the way back.
    if (ab.wayBack > 0 && !pressed) return false;
  }
  if (ab.type === 'summon' && canRecall(world, s, ab)) {
    if (pressed) recall(world, s, ab);
    return pressed;
  }
  if ((ab.type === 'projectile' || ab.type === 'summon') && allOut(world, s, ab)) return false;
  // Crewed drones take their crew from the ship, and a ship won't launch its last hands.
  if (ab.type === 'summon' && shortOfHands(world, s, ab)) return false;
  // A transformation flips once per press; holding the key doesn't flicker it.
  if (ab.type === 'transform' && !pressed) return false;
  // Shots that need a target (beamed onto the enemy, auto-aimed lasers) don't waste energy without one.
  if (ab.type === 'projectile' && !hasTarget(world, s, ab)) return pressed && flakAtHome(world, s, slot, ab);
  let aims: Body[] = [];
  if (ab.type === 'beam' && ab.autoAim) {
    aims = autoTargets(world, s, ab);
    if (!aims.length) return false;
  }
  if (!spend(world, s, slot, ab, pressed)) return false;

  const mult = boostAttack(world, s, ab);

  // What changes the ship waits for the others to switch theirs on. (An improbability sees to that itself.)
  const use = () => {
    doAbility(world, s, slot, ab, mult, aims);
  };
  if (isSwitchedOn(ab) && ab.type !== 'improbability') afterTurns(world, use);
  else use();
  return true;
}

/** Abilities that change the ship itself, or where it is: they come before every ship's attacks (see takeTurns). */
export const isSwitchedOn = (ab: Ability): boolean =>
  ['shield', 'buff', 'cloak', 'blink', 'maneuver', 'rewind', 'transform', 'teleport', 'improbability'].includes(
    ab.type,
  );

/** What an ability does, once it is paid for. `aims`: what an auto-aimed beam locked on to. */
function doAbility(world: World, s: Ship, slot: Slot, ab: Ability, mult: number, aims: Body[]): void {
  if (slot === 'secondary') layMine(world, s); // (first, as a jump leaves it where the ship was)
  switch (ab.type) {
    case 'projectile':
      fireShots(world, s, ab, slot, mult);
      break;
    case 'beam':
      startBeam(world, s, ab, slot, mult, aims);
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
      break; // held: `attack` (ships.ts) runs these through channel(), never through here
    // Every type has its case above, or this doesn't type-check.
    default:
      console.warn(`Unknown ability type "${(ab satisfies never as Ability).type}" on ${s.cfg.id}`);
  }
  world.emit({ type: 'ability', id: s.id, slot, ability: ab.type });
}

/** A beam's key went down: it starts to charge, to sweep, or goes off at once. */
function startBeam(world: World, s: Ship, ab: BeamAbility, slot: Slot, mult: number, aims: Body[]): void {
  if (ab.chargeTime > 0 || ab.firesOnRelease) {
    endBursts(s);
    s.charging = { ab, slot, t: ab.chargeTime, mult };
    world.emit({ type: 'charge', id: s.id, slot, time: ab.chargeTime, color: ab.color });
  } else if (ab.sweepArc > 0)
    s.sweep = { ab, t: 0, hit: new Set(), mult, ...(s.cfg.gear?.swing ? { off: swing(s, ab) } : {}) };
  else if (ab.autoAim) fireAtEach(world, s, ab, mult, aims);
  else fireBeam(world, s, ab, turned(s.angle, swing(s, ab)), { mult });
}

/** A beam for each of these. They leave alone what one before them has hit: they pass a ship that dodged, and one in the way is hurt only once. */
function fireAtEach(world: World, s: Ship, ab: BeamAbility, mult: number, aims: Body[]): void {
  const off = swing(s, ab),
    hitSet = new Set<number>(),
    dodged = new Set<number>();
  for (const aim of aims) fireBeam(world, s, ab, turned(world.arena.bearing(s, aim), off), { hitSet, dodged, mult });
}

function startBuff(world: World, s: Ship, ab: BuffAbility): void {
  s.buff = { ab, t: ab.duration };
  if (ab.zeroVelocity) {
    s.vx = 0;
    s.vy = 0;
  }
  world.emit({ type: 'buff', id: s.id, color: ab.color });
}

function cloak(world: World, s: Ship, ab: CloakAbility): void {
  endBursts(s);
  s.cloak = ab.duration;
  world.emit({ type: 'cloak', id: s.id, x: s.x, y: s.y, color: ab.color });
}

/** An instant turn of the ship, and what becomes of its course (`velocity`): on as before, round with the ship, back the way it came or none. */
function maneuver(world: World, s: Ship, ab: ManeuverAbility): void {
  const turn = toRadians(ab.rotate ?? degrees(180));
  s.angle = normAngle(s.angle + turn);
  changeCourse(s, ab.velocity, turn);
  if (ab.tear) tearOpen(world, s, ab.tear);
  world.emit({ type: 'impact', x: s.x, y: s.y, color: ab.color });
}

/** What a maneuver that turns the ship by `turn` does to its course. */
function changeCourse(s: Ship, velocity: ManeuverAbility['velocity'], turn: Radians): void {
  if (velocity === 'stop') {
    s.vx = 0;
    s.vy = 0;
  } else if (velocity === 'reverse') {
    s.vx = -s.vx;
    s.vy = -s.vy;
  } else if (velocity === 'rotate') turnCourse(s, turn);
}

/** Change to the ship's other mode, or back. */
function transform(world: World, s: Ship, ab: TransformAbility): void {
  s.mode = s.mode ? 0 : 1;
  s.modeAb = ab;
  if (ab.sideShield) s.sideShield = s.mode ? ab.sideShield.soaks : 0;
  world.emit({ type: 'transform', id: s.id, x: s.x, y: s.y, mode: s.mode, color: ab.color });
}

/** The jump drive starts up: the ship jumps once it is ready (switchOn, ships.ts). */
function spoolUp(world: World, s: Ship, ab: TeleportAbility): void {
  endBursts(s);
  s.spool = { ab, t: ab.spoolTime ?? 0 };
  world.emit({ type: 'spool', id: s.id, x: s.x, y: s.y, time: ab.spoolTime ?? 0, color: ab.color });
}

export function release(world: World, s: Ship, slot: Slot): void {
  const ab = s.cfg[slot];
  if (ab?.type === 'projectile' && endsOnRelease(ab)) {
    // (They burst, or open what they carry, even if they are shot down in the same step.)
    const out = world.projectiles.filter((p) => isLoose(p) && isOwn(p, s, ab));
    afterTurns(world, () => {
      for (const p of out) runOut(world, p);
    });
  }
}

/** How many of the shots and drones it launched with an ability a ship has out, for maxActive. Stolen ones don't count. */
export function countActive(world: World, s: Ship, ab: Ability): number {
  let n = 0;
  for (const p of world.projectiles) if (p.alive && isOwn(p, s, ab)) n++;
  for (const d of world.drones) if (d.alive && isOwn(d, s, ab)) n++;
  return n;
}

/** Would launching these take the ship's last hands? */
const shortOfHands = (world: World, s: Ship, ab: SummonAbility): boolean =>
  ab.crewFromShip && s.crew <= ab.droneCrew * launchSize(world, s, ab);

/** Are there any of these out that aren't on their way home to dock? */
const fightersOut = (world: World, s: Ship, ab: SummonAbility): boolean =>
  world.drones.some((d) => d.alive && !d.returning && isOwn(d, s, ab));

/** Does the key call the fighters back, or send them out again, as there are some out and no more can go? */
export function canRecall(world: World, s: Ship, ab: SummonAbility): boolean {
  return (
    ab.recall &&
    ab.drone === 'fighter' &&
    fightersOut(world, s, ab) &&
    (allOut(world, s, ab) || shortOfHands(world, s, ab))
  );
}

/** Call the ship's fighters back to guard it, or send them at the enemy again. */
function recall(world: World, s: Ship, ab: SummonAbility): void {
  s.recalled = !s.recalled;
  world.emit({ type: 'impact', x: s.x, y: s.y, color: ab.color });
}

/** Does the ship have as many of these shots or drones out as it may? */
function allOut(world: World, s: Ship, ab: ProjectileAbility | SummonAbility): boolean {
  return !!ab.maxActive && countActive(world, s, ab) >= ab.maxActive;
}

/**
 * A held ability pressed with less than this many seconds of its drain in the battery tells the
 * player so, as a refused shot does. It still runs on what there is, but that is only a flicker.
 */
const TOO_SHORT = 0.25;

/**
 * Held abilities, which drain energy for as long as the key is down: a light
 * wall laid behind the ship (trail), a burning beam (damagePerSecond), or a
 * tractor beam or stasis web. A battery that can't pay for a step cuts the ability
 * out. A key still held brings it back once there is combat.heldRestartSeconds of
 * drain in the battery (or it is full), so it doesn't flicker on every drop of
 * regen; a fresh press (`pressed`: the key went down on this step) brings it back on
 * whatever there is. A ship with one in each slot runs one at a time (see `attack` in ships.ts).
 */
export function channel(world: World, s: Ship, ab: ChannelAbility, slot: Slot, held: boolean, pressed: boolean): void {
  const running = s.channel === ab; // rather than the other slot's
  if (running) {
    s.channel = null;
    s.tractorTarget = null;
  }
  const cost = ab.drainPerSecond * world.dt;
  if (pressed && !hasEnergyFor(s, ab)) refuse(world, s, slot, true);
  if (pressed || canRestart(world, s, ab)) s.ranDry[slot] = false;
  if (held && s.energy < cost) s.ranDry[slot] = true;
  if (!held || s.ranDry[slot]) return;
  world.useEnergy(s, cost);
  if (!running) s.wallLast = s.channelBounce = null; // a wall and a bank shot start afresh
  s.channel = ab;
  if (slot === 'secondary') layMine(world, s);
  s.tractorTarget = null;
  if (ab.trail) layWall(world, s, ab);
  else if (ab.damagePerSecond > 0) burn(world, s, ab);
  else tractor(world, s, ab);
}

/** Is there the energy for a held ability that ran the battery dry to start again under a key still down? */
const canRestart = (world: World, s: Ship, ab: ChannelAbility): boolean =>
  s.energy >= Math.min(s.cfg.energy.max, ab.drainPerSecond * world.heldRestartSeconds);

/** A held beam burns whatever is in front of the ship, as long as it is held. One that tracks (trackArc) swings to stay on an enemy there. */
function burn(world: World, s: Ship, ab: ChannelAbility): void {
  if (s.cloak > 0) afterTurns(world, () => decloak(world, s));
  const whole = payOutDamage(world, s, ab);
  const { type: _, ...beam } = ab;
  s.channelAim = trackedTarget(world, s, ab)?.aim ?? radians(0);
  let bounced = false;
  const onBounce = (angle: Radians, length: number, on: number | null) => {
    bounced = true;
    // (The same object for as long as it bounces, which is what is drawn between steps.)
    s.channelBounce = Object.assign(s.channelBounce ?? {}, { angle, length, on });
  };
  s.channelLength = fireBeam(
    world,
    s,
    { ...beam, look: beam.look ?? HELD_LOOK, damage: 1 },
    turned(s.angle, s.channelAim),
    {
      mult: whole,
      emit: false,
      onBounce,
      onStop: (on) => {
        s.channelOn = on;
      },
    },
  );
  if (!bounced) s.channelBounce = null;
}

/**
 * The damage a held beam does in this step. It is paid out in whole crew as it builds up. What is left over on release
 * counts toward the next press, so that short presses are worth the energy they take.
 */
function payOutDamage(world: World, s: Ship, ab: ChannelAbility): number {
  s.channelAcc += ab.damagePerSecond * statMultiplier(s, 'damageMultiplier') * world.dt;
  const whole = Math.floor(s.channelAcc);
  s.channelAcc -= whole;
  return whole;
}

/** The enemy an ability of `s` that seeks one out, starting `from` a point, finds: none while it is cloaked. */
function enemyToSeek(world: World, s: Ship, from: Point = s): Ship | null {
  const enemy = world.enemyOf(s, from);
  return enemy && !isCloaked(enemy) ? enemy : null;
}

/** A tractor beam or stasis web: lock on to the enemy in range and pull it in (pullForce), slow it (drag) or both. */
function tractor(world: World, s: Ship, ab: ChannelAbility): void {
  const t = enemyToSeek(world, s);
  if (!t) return;
  const dx = world.arena.dx(t, s),
    dy = world.arena.dy(t, s);
  const d = hypot(dx, dy);
  if (d > ab.range || d < s.r + t.r + 5) return;
  s.tractorTarget = t;
  const { vx, vy } = t;
  afterTurns(world, () => {
    // Stasis web: the target loses speed as if it flew through syrup.
    if (ab.drag) kick(t, vx, vy, exp(-ab.drag * world.dt) - 1);
    if (!ab.pullForce) return;
    // (dx, dy) points from the target to the ship: the target is drawn along it,
    // and by Newton's third law the puller is tugged the other way.
    kick(t, dx / d, dy / d, (ab.pullForce / t.mass) * world.dt);
    kick(s, dx / d, dy / d, -(ab.pullForce / s.mass) * world.dt);
  });
}

/**
 * Improbability: one effect from `effects` [{kind, weight}], picked at random:
 * swap (trade places with the enemy), petunias (every enemy shot in flight
 * turns into nothing), whale (a big rock appears in the enemy's path),
 * tea (the battery refills), spin (the enemy is turned around, course and all)
 * or jump (a random jump away). With no enemy to be found (gone, or cloaked),
 * the ones that need an enemy come out as tea.
 */
export function improbable(world: World, s: Ship, ab: ImprobabilityAbility): void {
  const effects: ImprobabilityAbility['effects'] = ab.effects?.length ? ab.effects : [{ kind: 'jump', weight: 1 }];
  const { kind } = drawByWeight(world.rng, effects, (e) => e.weight ?? 1)!;
  // Its own ship jumps or gets its energy as others switch theirs on; what it does to others comes once all attacks have landed.
  // (Swaps go before the rest, so that two in one step come out the same whichever ship is first.)
  const { turns } = world,
    soon = !turns?.strikes; // it waited for the attacks already
  if (!turns || (!soon && (kind === 'jump' || kind === 'tea'))) happen(world, s, ab, kind);
  else
    withAttacks(world, () =>
      afterTurns(
        world,
        () => {
          if (s.alive) happen(world, s, ab, kind);
        },
        (soon ? 2 : 7) + (kind === 'swap' ? 0 : 1),
      ),
    );
}

function happen(world: World, s: Ship, ab: ImprobabilityAbility, kind: Improbability): void {
  const t = enemyToSeek(world, s);
  if (!t && kind !== 'tea' && kind !== 'jump') kind = 'tea';
  switch (kind) {
    case 'swap':
      swapPlaces(world, s, t!, ab);
      break;
    case 'petunias':
      turnShotsToPetunias(world, s);
      break;
    case 'whale':
      if (dropWhale(world, t!, ab)) break;
      s.energy = s.cfg.energy.max; // (no room for it)
      kind = 'tea';
      break;
    case 'spin':
      spinRound(t!);
      break;
    case 'jump':
      jump(world, s, { destination: 'random', minDistanceFromEnemy: ab.jumpDistance ?? 600, color: ab.color }, ab);
      break;
    default: // tea
      kind = 'tea';
      s.energy = s.cfg.energy.max;
  }
  // (A jump has landed by then: it is shown where the ship is now.)
  afterTurns(world, () =>
    world.emit({ type: 'improbable', id: s.id, kind, x: (t ?? s).x, y: (t ?? s).y, color: ab.color }),
  );
}

/** The two ships trade places and velocities. */
function swapPlaces(world: World, s: Ship, t: Ship, ab: ImprobabilityAbility): void {
  const from = { x: s.x, y: s.y };
  jumpTo(s, t);
  jumpTo(t, from);
  [s.vx, s.vy, t.vx, t.vy] = [t.vx, t.vy, s.vx, s.vy];
  world.emit({ type: 'blink', id: s.id, fromX: from.x, fromY: from.y, x: s.x, y: s.y, color: ab.color, by: ab });
  world.emit({ type: 'blink', id: t.id, fromX: s.x, fromY: s.y, x: t.x, y: t.y, color: ab.color, by: ab });
}

/** Every enemy shot in flight turns into nothing. */
function turnShotsToPetunias(world: World, s: Ship): void {
  for (const p of world.projectiles) {
    if (isLoose(p) && p.owner.side !== s.side) {
      p.alive = false;
      world.emit({ type: 'fizzle', x: p.x, y: p.y, color: '#ff7ad8' });
    }
  }
}

/** A big rock appears in the path of `t`, coming at it. False if there is no room for one there. */
function dropWhale(world: World, t: Ship, ab: ImprobabilityAbility): boolean {
  const sp = speedOf(t);
  const dir = sp > 30 ? courseOf(t) : t.angle;
  const d = ab.whaleDistance ?? 260,
    r = ab.whaleRadius ?? 40;
  const at = world.arena.pointFrom(t, dir, d);
  if (!world.clearOfBodies(at, r + 20)) return false;
  spawnAsteroid(world, { ...at, r, vx: t.vx - cos(dir) * 120, vy: t.vy - sin(dir) * 120 });
  return true;
}

/** The ship is turned around, course and all. */
function spinRound(t: Ship): void {
  t.angle = normAngle(t.angle + Math.PI);
  t.vx = -t.vx;
  t.vy = -t.vy;
}

/**
 * A light wall (channel with trail {duration, damage}): while held, the ship
 * lays a glowing wall behind it. Enemy ships that fly through take `damage`,
 * enemy shots and drones that hit it are destroyed, and that stretch of wall
 * goes with them.
 */
export function layWall(world: World, s: Ship, ab: ChannelAbility): void {
  const tr = ab.trail!;
  const { x: sx, y: sy } = world.arena.pointFrom(s, s.angle, -s.r); // the ship's tail
  if (!s.wallLast) {
    s.wallLast = [sx, sy];
    return;
  }
  const [lx, ly] = s.wallLast;
  const dx = world.arena.shortX(sx - lx),
    dy = world.arena.shortY(sy - ly);
  if (hypot(dx, dy) < (tr.spacing ?? 14)) return;
  world.add(world.walls, {
    id: world.nextId++,
    kind: 'wall',
    owner: s,
    x: lx,
    y: ly,
    dx,
    dy,
    t: tr.duration,
    duration: tr.duration,
    damage: tr.damage,
    color: ab.color,
    alive: true,
  });
  s.wallLast = [sx, sy];
}

/** Put a ship somewhere else at once. A light wall it is laying starts afresh there, rather than stretching across the jump. */
function jumpTo(s: Ship, to: Point): void {
  s.x = to.x;
  s.y = to.y;
  s.wallLast = null;
}

export function blink(world: World, s: Ship, ab: BlinkAbility): void {
  const from = { x: s.x, y: s.y };
  const reach = blinkReach(world, s, ab.distance);
  const landing = reach === null ? null : world.arena.pointFrom(s, s.angle, reach);
  if (ab.pathDamage) {
    const path = new Ray(world.arena, s.x, s.y, s.angle),
      length = reach ?? 0;
    const strike = () => dive(world, s, ab, path, length);
    withAttacks(world, strike);
  }
  if (landing) jumpTo(s, landing);
  if (ab.invulnerableTime) s.invuln = ab.invulnerableTime;
  world.emit({ type: 'blink', id: s.id, fromX: from.x, fromY: from.y, x: s.x, y: s.y, color: ab.color, by: ab });
}

/** How far ahead a blink of `distance` takes the ship: never into the central body or a singularity, so it keeps going until clear of it. Null if it finds nowhere to land. */
function blinkReach(world: World, s: Ship, distance: number): number | null {
  let d = distance;
  for (let i = 0; i < 20; i++) {
    if (world.clearOfBodies(world.arena.pointFrom(s, s.angle, d), s.r + 10)) return d;
    d += 40;
  }
  return null;
}

/**
 * A dive (blink with pathDamage): everything the ship passes through on the
 * way, within its own width, takes pathDamage, from where it sets off to
 * where it lands `distance` on, including what it overlaps at either end.
 * Enemy shots in the way are destroyed. A dive that finds nowhere to land
 * goes nowhere (`distance` 0) and hurts only what the ship is touching.
 * An enemy that jumps in the same step, without firing first, is met where it lands.
 */
function dive(world: World, s: Ship, ab: BlinkAbility, path: Ray, distance: number): void {
  const met = metOnDive(world, s, path, distance);
  for (const { t, entry } of met) {
    // (Of a flagship, what it comes to first.)
    if (isHullMetSooner(met, t, entry)) continue;
    const { x: hx, y: hy } = path.pointAt(entry);
    afterTurns(world, () => {
      if (t.kind === 'projectile') shootDown(world, t, hx, hy);
      else if (t.kind === 'asteroid') damageAsteroid(world, t, ab.pathDamage);
      else world.damage(t, ab.pathDamage, hx, hy, s);
    });
  }
}

/** What a dive can hurt or shoot down. */
type DiveTarget = Target | Asteroid | Projectile;
/** One of them that is in the way, and how far along the way the ship comes to it. */
interface Met {
  t: DiveTarget;
  entry: number;
}

function metOnDive(world: World, s: Ship, path: Ray, distance: number): Met[] {
  const pool: DiveTarget[] = [
    ...world.hostileTargets(s),
    ...world.solidAsteroids(),
    ...world.projectiles.filter((p) => isLoose(p) && p.owner.side !== s.side),
  ];
  return pool.flatMap((t) => {
    const entry = t.alive ? path.entry(t, t.r + s.r * 0.7, distance) : null;
    return entry === null ? [] : [{ t, entry }];
  });
}

/** Does the dive come to another part of the same hull first (or, of two as far, the one with the lower id)? */
const isHullMetSooner = (met: Met[], t: DiveTarget, entry: number): boolean =>
  met.some((o) => o.t !== t && hullId(o.t) === hullId(t) && (o.entry < entry || (o.entry === entry && o.t.id < t.id)));

/** Put a ship where its jump goes, once the others have worked out theirs. */
function land(
  world: World,
  s: Ship,
  to: Point,
  color: Color,
  by: TeleportAbility | ImprobabilityAbility,
  open = true,
): void {
  afterTurns(world, () => {
    const { x: fromX, y: fromY } = s;
    if (by.type === 'teleport' && by.wayBack > 0 && open) openWayBack(world, s, s, by);
    jumpTo(s, to);
    world.emit({ type: 'blink', id: s.id, fromX, fromY, x: s.x, y: s.y, color, by });
  });
}

/** Where a jump to behind something at `at`, its nose at `angle`, lands; null if that is too near the central body or a singularity. */
export function foldSpot(world: World, s: Ship, at: Point, angle: Radians, back: number): Point | null {
  const spot = world.arena.pointFrom(at, angle, -back);
  return world.clearOfBodies(spot, s.r + 30) ? spot : null;
}

/** Jump somewhere else, as `ab` says; `by` is the ability that did it. A cloaked enemy is not there to jump behind, or away from. */
export function jump(world: World, s: Ship, ab: JumpSpec, by: TeleportAbility | ImprobabilityAbility): void {
  const enemy = enemyToSeek(world, s);
  if (ab.destination === 'behindEnemy' && enemy) {
    // Fold space to just behind the enemy. The ship keeps its own velocity and facing, so a jump that isn't set up drifts out of place, or points the wrong way.
    const spot = foldSpot(world, s, enemy, enemy.angle, ab.behindDistance ?? 220);
    if (spot) {
      land(world, s, spot, ab.color, by);
      return;
    }
  }
  land(world, s, spotAwayFrom(world, s, enemy, ab.minDistanceFromEnemy ?? 0) ?? s, ab.color, by);
}

/** A random spot clear of the central body and singularities, at least `apart` from the enemy. Of some tries, the farthest from it if none is. */
function spotAwayFrom(world: World, s: Ship, enemy: Ship | null, apart: number): Point | null {
  let best: Point | null = null,
    bestScore = -Infinity;
  for (let i = 0; i < 40; i++) {
    const c = {
      x: world.rng.range(-world.arena.width / 2, world.arena.width / 2),
      y: world.rng.range(-world.arena.height / 2, world.arena.height / 2),
    };
    if (!world.clearOfBodies(c, s.r + 120)) continue;
    const de = enemy ? world.arena.distance(c, enemy) : Infinity;
    const ok = de >= apart;
    const score = (ok ? 1e6 : 0) + Math.min(de, 5000) - i;
    if (score > bestScore) {
      bestScore = score;
      best = c;
    }
    if (ok) break;
  }
  return best;
}

/** Spool the drive up to jump back to where the last jump set off from. The way stays open until then. */
function spoolBack(world: World, s: Ship, slot: Slot, ab: TeleportAbility, way: Zone): void {
  endBursts(s);
  if (slot === 'secondary') layMine(world, s);
  s.cd[slot] = world.repeatInterval[slot];
  way.t = Math.max(way.t, ab.spoolTime + 2 * world.dt);
  s.spool = { ab, t: ab.spoolTime, back: { x: way.x, y: way.y } };
  world.emit({ type: 'spool', id: s.id, x: s.x, y: s.y, time: ab.spoolTime, color: ab.color });
}

/** Come out where the last jump set off from: right beside it, if there is a singularity by now. The ship keeps its own velocity and facing, as ever, and the way is closed. */
export function jumpBack(world: World, s: Ship, ab: TeleportAbility, to: Point): void {
  const way = wayBackOf(world, s, ab);
  if (way) way.alive = false;
  land(world, s, outOfBodies(world, s, to), ab.color, ab, false);
}

/** The spot itself, or one right beside the central body or singularity that the ship would be inside there. */
function outOfBodies(world: World, s: Ship, spot: Point): Point {
  const inside = world.solidBodies().find((b) => world.arena.distance(spot, b) <= b.r + s.r);
  return inside ? world.arena.pointFrom(inside, world.arena.bearing(inside, spot), inside.r + s.r + 10) : spot;
}

/** Jump back to where the ship was `seconds` ago: place, speed and heading. Crew and energy stay as they are. */
export function rewind(world: World, s: Ship, ab: RewindAbility): void {
  if (!s.trail?.length) return;
  const back = Math.round(ab.seconds / TRAIL_STEP);
  const idx = Math.max(0, s.trail.length - 1 - back);
  const from = { x: s.x, y: s.y };
  const [x, y, vx, vy, angle] = s.trail[idx];
  jumpTo(s, { x, y });
  s.vx = vx;
  s.vy = vy;
  s.angle = angle;
  s.trail.length = idx; // that stretch of history never happened
  if (ab.invulnerableTime) s.invuln = ab.invulnerableTime;
  world.emit({ type: 'blink', id: s.id, fromX: from.x, fromY: from.y, x: s.x, y: s.y, color: ab.color, by: ab });
}

/** How many drones a launch sends out: the usual number, or as many as there is still room for. */
function launchSize(world: World, s: Ship, ab: SummonAbility): number {
  const count = ab.count ?? 1;
  return ab.maxActive ? Math.min(count, ab.maxActive - countActive(world, s, ab)) : count;
}

export function summon(world: World, s: Ship, ab: SummonAbility): void {
  if (s.recalled && !fightersOut(world, s, ab)) s.recalled = false; // (new ones go for the enemy)
  const size = launchSize(world, s, ab);
  // Each goes to the side with fewer out, so that fighters circle both ways. (Those on their way home circle no more.)
  let balance = world.drones.reduce(
    (sum, d) => (d.alive && !d.returning && isOwn(d, s, ab) ? sum + d.orbitWay : sum),
    0,
  );
  const { sides } = ab,
    out = sides ? countActive(world, s, ab) : 0;
  for (let i = 0; i < size; i++) {
    const orbitWay = balance > 0 ? -1 : 1;
    balance += orbitWay;
    // From its sides if it has any, one after another (with more drones than sides, next to each other). If not, from beside its nose, straight ahead.
    const way = sides ? turned(s.angle, toRadians(sides[(out + i) % sides.length])) : s.angle;
    const a = radians(way + orbitWay * (sides ? Math.floor(i / sides.length) * 0.4 : 0.6 + i * 0.2));
    const d: EveryField<Drone> = {
      id: world.nextId++,
      kind: 'drone',
      type: ab.drone,
      owner: s,
      ab,
      orbitWay,
      ...world.arena.pointFrom(s, a, s.r + 12),
      vx: 0,
      vy: 0,
      angle: way,
      r: ab.droneRadius ?? 7,
      mass: 2,
      crew: ab.droneCrew,
      life: ab.droneLifetime ?? 30,
      fireCd: 0.5 + i * 0.2,
      acc: 0,
      drain: 0,
      attached: null,
      alive: true,
      color: ab.color,
      returning: false,
      launcher: undefined,
      offX: undefined,
      offY: undefined,
      captives: undefined,
    };
    setCourse(d, way, ab.speed); // (from a standstill it would set off to the right of the arena, whichever way that is)
    if (ab.crewFromShip) s.crew -= ab.droneCrew;
    if (ab.drone === 'decoy') {
      // A decoy looks just like the ship and flies off ahead of it.
      Object.assign(d, {
        x: s.x,
        y: s.y,
        angle: s.angle,
        r: s.r,
        mass: s.mass,
        vx: s.vx + cos(s.angle) * ab.speed,
        vy: s.vy + sin(s.angle) * ab.speed,
      });
    }
    world.add(world.drones, d);
  }
  world.emit({ type: 'impact', x: s.x, y: s.y, color: ab.color });
}

/** A pulse all round the ship. It catches what was launched or burst as it went off too, and does what it does once every ship has attacked. */
function pulse(world: World, s: Ship, ab: AreaAbility): void {
  world.emit({ type: 'pulse', x: s.x, y: s.y, radius: ab.radius, color: ab.color, look: pulseLook(ab) });
  // (By the second round, shots let go to burst have burst.)
  afterTurns(world, () => sweepAway(world, s, ab), 2);
  if (ab.throwsKnives) throwKnives(world, s);
}

/** How a pulse is drawn: as it says, or else by what it does. */
function pulseLook(ab: AreaAbility): NonNullable<AreaAbility['look']> {
  if (ab.look) return ab.look;
  if (ab.subvert) return 'glyphs';
  if (ab.status?.kind === 'shutdown') return 'emp';
  return ab.destroysEnergyProjectiles ? 'deflector' : 'plain';
}

/** Does a circle of this radius round the ship touch it? */
const isWithin = (world: World, s: Ship, e: Body, radius: number): boolean =>
  world.arena.distance(s, e) <= radius + e.r;

/** A shot for an enemy that is out of range goes off beside the ship instead (flakAtHome): that destroys the enemy shots and drones near it, but not those on its hull. Returns whether it did. */
function flakAtHome(world: World, s: Ship, slot: Slot, ab: ProjectileAbility): boolean {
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
function throwKnives(world: World, s: Ship): void {
  for (const p of world.projectiles) {
    if (!p.alive || p.owner !== s || !p.orbit || p.launched) continue;
    const t = visibleQuarry(world, s, p);
    if (t) strikeAt(world, p, t);
  }
}

/** What a pulse does to everything near it. */
function sweepAway(world: World, s: Ship, ab: AreaAbility): void {
  for (const t of world.ships)
    if (t.alive && t.side !== s.side && shove(world, s, t, ab)) applyStatus(world, t, ab.status, ab.color);
  for (const a of world.solidAsteroids()) shove(world, s, a, ab, 0.5);
  const drones = world.drones.filter((d) => isExposed(d) && d.owner.side !== s.side),
    shots = world.projectiles.filter((p) => isLoose(p) && p.owner.side !== s.side);
  if (ab.subvert) {
    subvertCaught(world, s, ab, drones, shots);
    return;
  }
  for (const d of drones) shove(world, s, d, ab);
  for (const p of shots) {
    if (!isWithin(world, s, p, ab.radius)) continue;
    if (ab.destroysEnergyProjectiles && !p.gravity) {
      p.alive = false;
      world.emit({ type: 'fizzle', x: p.x, y: p.y, color: p.color });
    } else shove(world, s, p, ab);
  }
}

/** Push something that a pulse reaches straight away from the ship, `k` times as hard as the pulse does. False if it is out of reach, or dead centre. */
function shove(world: World, s: Ship, e: Body, ab: AreaAbility, k = 1): boolean {
  const dx = world.arena.dx(s, e),
    dy = world.arena.dy(s, e);
  const d = hypot(dx, dy);
  if (d === 0 || d > ab.radius + e.r) return false;
  kick(e, dx / d, dy / d, ab.push * k);
  return true;
}

/** An effector turns the drones and shots it reaches on a ship as it flies on from this step, pushed and all. (Two effectors turn each other's.) */
function subvertCaught(world: World, s: Ship, ab: AreaAbility, drones: Drone[], shots: Projectile[]): void {
  const reaches = (e: Body) => isWithin(world, s, e, ab.radius);
  const caught = { drones: drones.filter(reaches), shots: shots.filter(reaches) };
  afterTurns(world, () => {
    for (const d of caught.drones) if (d.alive) subvertDrone(world, s, d, ab);
    for (const p of caught.shots) if (isLoose(p) && !p.tether) subvertShot(world, s, p, ab);
  });
}

/** Effector: an enemy shot (but a claw, which is on its ship's chain) changes sides and turns on its maker, or just turns back if its maker is cloaked. */
export function subvertShot(world: World, s: Ship, p: Projectile, ab: AreaAbility): void {
  p.launcher ??= p.owner;
  p.owner = s;
  p.noFriendly = true;
  p.missed = null;
  if (p.orbit && !p.launched) p.launched = true;
  p.returning = false;
  p.returns = null;
  sendBack(world, s, p);
  p.color = ab.color;
  if (p.ability?.type === 'projectile' && !p.ability.lifetime) p.lifetime = 0; // (a knife that lasts for ever is only given a lifetime to strike)
  p.age = Math.min(p.age, p.lifetime * 0.5); // fresh legs for the trip back
  world.emit({ type: 'subvert', x: p.x, y: p.y, color: ab.color });
}

/** A shot that `s` has turned flies off from it at the enemy, or back the way it came if there is none to see. */
function sendBack(world: World, s: Ship, p: Projectile): void {
  const t = enemyToSeek(world, s, p);
  const sp = Math.max(hypot(p.vx - s.vx, p.vy - s.vy), p.speed || 0, 200);
  const a = t ? world.arena.bearing(p, t) : turned(courseOf(p), HALF_TURN);
  p.vx = s.vx + cos(a) * sp;
  p.vy = s.vy + sin(a) * sp;
  p.angle = a;
}

/** Effector: an enemy drone defects. A crewed one docks its crew with its new side. */
export function subvertDrone(world: World, s: Ship, d: Drone, ab: AreaAbility): void {
  d.launcher ??= d.owner;
  d.owner = s;
  d.attached = null;
  d.color = ab.color;
  world.emit({ type: 'subvert', x: d.x, y: d.y, color: d.color });
}
