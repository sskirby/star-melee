// Each ship's step: timers, energy, status effects, steering and thrust, the
// abilities it is using, and grapple lines.

import { degrees, normAngle, times, toRadians, turned, turnIn } from '../maths/angles.ts';
import {
  inverseMass,
  kick,
  limitSpeed,
  moveApart,
  pullPerDistance,
  speedAlong,
  speedOf,
  speedToward,
} from './motion.ts';
import { SLOTS } from '../config/abilities/index.ts';
import { endsOnRelease } from '../config/abilities/projectile.ts';
import { EMPTY_INPUT, TRAIL_STEP, afterTurns } from './common.ts';
import {
  continueSalvo,
  chargeBeam,
  chargeShot,
  useAbility,
  release,
  channel,
  isSwitchedOn,
  jump,
  jumpBack,
} from './abilities.ts';
import { updateGear } from './gear.ts';
import { fireBeam } from './beams.ts';
import { flagshipMultiplier } from './flagship.ts';
import { paceOf } from './fields.ts';
import { damageShip, endAll, isGuarded, settle } from './damage.ts';
import type { World } from './sim.ts';
import type {
  Ability,
  Color,
  Input,
  ProjectileAbility,
  Slot,
  StatMultipliers,
  StatusConfig,
  TetherConfig,
} from '../config/types.ts';
import type { Body, Moving, Ship, Target, Turns } from './entities.ts';
import { drain, rampUp } from '../maths/curves.ts';
import { cos, hypot, sin } from '../maths/trig.ts';

type Keys = Readonly<Partial<Input>>;

/**
 * Every ship's turn, in three parts: all of them move, then all switch on what they are switching on (shields, cloaks,
 * jumps...), then all attack. So an ability used in this step counts for the whole of it, whoever is player 1. A ship
 * destroyed by an attack still makes its own; one that corrosion ends as it moves does not.
 * What would spoil the ship's own shot (a jump, a cloak...) comes after it, if both keys are down.
 */
