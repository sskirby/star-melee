// What a gauntlet for one (src/match/modes/gauntlet.ts) and one for two (src/match/modes/coop.ts) have in common: fight after fight,
// with something to choose after each, and a list of this browser's best runs.

import { resultCue } from '../../sim/fight-cues.ts';
import type { RunRecord } from '../../gauntlet/gauntlet.ts';
import type { StopFight } from '../../gauntlet/gauntlet-fights.ts';
import type { HeldAction } from '../match-flow.ts';
import type { PlayerPick } from '../../melee/player-pick.ts';
import { countEvent } from '../../telemetry/telemetry.ts';
import type { Stop } from '../../gauntlet/gauntlet-map.ts';
import type { GauntletMission } from '../../config/types.ts';
import { GameMode } from './mode.ts';

/** What a fight at this stop is about, for the usage service. */
export const stopInfo = ({ kind, mission }: Stop) => ({
  ...(kind !== 'dock' && { gauntlet_stop_kind: kind }),
  ...(mission && { mission_id: mission.id }),
});

export abstract class RunMode extends GameMode {
  override readonly inParts = true;
  /** The run being flown, or whose result is on screen. */
  abstract readonly run: { readonly over: boolean; readonly cleared: boolean } | null;
  /** When it began: which run it is in the list of best runs. */
  protected startedAt = 0;

  /** The list of best runs that the run on screen may be in, best first. */
  abstract get itsBestRuns(): readonly RunRecord[];

  /** Where the run on screen stands in that list: 0 is the best, -1 not in it. */
  get rank(): number {
    return this.itsBestRuns.findIndex((r) => r.at === this.startedAt);
  }

  /** Are runs kept in the list of best runs? Not with tweaked rules or ships: they could be made as easy as you like. */
  get keepsRuns(): boolean {
    return !this.game.tweaksInUse;
  }

  // (Its button is on the gauntlet's menu, whether for one or two.)
  mayHold(action: HeldAction): boolean {
    return action === 'deleteRuns' && this.game.overlay === 'menu';
  }
  held(): void {
    this.game.gauntlet.deleteSent();
  }

  /** Who sits where, for a fight between two teams: one with more than two in it, or a mission. */
  protected crowdOf({ seats, teamFleets }: StopFight): PlayerPick[] | null {
    const { game } = this;
    return teamFleets
      ? seats.map(({ side = 0, skill = 'normal' }) => ({
          ...game.firstChoice(1),
          side,
          human: !side,
          skill,
          team: teamFleets[side].map((s) => s.id),
          filter: '',
        }))
      : null;
  }

  /** Count how a mission or a boss went: fights of more than two ships aren't reported one by one. `mission`: where the run was when it ended. */
  protected countMission(
    mission: GauntletMission | undefined,
    { lost, failed }: { lost: boolean; failed: boolean },
    who = '',
  ): void {
    if (mission && this.keepsRuns)
      countEvent(`gauntlet/${who}${mission.id}-${lost ? 'lost' : failed ? 'failed' : 'won'}`);
  }

  /** The run goes on: have the screen up that offers something for a win, or the way. */
  protected offer(): void {
    const { game } = this;
    game.state = 'between';
    game.showUnasked('gauntlet');
    game.playResult(resultCue([], [], true));
  }
}
