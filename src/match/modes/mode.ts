// A way to play, from the menu to the result: what it starts with, what comes after a fight, who won, and which keys it has
// of its own. Each has a file here, and MatchFlow (src/match/match-flow.ts) one of each, for as long as the page is open: `current` is
// the one that is on. Like MatchFlow they never touch the page. What a mode looks like is in its own *-ui.tsx (src/ui/kit/mode-ui.ts).

import type { HeldAction, MatchFlow } from '../match-flow.ts';
import type { KeyUse } from '../screen-keys.ts';
import type { PlayerPick } from '../../melee/player-pick.ts';
import type { World } from '../../sim/world/world.ts';
import type { DuelResult } from '../../fight-setup/teams.ts';
import type { Input, PlayerKeys, ShipConfig } from '../../config/types.ts';
import type { FightRow } from '../../telemetry/usage-rows.ts';
import type { PlayerNumber } from '../../config/players.ts';
import type { ShipNumber } from '../../sim/world/seats.ts';

/** The ways to play. (On the menu some share a tab: src/config/modes.ts.) Its screens go by this: src/ui/mode-screens.ts. */
export type ModeId = 'duel' | 'practice' | 'melee' | 'gauntlet' | 'coop' | 'campaign';

export abstract class GameMode {
  abstract readonly id: ModeId;
  protected readonly game: MatchFlow;

  constructor(game: MatchFlow) {
    this.game = game;
  }

  /** Its match is on, or that match's result is on screen. */
  get on(): boolean {
    return this.game.current === this;
  }

  // ---------------------------------------------------------------- menu

  /** The keys of player i's column of the menu, for a player at this keyboard. Returns whether they changed anything. */
  columnKeys(i: PlayerNumber, pick: PlayerPick, k: PlayerKeys): boolean {
    const { game } = this,
      changed = game.pickKeys(pick, k);
    if (!game.keys.consume(k.secondary)) return changed;
    game.nextPilot(i);
    return true;
  }

  /** What the keys do that the menu has for it alone, besides those of the players' columns. Not online. */
  menuUses(): KeyUse[] {
    return [];
  }

  /** Fight! may start a match of it now. */
  mayStart(): boolean {
    return true;
  }

  // ---------------------------------------------------------------- a match

  /** Begin a match with what is picked on the menu, and `enter` it (MatchFlow). The same seed brings the same one. */
  abstract start(seed?: number): void;

  /** Its match has left the screen: forget it. */
  clear(): void {}

  /** A match of it is several fights... */
  readonly inParts: boolean = false;

  /** ...and one of them is over. (A match that is one fight is over with it.) */
  fightOver(_result: DuelResult): void {
    this.game.showResult();
  }

  /** Between two fights the players choose something, for as long as they like: what the keys of that screen do. Esc, held, leaves the match if it is none of them. */
  choosingUses(): KeyUse[] {
    return [];
  }
  /** ...before the key that pauses a fight, which may be one of them. */
  readonly keysFirst: boolean = false;

  /** The keys that move the highlight there, or that only one player has. Returns whether it moved, if that matters to a `KeyUse` there (`onItsOwn`). */
  choosingKeys(): boolean {
    return false;
  }

  /** Does leaving from the pause screen throw away so much that it takes holding the button (`HeldAction` 'leave')? */
  holdsToQuit(): boolean {
    return false;
  }

  /** Can this be done now, that takes holding a button or its key? (Of what is this mode's own.) */
  mayHold(_action: HeldAction): boolean {
    return false;
  }

  /** It was held long enough. */
  held(_action: HeldAction): void {}

  /** The players who won the match, now that it is over. */
  winners(): ShipNumber[] {
    return this.game.world?.winners() ?? [];
  }

  /** Who has a place in the running score of its matches: each player, or each team by its players. Null if it keeps none. */
  contenders(): string[] | null {
    return null;
  }

  /** ...and the place of the one that a player who won has there. */
  placeOf(player: ShipNumber): number {
    return player;
  }

  /** The ships that the next match will be between, as far as this browser knows, to have them built ahead. */
  abstract shipsToStart(): ShipConfig[];

  /** The same for the next fight of the match that is on. */
  shipsToCome(): ShipConfig[] {
    return [];
  }

  /** Those that a key brings into the fight that is on. */
  shipsBeside(): ShipConfig[] {
    return [];
  }

  /** How many people fly in it at this keyboard, for the reports. */
  people(): number {
    return this.game.picks.filter((p) => p.human).length;
  }

  /** What the report of a match says of it from the start, besides which mode it is. */
  startInfo(): Record<string, string> {
    return {};
  }

  /** What its own keys do while a fight is on. */
  fightUses(): KeyUse[] {
    return [];
  }

  /** A frame of its fight, whether or not that stands still. */
  followFight(): void {}

  /** The ship that seat i flies, for the panels. */
  flown(world: World, i: ShipNumber): ShipConfig | undefined {
    return world.ships[i]?.cfg;
  }

  /** A step of its fight is about to be played. The fight may be made to wait for a countdown instead (MatchFlow.countIn). */
  beforeStep(_world: World): void {}

  /** Everyone's keys for a step of its fight. */
  played(_inputs: readonly Input[]): void {}

  /** The upgrades that the ship in seat i of the fight that is on has (ids), for the usage service (src/match/match-usage.ts)... */
  upgradesOf(_seat: ShipNumber, _ship: string): readonly string[] {
    return [];
  }

  /** ...and what the fight is about, if it is a stop of the gauntlet or a mission. */
  fightInfo(): Partial<Pick<FightRow, 'gauntlet_stop_kind' | 'mission_id'>> {
    return {};
  }

  /** What a report of one of its fights says of it, besides the ships. */
  reportInfo(): Record<string, string> {
    return {};
  }
}
