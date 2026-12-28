// Minefields: a belt of mines that nobody owns circles the central body in some of the campaign's battles
// (WorldOptions.mines), and some planets in other fights (game.json centralBody.minefield). One that a ship of any side
// comes close to is set off, and blows up a moment later: it hurts every ship and drone near it, and sets off the mines
// there. Shooting it does the same at once, and so does a rock that hits it, which the blast hurts too. Drones that touch one
// do nothing to it, and nothing pushes it.

import { FULL_TURN, radians, toRadians, turned, turnIn } from '../angles.ts';
import { drain, lerp, smooth } from '../curves.ts';
import { makeRng } from '../util.ts';
import { cos, sin } from '../trig.ts';
import { afterTurns, NOBODY } from './common.ts';
import { damage, damageAsteroid } from './damage.ts';
import type { World } from '../sim.ts';
import type { Mine } from '../entities.ts';
import type { MineConfig } from '../types.ts';

/** How many mines there are. */
export interface Minefield { count: number; spec: MineConfig }

/** How far a mine may be from its even place on the way round, as a share of the gap between two. */
const UNEVEN = 0.35;
/** No mine is laid where it would be this close to going off at a ship, as the ships can start in the belt. */
const START_CLEARANCE = 110;

/** Spread them round the central body, no two at quite the same height, with a gap where a ship starts. */
export function placeMines(world: World, { count, spec }: Minefield, rng: () => number = world.rng): void {
  const first = rng() * FULL_TURN;
  for (let i = 0; i < count; i++) {
    const orbit = radians(first + ((i + (rng() * 2 - 1) * UNEVEN) * FULL_TURN) / count), out = world.theme.centralBody.radius + spec.height + rng() * spec.width;
    const m: Mine = { id: world.nextId++, kind: 'mine', side: NOBODY, spec, orbit, out, x: 0, y: 0, vx: 0, vy: 0, r: spec.radius, mass: 0, alive: true, hp: spec.hp, fuse: 0 };
    move(world, m);
    if (world.ships.some((s) => world.arena.distance(m, s) < spec.trigger + s.r + START_CLEARANCE)) continue;
    if (world.asteroids.some((a) => world.arena.touching(m, a))) continue; // (it would go off at once)
    if (world.platforms.some((p) => world.arena.touching(m, p))) continue; // (it would stay there, inside it)
    world.add(world.mines, m);
  }
}

/** Sets the draws of which planets have a minefield, and where its mines are, apart from a match's other draws. */
const MINES_SEED = 0x2c1b3c6d;

/** Some planets have a minefield, by the match's seed. Never a star or a black hole, which have hazards of their own. */
export function placePlanetMines(world: World, seed = world.seed): void {
  const cfg = world.game.centralBody.minefield;
  if (!cfg || world.theme.centralBody.kind !== 'planet') return;
  const { share, count, ...spec } = cfg, draw = makeRng((seed ^ MINES_SEED) >>> 0);
  if (draw() < share) placeMines(world, { count, spec }, draw);
}

function move(world: World, m: Mine): void {
  const { centralBody: body } = world, speed = toRadians(m.spec.orbitSpeed) * m.out, out = m.presence === undefined ? m.out : lerp(body.r, m.out, smooth(m.presence));
  world.arena.place(m, body.x + cos(m.orbit) * out, body.y + sin(m.orbit) * out);
  m.vx = -sin(m.orbit) * speed;
  m.vy = cos(m.orbit) * speed;
}

export function updateMines(world: World): void {
  const { dt, arena } = world, rocks = world.mines.length ? world.solidAsteroids() : [];
  for (const m of world.mines) {
    if (!m.alive) continue;
    m.orbit = turned(m.orbit, turnIn(m.spec.orbitSpeed, dt));
    move(world, m);
    if (m.presence !== undefined) continue;
    const rock = world.endTimer === null && rocks.find((a) => a.alive && arena.touching(m, a));
    if (rock) {
      blowUp(world, m);
      damageAsteroid(world, rock, m.spec.damage);
    } else if (m.fuse > 0) {
      m.fuse = drain(m.fuse, dt);
      if (m.fuse <= 0) blowUp(world, m);
    } else if (world.endTimer === null && world.ships.some((s) => s.alive && arena.distance(m, s) < m.spec.trigger + s.r)) m.fuse = m.spec.fuseSeconds;
  }
}

export function damageMine(world: World, m: Mine, amount: number): void {
  if (!m.alive) return;
  m.hp -= amount;
  if (m.hp <= 0) blowUp(world, m);
}

function blowUp(world: World, m: Mine): void {
  const { spec: { blast, damage: harm, color, fuseSeconds } } = m, { x, y } = m, near = (o: { x: number; y: number; r: number }) => world.arena.distance(m, o) < blast + o.r;
  m.alive = false;
  world.emit({ type: 'explosion', x, y, size: blast, color, debris: true, what: 'mine' });
  // (With the shots of the step, so that two ships in the same blast both feel it.)
  afterTurns(world, () => {
    for (const s of world.ships) if (s.alive && near(s)) damage(world, s, harm, s.x, s.y);
    for (const d of world.drones) if (d.alive && near(d)) damage(world, d, harm, d.x, d.y);
  });
  if (world.endTimer !== null) return; // (nor does it set off others once the fight is decided)
  for (const other of world.mines) if (other.alive && other.presence === undefined && other.fuse <= 0 && near(other)) other.fuse = fuseSeconds;
}
