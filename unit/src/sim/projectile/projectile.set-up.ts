// What the tests of shots, in the projectiles.*.test.ts files, share.
import { ability } from '../../../support/helpers.ts';
import { byId } from '../arena.ts';
import type { Fight } from '../../../../src/sim/fight.ts';
import type { Point } from '../../../../src/sim/space/motion.ts';
import type { Projectile, Ship } from '../../../../src/sim/world/entities.ts';
import type { Slot } from '../../../../src/config/types.ts';

/** The shot that the ship of this id fires from this slot. */
export const shotOf = (ship: string, slot: Slot = 'primary') => ability(byId(ship), slot, 'projectile');

export const shotsOf = (w: Fight, s: Ship): Projectile[] => w.projectiles.filter((p) => p.owner === s);

export const newestShot = (w: Fight): Projectile => w.projectiles.at(-1)!;

/** Moves every shot to this place, each keeping its speed. */
export const gather = (w: Fight, { x, y }: Point) => {
  for (const p of w.projectiles) Object.assign(p, { x, y });
};

/** Gives the ship a mirage field that lets a shot pass by this chance. */
export const mirageField = (ship: Ship, evadeChance: number, seconds = 9) => {
  ship.buff = { ab: { ...ability(byId('wraithsong_corsair'), 'secondary', 'buff'), evadeChance }, t: seconds };
};
