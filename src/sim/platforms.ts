// Orbital defense platforms: they circle the central body on one side's behalf (WorldOptions.platforms), or are nobody's,
// round some planets, and fire at any ship that comes near (game.json centralBody.defensePlatforms). They turn their
// gun on the nearest enemy, draw an aiming line for a while, and then fire a heavy beam down it. Shooting them down
// stops that, but doesn't win a fight: only ships count. Nobody flies them, and nothing pushes them off their way.

import {
  FULL_TURN,
  degrees,
  fromDegrees,
  normAngle,
  radians,
  turned,
  turnIn,
  within,
  type Radians,
} from '../maths/angles.ts';
import { drain } from '../maths/curves.ts';
import { courseOf, turnToward } from './motion.ts';
import { makeRng } from '../maths/util.ts';
import { Ray } from './ray.ts';
import { cos, sin } from '../maths/trig.ts';
import { shootAlong } from './beams.ts';
import { placeInOrbit } from './launch.ts';
import { clearLength, isCloaked, isWhole, NOBODY } from './common.ts';
import type { World } from './world.ts';
import type { EveryField, Mine, Part, Platform, Ship, Transport } from './entities.ts';
import type { PlatformConfig } from '../config/types.ts';

/** Platforms for one side of a fight. */
export interface PlatformGuard {
  side: number;
  count: number;
  spec: PlatformConfig;
}

/** The gun starts to aim once it points this close to its target. */
const ON_TARGET = fromDegrees(8);
/** How fast one turns its nose on its way up to its orbit or down from it, in degrees a second. */
const LEAN = degrees(200);

/** Where a rock is in the way, they start this much further round, one way or the other: the least of so many steps that clears them all. */
const STEP_ASIDE = fromDegrees(5),
  MOST_STEPS = 36;

/** Spread them round the central body, anywhere on their orbit to start with, but not inside a rock as the fight begins. */
export function placePlatforms(
  world: World,
  { side, count, spec }: PlatformGuard,
  draw: () => number = world.rng,
): void {
  const drawn = draw() * FULL_TURN,
    first =
      world.time > 0
        ? drawn /* (they have yet to rise, and the rocks move on meanwhile) */
        : clearOfRocks(world, drawn, count, spec);
  for (let i = 0; i < count; i++) {
    const orbit = radians(first + (i * FULL_TURN) / count);
    const p: EveryField<Platform> = {
      id: world.nextId++,
      kind: 'platform',
      side,
      spec,
      orbit,
      out: world.theme.centralBody.radius + spec.height,
      angle: orbit,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      r: spec.radius,
      mass: 0,
      alive: true,
      hp: spec.hp,
      maxHp: spec.hp,
      aim: 0,
      rest: (spec.restSeconds * (i + 1)) / count,
      presence: 1,
      leaving: undefined,
    };
    placeInOrbit(world, p);
    world.add(world.platforms, p);
  }
}

/** Where the first of so many platforms can start so that none is inside a rock, as near as can be to where it was `drawn`. Right there if there is no such place. */
function clearOfRocks(
  { arena, centralBody, theme, asteroids }: World,
  drawn: number,
  count: number,
  { radius: r, height }: PlatformConfig,
): number {
  const out = theme.centralBody.radius + height,
    at = { x: 0, y: 0, r };
  const clear = (first: number) =>
    Array.from({ length: count }, (_, i) => first + (i * FULL_TURN) / count).every((orbit) => {
      arena.place(at, centralBody.x + cos(orbit) * out, centralBody.y + sin(orbit) * out);
      return !asteroids.some((a) => arena.touching(at, a));
    });
  for (let steps = 0; steps <= MOST_STEPS; steps++) {
    const either = [drawn + steps * STEP_ASIDE, drawn - steps * STEP_ASIDE].find(clear);
    if (either !== undefined) return either;
  }
  return drawn;
}

/** Sets the draws of how many platforms a planet has, and where, apart from a match's other draws. */
const PLATFORM_SEED = 0x51ed270b;

/** Round some planets there are platforms that nobody owns: so many on average, by the match's seed. Never round a star or a black hole, which have hazards of their own. */
export function placeDefenses(world: World, seed = world.seed): void {
  const cfg = world.game.centralBody.defensePlatforms;
  if (!cfg || world.theme.centralBody.kind !== 'planet') return;
  const { perPlanet, ...spec } = cfg,
    draw = makeRng((seed ^ PLATFORM_SEED) >>> 0),
    count = Math.floor(perPlanet + draw());
  if (count) placePlatforms(world, { side: NOBODY, count, spec }, draw);
}

/** Does it belong to no player, and so fire at everyone? */
export const isNeutral = (p: Platform): boolean => p.side === NOBODY;

