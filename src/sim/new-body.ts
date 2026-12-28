// A central body that changes into another one whenever a ship is lost (WorldOptions.bodyChanges), while the fight goes on.
// A moment after the loss the old one starts to turn into the new: its size and its pull go from the one's to the other's little by
// little, so that orbits bend and nothing jumps. The old one's flares or jets stop as it starts, and its mines and platforms fall into it.
// Halfway, those of the new one rise from its surface, and its flares or jets come once it is whole. Everything else stays: ships, rocks, shots and the sky.
// Which body comes next hangs only on the match's seed and how many have come before, so everyone who plays or replays it sees the same.
// How long it takes is in game.json (centralBody.change). How it looks: src/views/central-body.ts.

import { clamp01, smooth } from '../curves.ts';
import { rollTheme, type Theme } from '../theme.ts';
import { makeHazard } from './hazards.ts';
import { placePlanetMines } from './mines.ts';
import { placeDefenses } from './platforms.ts';
import type { World } from '../sim.ts';
import type { Mine, Platform } from '../entities.ts';

/** One body on its way to becoming another. */
export interface BodyChange {
  from: Theme['centralBody'];
  to: Theme['centralBody'];
  /** Seconds since it started: below 0 while it has yet to. */
  t: number;
}

/** Sets the seeds of the bodies to come apart from each other and from the match's own. */
const NEXT_SEED = 0x6a09e667;
/** How many bodies to draw in search of one of another type, if the rules have any. */
const TRIES = 20;
/** Seconds that mines and platforms take to fall into the old body, and to rise from the new one. They do nothing meanwhile, and nothing touches them. */
const FALL = 1, RISE = 1.5;

/** The seed of the match's nth body: the first has the match's own. */
const bodySeed = (world: World, nth: number): number => (world.seed ^ Math.imul(nth, NEXT_SEED)) >>> 0;

/** The body after the one that is here: of another type, if there is one. */
function nextBody(world: World): Theme['centralBody'] {
  const seed = bodySeed(world, world.bodiesSoFar), draw = (i: number) => rollTheme(world.game, (seed + i) >>> 0).centralBody, first = draw(0);
  for (let i = 0, body = first; i < TRIES; body = draw(++i)) if (body.type !== world.theme.centralBody.type) return body;
  return first;
}

/** How far a change has come: 0 before it starts, 1 once the new body is whole. */
export const changed = ({ t }: BodyChange, seconds: number): number => smooth(t / seconds);

/** A ship was lost: the body changes, unless it is doing so already or the fight is decided. */
export function shipLost(world: World): void {
  const cfg = world.game.centralBody.change;
  if (!world.bodyChanges || world.bodyChange || world.endTimer !== null) return;
  world.bodiesSoFar++;
  world.bodyChange = { from: world.theme.centralBody, to: nextBody(world), t: -cfg.delaySeconds };
}

export function updateBodyChange(world: World): void {
  moveThings(world);
  const c = world.bodyChange;
  if (!c) return;
  const { seconds } = world.game.centralBody.change, before = c.t;
  c.t += world.dt;
  if (c.t < 0) return;
  if (before < 0) {
    world.theme = { ...world.theme, centralBody: c.to };
    world.hazards = [];
    for (const thing of [...world.mines, ...world.platforms]) { thing.presence = 1; thing.leaving = true; }
  }
  const k = changed(c, seconds), { centralBody: body, GM: was } = world, between = (a: number, b: number) => (k >= 1 ? b : a + (b - a) * k);
  body.r = between(c.from.radius, c.to.radius);
  body.mass = between(c.from.mass, c.to.mass);
  world.GM = world.game.physics.gravitationalConstant * body.mass;
  keepBelt(world, Math.sqrt(world.GM / was));
  if (before < seconds / 2 && c.t >= seconds / 2) raiseThings(world);
  if (c.t >= seconds) {
    world.bodyChange = null;
    const hazard = makeHazard(world);
    if (hazard) world.add(world.hazards, hazard);
  }
}

/** The rocks of a belt go round as fast as the pull of the moment asks for, or they would fall onto a heavier body and fly away from a lighter one. */
function keepBelt(world: World, faster: number): void {
  if (world.theme.asteroidField.layout !== 'belt' || !Number.isFinite(faster)) return;
  for (const a of world.asteroids) { a.vx *= faster; a.vy *= faster; }
}

/** The new body's mines and platforms start to rise, if it has any. */
function raiseThings(world: World): void {
  if (world.endless) return;
  const old = new Set<Mine | Platform>([...world.mines, ...world.platforms]), seed = bodySeed(world, world.bodiesSoFar);
  placeDefenses(world, seed);
  placePlanetMines(world, seed);
  for (const thing of [...world.mines, ...world.platforms]) if (!old.has(thing)) thing.presence = 0;
}

/** Mines and platforms fall into their body as it goes, and rise from the next. One that is up waits for ships to clear its place before it counts as there. */
function moveThings(world: World): void {
  for (const thing of [...world.mines, ...world.platforms]) {
    if (thing.presence === undefined) continue;
    thing.presence = clamp01(thing.presence + world.dt / (thing.leaving ? -FALL : RISE));
    if (thing.leaving) thing.alive = thing.presence > 0;
    else if (thing.presence >= 1 && !world.ships.some((s) => s.alive && world.arena.touching(s, thing))) thing.presence = undefined;
  }
}

/** Is the body turning into another right now? */
export const isChanging = (world: World): boolean => !!world.bodyChange && world.bodyChange.t >= 0;
