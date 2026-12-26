// A team battle: duel after duel, the winner of each fighting on with the crew they have left, until a team has no ship left.
// How a battle stands is in src/teams.ts. Online, src/online.ts says when a duel of it begins.

import { resultCue } from '../fight-cues.ts';
import { forSeats } from '../tally.ts';
import { TeamMatch, type DuelResult } from '../teams.ts';
import type { ShipConfig } from '../types.ts';
import { GameMode } from './mode.ts';

export class TeamBattleMode extends GameMode {
  readonly id = 'team';
  /** The battle on screen, or whose result is. */
  match: TeamMatch | null = null;
  private seed?: number;
  override readonly keepsScore = true;
  override readonly inParts = true;

  start(seed?: number): void {
    const { game } = this, { picks } = game;
    game.enter(this);
    game.tally = forSeats(game.tally, [picks[0].human, picks[1].human]);
    game.trackMatch();
    this.match = new TeamMatch(picks.map((p) => p.team), game.config.teams);
    this.seed = seed;
    this.nextFight();
  }

  override clear(): void { this.match = null; }

  /** The next duel: the two teams' current ships, with whatever crew they carry. */
  override nextFight(): void {
    const { game, seed } = this, tm = this.match!, n = tm.duels.length;
    // A replayed battle (fixed seed) replays every duel the same way.
    game.newWorld(tm.nextDuel().map(({ id, crew, energy }, i) => game.seatFor(i, { ship: game.ship(id), crew, energy })), seed == null ? undefined : (seed + n * 7919) >>> 0);
    game.beginPlaying();
  }

  /** Record how a duel ended and show the standings, or the final result. */
  override fightOver(result: DuelResult): void {
    const { game } = this, tm = this.match!;
    tm.record(result);
    if (tm.over) { game.showResult(); return; }
    game.state = 'between'; // (at once: if a frame fails after this, the next must not record the duel again)
    game.betweenTimer = game.config.teams.intermissionSeconds;
    game.countdownPaused = false;
    game.leaveHint = false;
    if (game.online) game.online.next = null;
    game.setOverlay('between');
    game.playResult(resultCue([], [], true));
  }

  override winners(): number[] {
    const winner = this.match!.winner ?? -1;
    return winner < 0 ? [] : [winner];
  }

  shipsToStart(): ShipConfig[] { return this.game.firstOfTeams(); }
  override shipsToCome(): ShipConfig[] { return this.match!.nextDuel().map(({ id }) => this.game.ship(id)); }
}
