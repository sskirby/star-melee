// Shows a world between its last two simulation steps. The simulation moves in
// fixed steps, and a frame rarely falls on one: drawn as of the last step, a
// fast ship would move two steps in one frame and one in the next, and stutter
// on any screen that isn't in time with them (75, 90 or 144 Hz). So the picture
// runs up to one step behind the simulation, evenly.
//
// It puts everything where it should be drawn, has the picture moved on to there, and
// puts it all back exactly, so the simulation never sees it.

import { normAngle, times, turned, type Radians } from '../maths/angles.ts';
import { lerp } from '../maths/curves.ts';
import { thingsIn } from '../sim/world/things.ts';
import type { World } from '../sim/world/world.ts';

/** How far something can be pushed or carried in one step on top of its own speed, in arena units. What goes further has jumped (a blink), and is drawn where it is now. */
const PUSH = 15;
/** The same for turning, in radians a step: past this it is a flip or a bounce, not steering. */
const FLIP = 0.5;
/** And for a held beam that swings to stay on its target: past this it has gone to another one. */
const SWUNG = 0.15;

/** Every other number that moves something drawn a little each step, and whether going from `was` to `is` is a fresh start, not to be drawn part-way. */
const JUMPED = {
  /** How far a flare's front has got. */
  front: (was: number, is: number) => is < was,
  /** The time a hazard, a cloud, a well or a wall has left, or a beam to charge. */
  t: (was: number, is: number) => is > was,
  /** How long a platform still aims for. */
  aim: (was: number, is: number) => is > was || is === 0,
  /** How far a held beam reaches: it may meet something else. */
  channelLength: (was: number, is: number) => Math.abs(is - was) > PUSH,
  /** Which way it points, off the nose: it may have locked on to something else. */
  channelAim: (was: number, is: number) => Math.abs(is - was) > SWUNG,
  /** A klaw's chain, and a held beam from where it bounced. */
  length: (was: number, is: number) => Math.abs(is - was) > PUSH,
  /** How much of a rock is there, or how far up a mine or a platform is. */
  presence: () => false,
  /** How big the central body is, and how long it has been changing into another. */
  r: () => false,
  since: () => false,
};
type Amount = keyof typeof JUMPED;
const AMOUNTS = Object.keys(JUMPED) as Amount[];

/** Whatever of a thing is drawn part-way. (A chain has only a length, and a held beam from where it bounced that and an angle.) */
interface Pose extends Partial<Record<Amount, number>> {
  x?: number;
  y?: number;
  angle?: Radians;
}
interface Thing extends Pose {
  id?: number;
  vx?: number;
  vy?: number;
}
interface Move {
  thing: Thing;
  before: Pose;
  now: Pose;
}

export class BetweenSteps {
  world: World;
  /** Everything as it was before the last step: the first `count` of these (the rest are spare, to be used again). */
  moves: Move[] = [];
  count = 0;
  /** The world's `loads` then: after another, these are not what came before what it holds now. */
  loads = 0;
  /** The world's `nextId` then: whatever has this id or a later one appeared during the step. */
  nextId = 0;

  constructor(world: World) {
    this.world = world;
    world.beforeStep = () => this.remember();
  }

  remember(): void {
    const { world } = this;
    this.count = 0;
    this.loads = world.loads;
    this.nextId = world.nextId;
    for (const thing of thingsIn(world)) this.add(thing);
    if (world.bodyChange) {
      this.add(world.centralBody);
      this.add(world.bodyChange);
    }
    for (const s of world.ships) {
      if (s.tether) this.add(s.tether);
      if (s.charging) this.add(s.charging); // (its glow grows with it)
      if (s.channelBounce) this.add(s.channelBounce);
    }
  }

  add(thing: Thing): Move {
    const move = (this.moves[this.count++] ??= { thing, before: {}, now: {} });
    move.thing = thing;
    copyPose(move.before, thing);
    return move;
  }

  /**
   * Call `moveOn` with the world as it was a `share` (0 to 1) of the way from the step before the last to the last, and
   * each ship in `drift` that far from its place.
   */
  withWorldAt(share: number, moveOn: () => void, drift?: ReadonlyMap<number, Drift>): void {
    this.withWorldBetween(share, drift?.size ? () => this.withShipsAside(moveOn, drift) : moveOn);
  }

