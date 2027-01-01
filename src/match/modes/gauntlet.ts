// The gauntlet for one player: a run of ever harder computers, with a ship of the player's own or, once a day, the one that
// everyone flies. How a run goes is in src/gauntlet/gauntlet.ts, and its screens are in src/gauntlet/ui/gauntlet-ui.tsx.

import {
  loadBestRuns,
  loadDayRuns,
  loadShipRecords,
  saveBestRun,
  saveDayRun,
  saveShipRecord,
  type DayRuns,
} from '../choices.ts';
import { Daily } from '../../leaderboard/daily.ts';
import { firstKept, type DayRun } from '../../leaderboard/day.ts';
import { GauntletRun, rulesHash, type RunRecord } from '../../gauntlet/gauntlet.ts';
import { Leaderboard } from '../../leaderboard/leaderboard.ts';
import type { PlayerPick } from '../../melee/player-pick.ts';
import { packInput } from '../../replay/packed-input.ts';
import { KeyLog } from '../../replay/run-keys.ts';
import { asSentRun, MAX_RUN_STEPS, type SentRun, type ShownRun } from '../../leaderboard/sent-run.ts';
import type { DuelResult } from '../../fight-setup/teams.ts';
import { countEvent } from '../../telemetry/telemetry.ts';
import type { Config, Input, PlayerKeys, ShipConfig } from '../../config/types.ts';
import { RunMode, stopInfo } from './run.ts';
import { newSeed } from '../../maths/chance.ts';

/** After a run was renamed, the lists are loaded again this often, and at most so many times: the check takes a minute or two. */
const LOOK_MS = 30_000,
  LOOKS = 10;

export class GauntletMode extends RunMode {
  readonly id = 'gauntlet';
  run: GauntletRun | null = null;
  /** On the menu, today's run was picked rather than a ship of the player's own. */
  todayPicked = false;
  /** The highlighted choice between two fights: an offer, or a way. */
  choice = 0;
  /** The day of the run being flown, if it is a daily run, and a number that tells this try from others. */
  runOf: { day: number; attempt: number } | null = null;
  /** Every key pressed in it. */
  private keys = new KeyLog();
  /** The finished run on screen, as the shared leaderboard takes it, or null if it can't (sendable). */
  toSend: SentRun | null = null;
  /** This browser's best runs, best first. */
  bestRuns: RunRecord[] = loadBestRuns();
  /** The list that the finished run on screen would go on, as it was when it ended: what its place is told from. */
  listThen: readonly ShownRun[] | 'loading' | 'down' | null = null;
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
    async (today) => {
      this.leaderboard.sent.forgetBefore(firstKept(today));
      await this.leaderboard.findMine();
    },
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

  /** The ships of today's run, and what lies ahead in it. Null until they are known, or if this copy of the game hasn't got them all: it may be an old one, or tweaked. */
  get todaysShips(): { ship: ShipConfig; opponents: ShipConfig[]; ahead: GauntletRun } | null {
    const { game } = this,
      { run } = this.daily,
      ship = run && game.shipById(run.ship),
      opponents = run?.opponents.flatMap((id) => game.shipById(id) ?? []) ?? [];
    if (!ship || opponents.length !== run.opponents.length) return null;
    if (this.ahead?.of !== run || this.ahead.config !== game.config)
      this.ahead = { of: run, config: game.config, run: new GauntletRun(ship, game.config, run.seed, opponents) };
    return { ship, opponents, ahead: this.ahead.run };
  }
  /** Today's run before anyone has flown it, for its map. Kept, as the menu asks for it again and again. */
  private ahead?: { of: DayRun; config: Config; run: GauntletRun };

  /** The other player's key brings them in: then it is a gauntlet for two. */
  override columnKeys(i: number, pick: PlayerPick, k: PlayerKeys): boolean {
    const { game } = this,
      { keys } = game;
    if (i) {
      if (!keys.consume(k.secondary)) return false;
      game.coop.together = true;
      game.pickKeys(pick, k);
      return true;
    }
    const changed = !this.today && game.pickKeys(pick, k);
    if (!keys.consume(k.secondary)) return changed;
    this.todayPicked = !this.todayPicked;
    return true;
  }

  /** Not until today's run is known. */
  override mayStart(): boolean {
    if (!this.today || this.todaysShips) return true;
    const { game } = this;
    if (game.state !== 'menu') game.showMenu(); // the day is over: see what the new one brings
    void this.daily.loadToday();
    return false;
  }

  shipsToStart(): ShipConfig[] {
    const { game, todaysShips } = this;
    if (this.today) return todaysShips ? [todaysShips.ship, todaysShips.opponents[0]] : [];
    return [game.ship(game.upcoming(0))]; // (who comes is drawn as the run starts)
  }

  // ---------------------------------------------------------------- a run

