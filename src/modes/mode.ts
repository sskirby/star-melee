// A way to play, from the menu to the result: what it starts with, what comes after a fight, who won, and which keys it has
// of its own. Each has a file here, and MatchFlow (src/match-flow.ts) one of each, for as long as the page is open: `current` is
// the one that is on. Like MatchFlow they never touch the page. What a mode looks like is in its own *-ui.tsx.

import type { MatchFlow } from '../match-flow.ts';
import type { DuelResult } from '../teams.ts';
import type { Input, ShipConfig } from '../types.ts';

export abstract class GameMode {
  protected readonly game: MatchFlow;

  constructor(game: MatchFlow) { this.game = game; }

  /** Begin a match with what is picked on the menu. The same seed brings the same one. */
  abstract start(seed?: number): void;

  /** Its match has left the screen: forget it. */
  abstract clear(): void;

  /** A fight of it is over. */
  abstract fightOver(result: DuelResult): void;

  /** Between two fights the players choose something, for as long as they like: the last fight stands still behind it. */
  readonly playersChoose: boolean = false;

  /** The keys of the screen where they do. */
  choosingKeys(): void {}

  /** The players who won the match, now that it is over. */
  abstract winners(): number[];

  /** The ships that the next match will be between, as far as this browser knows, to have them built ahead. */
  abstract shipsToStart(): ShipConfig[];

  /** The same for the next fight of the match that is on. */
  abstract shipsToCome(): ShipConfig[];

  /** Everyone's keys for a step of its fight. */
  played(_inputs: readonly Input[]): void {}

  /** What a report of one of its fights says of it, besides the ships. */
  reportInfo(): Record<string, string> { return {}; }
}
