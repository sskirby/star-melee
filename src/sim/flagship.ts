// The Dominion's flagship (FittedShip.flagship): a ship several times the size of the others, in parts. Its middle is a
// ship like any other, which its pilot flies, and round that are five parts with armour of their own: two gun batteries,
// a nose gun, a hangar and the engines. Shooting one off takes away what it does, and some of the crew.
//
// The fight has three phases. In the first the flagship is behind its shield for as long as it has escorts, and only its
// nose gun fires. In the second the shield is down and all its guns fire. Once it is badly damaged, the shield comes back
// for a moment, and then it launches fighters from its hangar, if that is still there, and tries to ram.

import { degrees, normAngle, times, toRadians, turned, turnIn, within, type Radians } from '../maths/angles.ts';
import { drain } from '../maths/curves.ts';
import { aimAgainstDrift, pointAheadAndLeft, turnToward } from './motion.ts';
import { Ray } from './ray.ts';
import { cos, hypot, sin } from '../maths/trig.ts';
import { shootAlong } from './beams.ts';
import { bounce } from './collisions.ts';
import { clearLength, isCloaked } from './common.ts';
import { damageShip, isGuarded } from './damage.ts';
import { lastFlown } from './gates.ts';
import { spawnProjectile } from './projectiles.ts';
import { summon } from './abilities.ts';
import type { World } from './world.ts';
import type { Part, PartKind, Point, Ship, SolidBody, Target } from './entities.ts';
import type { FlagshipFit, StatMultipliers, SummonAbility } from '../config/types.ts';

/** Where a part is on the hull: ahead of the flagship's middle and to its left, and how big, as shares of the hull's `size` (src/render/models/hulls/flagship.ts draws them there). `faces`: the middle of what a battery can fire at, in degrees from the nose. */
interface Spot {
  kind: PartKind;
  x: number;
  y: number;
  r: number;
  faces?: number;
}
export const PARTS = {
  nose: { kind: 'nose', x: 0.82, y: 0, r: 0.22 },
  hangar: { kind: 'hangar', x: 0.46, y: 0, r: 0.25 },
  port: { kind: 'battery', x: -0.48, y: 0.43, r: 0.25, faces: 75 },
  starboard: { kind: 'battery', x: -0.48, y: -0.43, r: 0.25, faces: -75 },
  engines: { kind: 'engines', x: -0.64, y: 0, r: 0.23 },
} satisfies Record<string, Spot>;
export type PartName = keyof typeof PARTS;
export const PART_NAMES = Object.keys(PARTS) as PartName[];
/** How far the hull reaches from its middle, as a share of its `size`: to the tip of the nose. */
export const HULL_REACH = 1.25;
/** How far behind its middle the hull ends. */
export const STERN = 0.75;

/** How far to each side of the way it faces a battery can fire: it can't hit what is right behind the flagship. */
const BATTERY_ARC = toRadians(degrees(85));
/** The nose gun starts to aim once it points this close to its target. */
const ON_TARGET = toRadians(degrees(6));
/** Seconds between two rams that hurt: the hull has many places to bump into. */
const RAM_EVERY = 0.8;
/** The shield is kept this many seconds from running out while there are escorts. */
const HELD_UP = 1;

/** How far the ship's hull reaches from its middle: for most, its radius. */
export const hullReach = (s: Ship): number => (s.cfg.flagship ? s.cfg.flagship.size * HULL_REACH : s.r);

/** Is this the flagship, behind its shield for as long as it has escorts? */
export const isBehindEscorts = (s: Ship): boolean => s.flagship?.phase === 1;

/** How many ships of its side still fight or have yet to come, but for itself. */
export function escortsLeft(world: World, s: Ship): number {
  const side = world.ships.filter((o) => o.side === s.side);
  if (side.length < 2) return 0; // (no seat for them while it flies)
  return (
    side.filter((o) => o !== s && o.alive).length + Math.max(0, world.fleets[s.player].length - 1 - lastFlown(side))
  );
}