  /** One run: today's, or with player 1's ship. The same seed brings the same opponents and offers. */
  start(seed = newSeed()): void {
    const { game } = this,
      todays = this.today ? this.todaysShips : null,
      { run } = this.daily;
    const ship = todays?.ship ?? game.ship(game.resolveShips()[0]);
    game.enter(this);
    game.trackMatch();
    this.startedAt = Date.now();
    this.keys = new KeyLog();
    this.toSend = this.listThen = null;
    this.leaderboard.nextRun();
    this.nameGiven();
    this.runOf = todays && { day: run!.day, attempt: seed };
    if (todays) countEvent('gauntlet/daily');
    this.run = new GauntletRun(ship, game.config, todays ? run!.seed : seed, todays?.opponents);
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
    const { game } = this,
      run = this.run!,
      { mission } = run.stop;
    run.record(crew[0], !failed);
    this.countMission(mission, run);
    this.save(run); // after every win, or closing the page would lose it
    if (!run.over) {
      this.choice = 0;
      this.offer();
      return;
    }
    this.toSend = this.sendable(run);
    countEvent(`gauntlet/won-${run.won}`);
    game.showResult();
    if (game.myName) this.send(true);
    else if (this.toSend) this.leaderboard.hold(this.toSend);
    if (this.toSend) void this.lookUp(this.toSend);
  }

  /** Get the list that this run would go on. */
  private async lookUp(run: SentRun): Promise<void> {
    this.listThen = 'loading';
    this.game.render();
    const runs = await this.leaderboard.listNow(run.day);
    if (this.toSend !== run) return; // another run is on by now
    this.listThen = runs ?? 'down';
    this.game.render();
  }

  shipsToCome(): ShipConfig[] {
    const { ship, nextStarts } = this.run!;
    return [ship, ...nextStarts.flatMap(({ seats }) => seats.slice(1).map((s) => s.ship))];
  }

  /** The highlight moves with either player's keys, and Enter takes what is under it. Not the fire keys: the last fight may have ended with one held. */
  choosingKeys(): void {
    const { keys, steering } = this.game,
      run = this.run!,
      last = Math.max(0, (run.offers.length || run.ways.length) - 1);
    const enter = keys.consumeEnter(); // first, as in Game.pauseKeys
    let { choice } = this;
    for (const k of steering) {
      if (keys.consume(k.left) || keys.consume(k.thrust)) choice = Math.max(0, choice - 1);
      if (keys.consume(k.right) || (k.down && keys.consume(k.down))) choice = Math.min(last, choice + 1);
    }
    if (choice !== this.choice) {
      this.choice = choice;
      this.game.render();
    }
    if (enter) this.choose(choice);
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

  /**
   * This finished run, as the shared leaderboard takes it. Null if it can't: a tweaked one, a copy of the game that no release
   * is known of or that didn't load that release's own config, no win, or too long.
   */
  private sendable(run: GauntletRun): SentRun | null {
    const { release, config } = this.game;
    if (!run.won || !this.keepsRuns || release.rules !== rulesHash(config) || this.keys.steps > MAX_RUN_STEPS)
      return null;
    return asSentRun({
      release: release.id,
      ship: run.base.id,
      seed: this.runOf?.attempt ?? run.seed,
      picks: run.picks,
      keys: this.keys.text(),
      points: run.points,
      day: this.runOf?.day,
    });
  }

  /** Send the finished run to the shared leaderboard, under this player's name. It goes `byItself` if they have one as it ends. */
  send(byItself = false): void {
    if (this.toSend) void this.leaderboard.send(this.toSend, this.game.myName, byItself);
  }

  /**
   * Runs that waited for a name go, if there is one now. Only where nobody is half way through typing it (it is saved
   * with every key): as the settings are left, and as a run starts.
   */
  nameGiven(): void {
    this.leaderboard.sendHeld(this.game.myName);
  }

  /** Send every run that was sent before and hasn't arrived. */
  resend(): void {
    void this.leaderboard.resend(this.game.myName);
  }

  /** Give a run that was sent from this browser the name its player has now, and look out for it on the list. */
  async rename(run: Pick<ShownRun, 'id' | 'mark'>): Promise<void> {
    await this.leaderboard.rename(run, this.game.myName);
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
          const { leaderboard, daily } = this;
          if (
            times > 1 &&
            (leaderboard.awaitsName || daily.list?.runs.some((r) => leaderboard.isMine(r) && leaderboard.isRenaming(r)))
          )
            this.lookForNames(times - 1);
        })(),
      LOOK_MS,
    );
  }

  private async reloadLists(): Promise<void> {
    await Promise.all([this.leaderboard.reload(), this.daily.reload()]);
  }

  /** Delete every run that was sent to the shared leaderboard from this browser. */
  deleteSent(): void {
    void this.leaderboard.deleteSent().then(() => {
      if (this.leaderboard.deleting === 'deleted') void this.daily.reload();
    });
  }
}
