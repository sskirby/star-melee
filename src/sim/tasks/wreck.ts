// Wrecks to tow (WorldOptions.tug): a dead ship drifts round the central body, and each side that is after it has a gate of its own, at the
// left or the right end of the arena. A ship that flies close to the wreck hooks it on a line, and has all of its mass
// behind it from then on: it speeds up and turns slowly. The wreck is whose gate it goes through, and the others leave.
// Whoever loses the ship that tows it loses the wreck too, and the next one to come close has it. Where it takes several
// wrecks to win (`wins`), the next one drifts there as soon as one is through.
// Two tasks are about one: a tug of war (tug-of-war.ts), and a tow job (tow-job.ts), in which it falls.

import { FULL_TURN, degrees, radians, turnIn, turned } from '../../maths/angles.ts';
import { cos, sin } from '../../maths/trig.ts';
import { turnToward } from '../space/motion.ts';
import { bounce } from '../world/bodies.ts';
import type { Gate, Wreck, Ship } from '../world/entities.ts';
import type { TugPlan } from '../world/plans.ts';
import type { World } from '../world/world.ts';
import { tighten } from '../ship/tether.ts';
import { decideFor } from './task.ts';
import type { Side } from '../world/sides.ts';
import { shipNumber } from '../world/seats.ts';

/** How far apart the two gates are, as a share of the arena's width: over half of it, so that the way back round the edge is the shorter one between them. */
const APART = 0.72;
/** How fast the wreck tumbles while nobody has it, and how fast it swings round behind whoever does, in degrees a second. */
const TUMBLE = degrees(12),
  SWING = degrees(120);
/** How much of its speed it keeps as it bounces off the central body or a singularity. */
const BOUNCE = 0.5;

/** The wreck, and the gates of the sides that are after it. */
export function placeWreckAndGates(world: World, plan: TugPlan, sides: Iterable<Side>): void {
  placeWreck(world, plan);
  for (const side of sides) placeGoal(world, side, plan.spec.gate);
}

/** This side's own gate, at the end of the arena where its first ship starts. */
function placeGoal(world: World, side: Side, r: number): void {
  const { arena, centralBody: body } = world,
    player = shipNumber(world.sides.indexOf(side)),
    left = arena.dx(body, world.ships[player]) < 0;
  world.add(world.gates, {
    id: world.nextId++,
    kind: 'gate',
    goal: true,
    player,
    ...arena.pointFrom(body, radians(left ? FULL_TURN / 2 : 0), (arena.width * APART) / 2),
    r,
    t: 0,
  });
}

function placeWreck(world: World, { spec, falls }: TugPlan): void {
  const { arena, centralBody: body, rng } = world,
    out = body.r + spec.radius + (falls ? spec.fallsFrom : spec.height);
  // (Half way between the sides, which start left and right: above or below, going round either way.)
  const way = radians((rng() < 0.5 ? 0.25 : 0.75) * FULL_TURN),
    round = rng() < 0.5 ? 1 : -1,
    speed = Math.sqrt(world.GM / out) * round;
  world.add(world.wrecks, {
    id: world.nextId++,
    kind: 'wreck',
    spec,
    ...arena.pointFrom(body, way, out),
    vx: -sin(way) * speed,
    vy: cos(way) * speed,
    r: spec.radius,
    mass: spec.mass,
    alive: true,
    angle: radians(rng() * FULL_TURN),
    by: null,
    length: 0,
  });
}

/** How many wrecks this side has brought in, or, if it is there to stop that, how many have burned up. */
export const towedIn = ({ towed }: Pick<World, 'towed'>, side: Side): number =>
  towed.filter((one) => one === side).length;

/** The gate that this side has to tow the wreck to. */
export const goalOf = (world: Pick<World, 'gates' | 'sides'>, side: Side): Gate | undefined =>
  world.gates.find((g) => g.goal && world.sides[g.player] === side);

