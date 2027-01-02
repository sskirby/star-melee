// Fights over a wreck, for the tests of them.
import { teamSeats } from '../../../../src/sim/world/seats.ts';
import { campaignRules } from '../../../../src/config/campaign-rules.ts';
import { loadConfig } from '../../../../src/config/config.ts';
import { Fight } from '../../../../src/sim/fight.ts';
import type { WorldOptions } from '../../../../src/sim/world/world.ts';
import { goalOf } from '../../../../src/sim/missions/tug.ts';
import type { Wreck, Ship } from '../../../../src/sim/world/entities.ts';
import type { GameConfig, ShipConfig } from '../../../../src/config/types.ts';
import { byId, run, unhurt, weightless } from '../arena.ts';
import { readJson } from '../../../support/helpers.ts';
import { OURS, type Side, THEIRS } from '../../../../src/sim/world/sides.ts';

const loaded = loadConfig(readJson),
  { game } = loaded,
  campaign = campaignRules(loaded),
  spec = campaign.tugs;
const A = byId('iron_swarm'),
  B = byId('chrome_raider'),
  SIDES = [OURS, OURS, THEIRS, THEIRS];

/** Two against two with a wreck between them. Nobody is hurt, unless they are to be. `people`: the seats that aren't computers. */
export function fight({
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
} = {}): Fight & { wreck: Wreck } {
  const w = new Fight(
    rules,
    teamSeats(teamFleets, SIDES).map((seat, i) => ({ ...seat, human: people.includes(i) })),
    { seed, teamFleets, tug: { side: OURS, spec, ...(falls ? { falls } : {}) }, ...more },
  );
  unhurt(w.ships);
  return Object.assign(w, { wreck: w.wrecks[0] });
}
/** Put a ship this far to the left of the wreck, both at rest. */
export function beside(w: Fight & { wreck: Wreck }, s: Ship, off = 80): void {
  w.arena.place(s, w.wreck.x - off, w.wreck.y);
  Object.assign(s, { vx: 0, vy: 0 });
  Object.assign(w.wreck, { vx: 0, vy: 0 });
}
/** Put the wreck just outside the gate of a side, on its way in. */
export function atGate(w: Fight & { wreck: Wreck }, side: Side): void {
  const g = goalOf(w, side)!;
  w.arena.place(w.wreck, g.x, g.y - g.r - 5);
  Object.assign(w.wreck, { vx: 0, vy: 200 });
}

/** One of the others has the wreck on its line. `d`, the other of them, is near the first of ours. */
export function towedByEnemy() {
  const w = fight({ rules: game }),
    [a, , c, d] = w.ships;
  beside(w, c);
  run(w, 0.05);
  w.arena.place(d, a.x + 150, a.y);
  return { w, a, c, d };
}
