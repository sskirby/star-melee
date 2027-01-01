// Which ships come in a gauntlet. The game draws them for a run of its own, and the leaderboard's service for the run
// that everyone flies on a day (services/leaderboard/cloudflare/worker.ts), so this needs no DOM.

import type { Rng } from '../maths/util.ts';
import type { GauntletFight, ShipConfig } from '../config/types.ts';

type Scored = Pick<ShipConfig, 'id' | 'score'>;
type Fights = readonly Pick<GauntletFight, 'score'>[];

/** A ship for each fight: one at random from those with the right score that haven't come yet, or else the nearest score. Yours comes only if there is no other. */
export function drawOpponents<S extends Scored>(mine: Scored, ships: readonly S[], fights: Fights, rng: Rng): S[] {
  const others = ships.filter((s) => s.id !== mine.id);
  const all = others.length ? others : ships;
  let left = [...all];
  return fights.map(({ score: [min, max] }) => {
    if (!left.length) left = [...all];
    const off = (s: Scored) => Math.max(0, min - s.score, s.score - max);
    const least = Math.min(...left.map(off));
    const fit = left.filter((s) => off(s) === least);
    const ship = fit[Math.floor(rng() * fit.length)];
    left = left.filter((s) => s !== ship);
    return ship;
  });
}

/** The same for two players: two ships for each fight, one after the other, from the same scores. Neither player's own. */
export function drawPairs<S extends Scored>(
  [a, b]: readonly Scored[],
  ships: readonly S[],
  fights: Fights,
  rng: Rng,
): S[] {
  const others = ships.filter((s) => s.id !== b.id);
  return drawOpponents(
    a,
    others.length ? others : ships,
    fights.flatMap((f) => [f, f]),
    rng,
  );
}