/** The ship that has the wreck on its line. */
export const towerOf = (world: Pick<World, 'ships'>, { by }: Wreck): Ship | undefined =>
  by === null ? undefined : world.ships.find((s) => s.id === by && s.alive);

/** How much of a push the ship still feels with the wreck behind it: 1 without. */
export function shareOfPush(world: World, s: Ship): number {
  const h = world.wrecks.find((one) => one.by === s.id);
  return h ? s.mass / (s.mass + h.mass) : 1;
}

/** The line snaps if the ship that tows is lost or too far off, and a wreck that nobody has goes to who is close. */
export function snapOrHook(world: World, h: Wreck): void {
  const tower = towerOf(world, h);
  if (h.by !== null && (!tower || world.arena.distance(h, tower) > h.spec.snaps)) letGo(world, h);
  if (h.by === null) hook(world, h);
}

/** It drifts on, or comes along behind the ship that has it. */
export function moveWreck(world: World, h: Wreck): void {
  const by = towerOf(world, h);
  world.integrate(h, { gravity: true });
  if (by) trailBehind(world, h, by);
  else h.angle = turned(h.angle, turnIn(TUMBLE, world.dt));
}

/** It stays on the line, and swings round behind the ship that has it. */
function trailBehind(world: World, h: Wreck, by: Ship): void {
  tighten(world, by, h, h.length, 0);
  h.angle = turnToward(h.angle, world.arena.bearing(h, by), turnIn(SWING, world.dt));
}

/** The nearest ship that comes close to it has it, if its side has a gate to take it to. */
function hook(world: World, h: Wreck): void {
  let best: Ship | undefined,
    nearest = Infinity;
  for (const s of world.ships) {
    const d = world.arena.distance(s, h);
    if (s.alive && d < Math.min(nearest, h.r + s.r + h.spec.reach) && goalOf(world, s.side)) {
      best = s;
      nearest = d;
    }
  }
  if (!best) return;
  h.by = best.id;
  h.length = h.spec.line + best.r;
  best.towing = h.spec.turnMultiplier;
  world.emit({ type: 'tether', id: best.id, x: h.x, y: h.y });
}

/** The line is off it. */
export function letGo(world: World, h: Wreck): void {
  const s = world.ships.find((one) => one.id === h.by);
  if (s) s.towing = undefined;
  world.emit({ type: 'snap', id: h.by!, x: h.x, y: h.y });
  h.by = null;
}

/** It bounces off the central body and the singularities. */
export function bounceOffSolidBodies(world: World, h: Wreck): void {
  for (const solid of world.solidBodies()) bounce(world, h, solid, BOUNCE);
}

/** If it is in a gate to tow to, whose that is has it. */
export function bringInIfThroughGate(world: World, h: Wreck): void {
  const gate = world.gates.find((g) => g.goal && world.arena.distance(g, h) < g.r);
  if (!gate || !h.alive || world.endTimer !== null) return;
  const tower = towerOf(world, h);
  if (tower) tower.towing = undefined;
  h.alive = false;
  world.emit({ type: 'gate', player: gate.player, x: h.x, y: h.y });
  const side = world.sides[gate.player];
  world.towed.push(side);
  winOrPlaceNext(world, side, world.tug!.wins);
}

/** This side has one more wreck, and wins if that is as many as it takes (`needed`). Otherwise the next one is placed. Neither happens for a side with no ships left. */
export function winOrPlaceNext(world: World, side: Side, needed = 1): void {
  if (!world.sidesLeft().includes(side)) return; // (its last ship was lost just now, and with that the fight)
  if (towedIn(world, side) < needed) return placeWreck(world, world.tug!);
  world.towedBy = side;
  decideFor(world, side);
}

/** Those that burned up or were brought in. */
export function removeGoneWrecks(world: World): void {
  world.wrecks = world.wrecks.filter((h) => h.alive);
}
