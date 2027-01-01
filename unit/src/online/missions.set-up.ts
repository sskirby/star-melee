// Missions played online, for the tests of them.
import { room, browser, type Room } from './room.ts';
import { World } from '../../../src/sim/sim.ts';
import type { Skill } from '../../../src/config/types.ts';
/** Nobody of this side is left, nor to come. */
export function lose(w: World, side: number) {
  for (const s of w.ships)
    if (s.side === side) {
      (w.fleets as unknown as unknown[][])[s.player].length = s.nth + 1;
      s.arriving = 0;
      s.crew = 0;
      s.alive = false;
    }
}

/** A room of this many, where the host has picked PvE. */
export async function online(people: number): Promise<Room> {
  const r = await room();
  for (let i = 2; i < people; i++) r.watch(await browser());
  r.settle();
  for (const g of r.all((x) => x)) g.seating.mission = { id: 'flagship', level: 'normal' }; // (not what an earlier test left behind)
  r.host.setMode('melee');
  r.host.seating.setSides('pve');
  r.settle();
  return r;
}
const all = (r: Room) => r.all((g) => g);
const ready = (r: Room) => {
  for (const g of all(r)) g.online!.setReady();
  r.settle();
};

/** Two people in the middle of a fight with the Kraken. */
export async function atTheKraken(level: Skill = 'normal') {
  const r = await online(2);
  r.host.seating.setMission({ id: 'kraken', level });
  r.settle();
  ready(r);
  return r;
}