/** The parts that a flagship still has. */
export const partsOf = (world: World, s: Ship): Part[] => world.parts.filter((p) => p.alive && p.owner === s);
const has = (s: Ship, name: PartName): boolean => !s.flagship!.lost.includes(name);

/** What something here on a ship's hull sits on, all in the ship's own frame: the part of a flagship that it touches, or else the ship. */
export function middleUnder(s: Ship, { x, y, r }: Point & { r: number }): Point & { r: number } {
  let under = { x: 0, y: 0, r: s.r },
    nearest = Infinity;
  if (!s.flagship) return under;
  const { size } = s.cfg.flagship!;
  for (const name of PART_NAMES) {
    const part = PARTS[name],
      px = part.x * size,
      py = part.y * size,
      pr = part.r * size,
      d = hypot(x - px, y - py);
    if (has(s, name) && d < pr + r && d / pr < nearest) {
      nearest = d / pr;
      under = { x: px, y: py, r: pr };
    }
  }
  return under;
}

/** Give a new flagship its parts. */
export function fitFlagship(world: World, s: Ship): void {
  const { hp, size } = s.cfg.flagship!;
  s.flagship = { phase: 1, lost: [], launch: 0, ram: 0 };
  for (const name of PART_NAMES) {
    const { kind, r } = PARTS[name];
    world.add(world.parts, {
      id: world.nextId++,
      kind: 'part',
      name,
      side: s.side,
      owner: s,
      angle: s.angle,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      r: r * size,
      mass: 0,
      alive: true,
      hp: hp[kind],
      maxHp: hp[kind],
      aim: 0,
      rest: 1,
    });
  }
  moveParts(world);
}

/** Put every part where its flagship has it now. */
export function moveParts(world: World): void {
  for (const p of world.parts) {
    const { owner: s, name } = p,
      size = s.cfg.flagship!.size;
    const at = pointAheadAndLeft(s, s.angle, PARTS[name].x * size, PARTS[name].y * size);
    world.arena.place(p, at.x, at.y);
    p.vx = s.vx;
    p.vy = s.vy;
  }
}

/** One step of every flagship, once the ships have moved: its phases, its guns and its hangar. */
export function advanceFlagships(world: World): void {
  for (const s of world.ships) if (s.alive && s.cfg.flagship && !s.flagship) fitFlagship(world, s);
  moveParts(world);
  for (const s of world.ships) {
    if (!s.alive || !s.flagship) continue;
    s.flagship.ram = drain(s.flagship.ram, world.dt);
    changePhase(world, s);
    if (s.status.shutdown > 0) {
      for (const p of partsOf(world, s)) p.aim = 0;
      continue;
    }
    for (const p of partsOf(world, s)) {
      const { kind } = PARTS[p.name];
      if (kind === 'nose' && s.flagship.phase < 3) aimNose(world, s, p);
      else if (kind === 'nose') p.aim = 0;
      else if (kind === 'battery' && s.flagship.phase > 1) fireBattery(world, s, p);
      else if (kind === 'hangar' && s.flagship.phase === 3) launchFighters(world, s);
    }
  }
}

function changePhase(world: World, s: Ship): void {
  const f = s.flagship!,
    { rage } = s.cfg.flagship!;
  if (f.phase === 1) {
    if (escortsLeft(world, s)) {
      s.shield = Math.max(s.shield, HELD_UP);
      return;
    }
    f.phase = 2;
    s.shield = 0;
    burstOut(world, s);
  }
  if (f.phase === 2 && s.crew <= s.cfg.crew * rage.crewShare) {
    f.phase = 3;
    s.shield = Math.max(s.shield, rage.shieldSeconds);
    burstOut(world, s);
  }
}

/** A ripple over the whole hull, for all to see that a new phase has begun. It does nothing. */
const burstOut = (world: World, s: Ship): void =>
  world.emit({
    type: 'pulse',
    x: s.x,
    y: s.y,
    radius: hullReach(s) * 1.6,
    color: s.cfg.flagship!.nose.color,
    look: 'deflector',
  });

