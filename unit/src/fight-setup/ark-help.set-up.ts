// Fights in which the ark can help, for the tests of it.
import assert from 'node:assert/strict';
import { teamSeats, type Seat } from '../../../src/sim/world/seats.ts';
import { sendHelp } from '../../../src/fight-setup/ark-help.ts';
import { campaignRules } from '../../../src/config/campaign-rules.ts';
import { Fight } from '../../../src/sim/fight.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { byId, run, weightless } from '../sim/arena.ts';
import { readJson } from '../../support/helpers.ts';
import { OURS, THEIRS } from '../../../src/sim/world/sides.ts';

const loaded = loadConfig(readJson),
  campaign = campaignRules(loaded),
  { help } = campaign;
const A = byId('iron_swarm'),
  B = byId('chrome_raider'),
  C = byId('talon_interceptor');

/** Ships of the ark against two of the Dominion, three seats at most on its side: a fourth ship is in reserve. */
export function fight(ours = [A, B, C, A], rules = weightless) {
  const teamFleets = [ours, [B, B]],
    seats: Seat[] = teamSeats(teamFleets, [...ours.slice(0, 3).map(() => OURS), THEIRS, THEIRS]);
  if (ours.length > 3) seats.push({ ship: ours[3], side: OURS, empty: true });
  const w = new Fight(rules, seats, { seed: 2, teamFleets });
  for (const s of w.ships) s.invuln = 0;
  return w;
}

/** The fight has gone on for a while, and nobody has called the ship in reserve. */
export function reserveWaiting() {
  const w = fight(),
    spare = w.ships.at(-1)!;
  run(w, 8);
  return { w, spare };
}
/** The ship in reserve has been called, and has come through its gate. */
export function reserveIn(): Fight {
  const { w } = reserveWaiting();
  assert.ok(sendHelp(w, 'reserve', help));
  run(w, w.game.match.gate.openSeconds + 1);
  return w;
}
