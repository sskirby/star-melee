// Missions played online, for the tests of them.
import { type Room } from './room.ts';
import type { Fight } from '../../../src/sim/fight.ts';
import { outOfShips } from '../sim/arena.ts';
import { all, ready } from './melee.set-up.ts';
import type { Skill } from '../../../src/config/types.ts';
import { roomOf } from './online-room.ts';
import type { Side } from '../../../src/sim/world/sides.ts';
/** Nobody of this side is left, nor to come. */
export const lose = (w: Fight, side: Side) => outOfShips(w, ...w.ships.filter((s) => s.side === side));

/** A room of this many, where the host has picked PvE. */
export async function online(people: number): Promise<Room> {
  const r = await roomOf(people);
  for (const g of all(r)) g.seating.mission = { id: 'flagship', level: 'normal' }; // (not what an earlier test left behind)
  r.host.setMode('melee');
  r.host.seating.setSides('pve');
  r.settle();
  return r;
}
/** Two people in the middle of a fight with the Kraken. */
export async function atTheKraken(level: Skill = 'normal') {
  const r = await online(2);
  r.host.seating.setMission({ id: 'kraken', level });
  r.settle();
  ready(r);
  return r;
}