/** The nearest enemy that this part can see, if its gun turns no further than `arc` from `middle`. */
function targetOf(world: World, p: Part, middle: Radians, arc: number, range: number): Ship | null {
  let best: Ship | null = null,
    nearest = range;
  for (const t of world.ships) {
    if (!t.alive || t.side === p.side || isCloaked(t) || !within(normAngle(world.arena.bearing(p, t) - middle), arc))
      continue;
    const d = world.arena.distance(p, t) - t.r;
    if (d < nearest) {
      nearest = d;
      best = t;
    }
  }
  return best;
}

/** The nose gun follows an enemy that is ahead, shows where it will fire for a while, and then fires a heavy beam there. */
function aimNose(world: World, s: Ship, p: Part): void {
  const { nose } = s.cfg.flagship!,
    { dt } = world,
    arc = toRadians(times(nose.arc, 0.5));
  const foe = targetOf(world, p, s.angle, arc, nose.range);
  const wanted = foe ? world.arena.bearing(p, foe) : p.aim > 0 ? p.angle : s.angle; // (once it aims it fires, whoever has got away)
  const off = normAngle(wanted - p.angle);
  p.angle = turnToward(p.angle, wanted, turnIn(p.aim > 0 ? nose.aimTurnRate : nose.turnRate, dt));
  keepInArc(p, s.angle, arc);
  if (p.aim > 0) {
    aimNoseThenFire(world, s, p);
    return;
  }
  p.rest = drain(p.rest, dt);
  if (p.rest > 0 || !foe || !within(off, ON_TARGET) || s.energy < nose.energyCost) return;
  world.useEnergy(s, nose.energyCost);
  p.aim = nose.aimSeconds;
}

/** A gun turns no further than `arc` from `middle`, also as the ship turns under it. */
function keepInArc(p: Part, middle: Radians, arc: Radians): void {
  const swung = normAngle(p.angle - middle);
  if (!within(swung, arc)) p.angle = turned(middle, times(arc, Math.sign(swung)));
}

/** The nose gun shows where it will fire, and then fires there. */
function aimNoseThenFire(world: World, s: Ship, p: Part): void {
  p.aim = drain(p.aim, world.dt);
  if (p.aim > 0) return;
  const { damage, range, width, color, restSeconds } = s.cfg.flagship!.nose;
  p.rest = restSeconds;
  shootAlong(world, s, { damage, range, width, color, look: 'ion', pierces: false }, partLine(world, p), p.angle);
}

/** The line that the nose gun's beam would go along now, from its muzzle. */
export const partLine = (world: World, p: Part): Ray =>
  new Ray(world.arena, p.x + cos(p.angle) * p.r, p.y + sin(p.angle) * p.r, p.angle);
/** How far that beam gets: the central body stops it. */
export const partReach = (world: World, p: Part): number => {
  const { range } = p.owner.cfg.flagship!.nose;
  return clearLength(world, partLine(world, p), range);
};
/** Could that beam hit a thing here, with `room` round it? */
export const isInNoseLine = (world: World, p: Part, { x, y, r }: Point & { r: number }, room: number): boolean =>
  p.alive &&
  p.aim > 0 &&
  partLine(world, p).entry({ x, y }, r + p.owner.cfg.flagship!.nose.width / 2 + room, partReach(world, p)) !== null;

/** A battery fires a fan of bolts at the nearest enemy on its side of the ship. */
function fireBattery(world: World, s: Ship, p: Part): void {
  const { battery: b } = s.cfg.flagship!,
    middle = facingOf(s, p);
  const foe = targetOf(world, p, middle, BATTERY_ARC, b.range);
  p.rest = drain(p.rest, world.dt);
  p.angle = foe
    ? aimAgainstDrift(world.arena.dx(p, foe), world.arena.dy(p, foe), s.vx - foe.vx, s.vy - foe.vy, b.speed)
    : middle;
  if (!foe || p.rest > 0 || s.energy < b.energyCost) return;
  world.useEnergy(s, b.energyCost);
  p.rest = b.every;
  fireFan(world, s, p);
}

