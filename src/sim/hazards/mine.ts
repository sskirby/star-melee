// Minefields: a belt of mines that nobody owns circles the central body in some of the campaign's battles
// (WorldOptions.mines), and some planets in other fights (game.json centralBody.minefield). One that a ship of any side
// comes close to is set off, and blows up a moment later: it hurts every ship and drone near it, and sets off the mines
// there. Shooting it does the same at once, and so does an asteroid that hits it, which the blast hurts too. Drones that touch one
// do nothing to it, and nothing pushes it.

import type { MineConfig } from '../../config/types.ts';
import { FULL_TURN, radians, turnIn, turned } from '../../maths/angles.ts';
import type { Radians } from '../../maths/angles.ts';
import { drain } from '../../maths/curves.ts';
import { makeRng } from '../../maths/util.ts';
import { isExposed, isWhole } from '../world/bodies.ts';
import type { EveryField, Mine } from '../world/entities.ts';
import type { Minefield } from '../world/plans.ts';
import { afterTurns } from '../world/turns.ts';
import type { World } from '../world/world.ts';
import { damageAsteroid } from '../asteroid/breaking.ts';
import { placeInOrbit } from './launch.ts';

/** How far a mine may be from its even place on the way round, as a share of the gap between two. */
const UNEVEN = 0.35;
/** No mine is laid where it would be this close to going off at a ship, as the ships can start in the belt. */
const START_CLEARANCE = 110;

/** Spread them round the central body, no two at quite the same height, with a gap where a ship starts. */
export function placeMines(world: World, { count, spec }: Minefield, rng: () => number = world.rng): void {
  const first = rng() * FULL_TURN;
  for (let i = 0; i < count; i++) {
    const orbit = radians(first + ((i + (rng() * 2 - 1) * UNEVEN) * FULL_TURN) / count),
      out = world.theme.centralBody.radius + spec.height + rng() * spec.width;
    const m = newMine(world, spec, orbit, out);
    if (isBadPlace(world, m)) continue;
    world.add(world.mines, m);
  }
}

/** A mine at its place on the way round, `out` from the central body's middle. */
function newMine(world: World, spec: MineConfig, orbit: Radians, out: number): Mine {
  const m: EveryField<Mine> = {
    id: world.nextId++,
    kind: 'mine',
    side: NOBODY,
    spec,
    orbit,
    out,
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    r: spec.radius,
    mass: 0,
    alive: true,
    hp: spec.hp,
    fuse: 0,
    presence: 1,
    leaving: undefined,
  };
  placeInOrbit(world, m);
  return m;
}

/** Would a mine here go off as the fight starts, or be stuck? */
function isBadPlace(world: World, m: Mine): boolean {
  if (world.ships.some((s) => world.arena.distance(m, s) < m.spec.trigger + s.r + START_CLEARANCE)) return true;
  if (world.asteroids.some((a) => world.arena.touching(m, a))) return true; // (it would go off at once)
  return world.platforms.some((p) => world.arena.touching(m, p)); // (it would stay there, inside it)
}

/** Sets the rolls of which planets have a minefield, and where its mines are, apart from a fight's other rolls. */
const MINES_SEED = 0x2c1b3c6d;

/** Some planets have a minefield, by the fight's seed. Never a star or a black hole, which have hazards of their own. */
export function placePlanetMines(world: World, seed = world.seed): void {
  const cfg = world.game.centralBody.minefield;
  if (!cfg || world.theme.centralBody.kind !== 'planet') return;
  const { share, count, ...spec } = cfg,
    roll = makeRng((seed ^ MINES_SEED) >>> 0);
  if (roll() < share) placeMines(world, { count, spec }, roll);
}

/** Is a ship close enough to set it off? */
const isSensed = (world: World, m: Mine): boolean =>
  world.ships.some((s) => s.alive && world.arena.distance(m, s) < m.spec.trigger + s.r);

/** Every mine goes on round its orbit, and goes off at an asteroid, or a while after a ship came near. */
export function advanceMines(world: World): void {
  const { dt, arena } = world,
    asteroids = world.mines.length ? world.solidAsteroids() : [];
  for (const m of world.mines) {
    if (!m.alive) continue;
    m.orbit = turned(m.orbit, turnIn(m.spec.orbitSpeed, dt));
    placeInOrbit(world, m);
    if (!isWhole(m)) continue;
    const asteroid = world.endTimer === null && asteroids.find((a) => a.alive && arena.touching(m, a));
    if (asteroid) {
      blowUp(world, m);
      damageAsteroid(world, asteroid, m.spec.damage);
    } else if (m.fuse > 0) {
      m.fuse = drain(m.fuse, dt);
      if (m.fuse <= 0) blowUp(world, m);
    } else if (world.endTimer === null && isSensed(world, m)) m.fuse = m.spec.fuseSeconds;
  }
}

export function damageMine(world: World, m: Mine, amount: number): void {
  if (!m.alive) return;
  m.hp -= amount;
  if (m.hp <= 0) blowUp(world, m);
}

function blowUp(world: World, m: Mine): void {
  const {
    spec: { blast, color },
    x,
    y,
  } = m;
  m.alive = false;
  world.emit({ type: 'explosion', x, y, size: blast, color, debris: true, what: 'mine' });
  // (With the projectiles of the step, so that two ships in the same blast both feel it.)
  afterTurns(world, () => hurtByBlast(world, m));
  if (world.endTimer !== null) return; // (nor does it set off others once the fight is decided)
  lightMinesNear(world, m);
}

const inBlast = (world: World, m: Mine, o: { x: number; y: number; r: number }): boolean =>
  world.arena.distance(m, o) < m.spec.blast + o.r;

/** Every ship and drone near a mine that blows up feels it. */
function hurtByBlast(world: World, m: Mine): void {
  const harm = m.spec.damage;
  for (const s of world.ships) if (s.alive && inBlast(world, m, s)) world.damage(s, harm, s.x, s.y);
  for (const d of world.drones) if (isExposed(d) && inBlast(world, m, d)) world.damage(d, harm, d.x, d.y);
}

/** The other mines in the blast are set off too. */
function lightMinesNear(world: World, m: Mine): void {
  for (const other of world.mines)
    if (other.alive && isWhole(other) && other.fuse <= 0 && inBlast(world, m, other)) other.fuse = m.spec.fuseSeconds;
}

/** The side of what belongs to no player (a mine, a neutral platform), so it is everybody's enemy. */
export const NOBODY = -1;
