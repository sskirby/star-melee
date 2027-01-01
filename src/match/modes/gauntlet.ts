// The gauntlet for one player: a run of ever harder computers, with a ship of the player's own or, once a day, the one that
// everyone flies. How a run goes is in src/gauntlet/gauntlet.ts, and its screens are in src/gauntlet/ui/gauntlet-ui.tsx.

import { nameToShow } from '../../leaderboard/rude-names.ts';
import {
  loadBestRuns,
  loadDayRuns,
  loadShipRecords,
  saveBestRun,
  saveDayRun,
  saveShipRecord,
  type DayRuns,
} from '../choices.ts';
import type { CoopMode } from './coop.ts';
import { Daily } from '../../leaderboard/daily.ts';
import type { DayRun } from '../../leaderboard/day.ts';
import { GauntletRun, type RunRecord } from '../../gauntlet/gauntlet.ts';
import { Leaderboard } from '../../leaderboard/leaderboard.ts';
import type { PlayerPick } from '../../melee/player-pick.ts';
import { packInput } from '../../replay/packed-input.ts';
import { KeyLog } from '../../replay/run-keys.ts';
import type { SentRun } from '../../leaderboard/sent-run.ts';
import type { DuelResult } from '../../fight-setup/teams.ts';
import { countEvent } from '../../telemetry/telemetry.ts';
import type { Input, PlayerKeys, ShipConfig } from '../../config/types.ts';
import { act, type KeyUse } from '../screen-keys.ts';
import { RunMode, stopInfo } from './run.ts';
import { newSeed } from '../../maths/chance.ts';

/** After a run was renamed, the lists are loaded again this often, and at most so many times: the check takes a minute or two. */
const LOOK_MS = 30_000,
  LOOKS = 10;

export class GauntletMode extends RunMode<GauntletRun> {
  readonly id = 'gauntlet';
  run: GauntletRun | null = null;
  /** On the menu, today's run was picked rather than a ship of the player's own. */
  todayPicked = false;
  /** Which of the lists of best runs the leaderboard has up: of runs of two or of one, and today's or of the players' own ships. */
  board = { two: false, today: false };
  /** The highlighted choice between two fights: an offer, or a way. */
  choice = 0;
  /** Every key pressed in it. */
  private keys = new KeyLog();
  /** This browser's best runs, best first. */
  bestRuns: RunRecord[] = loadBestRuns();
  /** What each ship has come to, in this browser. */
  shipRecords = loadShipRecords();
  /** The same for the daily runs of the last days. */
  dayRuns: DayRuns[] = loadDayRuns();
  /** The best runs of every player, and how sending one goes. */
  readonly leaderboard = new Leaderboard(() => this.game.render());
  private looking?: ReturnType<typeof setTimeout>;
  /** What everyone flies today, and the best runs of each day. */
  readonly daily = new Daily(
    () => this.game.render(),
    (today) => this.leaderboard.onDay(today),
  );

  // ---------------------------------------------------------------- menu

  /** What is on the menu is today's run, which is for one. */
  get today(): boolean {
    return this.todayPicked && !this.game.coop.together && !this.game.online;
  }

  /** Today's run, the same for everyone, or a ship of the player's own. */
  setToday(on: boolean): void {
    this.todayPicked = on;
    this.game.rememberChoices();
    this.game.render();
  }

  /** The leaderboard opens over the menu, on the list of what is picked there. */
  openBoard(): void {
    this.board = { two: this.game.coop.isPicked, today: this.game.runMode.today };
    this.game.openSidePage('leaderboard');
  }
  /** ...and goes on to another, which changes nothing on the menu. */
  showBoard(change: Partial<GauntletMode['board']>): void {
    this.board = { ...this.board, ...change };
    this.game.render();
  }
  /** Whose runs it has up. */
  get boardMode(): GauntletMode | CoopMode {
    return this.board.two ? this.game.coop : this;
  }

  /** Another player comes in: then it is a gauntlet for two. */
  readonly addPlayer = act(() => this.game.coop.setTogether(true));

  /** Their own key does it. */
  override menuUses(): KeyUse[] {
    return [{ key: this.game.config.controls.players[1].secondary, act: this.addPlayer }];
  }

