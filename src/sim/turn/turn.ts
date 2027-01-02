// The ships' turns in a step: each one's timers, energy, steering and flight, then the abilities its pilot asks for.

import { SLOTS } from '../../config/abilities/index.ts';
import { endsOnRelease } from '../../config/abilities/projectile.ts';
import type { Ability, Input, Slot } from '../../config/types.ts';
import { degrees, normAngle, times, toRadians, turnIn, turned } from '../../maths/angles.ts';
import { drain, rampUp } from '../../maths/curves.ts';
import type { Ship } from '../world/entities.ts';
import { onceAllHaveActed, newTurns, settle } from '../world/turns.ts';
import type { World } from '../world/world.ts';
import { burnEngine, flyOn, statMultiplier } from '../ship/engine.ts';
import { EMPTY_INPUT, TRAIL_STEP } from '../ship/new-ship.ts';
import { corrode, decloak } from '../ship/status.ts';
import { fireBeam } from '../beam/beam.ts';
import { chargeBeam } from '../abilities/beam.ts';
import { channel } from '../abilities/channel.ts';
import { advanceGear } from '../abilities/gear.ts';
import { chargeProjectile, continueSalvo } from '../abilities/projectile.ts';
import { teleport, teleportBack } from '../abilities/teleport.ts';
import { changesShip, justPressed, release, useAbility } from '../abilities/use.ts';

type Keys = Readonly<Partial<Input>>;

/**
 * Every ship's turn, in three parts: all of them move, then all switch on what they are switching on (shields, cloaks,
 * teleports...), then all attack. So an ability used in this step counts for the whole of it, whoever is player 1. A ship
 * destroyed by an attack still makes its own; one that corrosion ends as it moves does not.
 * What would spoil the ship's own shot (a teleport, a cloak...) comes after it, if both keys are down.
 */
export function takeTurns(world: World, inputs: readonly (Keys | undefined)[]): void {
  const turns = newTurns(world, []);
  world.turns = turns;
  const all = (part: (world: World, s: Ship, keys: Keys) => void) => {
    world.ships.forEach((s, i) => {
      if (s.alive) part(world, s, inputs[i] ?? EMPTY_INPUT);
    });
    settle(turns);
  };
  all(moveShip);
  all(switchOn);
  const strikes = turns.strikes!;
  turns.strikes = null;
  for (const strike of strikes) strike();
  all(attack);
  world.turns = null;
}

/** What the ship obeys of its pilot's keys: status effects scramble or cut them. */
const obeyed = (s: Ship, keys: Keys): Keys => (s.status.shutdown > 0 ? EMPTY_INPUT : swapped(s, keys));

/** The keys as a status effect has them mixed up. */
function swapped({ status }: Ship, keys: Keys): Keys {
  if (status.scramble > 0)
    return { ...keys, left: keys.right, right: keys.left, primary: keys.secondary, secondary: keys.primary };
  return status.invert > 0 ? { ...keys, left: keys.right, right: keys.left } : keys;
}

const STATUSES = Object.keys({
  invert: 0,
  scramble: 0,
  freeze: 0,
  shutdown: 0,
} satisfies Ship['status']) as (keyof Ship['status'])[];

/** The first part of a ship's turn: its timers, damage over time, steering, thrust and flight. */
function moveShip(world: World, s: Ship, keys: Keys): void {
  runDownTimers(world, s);
  regainEnergy(world, s);
  corrode(world, s);
  if (s.status.shutdown > 0) s.holdCharge = null; // a charge being built up drains away
  const input = obeyed(s, keys);
  steer(world, s, input);
  s.thrusting = !!input.thrust;
  if (s.thrusting) burnEngine(world, s, s, world.dt);
  flyOn(world, s, { gravity: !s.buff?.ab.ignoreGravity });
  if (s.cfg.gear) advanceGear(world, s);
  if (s.trail) recordTrail(world, s, s.trail);
}

