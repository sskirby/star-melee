// The real game (bare-game.ts) with a melee picked on its menu, for the tests of melees.
import { openGame, type BareGame } from './bare-game.ts';
import type { MatchFlow } from '../../src/match/match-flow.ts';

type Options = Parameters<typeof openGame>[0];

/** The menu with a melee picked, everyone for themselves. */
export async function melee(options?: Options) {
  const p = await openGame(options),
    { game } = p;
  game.setMode('melee');
  return { p, game };
}

/** The menu with a melee of two teams picked. */
export async function teams(options?: Options) {
  const at = await melee(options);
  at.game.seating.setSides('teams');
  return at;
}

/** The menu with a melee of everyone against a mission picked. */
export async function pve(options?: Options) {
  const at = await melee(options);
  at.game.seating.setSides('pve');
  return at;
}

/** Play a match that has been decided until its result is up. */
export function toTheEnd({ p, game }: { p: BareGame; game: MatchFlow }): void {
  p.tickUntil(() => game.state === 'over', 600);
}
