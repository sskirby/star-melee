// Convoys (WorldOptions.convoy): unarmed transports of one side come in through a gate, one after another, and fly
// straight across the arena to another gate, past the central body. Whoever shoots one's engines out has it: it leaves
// through a gate of theirs. The fight is over once every transport has been stopped or has got away, and then the escort
// leaves too. Beating the escort doesn't end it. In a match between two teams (`wins`), it is over as soon as so many were stopped,
// or too many got away for that, and whoever has no ship left has lost, the escort too. Nobody flies the transports, and nothing pushes them off their way.

import { HALF_TURN, radians } from '../maths/angles.ts';
import { cos, sin } from '../maths/trig.ts';
import { drain } from '../maths/curves.ts';
import { SIZE } from './gates.ts';
import { flyOff } from './hold-out.ts';
import type { World } from './world.ts';
import type { Convoy, Point, Transport } from './entities.ts';
import type { ConvoyConfig } from '../config/types.ts';

/** The transports of one side. `wins`: how many of them the others have to stop to win (default: as many as they can, src/campaign/campaign-battle.ts). */
export interface ConvoyPlan {
  side: number;
  count: number;
  spec: ConvoyConfig;
  wins?: number;
}

/** How far it is from gate to gate, as a share of the arena's width: over half of it, so that the way across is longer than round the back. */
const ACROSS = 0.72;
/** The room there is at least between their way and the arena's edge. */
const FROM_EDGE = 150;

/** The convoy comes from the left or the right, and passes the central body on one side or the other. */
export function placeConvoy(world: World, { side, count, spec, wins }: ConvoyPlan): void {
  const { arena, centralBody: body, rng } = world,
    length = arena.width * ACROSS,
    angle = radians(rng() < 0.5 ? 0 : HALF_TURN);
  const aside = Math.min(body.r + spec.aside, arena.height / 2 - FROM_EDGE) * (rng() < 0.5 ? 1 : -1);
  const { x, y } = arena.pointFrom({ x: body.x, y: body.y + aside }, angle, length / 2);
  world.add(world.convoys, {
    id: world.nextId++,
    kind: 'convoy',
    side,
    spec,
    x,
    y,
    angle,
    length,
    count,
    sent: 0,
    caught: 0,
    away: 0,
    t: spec.first,
    ...(wins && { wins }),
  });
}

/** The side that is after the convoy. */
export const huntersOf = (world: World, { side }: Convoy): number | undefined => world.sides.find((s) => s !== side);

/** How many of its transports nobody has stopped yet, and that haven't got away. */
export const underWay = ({ count, caught, away }: Convoy): number => count - caught - away;

/** In a match between two teams: how many have to get away for the convoy's side to win. */
export const toGetAway = ({ count, wins = 0 }: Convoy): number => count - wins + 1;

/** ...and the side that has won so, once one has. */
export function convoyWonBy(world: World): number | undefined {
  const [c] = world.convoys;
  if (!c?.wins) return undefined;
  if (c.caught >= c.wins) return huntersOf(world, c);
  return c.away >= toGetAway(c) ? c.side : undefined;
}

/** Each convoy sends its next transport once it is time, and those on their way fly on, until they are away. */
export function advanceConvoys(world: World): void {
  for (const c of world.convoys) {
    c.t = drain(c.t, world.dt);
    if (c.sent < c.count && c.t <= 0 && world.endTimer === null) sendOne(world, c);
  }
  for (const t of world.transports) {
    if (!t.alive) continue; // (stopped in this very step)
    const c = world.convoys.find((one) => one.side === t.side)!;
    t.gone += t.spec.speed * world.dt;
    if (t.gone < c.length) {
      move(world, c, t);
      continue;
    }
    t.alive = false;
    c.away++;
    heard(world, t.side, t);
  }
}

function sendOne(world: World, c: Convoy): void {
  const { spec, side, angle } = c;
  const t: Transport = {
    id: world.nextId++,
    kind: 'transport',
    side,
    spec,
    angle,
    x: 0,
    y: 0,
    vx: cos(angle) * spec.speed,
    vy: sin(angle) * spec.speed,
    r: spec.radius,
    mass: 0,
    alive: true,
    hp: spec.hp,
    maxHp: spec.hp,
    gone: 0,
  };
  move(world, c, t);
  world.add(world.transports, t);
  c.sent++;
  c.t = spec.every;
  heard(world, side, t);
}

/** Put a transport where it has got to. (Back from the gate it is headed for, whose place is known.) */
function move(world: World, c: Convoy, t: Transport): void {
  const left = c.length - t.gone;
  world.arena.place(t, c.x - cos(c.angle) * left, c.y - sin(c.angle) * left);
}

/** The sound of a gate, for the first player of a side. */
function heard(world: World, side: number, { x, y }: Point): number {
  const player = Math.max(0, world.sides.indexOf(side));
  world.emit({ type: 'gate', player, x, y });
  return player;
}

/** With its engines shot out it is stopped, and those who did it have it. */
export function damageTransport(world: World, t: Transport, amount: number): void {
  if (!t.alive) return;
  t.hp -= amount;
  if (t.hp > 0) return;
  t.alive = false;
  world.turns?.wrecks.add(t);
  const c = world.convoys.find((one) => one.side === t.side)!;
  c.caught++;
  const player = heard(world, huntersOf(world, c)!, t);
  world.add(world.gates, { id: world.nextId++, kind: 'gate', player, x: t.x, y: t.y, r: t.r * SIZE, t: 0 });
}

/** The side that stays now that the convoy is done with, or undefined while it isn't: between two teams the one that won, else those who were after it. */
function whoStays(world: World, c: Convoy): number | undefined {
  if (c.wins) return convoyWonBy(world);
  return underWay(c) > 0 ? undefined : huntersOf(world, c);
}

/** Once no transport is left to stop, and somebody is left of those who were after them, the escort leaves. Between two teams, whoever has lost does. */
export function convoyThrough(world: World): void {
  const [c] = world.convoys;
  if (!c || world.held || world.endTimer !== null) return;
  const stays = whoStays(world, c);
  if (stays !== undefined && world.sidesLeft().includes(stays)) flyOff(world, stays);
}
