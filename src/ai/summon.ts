// When the computer pilot launches drones, and calls them back.

import type { Ship } from '../sim/world/world.ts';
import type { SummonAbility } from '../config/types.ts';
import { canRecall } from '../sim/abilities/summon.ts';
import { isExposed, isLoose } from '../sim/world/bodies.ts';
import type { AbilityRules } from './rule.ts';
import { beingSought } from './threats.ts';
import type { AIPilot } from './ai.ts';

/** Fighters are called back when a missile or an enemy drone comes this near their mothership, and sent out again when none is within the second. */
const GUARD_STARTS = 450;
const GUARD_ENDS = 700;
/** A launch of boarders that takes more than this share of a full crew costs a ship more than it can win. */
const BIG_LAUNCH = 0.25;
/** Launch drones at an enemy within this distance: further off, they'd spend their lives getting there. */
const DRONE_LAUNCH_DISTANCE = 1000;
/** Drop a decoy when the enemy is this close, whether or not anything hunts us (`beingSought`). */
const DECOY_ENEMY_DISTANCE = 280;

export const summon: AbilityRules<SummonAbility> = {
  // (Calling fighters back or sending them out again costs nothing, and takes a new press.)
  first: (pilot, ab, _, { slot }) => {
    const s = pilot.ship;
    return canRecall(pilot.world, s, ab) ? !s.prev[slot] && !!s.recalled !== wantGuard(pilot) : undefined;
  },
  atTransport: (pilot, ab, { affordable }) => {
    if (['boarder', 'leech', 'limpet'].includes(ab.drone)) return false;
    return ab.drone === 'decoy' ? affordable && beingSought(pilot) : undefined;
  },
  wasted: (_pilot, ab, _sit, { guard, gap, aimed }) => {
    if (ab.drone === 'decoy' || ab.drone === 'leech') return false;
    return (aimed || ab.drone === 'boarder' || ab.drone === 'limpet') && guard > gap / Math.max(1, ab.speed); // (boarders and limpets are no use against a decoy)
  },
  want: (pilot, ab, { enemy, distance }, { affordable }) => {
    if (ab.drone === 'decoy') return affordable && (beingSought(pilot) || (!!enemy && distance < DECOY_ENEMY_DISTANCE));
    if (ab.drone === 'limpet' && !!enemy && !roomForLimpet(pilot, ab, enemy)) return false;
    if (ab.drone === 'boarder' && ab.crewFromShip && isBigLaunch(pilot, ab)) return false;
    return affordable && !!enemy && distance < DRONE_LAUNCH_DISTANCE;
  },
};

/** Would this launch take too many of our crew? */
const isBigLaunch = ({ ship }: AIPilot, { droneCrew, count }: SummonAbility): boolean =>
  droneCrew * (count ?? 1) > ship.crewMax * BIG_LAUNCH;

/** Is there room on this enemy for another limpet, once those that are on their way have landed? */
function roomForLimpet(pilot: AIPilot, { limpet }: SummonAbility, enemy: Ship): boolean {
  const coming = pilot.world.drones.filter(
    (d) => d.alive && d.type === 'limpet' && d.owner.side === pilot.ship.side,
  ).length;
  return !!limpet && (enemy.limpets?.length ?? 0) + coming < limpet.most;
}

/** Should our fighters be home to guard us? While missiles or drones are coming for us, and until those are well gone. */
export function wantGuard(pilot: AIPilot): boolean {
  const w = pilot.world,
    s = pilot.ship,
    reach = s.recalled ? GUARD_ENDS : GUARD_STARTS;
  return (
    w.projectiles.some(
      (p) =>
        isLoose(p) &&
        p.owner.side !== s.side &&
        (p.shootable || p.stoppedByShots) &&
        !(p.orbit && !p.launched) &&
        w.arena.distance(s, p) < reach,
    ) ||
    w.drones.some(
      (d) =>
        isExposed(d) && d.owner.side !== s.side && !d.returning && d.type !== 'decoy' && w.arena.distance(s, d) < reach,
    )
  );
}