/** What only has to run out on a ship has a step less to go, and ends if its time is up. (What does something as it goes on, such as a salvo or a teleport's spool, keeps its own time.) */
function runDownTimers(world: World, s: Ship): void {
  const { dt } = world;
  s.cd.primary = drain(s.cd.primary, dt);
  s.cd.secondary = drain(s.cd.secondary, dt);
  s.shield = drain(s.shield, dt);
  s.invuln = drain(s.invuln, dt);
  s.arriving = drain(s.arriving, dt);
  s.centralBodyHitCooldown = drain(s.centralBodyHitCooldown, dt);
  s.wallHitCooldown = drain(s.wallHitCooldown, dt);
  if (s.burnCooldown) s.burnCooldown = drain(s.burnCooldown, dt);
  for (const k of STATUSES) s.status[k] = drain(s.status[k], dt);
  if (s.boost && (s.boost.t -= dt) <= 0) s.boost = null;
  if (s.buff && (s.buff.t -= dt) <= 0) s.buff = null;
  if (s.cloak > 0 && (s.cloak -= dt) <= 0) {
    s.cloak = 0.0001; // (decloak only takes off one that is on)
    decloak(world, s);
  }
}

/** The battery charges, faster with some power-ups. */
function regainEnergy(world: World, s: Ship): void {
  const { max, regenPerSecond } = s.cfg.energy;
  s.energy = Math.min(max, s.energy + regenPerSecond * (s.boost?.what.regenMultiplier ?? 1) * world.dt);
}

/** Turn the ship the way its pilot steers, unless its helm is locked. */
function steer(world: World, s: Ship, input: Keys): void {
  const way = s.status.freeze > 0 ? 0 : (input.left ? 1 : 0) - (input.right ? 1 : 0);
  s.angle = normAngle(
    s.angle + turnIn(times(times(s.cfg.turnRate, way), statMultiplier(s, 'turnMultiplier')), world.dt),
  );
}

/** Note where the ship is every TRAIL_STEP seconds, for a rewind to go back to. */
function recordTrail(world: World, s: Ship, trail: NonNullable<Ship['trail']>): void {
  s.trailTimer -= world.dt;
  if (s.trailTimer > 0) return;
  s.trailTimer += TRAIL_STEP;
  trail.push([s.x, s.y, s.vx, s.vy, s.angle]);
  if (trail.length > s.trailMax) trail.shift();
}

/** The second part: what changes the ship itself, or where it is. */
function switchOn(world: World, s: Ship, keys: Keys): void {
  const landed = runSpool(world, s);
  const input = obeyed(s, keys);
  let used: Ability['type'] | null = null;
  for (const slot of SLOTS) {
    const ab = s.cfg[slot];
    if (!ab || !input[slot] || !changesShip(ab) || waitsForShot(s, slot, input) || rulesOut(used, ab.type)) continue;
    if (landed && ab.type === 'teleport' && ab.wayBack > 0) continue; // (its way back only opens, or closes, at the end of this step)
    if (useAbility(world, s, slot, justPressed(s, slot))) used = ab.type;
  }
}

/** A teleport drive that is spooling up has a step less to go, and teleports once it is ready. True if the ship teleported. */
function runSpool(world: World, s: Ship): boolean {
  if (!s.spool) return false;
  s.spool.t -= world.dt;
  if (s.spool.t <= 0) {
    const { ab, back } = s.spool;
    s.spool = null;
    if (back) teleportBack(world, s, ab, back);
    else teleport(world, s, ab, ab);
    return true;
  }
  return false;
}

/**
 * Whether what one key has switched on in this step (`used`) leaves the other no room for `type`. (What the first does
 * counts only once both ships are done, so this is judged as the keys are read.)
 */
const rulesOut = (used: Ability['type'] | null, type: Ability['type']): boolean =>
  !!used && (used === 'teleport' || used === type);

/** Whether what this slot switches on would move, hide or change the ship while its key to attack is down too: then it fires first, from where it was. */
function waitsForShot(s: Ship, slot: Slot, input: Keys): boolean {
  const ab = s.cfg[slot]!,
    other: Slot = slot === 'primary' ? 'secondary' : 'primary',
    gun = s.cfg[other];
  return ab.type !== 'shield' && ab.type !== 'buff' && !!gun && !changesShip(gun) && !!input[other];
}

