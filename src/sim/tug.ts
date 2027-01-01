// Tug of war (WorldOptions.tug): a dead ship drifts round the central body, and each side has a gate of its own, at the
// left and the right end of the arena. A ship that flies close to the wreck hooks it on a line, and has all of its mass
// behind it from then on: it speeds up and turns slowly. The wreck is whose gate it goes through, and the others leave.
// Whoever loses the ship that tows it loses the wreck too, and the next one to come close has it. Beating the others wins
// as well. In a job where it `falls`, only one side is after it, its orbit is low and gets lower, and all that counts is
// to have it through the gate before it burns up. Where it takes several wrecks to win (`wins`), the next one drifts there
// as soon as one is through.
// In such a job so many that burn up may win it for the others (`burns`), and then beating the others wins as well.

import { degrees, FULL_TURN, normAngle, radians, times, turned, turnIn, within } from '../maths/angles.ts';
import { cos, sin } from '../maths/trig.ts';
import { kick } from './motion.ts';
import { bounce } from './collisions.ts';
import { flyOff } from './hold-out.ts';
import { tighten } from './ships.ts';
import type { World } from './sim.ts';
import type { Gate, Hulk, Ship } from './entities.ts';
import type { TugConfig } from '../config/types.ts';

/**
 * `side`: whose job it is, if the wreck `falls`. `wins`: how many wrecks a side has to bring in (default: one). `burns`: in a job for two
 * teams, how many have to burn up for the others to win, who also win and lose by who is left.
 */
export interface TugPlan {
  side: number;
  spec: TugConfig;
  falls?: boolean;
  wins?: number;
  burns?: number;
}

/** How far apart the two gates are, as a share of the arena's width: over half of it, so that the way back round the edge is the shorter one between them. */
const APART = 0.72;
/** How fast the wreck tumbles while nobody has it, and how fast it swings round behind whoever does, in degrees a second. */
const TUMBLE = degrees(12),
  SWING = degrees(120);
/** How much of its speed it keeps as it bounces off the central body or a singularity. */
const BOUNCE = 0.5;

export function placeTug(world: World, plan: TugPlan): void {
  const { arena, centralBody: body } = world,
    { side, spec, falls } = plan;
  placeWreck(world, plan);
  for (const one of new Set(world.sides)) {
    if (falls && one !== side) continue;
    const player = world.sides.indexOf(one),
      left = arena.dx(body, world.ships[player]) < 0;
    world.add(world.gates, {
      id: world.nextId++,
      kind: 'gate',
      goal: true,
      player,
      ...arena.pointFrom(body, radians(left ? FULL_TURN / 2 : 0), (arena.width * APART) / 2),
      r: spec.gate,
      t: 0,
    });
  }
}

function placeWreck(world: World, { spec, falls }: TugPlan): void {
  const { arena, centralBody: body, rng } = world,
    out = body.r + spec.radius + (falls ? spec.fallsFrom : spec.height);
  // (Half way between the sides, which start left and right: above or below, going round either way.)
  const way = radians((rng() < 0.5 ? 0.25 : 0.75) * FULL_TURN),
    round = rng() < 0.5 ? 1 : -1,
    speed = Math.sqrt(world.GM / out) * round;
  world.add(world.hulks, {
    id: world.nextId++,
    kind: 'hulk',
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
export const towedIn = ({ towed }: Pick<World, 'towed'>, side: number): number =>
  towed.filter((one) => one === side).length;

/** The gate that this side has to tow the wreck to. */
export const goalOf = (world: Pick<World, 'gates' | 'sides'>, side: number): Gate | undefined =>
  world.gates.find((g) => g.goal && world.sides[g.player] === side);

/** The ship that has the wreck on its line. */
export const towerOf = (world: Pick<World, 'ships'>, { by }: Hulk): Ship | undefined =>
  by === null ? undefined : world.ships.find((s) => s.id === by && s.alive);

/** How much of a push the ship still feels with the wreck behind it: 1 without. */
export function shareOfPush(world: World, s: Ship): number {
  const h = world.hulks.find((one) => one.by === s.id);
  return h ? s.mass / (s.mass + h.mass) : 1;
}

export function updateTug(world: World): void {
  for (const h of world.hulks) {
    const { arena, centralBody: body, dt } = world,
      { spec } = h,
      tower = towerOf(world, h);
    if (h.by !== null && (!tower || arena.distance(h, tower) > spec.snaps)) letGo(world, h);
    if (h.by === null) hook(world, h);
    const by = towerOf(world, h);
    // (What is left of the air up there slows it down, and so brings it down, unless somebody pulls.)
    if (!by && world.tug!.falls) kick(h, h.vx, h.vy, -spec.drag * dt);
    world.integrate(h, true);
    if (by) {
      tighten(world, by, h, h.length, 0);
      const off = normAngle(arena.bearing(h, by) - h.angle),
        most = turnIn(SWING, dt);
      h.angle = turned(h.angle, within(off, most) ? off : times(most, Math.sign(off)));
    } else h.angle = turned(h.angle, turnIn(TUMBLE, dt));
    if (world.tug!.falls && arena.touching(h, body)) burnUp(world, h);
    else for (const solid of world.solidBodies()) bounce(world, h, solid, BOUNCE);
    const gate = world.gates.find((g) => g.goal && arena.distance(g, h) < g.r);
    if (gate && h.alive && world.endTimer === null) bringIn(world, h, gate);
  }
  world.hulks = world.hulks.filter((h) => h.alive);
}

/** The nearest ship that comes close to it has it, if its side has a gate to take it to. */
function hook(world: World, h: Hulk): void {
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

function letGo(world: World, h: Hulk): void {
  const s = world.ships.find((one) => one.id === h.by);
  if (s) s.towing = undefined;
  world.emit({ type: 'snap', id: h.by!, x: h.x, y: h.y });
  h.by = null;
}

/** It is through a gate, and whose that is has it. */
function bringIn(world: World, h: Hulk, gate: Gate): void {
  const tower = towerOf(world, h);
  if (tower) tower.towing = undefined;
  h.alive = false;
  const side = world.sides[gate.player];
  world.emit({ type: 'gate', player: gate.player, x: h.x, y: h.y });
  if (!scored(world, side, world.tug!.wins)) return;
  world.towedBy = side;
  flyOff(world, side);
}

/** One more wreck counts for this side: has it won by that? If it takes more of them (`least`), the next one is there. */
function scored(world: World, side: number, least = 1): boolean {
  world.towed.push(side);
  if (!world.sidesLeft().includes(side)) return false; // (its last ship was lost just now, and with that the fight)
  if (towedIn(world, side) >= least) return true;
  placeWreck(world, world.tug!);
  return false;
}

/** It has come down, and those who were to save it have nothing left to do here. */
function burnUp(world: World, h: Hulk): void {
  if (h.by !== null) letGo(world, h);
  h.alive = false;
  world.emit({ type: 'explosion', x: h.x, y: h.y, size: h.r * 4, color: h.spec.color, what: 'ship' });
  if (world.endTimer !== null) return;
  const others = world.sides.find((side) => side !== world.tug!.side) ?? -1,
    { burns } = world.tug!;
  if (burns && !scored(world, others, burns)) return;
  world.towedBy = burns ? others : -1;
  flyOff(world, others);
}
