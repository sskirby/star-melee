// Lightning that jumps from what a beam hit to what is near it.

import type { BeamAbility } from '../../config/types.ts';
import { angleOf } from '../../maths/angles.ts';
import { hypot } from '../../maths/trig.ts';
import type { Point } from '../space/motion.ts';
import { hullId, isCloaked } from '../world/bodies.ts';
import type { Asteroid, Projectile, Ship, Target } from '../world/entities.ts';
import { onceAllHaveActed } from '../world/turns.ts';
import type { World } from '../world/world.ts';
import { damageAsteroid } from '../asteroid/breaking.ts';
import { evades } from '../ship/hull.ts';
import { applyStatus } from '../ship/status.ts';
import { shootDown } from '../projectile/hits.ts';
import { destroyDrone } from '../drone/drone.ts';
import { BEAM, solidBodyBetween, hostileProjectiles } from './beam.ts';
import type { ArcSource, BeamSpec, Stretch } from './beam.ts';

/** How far lightning leaps from one thing to another: from hull to hull. */
export const arcGap = (world: World, from: Point & { r: number }, to: Point & { r: number }): number =>
  world.arena.distance(from, to) - from.r - to.r;

/**
 * A chain beam (chain {jumps, range, rangeFactor}) arcs on from the first thing it hit to the
 * nearest other enemy ship, drone, projectile or asteroid, `jumps` times,
 * passing over what the beam itself `met` and the ships that `dodged` it.
 */
export function chainArc(
  world: World,
  s: Ship,
  from: ArcSource,
  ab: BeamSpec,
  dmg: number,
  { met, dodged }: Pick<Stretch, 'met' | 'dodged'>,
): void {
  let last: Point = from;
  for (const next of arcs(world, s, from, ab.chain!, [...dodged, ...met])) {
    met.add(hullId(next)!);
    showArc(world, s, last, next, ab);
    // An arc can miss a ship behind a mirage field too, and leaps on from there all the same.
    if (next.kind !== 'ship' || !evades(world, next, next.x, next.y)) strikeByArc(world, s, next, ab, dmg);
    last = next;
  }
}

/** The lightning of an arc, drawn from one thing to the next. */
function showArc(world: World, s: Ship, from: Point, to: Point, ab: BeamSpec): void {
  const dx = world.arena.dx(from, to),
    dy = world.arena.dy(from, to);
  world.emit({
    type: 'beam',
    x: from.x,
    y: from.y,
    angle: angleOf(dx, dy),
    length: hypot(dx, dy),
    color: ab.color,
    width: (ab.width ?? 3) * 0.7,
    duration: ab.duration ?? 0.1,
    owner: s.id,
    arc: true,
    look: ab.look,
  });
}

/** What an arc does to what it leapt to. */
function strikeByArc(world: World, s: Ship, hit: Target | Asteroid | Projectile, ab: BeamSpec, dmg: number): void {
  const { x, y } = hit;
  onceAllHaveActed(world, () => {
    if (hit.kind === 'projectile') shootDown(world, hit, x, y);
    else if (hit.kind === 'drone') {
      if (hit.alive) destroyDrone(world, hit);
    } else if (hit.kind === 'asteroid') damageAsteroid(world, hit, dmg);
    else {
      world.damage(hit, dmg, { at: { x, y }, by: BEAM, from: s });
      applyStatus(world, hit, ab.status, ab.color);
    }
  });
}

/** What a chain beam that hit `from` arcs on to, in turn: each time the nearest thing it hasn't hit yet, passing over these ids. */
export function* arcs(
  world: World,
  s: Ship,
  from: ArcSource,
  chain: NonNullable<BeamAbility['chain']>,
  passOver: Iterable<number>,
): Generator<Target | Asteroid | Projectile> {
  const done = new Set<number | undefined>([hullId(from), ...passOver]);
  let last = from,
    reach = chain.range;
  for (let j = 0; j < chain.jumps; j++) {
    let next: Target | Asteroid | Projectile | null = null,
      nd = Infinity;
    const pool: (Target | Asteroid | Projectile)[] = [
      ...world.hostileTargets(s),
      ...world.solidAsteroids().filter((a) => a.carried?.side !== s.side),
      ...hostileProjectiles(world, s),
    ];
    for (const t of pool) {
      if (!t.alive || done.has(hullId(t)) || isCloaked(t)) continue;
      const d = arcGap(world, last, t);
      if (d < reach && d < nd && !solidBodyBetween(world, last, t)) {
        nd = d;
        next = t;
      }
    }
    if (!next) return;
    done.add(hullId(next));
    yield next;
    last = next;
    reach *= chain.rangeFactor ?? 1;
  }
}