/** Is there anybody to give the word to fire? One of nobody's needs no word, but holds its fire once the fight is decided, as mines do. */
const isManned = (world: World, p: Platform): boolean =>
  isNeutral(p) ? world.endTimer === null : world.ships.some((s) => s.alive && s.side === p.side);

/** The line its beam would go along now, from the muzzle. */
export const aimingLine = (world: World, p: Platform): Ray =>
  new Ray(world.arena, p.x + cos(p.angle) * p.r, p.y + sin(p.angle) * p.r, p.angle);

/** On its way up or down it turns its nose the way it goes. */
function faceWay(p: Platform, dt: number): void {
  if (!p.vx && !p.vy) return;
  p.angle = turnToward(p.angle, courseOf(p), turnIn(LEAN, dt));
}

/** Every platform goes on round its orbit, turns its gun on an enemy, aims and fires. */
export function advancePlatforms(world: World): void {
  const { dt } = world;
  for (const p of world.platforms) {
    if (!p.alive) continue;
    goRound(world, p);
    if (!isWhole(p)) {
      p.aim = 0;
      faceWay(p, dt);
      continue;
    }
    const foe = world.enemyOf(p);
    // (Nobody gives the word to fire any more, or there is nobody to fire at.)
    if (!isManned(world, p) || !foe || isCloaked(foe)) {
      p.aim = 0;
      continue;
    }
    const off = turnGun(world, p, foe);
    if (p.aim > 0) aimThenFire(world, p);
    else restThenAim(world, p, foe, off);
  }
}

function goRound(world: World, p: Platform): void {
  p.orbit = turned(p.orbit, turnIn(p.spec.orbitSpeed, world.dt));
  placeInOrbit(world, p);
}

/** Turn the gun toward an enemy, slower while it aims. Returns how far off it was. */
function turnGun(world: World, p: Platform, foe: Ship): Radians {
  const want = world.arena.bearing(p, foe),
    off = normAngle(want - p.angle);
  p.angle = turnToward(p.angle, want, turnIn(p.aim > 0 ? p.spec.aimTurnRate : p.spec.turnRate, world.dt));
  return off;
}

/** The aiming line shows for a while, and then the beam goes down it. */
function aimThenFire(world: World, p: Platform): void {
  p.aim = drain(p.aim, world.dt);
  if (p.aim > 0) return;
  p.rest = p.spec.restSeconds;
  const { damage, range, width, color } = p.spec;
  shootAlong(world, p, { damage, range, width, color, look: 'ion', pierces: false }, aimingLine(world, p), p.angle);
}

/** Once rested, on target and within reach of the enemy, it starts to aim. `off`: how far its gun was from the enemy. */
function restThenAim(world: World, p: Platform, foe: Ship, off: Radians): void {
  p.rest = drain(p.rest, world.dt);
  if (p.rest > 0 || !within(off, ON_TARGET)) return;
  const d = world.arena.distance(p, foe);
  if (d < p.spec.range && reachOf(world, p) > d - foe.r - p.r /* (from the muzzle) */) p.aim = p.spec.aimSeconds;
}

/** Those that are all there: not rising or falling (src/sim/new-body.ts). */
const whole = <T extends Platform | Mine>(world: World, list: T[]): T[] =>
  world.bodiesSoFar > 1 ? list.filter(isWhole) : list;

/** All that has armour and a way of its own, which nothing moves it off: platforms, the transports of a convoy (src/sim/convoy.ts) and the parts of a flagship (src/sim/flagship.ts). */
export const solidStructures = (world: World): (Platform | Transport | Part)[] =>
  world.transports.length || world.parts.length
    ? [...whole(world, world.platforms), ...world.transports, ...world.parts]
    : whole(world, world.platforms);
/** Those, and the mines of a minefield (src/sim/mines.ts), which can be shot too but that nothing bounces off. */
export const structures = (world: World): (Platform | Transport | Part | Mine)[] =>
  world.mines.length ? [...solidStructures(world), ...whole(world, world.mines)] : solidStructures(world);

export function damagePlatform(world: World, p: Platform, amount: number): void {
  if (!p.alive) return;
  p.hp -= amount;
  if (p.hp > 0) return;
  p.alive = false;
  world.turns?.wrecks.add(p);
  world.emit({ type: 'explosion', x: p.x, y: p.y, size: p.r * 4, color: p.spec.color, what: 'ship' });
}

/** How far its beam gets: the central body or a singularity stops it. */
export const reachOf = (world: World, p: Platform): number => clearLength(world, aimingLine(world, p), p.spec.range);

/** Could a beam of this platform, which is aiming, hit a thing here, with `room` round it? */
export const isAimedAt = (
  world: World,
  p: Platform,
  { x, y, r }: { x: number; y: number; r: number },
  room: number,
): boolean =>
  p.alive && p.aim > 0 && aimingLine(world, p).entry({ x, y }, r + p.spec.width / 2 + room, reachOf(world, p)) !== null;
