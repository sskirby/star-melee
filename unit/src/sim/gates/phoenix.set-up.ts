// Fights in which a lost ship comes back, for the tests of it.
import { teamSeats } from '../../../../src/sim/world/seats.ts';
import { Fight } from '../../../../src/sim/fight.ts';
import { byId, run, weightless } from '../arena.ts';
import { OURS, type Side, THEIRS } from '../../../../src/sim/world/sides.ts';

const A = byId('iron_swarm'),
  B = byId('chrome_raider'),
  C = byId('talon_interceptor');

/** Ships of a side with a phoenix core, `wing` of them at once, against two that nothing hurts. */
export function fight(ours = [A, C, C], wing = 1): Fight {
  const teamFleets = [ours, [B, B]],
    w = new Fight(weightless, teamSeats(teamFleets, [...Array<Side>(wing).fill(OURS), THEIRS]), {
      seed: 2,
      teamFleets,
      phoenix: { side: OURS, crewShare: 0.5 },
    });
  w.asteroids.length = 0;
  for (const s of w.ships) s.invuln = s.side === THEIRS ? 999 : 0;
  return w;
}
export const lose = (w: Fight, seat = 0) => {
  Object.assign(w.ships[seat], { alive: false, crew: 0, lostFor: 0 });
  w.step(w.ships.map(() => ({})));
};
/** Waits until the next ship has come. */
export const untilNext = (w: Fight) => run(w, w.game.match.gate.waitSeconds + 0.1);
/** The first ship was lost, and is back. */
export function back(ours?: (typeof A)[], wing?: number): Fight {
  const w = fight(ours, wing);
  lose(w);
  untilNext(w);
  return w;
}
