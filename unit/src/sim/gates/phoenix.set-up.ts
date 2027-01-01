// Fights in which a lost ship comes back, for the tests of it.
import { teamSeats } from '../../../../src/sim/world/seats.ts';
import { Fight } from '../../../../src/sim/fight.ts';
import { byId, run, weightless } from '../arena.ts';

const A = byId('iron_swarm'),
  B = byId('chrome_raider'),
  C = byId('talon_interceptor');

/** Ships of a side with a phoenix core, `wing` of them at once, against two that nothing hurts. */
export function battle(ours = [A, C, C], wing = 1): Fight {
  const teamFleets = [ours, [B, B]],
    w = new Fight(weightless, teamSeats(teamFleets, [...Array<number>(wing).fill(0), 1]), {
      seed: 2,
      teamFleets,
      phoenix: { side: 0, crewShare: 0.5 },
    });
  w.asteroids.length = 0;
  for (const s of w.ships) s.invuln = s.side ? 999 : 0;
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
  const w = battle(ours, wing);
  lose(w);
  untilNext(w);
  return w;
}
