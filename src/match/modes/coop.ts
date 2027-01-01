// The gauntlet for two, side by side against pairs of computers: at one keyboard, or online (src/online/online-gauntlet.ts, which says when a
// fight begins there). How a run goes is in src/gauntlet/coop.ts, and its screens are in src/gauntlet/ui/coop-ui.tsx.

import {
  loadCoopDayRuns,
  loadCoopRuns,
  loadPartnerName,
  saveCoopDayRun,
  saveCoopRun,
  savePartnerName,
  type DayRuns,
} from '../choices.ts';
import { cleanName } from '../../settings/player-name.ts';
import { nameToShow } from '../../leaderboard/rude-names.ts';
import { Daily } from '../../leaderboard/daily.ts';
import type { DayRun } from '../../leaderboard/day.ts';
import { coopRecord, CoopRun, type CoopRecord } from '../../gauntlet/coop.ts';
import type { PlayerPick } from '../../melee/player-pick.ts';
import { placesInTeam } from '../../sim/world/sides.ts';
import type { DuelResult } from '../../fight-setup/teams.ts';
import { packInput } from '../../replay/packed-input.ts';
import { KeyLog } from '../../replay/run-keys.ts';
import type { SentRun } from '../../leaderboard/sent-run.ts';
import { countEvent } from '../../telemetry/telemetry.ts';
import type { Input, PlayerKeys, ShipConfig } from '../../config/types.ts';
import { act, type KeyUse } from '../screen-keys.ts';
import { RunMode, stopInfo } from './run.ts';
import { newSeed } from '../../maths/chance.ts';

export class CoopMode extends RunMode<CoopRun> {
  readonly id = 'coop';
  run: CoopRun | null = null;
  /** On the menu, the gauntlet is for two players rather than one. */
  together = false;
  /** What player 2 at this keyboard is called on the leaderboard. (Online the guest has a name of their own.) */
  partnerName = loadPartnerName();
  /** The highlighted choice of each player between two fights. */
  readonly choice = [0, 0];
  /** Every key that each player pressed in it, or null if this page doesn't have them all. */
  private keys: readonly [KeyLog, KeyLog] | null = null;
  /** This browser's best runs of two players, best first. */
  bestRuns: CoopRecord[] = loadCoopRuns();
  /** The same for the daily runs of the last days. */
  dayRuns: DayRuns<CoopRecord>[] = loadCoopDayRuns();
  readonly daily = new Daily(
    () => {
      const { today } = this.daily;
      if (today !== this.seenDay && this.today) this.game.online?.unready(); // (that was for other ships, or ones not seen yet)
      this.seenDay = today;
      this.game.render();
    },
    (today) => this.game.gauntlet.leaderboard.onDay(today),
    true,
  );

  /** The day whose run the menu has shown last. */
  private seenDay: number | null = null;

  // ---------------------------------------------------------------- menu

  /** What is on the menu is a gauntlet for two: online it always is. */
  get isPicked(): boolean {
    return this.game.mode === 'gauntlet' && (this.together || !!this.game.online);
  }

  /** What is on the menu is today's run, for two. Online either player picks it, for both. */
  get today(): boolean {
    const { online, arena, gauntlet } = this.game;
    return this.isPicked && (online ? !!arena.today : gauntlet.todayPicked);
  }

  /** Today's run, the same for everyone, or ships of the players' own. */
  setToday(on: boolean): void {
    if (this.game.online) this.game.setArena({ today: on });
    else this.game.gauntlet.setToday(on);
  }

  protected runOn({ seed }: DayRun, ships: ShipConfig[], opponents: ShipConfig[]): CoopRun {
    return new CoopRun(ships, this.game.config, seed, opponents);
  }

  /** Online a guest may be ready without knowing it, as the host's word counts: their page may not reach the leaderboard. */
  override mayStart(): boolean {
    const { down, today } = this.daily;
    return (!!this.game.online?.me && (down || today === null)) || super.mayStart();
  }

  /** The keys go through the ships, unless everyone flies the same today. */
  pickKeys(pick: PlayerPick, k: PlayerKeys): boolean {
    return !this.today && this.game.pickKeys(pick, k);
  }

  /** Two players side by side, or one. */
  setTogether(on: boolean): void {
    this.together = on && !this.game.touchOnly;
    this.game.rememberChoices();
    this.game.render();
  }

  /** Player 2 at this keyboard typed a name. It is saved as it is typed. */
  setPartnerName(text: string): void {
    const name = cleanName(text);
    if (name === this.partnerName) return;
    this.partnerName = name;
    savePartnerName(name);
    this.game.render();
  }

  /** Player 2's key sends them off again, and player 1's is for today's run, as when they are alone. */
  override columnKeys(i: number, pick: PlayerPick, k: PlayerKeys): boolean {
    const { game } = this;
    if (!game.keys.consume(k.secondary)) return this.pickKeys(pick, k);
    if (i) this.together = false;
    else game.gauntlet.todayPicked = !this.today;
    return true;
  }