/** The middle of what a battery can fire at. */
const facingOf = (s: Ship, p: Part): Radians => turned(s.angle, toRadians(degrees(PARTS[p.name as 'port'].faces)));

/** A battery's bolts, spread round the way it points. */
function fireFan(world: World, s: Ship, p: Part): void {
  const { battery: b } = s.cfg.flagship!;
  for (let i = 0; i < b.shots; i++) {
    const a = turned(p.angle, times(toRadians(b.spread), b.shots > 1 ? i / (b.shots - 1) - 0.5 : 0));
    spawnProjectile(world, s, {
      ...world.arena.pointFrom(p, a, p.r * 0.6),
      angle: a,
      speed: b.speed,
      vx: s.vx,
      vy: s.vy,
      noFriendly: true,
      ab: {
        damage: b.damage,
        radius: 4,
        lifetime: b.range / b.speed,
        color: b.color,
        look: 'bolt',
        gravity: false,
        mass: 0,
      },
    });
  }
  world.emit({ type: 'ability', id: s.id, slot: 'primary', ability: 'projectile', look: 'bolt' });
}

/** What the hangar launches, as an ability: this many fighters at once. */
function fighters(
  { hangar: { crew, seconds, speed, turnRate, damage, fireCooldown, color } }: FlagshipFit,
  count: number,
): SummonAbility {
  return {
    type: 'summon',
    energyCost: 0,
    drone: 'fighter',
    count,
    maxActive: 0,
    droneCrew: crew,
    droneLifetime: seconds,
    droneRadius: 7,
    speed,
    turnRate,
    damage,
    fireCooldown,
    drainPerSecond: 0,
    drainTotal: 0,
    crewPerSecond: 0,
    boardTime: 0,
    captives: false,
    crewFromShip: false,
    recall: false,
    color,
  };
}

function launchFighters(world: World, s: Ship): void {
  const f = s.flagship!,
    { hangar } = s.cfg.flagship!;
  f.launch = drain(f.launch, world.dt);
  if (f.launch > 0) return;
  f.launch = hangar.every;
  const count = Math.min(hangar.count, hangar.maxActive - countFighters(world, s));
  if (count > 0) summon(world, s, fighters(s.cfg.flagship!, count));
}

/** How many fighters it has out. (Those that were turned are the enemy's.) */
const countFighters = (world: World, s: Ship): number =>
  world.drones.filter((d) => d.alive && d.type === 'fighter' && d.owner === s).length;

/** Is this the flagship or a part of it, while its escorts keep its shield up? Nothing that aims by itself aims at it then. */
export const isShieldedHull = (t: { kind: string }): boolean =>
  t.kind === 'ship' ? isBehindEscorts(t as Ship) : t.kind === 'part' && isBehindEscorts((t as Part).owner);

/** Which hull a thing belongs to, by its id: a part to its flagship. Whatever hits an area, pierces or arcs hurts a hull once, however many parts it has. */
export const hullId = (t: { kind?: string; id?: number }): number | undefined =>
  t.kind === 'part' ? (t as Part).owner.id : t.id;

/** These things without those of a flagship's middle and parts that something at `at` is further from than another: it hits the nearest. */
export function oncePerHull<T extends Target>(world: World, at: Point, things: T[]): T[] {
  if (!world.parts.length) return things;
  const far = (t: T) => world.arena.distance(at, t) - t.r;
  return things.filter(
    (t) =>
      !things.some(
        (o) => o !== t && hullId(o) === hullId(t) && (far(o) < far(t) || (far(o) === far(t) && o.id < t.id)),
      ),
  );
}

