// Who is ready for the fight to begin, in its countdown: those who have pressed a key with each hand, one that flies the ship and
// one that fires. Once all are, it begins at once. The match on screen asks this of its own players (MatchFlow), and the host of an online one of
// everybody's (HostTicks).

import type { Input } from '../config/types.ts';
import { controlsOf, FIRE_BITS, FLY_BITS, unpackInput } from '../replay/packed-input.ts';

export class ReadyKeys {
  /** Every key that the player of each ship has pressed in this countdown, packed. */
  private readonly pressed = new Map<number, number>();

  /** A countdown starts: nobody has pressed anything in it. */
  startAfresh(): void {
    this.pressed.clear();
  }

  /** The player of this ship holds these keys. They may press one after the other: it need not be both at once. */
  note(ship: number, packed: number): void {
    this.pressed.set(ship, (this.pressed.get(ship) ?? 0) | controlsOf(packed));
  }

  pressedFor(ship: number): Input {
    return unpackInput(this.pressed.get(ship) ?? 0);
  }

  isReady(ship: number): boolean {
    const keys = this.pressed.get(ship) ?? 0;
    return (keys & FLY_BITS) !== 0 && (keys & FIRE_BITS) !== 0;
  }

  /** Whether the players of all these ships are ready. Where nobody flies, nobody is. */
  areReady(ships: readonly number[]): boolean {
    return ships.length > 0 && ships.every((ship) => this.isReady(ship));
  }
}
