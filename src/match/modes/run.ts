// What a gauntlet for one (src/match/modes/gauntlet.ts) and one for two (src/match/modes/coop.ts) have in common: fight after fight,
// with something to choose after each, and a list of this browser's best runs.

import { resultCue } from '../../sim/fight-cues.ts';
import { rulesHash, type RunRecord } from '../../gauntlet/gauntlet.ts';
import { asSentRun, MAX_RUN_STEPS, namesOf, type SentRun, type ShownRun } from '../../leaderboard/sent-run.ts';
import type { KeyLog } from '../../replay/run-keys.ts';
import type { StopFight } from '../../gauntlet/gauntlet-fights.ts';
import type { HeldAction } from '../match-flow.ts';
import type { PlayerPick } from '../../melee/player-pick.ts';
import { countEvent } from '../../telemetry/telemetry.ts';
import type { Stop } from '../../gauntlet/gauntlet-map.ts';
import type { Daily } from '../../leaderboard/daily.ts';
import type { DayRun } from '../../leaderboard/day.ts';
import type { Config, GauntletMission, PlayerKeys, ShipConfig } from '../../config/types.ts';
import type { DayRuns } from '../choices.ts';
import { GameMode } from './mode.ts';
import { missionsAreTweaked } from '../ruleset.ts';
import { OURS } from '../../sim/world/sides.ts';
import { PLAYER_2 } from '../../config/players.ts';

/** What everyone flies today, with the ships of this copy of the game. */
export interface TodaysRun<R> {
  /** Each player's. */
  ships: ShipConfig[];
  opponents: ShipConfig[];
  /** It before anyone has flown it, for its map. */
  ahead: R;
}

/** What a run of one and one of two both say of themselves. */
interface AnyRun {
  readonly over: boolean;
  readonly cleared: boolean;
  /** Where it is, or was last. */
  readonly stop: Stop;
}

/** `R`: a run of this mode, and `K`: what the lists of best runs keep of one. */
export abstract class RunMode<R extends AnyRun = AnyRun, K extends RunRecord = RunRecord> extends GameMode {
  override readonly inParts = true;
  /** The run being flown, or whose result is on screen. */
  abstract readonly run: R | null;
  /** The day of the run being flown, if it is a daily run, and a number that tells this try from others. */
  runOf: { day: number; attempt: number } | null = null;
  /** When it began: which run it is in the list of best runs. */
  protected startedAt = 0;

  /** This browser's best runs, best first. */
  abstract bestRuns: K[];
  /** The same for the daily runs of the last days. */
  abstract dayRuns: DayRuns<K>[];

  /** This browser's best runs of a day. */
  bestOf(day: number): readonly K[] {
    return this.dayRuns.find((d) => d.day === day)?.runs ?? [];
  }

  /** The list of best runs that the run on screen may be in, best first. */
  get itsBestRuns(): readonly K[] {
    return this.runOf ? this.bestOf(this.runOf.day) : this.bestRuns;
  }

  /** Where the run on screen stands in that list: 0 is the best, -1 not in it. */
  get rank(): number {
    return this.itsBestRuns.findIndex((r) => r.at === this.startedAt);
  }

  /** Are runs kept in the list of best runs? Not with tweaked rules, ships or missions: they could be made as easy as you like. */
  get keepsRuns(): boolean {
    return !missionsAreTweaked(this.game.ruleset);
  }

  // ---------------------------------------------------------------- today's run

  /** What everyone flies today, and the best runs of each day. */
  abstract readonly daily: Daily;
  /** What is on the menu is today's run. */
  abstract get today(): boolean;
  /** ...or is not any more. */
  abstract setToday(on: boolean): void;
  /** The run of a day, with its ships. */
  protected abstract runOn(of: DayRun, ships: ShipConfig[], opponents: ShipConfig[]): R;

  /** Today's run. Null until it is known, or if this copy of the game hasn't got all its ships: it may be an old one, or tweaked. */
  get todays(): TodaysRun<R> | null {
    const { run } = this.daily;
    return run && this.withShips(run);
  }

  /** What is flown on a day, or null if a ship of it is missing here. */
  withShips(run: DayRun): TodaysRun<R> | null {
    const { game } = this,
      ids = [run.ship, ...(run.partner ? [run.partner] : [])],
      [ships, opponents] = [ids, run.opponents].map((of) => of.flatMap((id) => game.shipById(id) ?? []));
    if (ships.length !== ids.length || opponents.length !== run.opponents.length) return null;
    // (Kept, as the menu asks for it again and again.)
    if (this.known?.of !== run || this.known.config !== game.config)
      this.known = { of: run, config: game.config, run: this.runOn(run, ships, opponents) };
    return { ships, opponents, ahead: this.known.run };
  }
  private known?: { of: DayRun; config: Config; run: R };

