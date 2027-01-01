// The hull of the Dominion's flagship (FittedShip.flagship): five parts with armour of their own round a middle that is a ship like any other.
// Shooting one off takes away what it does, and some of the crew. How it fights: src/sim/turn/flagship.ts.

import type { StatMultipliers } from '../../config/types.ts';
import { cos, hypot, sin } from '../../maths/trig.ts';
import { pointAheadAndLeft } from '../space/motion.ts';
import type { Point } from '../space/motion.ts';
import { bounce, escortsLeft, isBehindEscorts } from '../world/bodies.ts';
import type { Part, Ship, SolidBody } from '../world/entities.ts';
import { PARTS, PART_NAMES } from '../world/parts.ts';
import type { PartName } from '../world/parts.ts';
import type { World } from '../world/world.ts';
import { damageShip, isGuarded } from './hull.ts';

/** How far the hull reaches from its middle, as a share of its `size`: to the tip of the nose. */
export const HULL_REACH = 1.25;

/** Seconds between two rams that hurt: the hull has many places to bump into. */
const RAM_EVERY = 0.8;
/** The shield is kept this many seconds from running out while there are escorts. */
const HELD_UP = 1;

/** How far the ship's hull reaches from its middle: for most, its radius. */
export const hullReach = (s: Ship): number => (s.cfg.flagship ? s.cfg.flagship.size * HULL_REACH : s.r);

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

export function changePhase(world: World, s: Ship): void {
  const f = s.flagship!,
    { rage } = s.cfg.flagship!;
  if (f.phase === 1) {
    if (escortsLeft(world, s)) {
      s.shield = Math.max(s.shield, HELD_UP);
      return;
    }
    f.phase = 2;
    s.shield = 0;
    rippleOut(world, s);
  }
  if (f.phase === 2 && s.crew <= s.cfg.crew * rage.crewShare) {
    f.phase = 3;
    s.shield = Math.max(s.shield, rage.shieldSeconds);
    rippleOut(world, s);
  }
}

/** A ripple over the whole hull, for all to see that a new phase has begun. It does nothing. */
const rippleOut = (world: World, s: Ship): void =>
  world.emit({
    type: 'pulse',
    x: s.x,
    y: s.y,
    radius: hullReach(s) * 1.6,
    color: s.cfg.flagship!.nose.color,
    look: 'deflector',
  });

/** Is this the flagship or a part of it, while its escorts keep its shield up? Nothing that aims by itself aims at it then. */
export const isShieldedHull = (t: { kind: string }): boolean =>
  t.kind === 'ship' ? isBehindEscorts(t as Ship) : t.kind === 'part' && isBehindEscorts((t as Part).owner);

/** How fast a ship is pushed out that has got in among the parts. */
const PUSHED_OUT = 260;
/** That is, this deep in one of them, in its own radii. */
const DEEP = 0.4;
/** Is another ship (`o`) inside this flagship's hull, as after a blink? Its middle and its parts would push it to and fro for ever. */
export const isInHull = (world: World, s: Ship, o: Ship): boolean =>
  !!s.flagship &&
  o !== s &&
  world.parts.some((p) => p.alive && p.owner === s && world.arena.distance(o, p) < p.r + o.r * DEEP);
/** Send that other ship out of there, straight away from the middle. */
export function pushOut(world: World, s: Ship, o: Ship): void {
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
  world.turns?.destroyed.add(p);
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
    engines = has(s, 'engines'),
    desperate = s.flagship!.phase === 3;
  if (key === 'thrustMultiplier' && !engines) return crippled.thrust;
  if (key === 'thrustMultiplier') return desperate ? rage.thrust : 1;
  if (key === 'maxSpeedMultiplier') return engines && desperate ? rage.maxSpeed : 1;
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
export const touchesHull = (world: World, s: Ship, e: Point & { r: number }): boolean =>
  world.arena.touching(e, s) || (!!s.flagship && partsOf(world, s).some((p) => world.arena.touching(e, p)));

/** A flagship's parts hold it off the central body or a singularity too, wherever its middle is. */
export function partsOffSolidBody(world: World, body: SolidBody, restitution: number): void {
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
