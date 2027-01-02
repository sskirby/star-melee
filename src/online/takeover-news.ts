// What a melee's players and spectators read when the computer takes over somebody's ship, and when that player is back.
// The host's page decides what is news (MeleeRoom), and sends it to the others with 'covered'.

import { isOut } from '../sim/gates/gates.ts';
import type { World } from '../sim/world/world.ts';

/** Why the computer flies for a player of a melee. `behind`: their page is there, but plays too slowly, or not at all. */
export type WhyCovered = 'quit' | 'lost' | 'away' | 'behind';
export type TakeoverNews = WhyCovered | 'back';

const WORDS: Record<TakeoverNews, string> = {
  quit: 'left',
  lost: 'lost the connection',
  away: 'is away',
  behind: "isn't keeping up",
  back: 'is back',
};

export const isTakeoverNews = (news: unknown): news is TakeoverNews =>
  typeof news === 'string' && Object.hasOwn(WORDS, news);

/** What everyone reads of player `who` of this fight. Null if it concerns nobody: they are in the room, but have no ship left to fly. */
export function newsLine(world: World, who: number, name: string, news: TakeoverNews): string | null {
  const line = `${name} ${WORDS[news]}`,
    hasShip = !isOut(world, world.ships[who]);
  if (news === 'back') return hasShip ? `${line}.` : null;
  if (hasShip) return `${line}, so the computer flies their ship.`;
  return news === 'quit' || news === 'lost' ? `${line}.` : null;
}