  override columnKeys(i: number, pick: PlayerPick, k: PlayerKeys): boolean {
    const { game } = this,
      { keys } = game;
    if (i) return false;
    const changed = !this.today && game.pickKeys(pick, k);
    if (!keys.consume(k.secondary)) return changed;
    this.todayPicked = !this.todayPicked;
    return true;
  }

  protected runOn({ seed }: DayRun, [ship]: ShipConfig[], opponents: ShipConfig[]): GauntletRun {
    return new GauntletRun(ship, this.game.config, seed, opponents);
  }

  shipsToStart(): ShipConfig[] {
    const { game, todays } = this;
    if (this.today) return todays ? [...todays.ships, todays.opponents[0]] : [];
    return [game.ship(game.upcoming(0))]; // (who comes is drawn as the run starts)
  }

  // ---------------------------------------------------------------- a run

  /** One run: today's, or with player 1's ship. The same seed brings the same opponents and offers. */
  start(seed = newSeed()): void {
    const { game } = this,
      todays = this.today ? this.todays : null,
      { run } = this.daily;
    const ship = todays?.ships[0] ?? game.ship(game.resolveShips()[0]);
    game.enter(this);
    game.trackMatch();
    this.startedAt = Date.now();
    this.keys = new KeyLog();
    this.nothingSent();
    this.nameGiven();
    this.runOf = todays && { day: run!.day, attempt: seed };
    if (todays) countEvent('gauntlet/daily');
    this.run = todays ? this.runOn(run!, todays.ships, todays.opponents) : new GauntletRun(ship, game.config, seed);
    this.startFight(this.run);
  }

  clear(): void {
    this.run = this.runOf = this.toSend = this.listThen = null;
  }

  private startFight(run: GauntletRun): void {
    const { start } = run,
      { seats, seed, ...rules } = start;
    this.game.newWorld(seats, seed, rules);
    this.game.fightCrowd = this.crowdOf(start);
    this.game.beginPlaying();
  }

  people(): number {
    return 1;
  }

  played([mine]: readonly Input[]): void {
    this.keys.add(packInput(mine));
  }

  /** Offer something for a win, or show how the run went. */
  fightOver({ crew, failed }: DuelResult): void {
    const run = this.run!,
      { mission } = run.stop;
    run.record(crew[0], !failed);
    this.countMission(mission, run);
    this.save(run); // after every win, or closing the page would lose it
    if (!run.over) {
      this.choice = 0;
      this.offer();
      return;
    }
    countEvent(`gauntlet/won-${run.won}`);
    this.sendEnded(this.sentRun(run));
  }

  shipsToCome(): ShipConfig[] {
    const { ship, nextStarts } = this.run!;
    return [ship, ...nextStarts.flatMap(({ seats }) => seats.slice(1).map((s) => s.ship))];
  }

  /** Take what is highlighted... */
  private readonly take = act(() => this.choose(this.choice));
  /** ...or go to that stop. */
  readonly flyThere = act(() => this.choose(this.choice));

  override choosingUses(): KeyUse[] {
    return [
      this.run!.ways.length ? { key: 'Enter', act: this.flyThere } : { key: 'Enter', act: this.take, noButton: true },
    ];
  }

  /** The highlight moves with either player's keys, and Enter takes what is under it. Not the fire keys: the last fight may have ended with one held. */
  override choosingKeys(): boolean {
    const { keys, steering } = this.game,
      run = this.run!,
      last = Math.max(0, (run.offers.length || run.ways.length) - 1);
    let { choice } = this;
    for (const k of steering) {
      if (keys.consume(k.left) || keys.consume(k.thrust)) choice = Math.max(0, choice - 1);
      if (keys.consume(k.right) || (k.down && keys.consume(k.down))) choice = Math.min(last, choice + 1);
    }
    if (choice !== this.choice) {
      this.choice = choice;
      this.game.render();
    }
    return false; // (Enter takes what is highlighted by then)
  }

  /** Take what a win offered, or a way, and on to whatever is next to pick, or the next fight. (With nothing left to take, that fight failed to start: try again.) */
  choose(index: number): void {
    const { run } = this;
    if (this.game.state !== 'between' || !run || (run.choosing && !run.take(index))) return;
    this.choice = 0;
    this.save(run); // with what was picked, in case the run is left before the next win
    if (run.choosing) this.game.render();
    else this.startFight(run);
  }