  private withShipsAside(moveOn: () => void, drift: ReadonlyMap<number, Drift>): void {
    const { ships, arena } = this.world,
      now = ships.map((s) => ({ x: s.x, y: s.y, angle: s.angle }));
    for (const s of ships) {
      const d = drift.get(s.id);
      if (!d) continue;
      arena.place(s, s.x + d.x, s.y + d.y);
      s.angle = turned(s.angle, d.angle);
    }
    try {
      moveOn();
    } finally {
      ships.forEach((s, i) => {
        ({ x: s.x, y: s.y, angle: s.angle } = now[i]);
      });
    }
  }

  private withWorldBetween(share: number, moveOn: () => void): void {
    const { world, moves } = this;
    if (share >= 1 || !this.count || this.loads !== world.loads) {
      moveOn();
      return;
    }
    const known = this.count,
      { time, dt } = world;
    this.addNewcomers();
    const count = this.count;
    this.count = known;
    for (let i = 0; i < count; i++) {
      copyPose(moves[i].now, moves[i].thing);
      this.pose(moves[i], share);
    }
    world.time = time - (1 - share) * dt;
    try {
      moveOn();
    } finally {
      world.time = time;
      for (let i = 0; i < count; i++) restore(moves[i].thing, moves[i].now);
    }
  }

  /** What appeared during the step (a shot) came from a step's flight behind where it is, at the ship that is drawn there. */
  private addNewcomers(): void {
    const { world } = this;
    for (const thing of thingsIn(world) as Thing[]) {
      if (thing.id! < this.nextId || !(thing.vx || thing.vy)) continue;
      const { before } = this.add(thing);
      before.x = thing.x! - thing.vx! * world.dt;
      before.y = thing.y! - thing.vy! * world.dt;
    }
  }

  pose(move: Move, share: number): void {
    if (this.hasJumped(move)) return;
    this.placeBetween(move, share);
    turnBetween(move, share);
    blendAmounts(move, share);
  }

  /** Whether it is further from where it was than it can have flown. (Then it is not where it was in any other way either.) */
  private hasJumped({ thing, before, now }: Move): boolean {
    if (now.x === undefined) return false;
    const { arena, dt } = this.world,
      from = before as { x: number; y: number },
      to = now as { x: number; y: number };
    return Math.hypot(arena.dx(from, to), arena.dy(from, to)) > PUSH + Math.hypot(thing.vx ?? 0, thing.vy ?? 0) * dt;
  }

  private placeBetween({ thing, before, now }: Move, share: number): void {
    if (now.x === undefined) return;
    const { arena } = this.world,
      from = before as { x: number; y: number },
      to = now as { x: number; y: number };
    const dx = arena.dx(from, to),
      dy = arena.dy(from, to);
    if (dx || dy) arena.place(thing as typeof to, from.x + dx * share, from.y + dy * share);
  }
}

function copyPose(to: Pose, from: Pose): void {
  to.x = from.x;
  to.y = from.y;
  to.angle = from.angle;
  for (const k of AMOUNTS) to[k] = from[k];
}

/** Put a thing back as it was, without giving it anything it doesn't have. */
function restore(thing: Thing, now: Pose): void {
  if (now.x !== undefined) {
    thing.x = now.x;
    thing.y = now.y;
  }
  if (now.angle !== undefined) thing.angle = now.angle;
  for (const k of AMOUNTS) if (now[k] !== undefined) thing[k] = now[k];
}

/** How far from its place a ship is drawn. */
export interface Drift {
  x: number;
  y: number;
  angle: Radians;
}

/** Turn it the short way from how it pointed, unless it has flipped round. */
function turnBetween({ thing, before, now }: Move, share: number): void {
  if (now.angle === undefined || before.angle === undefined) return;
  const turn = normAngle(now.angle - before.angle);
  if (turn && Math.abs(turn) <= FLIP) thing.angle = turned(before.angle, times(turn, share));
}

/** All else that changes little by little, but for what has jumped. */
function blendAmounts({ thing, before, now }: Move, share: number): void {
  for (const k of AMOUNTS) {
    const was = before[k],
      is = now[k];
    if (was !== undefined && is !== undefined && was !== is && !JUMPED[k](was, is)) thing[k] = lerp(was, is, share);
  }
}
