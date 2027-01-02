// What happens to a ship: what hits it, what its shields and its evasion stop, how it loses crew and how it is lost.

import { QUARTER_TURN, normAngle, times, toRadians, turned, within } from '../../maths/angles.ts';
import { shipLost } from '../world/central-body.ts';
import type { Hit, Ship } from '../world/entities.ts';
import type { World } from '../world/world.ts';
import { decloak, endSalvos } from './status.ts';

/** Mirage Field: a ship with an evading buff shrugs off a hit by chance. */
export function evades(world: World, t: Ship, x: number, y: number): boolean {
  const buff = t.buff?.ab;
  if (!buff?.evadeChance || world.rng() >= buff.evadeChance) return false;
  world.emit({ type: 'phase', id: t.id, x, y, color: buff.color });
  return true;
}

/** A ship loses as many crew as the hit does damage, but for what its shields stop, and its life with the last of them. */
export function damageShip(world: World, s: Ship, amount: number, hit: Hit = {}): void {
  const { x, y } = hit.at ?? s,
    { by, from = null, past = false, crash = null } = hit;
  if (!s.alive || amount <= 0) return;
  if (isSafe(world, s)) return; // (nothing is taken from it in the fight's last moments)
  if (isGuarded(s)) {
    world.emit({ type: 'deflect', id: s.id, x, y, by });
    return;
  }
  let left = amount;
  if (!past && isBehindSideShield(world, s, x, y)) {
    left -= soakOnSide(s, amount);
    world.emit({ type: 'deflect', id: s.id, x, y, by });
    if (Math.round(left) <= 0) return;
  }
  const before = s.crew;
  s.crew = Math.max(0, s.crew - Math.round(left));
  world.record?.hurt(s, before - s.crew, from);
  world.emit({ type: 'hit', id: s.id, x, y, amount: left, by });
  if (s.cloak > 0) decloak(world, s);
  if (s.crew > 0) return;
  loseLastCrew(world, s, crash);
}

/** Is the fight decided for this ship's side (World.safeSide)? */
const isSafe = (world: World, s: Ship): boolean => world.decided && s.side === world.safeSide;

/** The shield on a side takes as much of a hit as it has left. Says how much that was. */
function soakOnSide(s: Ship, amount: number): number {
  const soaked = Math.min(s.sideShield!, Math.round(amount));
  s.sideShield! -= soaked;
  return soaked;
}

/** A ship with no crew left is destroyed: at once or, while things happen together, once all have had their go. */
function loseLastCrew(world: World, s: Ship, crash: Ship['crashedInto']): void {
  world.turns?.destroyed.add(s);
  if (world.spares) {
    world.spared = true;
    return;
  }
  if (world.turns) world.turns.dying.set(s, () => destroyShip(world, s));
  else destroyShip(world, s, crash);
}

/** Whether a ship's shield or invulnerability stops whatever hits it. */
export const isGuarded = (s: Ship): boolean => s.shield > 0 || s.invuln > 0 || s.arriving > 0;

/** Is one of the shields on this ship's sides between it and what hits it at (x, y)? What has no place of its own on the hull, such as a blast or a crash, gets round it. */
export function isBehindSideShield(world: World, s: Ship, x: number, y: number): boolean {
  const has = s.mode && s.sideShield ? s.modeAb?.sideShield : undefined;
  if (!has || (x === s.x && y === s.y)) return false;
  const off = normAngle(world.arena.bearing(s, { x, y }) - s.angle),
    half = toRadians(times(has.arc, 0.5));
  return within(turned(off, times(QUARTER_TURN, -1)), half) || within(turned(off, QUARTER_TURN), half);
}

/** Does a shield, all round or on that side, soak up the whole of a hit of this much damage there? Then the hit does nothing else to the ship either. */
export function isSoaked(world: World, s: Ship, amount: number, x: number, y: number): boolean {
  const whole = Math.round(amount);
  return isGuarded(s) || (whole > 0 && whole <= (s.sideShield ?? 0) && isBehindSideShield(world, s, x, y));
}

/** Whatever a ship is in the middle of is over, as it is lost or leaves. */
export function endAll(s: Ship): void {
  s.channel = null;
  s.tractorTarget = null;
  s.charging = null;
  s.sweep = null;
  endSalvos(s);
  s.spool = null;
}

function destroyShip(world: World, s: Ship, crash: Ship['crashedInto'] = null): void {
  s.alive = false;
  s.lostFor = 0;
  s.crashedInto = crash;
  endAll(s);
  world.emit({
    type: 'explosion',
    x: s.x,
    y: s.y,
    size: s.r * 4,
    color: s.cfg.model?.engine ?? '#ffaa55',
    id: s.id,
    what: 'ship',
  });
  shipLost(world);
}

/** What can destroy a ship: flying into the central body, a singularity or an asteroid, or the fighting (shots, its own included, and ramming). */
export type Killer = NonNullable<Ship['crashedInto']>['what'] | 'combat';

/** What destroyed this ship, or null if it lives. */
export const whatDestroyed = (s: Ship): Killer | null => (s.alive ? null : (s.crashedInto?.what ?? 'combat'));
