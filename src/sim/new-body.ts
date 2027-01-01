// A central body that changes into another one whenever a ship is lost (WorldOptions.bodyChanges), while the fight goes on.
// A moment after the loss the old one starts to turn into the new: its size and its pull go from the one's to the other's little by
// little, so that orbits bend and nothing jumps. The old one's flares or jets stop as it starts, and its mines and platforms dive into it.
// Halfway, those of the new one are launched from its surface (src/sim/launch.ts), and its flares or jets come once it is whole. The asteroids
// bend from a belt into a shower, or back, if that is what the new one has (src/sim/bend.ts). Everything else stays: ships, shots and the sky.
// Which body comes next hangs only on the match's seed and how many have come before, so everyone who plays or replays it sees the same.
// How long it takes is in game.json (centralBody.change). How it looks: src/render/views/central-body.ts.

import { clamp01, smooth } from '../maths/curves.ts';
import { rollAsteroids, rollTheme, type Theme } from './theme.ts';
import { bendTo, isCircling } from './bend.ts';
import { makeHazard } from './hazards.ts';
import { isWhole } from './common.ts';
import { launch } from './launch.ts';
import { placePlanetMines } from './mines.ts';
import { placeDefenses } from './platforms.ts';
import { orbitVelocity } from './power-ups.ts';
import type { World } from './world.ts';
import type { Mine, Platform } from './entities.ts';

/** One body on its way to becoming another. */
export interface BodyChange {
  from: Theme['centralBody'];
  to: Theme['centralBody'];
  /** Seconds since it started: below 0 while it has yet to. */
  since: number;
  /** The old body has begun to go. */
  started: boolean;
}

/** Sets the seeds of the bodies to come apart from each other and from the match's own. */
const NEXT_SEED = 0x6a09e667;
/** How many bodies to draw in search of one of another type, if the rules have any. */
const TRIES = 20;
/** Seconds that mines and platforms take to dive into the old body, and to get from the new one to their orbits. */
const FALL = 1.5,
  RISE = 3;
/** A power-up is at least this many times its own radius above the ground of a body that grows. */
const ABOVE = 2;

/** The seed of the match's nth body: the first has the match's own. */
const bodySeed = (world: World, nth: number): number => (world.seed ^ Math.imul(nth, NEXT_SEED)) >>> 0;

/** The body after the one that is here: of another type, if there is one. */
function nextBody(world: World): Theme['centralBody'] {
  const seed = bodySeed(world, world.bodiesSoFar),
    draw = (i: number) => rollTheme(world.game, (seed + i) >>> 0).centralBody,
    first = draw(0);
  for (let i = 0, body = first; i < TRIES; body = draw(++i))
    if (body.type !== world.theme.centralBody.type) return body;
  return first;
}

/** How far a change has come: 0 before it starts, 1 once the new body is whole. */
export const changed = ({ since }: BodyChange, seconds: number): number => smooth(seconds > 0 ? since / seconds : 1);

/** A ship was lost: the body changes, unless it is doing so already or the fight is decided. */
export function shipLost(world: World): void {
  const cfg = world.game.centralBody.change;
  if (!world.bodyChanges || world.bodyChange || world.endTimer !== null) return;
  world.bodiesSoFar++;
  world.bodyChange = { from: world.theme.centralBody, to: nextBody(world), since: -cfg.delaySeconds, started: false };
}

/** One step of a change of the central body, if there is one. */
export function advanceBodyChange(world: World): void {
  changeBody(world);
  moveThings(world); // (after it, so that nothing touches one from the step that it leaves its orbit in)
}

function changeBody(world: World): void {
  const c = world.bodyChange;
  if (!c) return;
  // (Whether a loss decided the fight is known only at the end of its step.)
  if (!c.started && world.endTimer !== null) {
    world.bodyChange = null;
    world.bodiesSoFar--;
    return;
  }
  const { seconds } = world.game.centralBody.change,
    before = c.since;
  c.since += world.dt;
  if (c.since < 0) return;
  if (!c.started) startChange(world, c);
  reshapeBody(world, c, seconds);
  if (before < seconds / 2 && c.since >= seconds / 2) raiseThings(world);
  if (c.since >= seconds) finishChange(world);
}

/** The old body begins to go: its hazards stop, its mines and platforms dive into it, and the rocks bend to the new one's ways. */
function startChange(world: World, c: BodyChange): void {
  c.started = true;
  world.theme = { ...world.theme, centralBody: c.to };
  world.hazards = [];
  const { asteroidField: field } = rollAsteroids(world.game, bodySeed(world, world.bodiesSoFar));
  if (field.layout !== world.theme.asteroidField.layout) bendTo(world, field);
  for (const thing of [...world.mines, ...world.platforms]) thing.leaving ??= isWhole(thing) ? 'dive' : 'back';
  for (const m of world.mines) m.fuse = 0;
}

/** Give the body the size and pull it has this far into its change. */
function reshapeBody(world: World, c: BodyChange, seconds: number): void {
  const k = changed(c, seconds),
    { centralBody: body, GM: was } = world,
    between = (a: number, b: number) => (k >= 1 ? b : a + (b - a) * k);
  body.r = between(c.from.radius, c.to.radius);
  body.mass = between(c.from.mass, c.to.mass);
  world.GM = world.game.physics.gravitationalConstant * body.mass;
  if (c.from.mass > 0 && c.to.mass > 0) keepOrbits(world, was); // (without any pull they go on as they were)
}

/** The new body is whole: its flares or jets come. */
function finishChange(world: World): void {
  world.bodyChange = null;
  const hazard = makeHazard(world);
  if (hazard) world.add(world.hazards, hazard);
}

/** Power-ups and the rocks of a belt go round as fast as the pull of the moment asks for, or they would fall onto a heavier body and fly away from a lighter one. */
function keepOrbits(world: World, was: number): void {
  const { arena, centralBody: body } = world,
    faster = Math.sqrt(world.GM / was);
  for (const p of world.powerUps) {
    p.vx *= faster;
    p.vy *= faster;
    const lowest = body.r + ABOVE * p.r;
    if (p.held || arena.distance(body, p) >= lowest) continue;
    arena.placeFrom(p, body, arena.bearing(body, p), lowest);
    Object.assign(p, orbitVelocity(world, p));
  }
  const belt = world.theme.asteroidField.layout === 'belt';
  for (const a of world.asteroids)
    if (a.bending ? isCircling(world, a, was) : belt) {
      a.vx *= faster;
      a.vy *= faster;
    }
}

/** The new body's mines and platforms are launched, if it has any. */
function raiseThings(world: World): void {
  if (world.endless) return;
  const old = new Set<Mine | Platform>([...world.mines, ...world.platforms]),
    seed = bodySeed(world, world.bodiesSoFar);
  placeDefenses(world, seed);
  placePlanetMines(world, seed);
  for (const thing of [...world.mines, ...world.platforms]) if (!old.has(thing)) launch(world, thing);
}

/** Mines and platforms dive into their body as it goes, and rise from the next. One that is up is there, whatever is in its place. */
function moveThings(world: World): void {
  for (const thing of [...world.mines, ...world.platforms]) {
    if (isWhole(thing) && !thing.leaving) continue;
    thing.presence = clamp01(thing.presence + world.dt / (thing.leaving ? -FALL : RISE));
    if (thing.leaving) thing.alive = thing.presence > 0;
  }
}

/** Is the body turning into another right now? */
export const isChanging = (world: World): boolean => !!world.bodyChange?.started;
