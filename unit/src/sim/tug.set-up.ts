// Fights over a wreck, for the tests of them.
import { teamSeats } from '../../../src/sim/seats.ts';
import { campaignRules } from '../../../src/config/campaign-rules.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { World, type WorldOptions } from '../../../src/sim/sim.ts';
import { damageShip } from '../../../src/sim/damage.ts';
import { goalOf } from '../../../src/sim/tug.ts';
import type { Hulk, Ship } from '../../../src/sim/entities.ts';
import type { GameConfig, ShipConfig } from '../../../src/config/types.ts';
import { byId, run, weightless } from './arena.ts';
import { readJson } from '../../support/helpers.ts';

const loaded = loadConfig(readJson),
  { game } = loaded,
  campaign = campaignRules(loaded),
  spec = campaign.tugs;
const A = byId('iron_swarm'),
  B = byId('chrome_raider'),
  SIDES = [0, 0, 1, 1];

/** Two against two with a wreck between them. Nobody is hurt, unless they are to be. `people`: the seats that aren't computers. */
export function battle({
  falls = false,
  people = [],
  rules = weightless as GameConfig,
  seed = 2,
  teamFleets = [
    [A, B],
    [B, A],
  ] as ShipConfig[][],
  ...more
}: WorldOptions & {
  falls?: boolean;
  people?: number[];
  rules?: GameConfig;
  teamFleets?: ShipConfig[][];
} = {}): World & { hulk: Hulk } {
  const w = new World(
    rules,
    teamSeats(teamFleets, SIDES).map((seat, i) => ({ ...seat, human: people.includes(i) })),
    { seed, teamFleets, tug: { side: 0, spec, ...(falls ? { falls } : {}) }, ...more },
  );
  for (const s of w.ships) s.invuln = 9999;
  return Object.assign(w, { hulk: w.hulks[0] });
}
/** Put a ship this far to the left of the wreck, both at rest. */
export function beside(w: World & { hulk: Hulk }, s: Ship, off = 80): void {
  w.arena.place(s, w.hulk.x - off, w.hulk.y);
  Object.assign(s, { vx: 0, vy: 0 });
  Object.assign(w.hulk, { vx: 0, vy: 0 });
}
/** Put the wreck just outside the gate of a side, on its way in. */
export function atGate(w: World & { hulk: Hulk }, side: number): void {
  const g = goalOf(w, side)!;
  w.arena.place(w.hulk, g.x, g.y - g.r - 5);
  Object.assign(w.hulk, { vx: 0, vy: 200 });
}
export const beat = (w: World, ...which: number[]) => {
  for (const i of which) {
    w.ships[i].invuln = 0;
    damageShip(w, w.ships[i], 999);
  }
};

/** One of the others has the wreck on its line. `d`, the other of them, is near the first of ours. */
export function towedByFoe() {
  const w = battle({ rules: game }),
    [a, , c, d] = w.ships;
  beside(w, c);
  run(w, 0.05);
  w.arena.place(d, a.x + 150, a.y);
  return { w, a, c, d };
}
