// What somebody who watches an online game is told, and the button that takes a free seat in it.

import type { Game } from '../app/main.ts';
import { Button } from './kit/ui-kit.tsx';

type GameProps = { g: Game };

/** What a spectator hears once a player has left. */
export const SEAT_IS_FREE = 'The other player left: take their place, or stay and watch whoever does.';

/** What a screen reader hears of what a spectator in the picker can do. On screen the players' picks show it, and the button for a free seat. */
export const watchingNote = (g: Game): string => `You're watching this game. ${whenToPlay(g)}`;
function whenToPlay(g: Game): string {
  if (g.mode === 'melee') return 'You play as soon as there is a free seat.';
  return g.online?.waiting ? SEAT_IS_FREE : 'The match starts when both players are ready.';
}

/** For a spectator, once a player has left: play in their place. */
export const TakeSeat = ({ g, className }: GameProps & { className?: string }) =>
  g.spectating && g.online?.waiting ? (
    <Button id="btn-take-seat" big className={className} onClick={() => g.online?.askForSeat()}>
      Take Player 2's place
    </Button>
  ) : null;

/** A room whose last guest left keeps its spectators. */
export function watchersNote(g: Game): string {
  const n = g.online?.watcherCount;
  if (!n) return '';
  return n === 1 ? '1 person is still watching.' : `${n} people are still watching.`;
}
