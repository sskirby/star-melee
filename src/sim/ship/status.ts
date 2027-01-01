// What goes on on a ship for a while: corrosion, scrambled or frozen controls, its cloak, a salvo that is under way.

import { abilityOfType } from '../../config/abilities/index.ts';
import type { Color, StatusConfig } from '../../config/types.ts';
import type { Ship, Target } from '../world/entities.ts';
import { afterTurns } from '../world/turns.ts';
import type { World } from '../world/world.ts';
import { damageShip, endAll, isGuarded } from './hull.ts';

/** An attack takes the ship's cloak off, if it has one on, and hits this many times as hard for coming out of it. */
export function endCloak(world: World, s: Ship): number {
  if (!(s.cloak > 0)) return 1;
  afterTurns(world, () => decloak(world, s)); // for the enemy, it is hidden until it has fired
  return abilityOfType(s.cfg, 'cloak')?.firstShotMultiplier ?? 1;
}

/** Stop firing: on a cloak, a jump or a charging beam, and when it shuts down or dies. */
export function endSalvos(s: Ship): void {
  s.salvo.primary = s.salvo.secondary = null;
}

/** Damage over time (corrosion) ticking away on a ship. */
export function corrode(world: World, s: Ship): void {
  if (!s.dots.length) return;
  for (const d of s.dots) {
    d.next -= world.dt;
    if (d.next <= 0) {
      d.next += d.interval;
      d.left--;
      damageShip(world, s, d.damage, s.x, s.y, null, undefined, false, 'corrosion');
      world.emit({ type: 'drain', id: s.id, x: s.x, y: s.y, color: d.color });
    }
  }
  s.dots = s.dots.filter((d) => d.left > 0);
}

/** Put a status effect ({ kind, duration }) on a ship that a hit got through to. */
export function applyStatus(world: World, at: Target, st: StatusConfig | null | undefined, color: Color): void {
  const t = at.kind === 'part' ? at.owner : at; // (what hits a part of the flagship works on all of it)
  if (!st || t.kind !== 'ship' || !t.alive || isGuarded(t)) return;
  t.status[st.kind] = Math.max(t.status[st.kind] ?? 0, st.duration);
  if (st.kind === 'shutdown') endAll(t); // it stops all it is doing
  world.emit({ type: 'status', id: t.id, kind: st.kind, x: t.x, y: t.y, color });
}

export function decloak(world: World, s: Ship): void {
  if (s.cloak <= 0) return;
  s.cloak = 0;
  world.emit({ type: 'decloak', id: s.id, x: s.x, y: s.y });
}