  /** Not until today's run is known. */
  override mayStart(): boolean {
    if (!this.today || this.todays) return true;
    const { game } = this;
    if (game.state !== 'menu') game.showMenu(); // the day is over: see what the new one brings
    void this.daily.loadToday();
    return false;
  }

  // ---------------------------------------------------------------- the shared leaderboard

  /** The finished run on screen, as the shared leaderboard takes it, or null if it can't. */
  toSend: SentRun | null = null;
  /** The list that the finished run on screen would go on, as it was when it ended: what its place is told from. */
  listThen: readonly ShownRun[] | 'loading' | 'down' | null = null;

  /** What the run on screen is called on the list. */
  get listedName(): string {
    return namesOf(this.game.myName, this.beside);
  }

  /** Whose name the run on screen goes under beside this player's. */
  protected beside = '';
  /** Done once that is known for sure. */
  protected shared?: Promise<void>;

  /** Another run begins. */
  protected nothingSent(): void {
    this.toSend = this.listThen = null;
    this.beside = '';
    this.shared = undefined;
    this.game.gauntlet.leaderboard.nextRun();
  }

  /**
   * A finished run as the shared leaderboard takes it, with the `keys` pressed in it. Null if it can't: a tweaked one, a copy of the game that no release
   * is known of or that didn't load that release's own config, no win, or too long.
   */
  protected asReleased(
    { won, points }: { won: number; points: number },
    keys: readonly KeyLog[],
    sent: Omit<SentRun, 'release' | 'points'>,
  ): SentRun | null {
    const { release, config } = this.game;
    if (!won || !this.keepsRuns || release.rules !== rulesHash(config) || keys.some((k) => k.steps > MAX_RUN_STEPS))
      return null;
    return asSentRun({ ...sent, release: release.id, points });
  }

  /** The run is over: show how it went, and send it, or keep it until there is a name to send it under. */
  protected sendEnded(run: SentRun | null): void {
    const { game } = this;
    this.toSend = run;
    game.showResult();
    if (!run) return;
    if (game.myName) this.send(true);
    else game.gauntlet.leaderboard.keep(run, this.partner);
    void this.lookUp(run);
  }

  /** What player 2 was called, of a run at one keyboard. (Online their own page has a say in it.) */
  private get partner(): string | undefined {
    return this.shared ? undefined : this.beside;
  }

  /** Get the list that this run would go on. */
  private async lookUp(run: SentRun): Promise<void> {
    this.listThen = 'loading';
    this.game.render();
    const runs = await this.game.gauntlet.leaderboard.listNow(run);
    if (this.toSend !== run) return; // another run is on by now
    this.listThen = runs ?? 'down';
    this.game.render();
  }

  /** Send the finished run to the shared leaderboard, under this player's name. It goes `byItself` if they have one as it ends. */
  send(byItself = false): void {
    const { game } = this;
    const { shared, partner } = this;
    if (this.toSend) void game.gauntlet.leaderboard.send(this.toSend, game.myName, { byItself, shared, partner });
  }

  // (Leaving an online game doesn't end the run for the other player, who may wait.)
  override holdsToQuit(): boolean {
    const { online } = this.game;
    return !online || online.gauntlet.alone;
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
      ? seats.map(({ side = OURS, human = side === OURS, skill = 'normal' }) => ({
          ...game.firstChoice(PLAYER_2),
          side,
          human,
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
    if (!mission || !this.keepsRuns) return;
    const unlessLost = failed ? 'failed' : 'won';
    countEvent(`gauntlet/${who}${mission.id}-${lost ? 'lost' : unlessLost}`);
  }

  override fightInfo() {
    return stopInfo(this.run!.stop);
  }

  /** Where these keys of a player take a highlight that is `at` one of several things side by side, the last of them number `last`. */
  protected highlightBy(k: Partial<PlayerKeys>, at: number, last: number): number {
    const { keys } = this.game;
    let to = at;
    if (keys.consume(k.left) || keys.consume(k.thrust)) to = Math.max(0, to - 1);
    if (keys.consume(k.right) || (k.down && keys.consume(k.down))) to = Math.min(last, to + 1);
    return to;
  }

  /** The run goes on: have the screen up that offers something for a win, or the way. */
  protected offer(): void {
    const { game } = this;
    game.state = 'between';
    game.showUnasked('gauntlet');
    game.playResult(resultCue([], [], { moreToCome: true }));
  }
}

/** What a fight at this stop is about, for the usage service. */
const stopInfo = ({ kind, mission }: Stop) => ({
  ...(kind !== 'dock' && { gauntlet_stop_kind: kind }),
  ...(mission && { mission_id: mission.id }),
});