/** How fast a ship is pushed out that has got in among the parts. */
const PUSHED_OUT = 260;
/** That is, this deep in one of them, in its own radii. */
const DEEP = 0.4;
/** Is this ship inside the flagship's hull, as after a blink? Its middle and its parts would push it to and fro for ever. */
export const isInHull = (world: World, o: Ship, s: Ship): boolean =>
  !!s.flagship &&
  o !== s &&
  world.parts.some((p) => p.alive && p.owner === s && world.arena.distance(o, p) < p.r + o.r * DEEP);
/** Send it out of there, straight away from the middle. */
export function pushOut(world: World, o: Ship, s: Ship): void {
  const out = world.arena.bearing(s, o);
  o.vx = s.vx + cos(out) * PUSHED_OUT;
  o.vy = s.vy + sin(out) * PUSHED_OUT;
}

/** A part that runs out of armour is gone, with some of the crew. */
export function damagePart(world: World, p: Part, amount: number, from: Ship | null = null): void {
  const { owner: s } = p;
  if (!p.alive || !s.alive) return;
  p.hp -= amount;
  if (p.hp > 0) return;
  p.alive = false;
  s.flagship!.lost.push(p.name);
  world.turns?.wrecks.add(p);
  world.emit({ type: 'explosion', x: p.x, y: p.y, size: p.r * 4, color: s.cfg.model.engine, what: 'ship' });
  damageShip(world, s, s.cfg.flagship!.crewPerPart, p.x, p.y, null, undefined, false, from);
}

/** Whether anything can hurt it: not behind the flagship's shield. */
export const isPartGuarded = (p: Part): boolean => isGuarded(p.owner);

/** What is left of the flagship goes up with it. */
export function endParts(world: World): void {
  for (const p of world.parts) {
    if (!p.alive || p.owner.alive) continue;
    p.alive = false;
    world.emit({ type: 'explosion', x: p.x, y: p.y, size: p.r * 4, color: p.owner.cfg.model.engine, what: 'ship' });
  }
}

/** What losing its engines, and being desperate, does to how a flagship flies. */
export function flagshipMultiplier(s: Ship, key: keyof StatMultipliers): number {
  const { crippled, rage } = s.cfg.flagship!,
    engines = has(s, 'engines');
  if (key === 'thrustMultiplier') return engines ? (s.flagship!.phase === 3 ? rage.thrust : 1) : crippled.thrust;
  if (key === 'maxSpeedMultiplier') return engines && s.flagship!.phase === 3 ? rage.maxSpeed : 1;
  if (key === 'turnMultiplier') return engines ? 1 : crippled.turnRate;
  return 1;
}

/** What a flagship does to a ship it runs into, on top of the knock: nothing until it is desperate. */
export function flagshipRam(s: Ship): number {
  if (s.flagship?.phase !== 3 || s.flagship.ram > 0) return 0;
  return s.cfg.flagship!.rage.ramDamage;
}
/** It has just done so. */
export function spendFlagshipRam(s: Ship): void {
  if (s.flagship) s.flagship.ram = RAM_EVERY;
}

/** Does this touch the ship's hull: the ship itself, or any part it still has? */
export const touchesHull = (world: World, e: Point & { r: number }, s: Ship): boolean =>
  world.arena.touching(e, s) || (!!s.flagship && partsOf(world, s).some((p) => world.arena.touching(e, p)));

/** A flagship's parts hold it off the central body or a singularity too, wherever its middle is. */
export function partsOffBody(world: World, body: SolidBody, restitution: number): void {
  for (const p of world.parts) {
    if (!p.alive || !world.arena.touching(p, body)) continue;
    const { owner: s } = p,
      was = { x: p.x, y: p.y },
      whole: Part = { ...p, mass: s.mass, vx: s.vx, vy: s.vy };
    bounce(world, whole, body, restitution);
    world.arena.shift(s, world.arena.dx(was, whole), world.arena.dy(was, whole));
    s.vx = whole.vx;
    s.vy = whole.vy;
    moveParts(world);
  }
}
