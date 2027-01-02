// Bombs that set off whatever they destroy, which sets off what is near that (`explode.chain`).

import type { Asteroid, Blast, ChainReaction, Projectile, Target, Turns } from '../world/entities.ts';
import type { World } from '../world/world.ts';
import { blast, inBlast } from './bomb.ts';
import type { Side } from '../world/sides.ts';

/** A bomb with `chain` goes off, once everything else in this round has hit (settle, src/sim/world/turns.ts). */
export function startChain(world: World, p: Projectile, turns: Turns): void {
  turns.spreadChains = () => spreadChains(world, turns);
  turns.chains.push({
    bomb: p,
    next: [{ x: p.x, y: p.y, radius: p.explode!.radius }],
    blasts: [],
    hurt: new Set(),
    set: new Set(),
  });
}

/**
 * The chain reactions run their course, link by link: all of their new blasts, and then a new one, for each of them, for every
 * destroyed thing in its blasts that has not gone off in it yet: an asteroid, a solid projectile, a drone or a ship, whatever destroyed it in these
 * turns. (Which came first is chance.) It is as big as the bomb's own, or for an asteroid its size times radiusPerSize if that is
 * bigger. However many of them reach a ship or drone, one bomb hurts it once.
 */
function spreadChains(world: World, turns: Turns): void {
  do {
    for (const c of turns.chains) {
      for (const b of c.next) blast(world, c.bomb, b, c.hurt);
      c.blasts.push(...c.next);
      c.next = [];
    }
    for (const c of turns.chains) c.next = nextBlasts(world, turns, c);
  } while (turns.chains.some((c) => c.next.length));
}

/** The blasts of the destroyed things that a chain reaction has reached and not set off yet. */
function nextBlasts(world: World, turns: Turns, c: ChainReaction): Blast[] {
  const { radius, chain } = c.bomb.explode!,
    next: Blast[] = [];
  for (const e of turns.destroyed) {
    if (c.set.has(e.id) || (e.kind === 'projectile' && !isSolid(e))) continue;
    if (isOnSide(e, c.bomb.owner.side) || !c.blasts.some((b) => inBlast(world, b, e))) continue;
    c.set.add(e.id);
    next.push({ x: e.x, y: e.y, radius: Math.max(radius, e.kind === 'asteroid' ? e.r * chain!.radiusPerSize : 0) });
  }
  return next;
}

/**
 * A projectile with something to it, which a chain reaction can set off, not one of energy: a slug or shell (which have mass and fall), a
 * missile or mine (which can be shot down), a bomb, or a disc that flies back.
 */
const isSolid = (p: Projectile): boolean =>
  (p.mass > 0 && p.gravity) || p.shootable || !!p.returns || (!!p.explode && !p.explode.chain);

/** Is this that side's own? An asteroid never is, not even one that a claw holds. */
function isOnSide(e: Target | Asteroid | Projectile, side: Side): boolean {
  if (e.kind === 'asteroid') return false;
  return ('side' in e ? e.side : e.owner.side) === side;
}