  shipsToStart(): ShipConfig[] {
    if (this.today) return this.todays?.ships ?? [];
    return [0, 1].map((i) => this.game.ship(this.game.upcoming(i)));
  }

  // ---------------------------------------------------------------- a run

  /** One run for two, each with the ship of their column. The same seed brings the same pairs and offers. */
  start(seed = newSeed()): void {
    const { game } = this,
      todays = this.today ? this.daily.run : null;
    game.enter(this);
    game.trackMatch();
    game.gauntlet.nameGiven();
    if (todays) countEvent('gauntlet/coop-daily');
    this.begin(this.newRun(game.resolveShips(), seed, todays), Date.now(), {
      of: todays && { day: todays.day, attempt: seed },
    });
    this.beside = nameToShow(this.partnerName) ?? ''; // (the service leaves out one that isn't fit to show)
    this.startFight(this.run!);
  }

  /** A run from its beginning: one of a day, or with these ships and this seed. */
  newRun(ships: readonly string[], seed: number, day?: DayRun | null): CoopRun {
    const { game } = this,
      todays = day && this.withShips(day);
    return todays
      ? this.runOn(day, todays.ships, todays.opponents)
      : new CoopRun(
          ships.map((id) => game.ship(id)),
          game.config,
          seed,
        );
  }

  /** This run, which began `at`, is on: here, or in what an online host has sent of it. `of`: its day, if it is a daily one. `whole`: from its first fight. */
  begin(run: CoopRun, at: number, { of = null, whole = true }: { of?: CoopMode['runOf']; whole?: boolean } = {}): void {
    this.game.enter(this);
    this.nothingSent();
    // (Of an online run it is the host who sends it: only their page plays just what counted, and flies the computers.)
    this.keys = whole && !this.game.online?.me ? [new KeyLog(), new KeyLog()] : null;
    this.run = run;
    this.runOf = of;
    this.startedAt = at;
  }

  clear(): void {
    this.run = this.runOf = this.keys = this.toSend = this.listThen = null;
  }

  played(inputs: readonly Input[]): void {
    this.keys?.forEach((log, i) => log.add(packInput(inputs[i])));
  }

  /** From here on the run can't be played again from its keys. */
  forgetKeys(): void {
    this.keys = null;
  }

  private startFight(run: CoopRun): void {
    this.newFight(run);
    this.game.beginPlaying();
  }

  /** The fight that comes next. Online its players have `names`, and all its keys come from the host, the computers' too. */
  newFight(run: CoopRun, names?: readonly string[]): void {
    const { game } = this,
      { start } = run,
      { seats, seed, ...rules } = start,
      places = placesInTeam(seats.map((s) => s.side!));
    game.newWorld(
      seats.map((seat, i) => ({
        ...seat,
        human: !seat.side || !!names,
        name: seat.side ? (seat.name ?? `Computer ${places[i] + 1}`) : names?.[i],
      })),
      seed,
      rules,
    );
    game.fightCrowd = this.crowdOf(start);
  }

  /** Offer both something for a win, or show how the run went. */
  fightOver({ crew, failed }: DuelResult): void {
    const { online } = this.game,
      run = this.run!,
      { mission } = run.stop;
    run.record(crew, !failed);
    this.save(run);
    const counts = !online || ((online.me === 0 || online.gauntlet.alone) && !online.restoring); // (each run and mission counts once)
    if (counts) this.countMission(mission, run, 'coop-');
    if (run.over) {
      if (counts) countEvent(`gauntlet/coop-won-${run.won}`);
      this.sendEnded(this.sentRun(run));
    } else {
      this.choice.fill(0);
      this.offer();
    }
    online?.gauntlet.fightOver(run);
  }

  people(): number {
    return 2;
  }
  override upgradesOf(seat: number): string[] {
    return this.run!.runs[seat]?.fitted.map((u) => u.id) ?? [];
  }
  override fightInfo() {
    return stopInfo(this.run!.stop);
  }

  save(run: CoopRun): void {
    if (!run.won || !this.keepsRuns || this.game.spectating) return;
    const record = coopRecord(run, this.startedAt);
    if (this.runOf) this.dayRuns = saveCoopDayRun(this.runOf.day, record, this.dayRuns);
    else this.bestRuns = saveCoopRun(record, this.bestRuns);
  }

  /** This finished run, as it is sent. Null if this page doesn't have all of it. */
  private sentRun(run: CoopRun): SentRun | null {
    if (!this.keys) return null;
    const [own, partner] = run.runs.map(({ base, picks }, i) => ({
      ship: base.id,
      picks,
      keys: this.keys![i].text(),
    }));
    return this.asReleased(run, this.keys, {
      ...own,
      seed: this.runOf?.attempt ?? run.runs[0].seed,
      day: this.runOf?.day,
      partner: { ...partner, ...(this.game.online && { online: true }) },
    });
  }

