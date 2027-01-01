// Fights with a singularity, for the tests of it.
import { ability } from '../../../support/helpers.ts';
import { byId, duel, stillShot, weightless } from '../arena.ts';
import type { Fight } from '../../../../src/sim/fight.ts';
import type { Ship, Well } from '../../../../src/sim/world/world.ts';
import type { ShipConfig } from '../../../../src/config/types.ts';
import { openWell } from '../../../../src/sim/projectile/payloads.ts';

const FRIGATE = 'singularity_frigate';
const CHARGE = ability(byId(FRIGATE), 'secondary', 'projectile');

/** Opens a singularity of `s`'s here, which pulls at nothing unless told to. */
export function open(w: Fight, s: Ship, x: number, y: number, pulls = false): Well {
  openWell(w, stillShot(w, s, { x, y }, CHARGE));
  w.projectiles.length = 0;
  const well = w.wells.at(-1)!;
  if (!pulls) well.GM = 0;
  return well;
}

/** Two ships without gravity, the second far off, and a singularity 300 to the right of the first. */
export function scene(a = 'iron_swarm', opts: { aCfg?: ShipConfig; b?: string } = {}) {
  const d = duel(a, opts.b ?? 'dominion_wedge', { rules: weightless, aCfg: opts.aCfg });
  d.t.x = 2000;
  d.t.y = -900;
  return { ...d, well: open(d.w, d.t, 300, 400) };
}