  winners(): number[] {
    return [this.run!.cleared ? 0 : 1];
  }

  override upgradesOf(seat: number): string[] {
    return seat ? [] : this.run!.fitted.map((u) => u.id);
  }
  override fightInfo() {
    return stopInfo(this.run!.stop);
  }

  /** What sets a fight of it apart from a duel between the same ships. (Upgrades of a player's own go unnamed.) */
  reportInfo(): Record<string, string> {
    const { fight, upgrades } = this.run!;
    return {
      gauntlet_fight: String(fight.number),
      gauntlet_stop: fight.stop.kind,
      upgrades: this.game.fightTweaked === 'yes' ? String(upgrades.length) : upgrades.map((u) => u.id).join(' '),
    };
  }

  // ---------------------------------------------------------------- best runs, here and shared

  private save({ base, points, won, length, upgrades, repairs }: GauntletRun): void {
    if (!won || !this.keepsRuns) return;
    const run = {
      at: this.startedAt,
      ship: base.id,
      points,
      won,
      of: length,
      upgrades: upgrades.map((u) => u.id),
      repairs,
    };
    this.shipRecords = saveShipRecord(run, this.shipRecords);
    if (this.runOf) this.dayRuns = saveDayRun(this.runOf.day, run, this.dayRuns);
    else this.bestRuns = saveBestRun(run, this.bestRuns);
  }

  /** This browser's best runs of a day. */
  bestOf(day: number): readonly RunRecord[] {
    return this.dayRuns.find((d) => d.day === day)?.runs ?? [];
  }

  get itsBestRuns(): readonly RunRecord[] {
    return this.runOf ? this.bestOf(this.runOf.day) : this.bestRuns;
  }

  /** This finished run, as it is sent. */
  protected sentRun(run: GauntletRun): SentRun | null {
    return this.asReleased(run, [this.keys], {
      ship: run.base.id,
      seed: this.runOf?.attempt ?? run.seed,
      picks: run.picks,
      keys: this.keys.text(),
      day: this.runOf?.day,
    });
  }

  /**
   * Runs that waited for a name go, if there is one now. Only where nobody is half way through typing it (it is saved
   * with every key): as the settings or the box on the menu are left, and as a run starts.
   */
  nameGiven(): void {
    this.leaderboard.sendHeld(this.game.myName);
  }

  /** Send every run that was sent before and hasn't arrived. */
  resend(): void {
    void this.leaderboard.resend(this.game.myName);
  }

  /** Give a run that was sent from this browser the name its player has now, and look out for it on the list. */
  async rename(run: Parameters<Leaderboard['rename']>[0]): Promise<void> {
    await this.leaderboard.rename(run, this.game.myName, nameToShow(this.game.coop.partnerName) ?? '');
    if (!this.leaderboard.renaming) this.lookForNames();
  }

  /** Load the lists again every so often, until no run waits for its new name, or the player has gone on. */
  private lookForNames(times = LOOKS): void {
    clearTimeout(this.looking);
    this.looking = setTimeout(
      () =>
        void (async () => {
          if (this.game.overlay !== 'menu') return;
          await this.reloadLists();
          const { leaderboard } = this,
            days = [this.daily, this.game.coop.daily].flatMap((d) => d.list?.runs ?? []);
          if (
            times > 1 &&
            (leaderboard.awaitsName || days.some((r) => leaderboard.isMine(r) && leaderboard.isRenaming(r)))
          )
            this.lookForNames(times - 1);
        })(),
      LOOK_MS,
    );
  }

  private async reloadLists(): Promise<void> {
    await Promise.all([this.leaderboard.reload(), this.daily.reload(), this.game.coop.daily.reload()]);
  }

  /** Delete every run that was sent to the shared leaderboard from this browser. */
  deleteSent(): void {
    void this.leaderboard.deleteSent().then(() => {
      if (this.leaderboard.deleting !== 'deleted') return;
      void this.daily.reload();
      void this.game.coop.daily.reload();
    });
  }
}