  /**
   * At one keyboard it goes under both names as they were when the run began. Online the host sends it, under the name of the guest who has flown it to its end too, as soon as their page says that it has the means to take
   * that off again. (So it is shared now, while they are there, even if the host has no name to send it under yet.)
   */
  protected override sendEnded(run: SentRun | null): void {
    const { online, gauntlet } = this.game,
      guest = online?.gauntlet.guestName;
    if (run && guest) {
      const { sent } = gauntlet.leaderboard,
        { secret } = sent.secretOf(run);
      this.beside = guest;
      this.shared = online.gauntlet.share(secret).then((theyHaveIt) => {
        if (theyHaveIt) sent.nameBeside(secret, guest);
        else if (this.toSend === run) this.beside = '';
      });
    } else if (run && this.beside) {
      const { sent } = gauntlet.leaderboard;
      sent.nameBeside(sent.secretOf(run).secret, this.beside);
    }
    super.sendEnded(run);
  }

  /** Online guest: the host sends the run on screen, under both names, with this secret. */
  sentByHost(secret: string, beside: string): void {
    const { base, seed } = this.run!.runs[0],
      { runOf } = this;
    this.game.gauntlet.leaderboard.sent.addShared({
      ship: base.id,
      seed: runOf?.attempt ?? seed,
      secret,
      beside,
      besideFirst: true,
      ...(runOf && { day: runOf.day }),
    });
  }

  bestOf(day: number): readonly CoopRecord[] {
    return this.dayRuns.find((d) => d.day === day)?.runs ?? [];
  }

  get itsBestRuns(): readonly CoopRecord[] {
    return this.runOf ? this.bestOf(this.runOf.day) : this.bestRuns;
  }

  shipsToCome(): ShipConfig[] {
    const { runs, nextStarts } = this.run!;
    return [...runs.map((r) => r.ship), ...nextStarts.flatMap(({ seats }) => seats.slice(2).map((s) => s.ship))];
  }

  /** Go to the highlighted stop. */
  readonly flyThere = act(() => this.fly());

  /** (A player who fires with Enter settles their own pick with it, and one who steers with it moves the highlight. The one of the number pad may be free even so.) */
  override choosingUses(): KeyUse[] {
    const { ways } = this.run!,
      { game } = this,
      free = (key: string) => game.unlessFlown(key, ['secondary']), // (which does nothing here)
      key = free('Enter') ?? free('NumpadEnter');
    return ways.length ? [{ key, act: this.flyThere, tooSoon: game.dialogGrace > 0, noButton: game.spectating }] : [];
  }

  /**
   * Both choose at once, each with their own keys (or on their own screen), and their fire key settles it. A fight may have ended under a finger
   * on that, so it only counts once the screen has been up for a moment, and the same key takes a pick back as long as the other hasn't made theirs.
   */
  override choosingKeys(): boolean {
    const { game, choice } = this,
      { keys, online } = game,
      run = this.run!;
    game.config.controls.players.forEach((k, player) => {
      const i = online ? online.me : player; // (online either set of keys is yours)
      if (i < 0) return; // a spectator's
      const { [i]: was } = choice,
        fire = keys.consumeForScreen(k.primary) && game.dialogGrace <= 0;
      let to = was;
      if (keys.consume(k.left) || keys.consume(k.thrust)) to = Math.max(0, to - 1);
      if (keys.consume(k.right) || (k.down && keys.consume(k.down))) to = Math.min(run.choices(i) - 1, to + 1);
      if (run.picked[i] === null && to !== was) {
        choice[i] = to;
        game.render();
      }
      if (fire) this.choose(i, choice[i]);
    });
    return false;
  }

  /** Player i picks one of the things a win offered, or a way, or takes that back. Once both have, on to whatever is next to pick, or the next fight. */
  choose(i: number, index: number): void {
    const { game, run } = this,
      { online } = game;
    if (game.state !== 'between' || !run || index >= run.choices(i) || game.parted) return;
    if (online && i !== online.me) return;
    this.choice[i] = index;
    if (online) {
      online.gauntlet.choose(index);
      return;
    }
    if (!run.pick(i, index)) {
      game.render();
      return;
    }
    this.save(run);
    if (!run.choosing) {
      this.startFight(run);
      return;
    }
    this.choice.fill(0);
    game.render();
  }

  /** A stop on the map is pressed, which only highlights it: online for this player, or else for all who haven't settled yet. Online it takes back what they had settled on. */
  lookAt(index: number): void {
    const { game, run, choice } = this,
      { online } = game;
    if (game.state !== 'between' || !run?.ways.length) return;
    if (online && run.picked[online.me] !== null) this.choose(online.me, choice[online.me]);
    for (const i of [0, 1]) if (online ? i === online.me : run.picked[i] === null) choice[i] = index;
    game.render();
  }

  /** The button to fly on: settle on the highlighted way, online for this player (again takes it back), or else for all who haven't yet. */
  fly(): void {
    const {
        game: { online },
        choice,
      } = this,
      run = this.run!,
      { won } = run;
    if (online) {
      this.choose(online.me, choice[online.me]);
      return;
    }
    for (const i of [0, 1]) if (run.won === won && run.picked[i] === null) this.choose(i, choice[i]); // (a dock is passed at once, and the way on from there is a new choice)
  }

  winners(): number[] {
    return this.run!.cleared ? [0, 1] : [2, 3];
  }
}
