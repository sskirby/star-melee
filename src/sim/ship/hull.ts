// What happens to a ship: what hits it, what its shields and its evasion stop, how it loses crew and how it is lost.

import { QUARTER_TURN, normAngle, times, toRadians, turned, within } from '../../maths/angles.ts';
import { shipLost } from '../world/central-body.ts';
import type { HitBy, HurtBy, Ship } from '../world/entities.ts';
import { convoyWonBy } from '../world/task.ts';
import type { World } from '../world/world.ts';
import { decloak, endSalvos } from './status.ts';

/** Holo-field: a ship with an evading buff shrugs off a hit by chance. */
export function evades(world: World, t: Ship, x: number, y: number): boolean {
  const buff = t.buff?.ab;
  if (!buff?.evadeChance || world.rng() >= buff.evadeChance) return false;
  world.emit({ type: 'phase', id: t.id, x, y, color: buff.color });
  return true;
}

/**
 * `crash`: set when the damage is from flying into something, so a fatal crash can get a joke.
 * `by`: the weapon, so the hit sounds like it.
 * `past`: it gets round any shield on one side of the hull, as a blast does, or is done by boarders who are inside.
 * `from`: whose doing it is, for the record (World.record); null: nobody's.
 */
export function damageShip(
  world: World,
  s: Ship,
  amount: number,
  x = s.x,
  y = s.y,
  crash: Ship['crashedInto'] = null,
  by?: HitBy,
  past = false,
  from: HurtBy = null,
): void {
  if (!s.alive || amount <= 0) return;
  if (hasWon(world, s)) return; // (it has done what it came for: nothing takes that away in the fight's last moments)
  if (isGuarded(s)) {
    world.emit({ type: 'deflect', id: s.id, x, y, by });
    return;
  }
  let left = amount;
  if (!past && sideShieldStops(world, s, x, y)) {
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

/** Is the fight held open with this ship's side as the one that has done its task? */
const hasWon = (world: World, s: Ship): boolean =>
  world.held && s.side === (world.towedBy ?? convoyWonBy(world) ?? world.tasked);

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
  if (world.turns) world.turns.dying.set(s, () => destroyShip(world, s, null));
  else destroyShip(world, s, crash);
}

/** Whether a ship's shield or invulnerability stops whatever hits it. */
export const isGuarded = (s: Ship): boolean => s.shield > 0 || s.invuln > 0 || s.arriving > 0;

/** Is one of the shields on this ship's sides between it and what hits it at (x, y)? What has no place of its own on the hull, such as a blast or a crash, gets round it. */
export function sideShieldStops(world: World, s: Ship, x: number, y: number): boolean {
  const has = s.mode && s.sideShield ? s.modeAb?.sideShield : undefined;
  if (!has || (x === s.x && y === s.y)) return false;
  const off = normAngle(world.arena.bearing(s, { x, y }) - s.angle),
    half = toRadians(times(has.arc, 0.5));
  return within(turned(off, times(QUARTER_TURN, -1)), half) || within(turned(off, QUARTER_TURN), half);
}

/** Does a shield, all round or on that side, soak up the whole of a hit of this much damage there? Then the hit does nothing else to the ship either. */
export function isSoaked(world: World, s: Ship, amount: number, x: number, y: number): boolean {
  const whole = Math.round(amount);
  return isGuarded(s) || (whole > 0 && whole <= (s.sideShield ?? 0) && sideShieldStops(world, s, x, y));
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

function destroyShip(world: World, s: Ship, crash: Ship['crashedInto']): void {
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
