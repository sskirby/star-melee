// A melee: up to four players in one fight, each with their whole team, ship after ship, or two teams with a fleet each. Who sits
// down for one, and what they bring, is picked on the menu (MatchFlow); online the room says (src/online.ts, src/melee.ts).

import type { PlayerPick } from '../match-flow.ts';
import { seatNames, teamSeats, type Seat } from '../seats.ts';
import { starters } from '../sides.ts';
import type { PlayerKeys, ShipConfig } from '../types.ts';
import { GameMode } from './mode.ts';

export class MeleeMode extends GameMode {
  readonly id = 'melee';
  start(seed?: number): void {
    const { game } = this, { crowd, inTeams } = game;
    game.enter(this);
    game.trackMatch();
    const names = seatNames(crowd), pilots = crowd.map(({ human, skill }, i) => ({ human, skill, name: names[i] }));
    this.newFight(inTeams ? game.fleets.map((f) => f.team) : crowd.map((p) => p.team), pilots, inTeams ? crowd.map((p) => p.side!) : undefined, seed);
    game.fightCrowd = crowd.map((p) => ({ ...p }));
    game.beginPlaying();
  }

  /** `teams` are each player's ships, or with `sides` each side's, and `pilots` who flies in each seat. */
  newFight(teams: string[][], pilots: Pick<Seat, 'human' | 'skill' | 'name'>[], sides?: number[], seed?: number): void {
    const { game } = this, fleets = teams.map((t) => t.map((id) => game.ship(id)));
    if (sides) game.newWorld(teamSeats(fleets, sides).map((seat, i) => ({ ...seat, ...pilots[i] })), seed, { teamFleets: fleets });
    else game.newWorld(fleets.map(([ship, ...reserves], i) => ({ ship, reserves, ...pilots[i] })), seed);
  }

  /** (A guest may still be waiting for the host's fleets.) */
  shipsToStart(): ShipConfig[] {
    const { game } = this, { crowd, fleets } = game;
    if (!game.inTeams || !fleets.length) return game.firstOfTeams();
    return starters(fleets.map((f) => f.team), crowd.map((p) => p.side!)).flatMap((id) => (id ? [game.ship(id)] : []));
  }

  /** (A computer's team is drawn with the mouse.) */
  override columnKeys(i: number, pick: PlayerPick, k: PlayerKeys): boolean {
    const { game } = this;
    if (!pick.human) return false;
    const changed = game.pickKeys(pick, k);
    if (game.inTeams && game.keys.consume(k.secondary)) game.switchSide(i);
    return changed;
  }
}