/** The last part: everything that does something to others. */
function attack(world: World, s: Ship, keys: Keys): void {
  const input = obeyed(s, keys),
    pressing = swapped(s, keys);
  let after: { slot: Slot; pressed: boolean } | null = null;
  carryOnAttacks(world, s, input);
  for (const slot of SLOTS) {
    const ab = s.cfg[slot];
    if (!ab) continue;
    if (changesShip(ab)) {
      if (input[slot] && waitsForShot(s, slot, input)) after = { slot, pressed: justPressed(s, slot) };
      continue;
    }
    pressAttack(world, s, slot, ab, input);
    letGoOfKey(world, s, slot, input, pressing);
  }
  if (after) useAfterShot(world, s, after.slot, after.pressed);
  rememberKeys(s, input, pressing);
}

/** What the key to an attack does in this step, held or not: its ability runs, charges or is used. */
function pressAttack(world: World, s: Ship, slot: Slot, ab: Ability, input: Keys): void {
  const held = !!input[slot],
    pressed = held && justPressed(s, slot);
  if (ab.type === 'channel') {
    // One held ability at a time: while both keys are down, the primary's.
    const waits = slot === 'secondary' && s.cfg.primary?.type === 'channel' && !!input.primary;
    channel(world, s, ab, slot, held && !waits, pressed);
  } else if (ab.type === 'projectile' && ab.holdCharge) {
    chargeProjectile(world, s, ab, slot, held);
  } else if (held && !s.heldProjectile[slot]) {
    // A projectile that bursts or opens on release is one per press: holding the
    // key keeps that one flying instead of auto-repeating.
    if (useAbility(world, s, slot, pressed) && ab.type === 'projectile' && ab.burstOnRelease)
      s.heldProjectile[slot] = true;
  }
}

/** The key to an attack is up, or has just been let go: what was held for it ends. `pressing` is what the pilot presses, shut down or not. */
function letGoOfKey(world: World, s: Ship, slot: Slot, input: Keys, pressing: Keys): void {
  const ab = s.cfg[slot]!,
    held = !!input[slot];
  // (A shutdown lets go of the projectile in flight, but a key still down after it doesn't fire another.)
  const down = ab.type === 'projectile' && endsOnRelease(ab) ? !!pressing[slot] : held;
  if (!down) s.heldProjectile[slot] = false;
  if (!held && !!s.prev[slot]) release(world, s, slot);
}

/** What waited for the ship's own shot is used after it. (Unless a hit destroys the ship or shuts it down first.) */
function useAfterShot(world: World, s: Ship, slot: Slot, pressed: boolean): void {
  onceAllHaveActed(
    world,
    () => {
      if (s.alive && s.status.shutdown <= 0) useAbility(world, s, slot, pressed);
    },
    4,
  );
}

/** Keep what the keys were in this step, to tell a new press by in the next. */
function rememberKeys(s: Ship, input: Keys, pressing: Keys): void {
  // A shutdown lets go of every key for the pilot. One that was down before it and still is hasn't been pressed anew.
  const heldOver = (slot: Slot) => !!pressing[slot] && (!!s.prev[slot] || !!s.heldOver?.[slot]);
  s.heldOver = s.status.shutdown > 0 ? { primary: heldOver('primary'), secondary: heldOver('secondary') } : null;
  s.prev = { ...input };
}

/** Attacks that play out over time go on for a step: charging beams, sweeps and salvos. */
export function carryOnAttacks(world: World, s: Ship, input: Keys): void {
  chargeBeam(world, s, !!s.charging && !!input[s.charging.slot]);
  if (s.sweep) sweepBeam(world, s, s.sweep);
  for (const slot of SLOTS) continueSalvo(world, s, slot);
}

/** A sweeping beam swings on across its arc, from one side of the nose to the other, and ends there. */
function sweepBeam(world: World, s: Ship, sw: NonNullable<Ship['sweep']>): void {
  const dt = world.dt;
  sw.t += dt;
  const k = rampUp(sw.t, sw.ab.sweepTime);
  const angle = turned(s.angle, toRadians(degrees(sw.ab.sweepArc / 2 - sw.ab.sweepArc * k)));
  fireBeam(world, s, sw.ab, sw.off ? turned(angle, sw.off) : angle, {
    hitSet: sw.hit,
    visualDuration: dt * 2.5,
    mult: sw.mult,
  });
  if (k >= 1) s.sweep = null;
}