export function takeTurns(world: World, inputs: readonly (Keys | undefined)[]): void {
  const turns: Turns = {
    after: [],
    strikes: [],
    dying: new Set(),
    firstNew: world.nextId,
    wrecks: new Set(),
    chains: [],
  };
  world.turns = turns;
  const all = (part: (world: World, s: Ship, keys: Keys) => void) => {
    world.ships.forEach((s, i) => {
      if (s.alive) part(world, s, inputs[i] ?? EMPTY_INPUT);
    });
    settle(world, turns);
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
  updateDots(world, s);
  if (s.status.shutdown > 0) s.holdCharge = null; // a charge being built up drains away
  const input = obeyed(s, keys);
  steer(world, s, input);
  s.thrusting = !!input.thrust;
  if (s.thrusting) burnEngine(world, s, s, world.dt);
  flyOn(world, s, !s.buff?.ab.ignoreGravity);
  if (s.cfg.gear) updateGear(world, s);
  if (s.trail) recordTrail(world, s, s.trail);
}

/** What only has to run out on a ship has a step less to go, and ends if its time is up. (What does something as it goes on, such as a burst or a jump's spool, keeps its own time.) */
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

/** A jump drive that is spooling up has a step less to go, and jumps once it is ready. True if the ship jumped. */
function finishSpool(world: World, s: Ship): boolean {
  if (!s.spool) return false;
  s.spool.t -= world.dt;
  if (s.spool.t <= 0) {
    const { ab, back } = s.spool;
    s.spool = null;
    if (back) jumpBack(world, s, ab, back);
    else jump(world, s, ab, ab);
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

/** The second part: what changes the ship itself, or where it is. */
function switchOn(world: World, s: Ship, keys: Keys): void {
  const landed = finishSpool(world, s);
  const input = obeyed(s, keys);
  let used: Ability['type'] | null = null;
  for (const slot of SLOTS) {
    const ab = s.cfg[slot];
    if (!ab || !input[slot] || !isSwitchedOn(ab) || waitsForShot(s, slot, input) || rulesOut(used, ab.type)) continue;
    if (landed && ab.type === 'teleport' && ab.wayBack > 0) continue; // (its way back only opens, or closes, at the end of this step)
    if (useAbility(world, s, slot, justPressed(s, slot))) used = ab.type;
  }
}

/** Whether what this slot switches on would move, hide or change the ship while its key to attack is down too: then it fires first, from where it was. */
function waitsForShot(s: Ship, slot: Slot, input: Keys): boolean {
  const ab = s.cfg[slot]!,
    other: Slot = slot === 'primary' ? 'secondary' : 'primary',
    gun = s.cfg[other];
  return ab.type !== 'shield' && ab.type !== 'buff' && !!gun && !isSwitchedOn(gun) && !!input[other];
}

/** Whether a key went down in this step. */
export const justPressed = (s: Ship, slot: Slot) => !s.prev[slot] && !s.heldOver?.[slot];

/** The last part: everything that does something to others. */
function attack(world: World, s: Ship, keys: Keys): void {
  const input = obeyed(s, keys),
    pressing = swapped(s, keys);
  let after: { slot: Slot; pressed: boolean } | null = null;
  carryOnAttacks(world, s, input);
  for (const slot of SLOTS) {
    const ab = s.cfg[slot];
    if (!ab) continue;
    if (isSwitchedOn(ab)) {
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
    chargeShot(world, s, ab, slot, held);
  } else if (held && !s.heldShot[slot]) {
    // A shot that bursts or opens on release is one per press: holding the
    // key keeps that one flying instead of auto-repeating.
    if (useAbility(world, s, slot, pressed) && ab.type === 'projectile' && ab.burstOnRelease) s.heldShot[slot] = true;
  }
}

/** The key to an attack is up, or has just been let go: what was held for it ends. `pressing` is what the pilot presses, shut down or not. */
function letGoOfKey(world: World, s: Ship, slot: Slot, input: Keys, pressing: Keys): void {
  const ab = s.cfg[slot]!,
    held = !!input[slot];
  // (A shutdown lets go of the shot in flight, but a key still down after it doesn't fire another.)
  const down = ab.type === 'projectile' && endsOnRelease(ab) ? !!pressing[slot] : held;
  if (!down) s.heldShot[slot] = false;
  if (!held && !!s.prev[slot]) release(world, s, slot);
}

/** What waited for the ship's own shot is used after it. (Unless a hit destroys the ship or shuts it down first.) */
function useAfterShot(world: World, s: Ship, slot: Slot, pressed: boolean): void {
  afterTurns(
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

/** How hard `s`'s engine pushes when the ship is this far from the central body's centre: harder in the slingshot zone. */
export function engineThrust(world: World, s: Ship, distance: number): number {
  return s.cfg.thrust * statMultiplier(s, 'thrustMultiplier') * world.slingshotMultiplier('thrustMultiplier', distance);
}

/**
 * What `s`'s engine, burning along its nose for `dt` seconds, does to `body`:
 * the ship itself, or a copy of it that the computer pilot tries a move out on.
 */
export function burnEngine(world: World, s: Ship, body: Moving, dt: number): void {
  const distance = world.arena.distance(body, world.centralBody);
  const maxSpeed = s.cfg.maxSpeed * statMultiplier(s, 'maxSpeedMultiplier');
  const before = speedOf(body);
  kick(body, cos(s.angle), sin(s.angle), engineThrust(world, s, distance) * dt);
  // Thrust alone can't push past maxSpeed, but it can still steer, and never slows a
  // ship that gravity or a dive made faster. Inside the central body's slingshot zone
  // it may push further, so even a slow ship can dive, burn and climb out of a heavy body's pull.
  limitSpeed(body, Math.max(before, maxSpeed * world.slingshotMultiplier('maxSpeedMultiplier', distance)));
}

/** How steep a fall (the share of a ship's speed that is straight down) gets no extra pull in the slingshot zone. An orbit this uneven or less stays as it is. */
const ORBITING = 0.3;

/**
 * Moves a ship on by one step (of `dt` seconds), under gravity or not: the ship itself, or a copy of it in a forecast.
 * In the slingshot zone the central body pulls a ship harder while it falls, and as usual while it climbs, so a dive
 * leaves it faster than it came. The steeper the fall, the more of the extra it gets: a ship that circles gets none, or
 * each time round would add speed until it crashed or was flung out.
 */
export function flyOn(world: World, body: Moving, gravity: boolean, dt = world.dt): void {
  const extra = (world.game.centralBody.slingshot?.fallMultiplier ?? 1) - 1;
  if (gravity && extra && world.inSlingshotZone(body)) pullIntoDive(world, body, extra, dt);
  world.integrate(body, gravity, dt);
}

/** The pull on top of gravity's that a dive in the slingshot zone gets: `extra` times as much again for a fall straight down. */
function pullIntoDive(world: World, body: Moving, extra: number, dt: number): void {
  const dx = world.arena.dx(body, world.centralBody),
    dy = world.arena.dy(body, world.centralBody);
  const distance = hypot(dx, dy),
    falling = speedToward(body.vx, body.vy, dx, dy, distance);
  const steepness = falling > 0 ? (falling / speedOf(body) - ORBITING) / (1 - ORBITING) : 0;
  if (steepness > 0)
    kick(
      body,
      dx,
      dy,
      pullPerDistance(world.GM, distance * distance, world.game.physics.gravitySoftening) *
        extra *
        steepness *
        dt *
        paceOf(world, body),
    );
}

/** Buffs, a transformed mode, power-ups, limpets, boarders and the state of a flagship multiply a ship's thrust, top speed, turning and damage. */
export function statMultiplier(s: Ship, key: keyof StatMultipliers): number {
  let m = s.buff?.ab[key] ?? 1;
  if (s.mode) m *= s.modeAb?.[key] ?? 1;
  if (s.boost) m *= s.boost.what[key] ?? 1;
  if (s.limpets && key !== 'damageMultiplier') for (const { does } of s.limpets) m *= does[key];
  if (s.flagship) m *= flagshipMultiplier(s, key);
  if (s.towing !== undefined && key === 'turnMultiplier') m *= s.towing;
  return m;
}

/** How long a shot of this ability lasts if the ship fires it now (0 = until something destroys it): a transformed mode can change that. */
export function shotLifetime(s: Ship, ab: ProjectileAbility): number {
  return s.mode && s.modeAb ? ab.lifetime * s.modeAb.lifetimeMultiplier : ab.lifetime;
}

/** Damage over time (corrosion) ticking away on a ship. */
export function updateDots(world: World, s: Ship): void {
  if (!s.dots.length) return;
  for (const d of s.dots) {
    d.next -= world.dt;
    if (d.next <= 0) {
      d.next += d.interval;
      d.left--;
      damageShip(world, s, d.damage, s.x, s.y, null, undefined, false, 'corrosion');
      world.emit({ type: 'drain', id: s.id, x: s.x, y: s.y, color: d.color });
    }
  }
  s.dots = s.dots.filter((d) => d.left > 0);
}

/** Put a status effect ({ kind, duration }) on a ship that a hit got through to. */
export function applyStatus(world: World, at: Target, st: StatusConfig | null | undefined, color: Color): void {
  const t = at.kind === 'part' ? at.owner : at; // (what hits a part of the flagship works on all of it)
  if (!st || t.kind !== 'ship' || !t.alive || isGuarded(t)) return;
  t.status[st.kind] = Math.max(t.status[st.kind] ?? 0, st.duration);
  if (st.kind === 'shutdown') endAll(t); // it stops all it is doing
  world.emit({ type: 'status', id: t.id, kind: st.kind, x: t.x, y: t.y, color });
}

/** Attacks that play out over time go on for a step: charging beams, sweeps and bursts of shots. */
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

/** A grapple line from `owner` to `target`, reeled in over time. */
export function attachTether(world: World, owner: Ship, target: Ship, cfg: TetherConfig): void {
  if (owner.tether) return; // a second claw can't renew a hold that is still on
  owner.tether = {
    target,
    t: cfg.duration,
    reel: cfg.reelSpeed ?? 0,
    minLength: cfg.minLength ?? 0,
    length: Math.max(cfg.minLength ?? 0, world.arena.distance(owner, target)),
  };
  world.emit({ type: 'tether', id: owner.id, x: target.x, y: target.y });
}

/** The line can't stretch: when taut it stops the two drifting apart and reels them together. */
export function updateTether(world: World, s: Ship): void {
  const T = s.tether!,
    t = T.target;
  T.t -= world.dt;
  if (T.t <= 0 || !s.alive || !t.alive) {
    s.tether = null;
    world.emit({ type: 'snap', id: s.id, x: s.x, y: s.y });
    return;
  }
  T.length = Math.max(T.minLength, T.length - T.reel * world.dt);
  tighten(world, s, t, T.length, T.length > T.minLength ? -T.reel : 0);
}

/** A line of that length between two things: once taut, it pulls them together, and has them part no faster than `want` (closing in, if that is below 0). */
export function tighten(world: World, s: Body, t: Body, length: number, want: number): void {
  const dx = world.arena.dx(s, t),
    dy = world.arena.dy(s, t);
  const d = hypot(dx, dy);
  if (d <= length || d === 0) return;
  const nx = dx / d,
    ny = dy / d;
  const ia = inverseMass(s),
    ib = inverseMass(t),
    tot = ia + ib;
  const over = (d - length) * 0.5; // ease back to length over a few steps
  moveApart(world.arena, s, t, nx, ny, -over, ia / tot, ib / tot);
  // Relative speed along the line: positive means drifting apart. Reeling wants them closing.
  const sep = speedAlong(t, s, nx, ny);
  if (sep <= want) return;
  const impulse = (sep - want) / tot;
  kick(s, nx, ny, impulse * ia);
  kick(t, nx, ny, -impulse * ib);
}

export function decloak(world: World, s: Ship): void {
  if (s.cloak <= 0) return;
  s.cloak = 0;
  world.emit({ type: 'decloak', id: s.id, x: s.x, y: s.y });
}
