// The gauntlet for two, side by side against pairs of computers: at one keyboard, with a computer as wingman, or online (src/online/online-gauntlet.ts, which says when a
// fight begins there). How a run goes is in src/gauntlet/coop.ts, and its screens are in src/gauntlet/ui/coop-ui.tsx.

import { isFlownWith } from '../../config/key-priority.ts';
import {
  loadCoopDayRuns,
  loadCoopRuns,
  loadPartnerName,
  saveCoopDayRun,
  saveCoopRun,
  savePartnerName,
  type DayRuns,
  type LocalChoices,
} from '../choices.ts';
import { cleanName } from '../../settings/player-name.ts';
import { nameToShow } from '../../leaderboard/rude-names.ts';
import { Daily } from '../../leaderboard/daily.ts';
import type { DayRun } from '../../leaderboard/day.ts';
import { coopRecord, CoopRun, type CoopRecord } from '../../gauntlet/coop.ts';
import type { PlayerPick } from '../../melee/player-pick.ts';
import { type Seat, shipNumber, type ShipNumber } from '../../sim/world/seats.ts';
import { placesInTeam, THEIRS } from '../../sim/world/sides.ts';
import type { DuelResult } from '../../fight-setup/teams.ts';
import { packInput } from '../../replay/packed-input.ts';
import { KeyLog } from '../../replay/run-keys.ts';
import type { SentRun } from '../../leaderboard/sent-run.ts';
import { countEvent } from '../../telemetry/telemetry.ts';
import type { GauntletMission, Input, PlayerKeys, ShipConfig, Skill } from '../../config/types.ts';
import { act, type KeyUse } from '../screen-keys.ts';
import { RunMode } from './run.ts';
import { newSeed } from '../../maths/chance.ts';
import { clamp } from '../../maths/util.ts';
import {
  BOTH_PLAYERS,
  otherPlayer,
  PLAYER_1,
  PLAYER_2,
  type PlayerNumber,
  playerNumber,
} from '../../config/players.ts';

/** Who has the second seat of a gauntlet at this keyboard: nobody, player 2, or a computer as wingman, whose ship and upgrades player 1 picks. */
type SecondSeat = 'empty' | 'player' | 'computer';

export class CoopMode extends RunMode<CoopRun, CoopRecord> {
  readonly id = 'coop';
  run: CoopRun | null = null;
  /** Who flies beside player 1, on the menu of the gauntlet at this keyboard. (Online it is the guest, whatever this says.) */
  secondSeat: SecondSeat = 'empty';
  /** How well a computer flies there. It has a level of its own, as an easy opponent helps a new player, but an easy wingman is worse than none. */
  wingmanSkill: Skill = 'normal';
  /** What player 2 at this keyboard is called on the leaderboard. (Online the guest has a name of their own.) */
  partnerName = loadPartnerName();
  /** The highlighted choice of each player between two fights. */
  readonly choice = [0, 0];
  /** With a wingman: which ship's offers the highlight is on. */
  choosingFor = PLAYER_1;
  /** Every key that each player pressed in it, or null if this page doesn't have them all. */
  private keys: readonly KeyLog[] | null = null;
  bestRuns: CoopRecord[] = loadCoopRuns();
  dayRuns: DayRuns<CoopRecord>[] = loadCoopDayRuns();
  readonly daily = new Daily(
    () => {
      const { today } = this.daily;
      if (today !== this.seenDay && this.today) this.game.online?.unready(); // (that was for other ships, or ones not seen yet)
      this.seenDay = today;
      this.game.render();
    },
    (today) => this.game.gauntlet.leaderboard.onDay(today),
    { two: true },
  );

  /** The day whose run the menu has shown last. */
  private seenDay: number | null = null;

  // ---------------------------------------------------------------- menu

  /** What is on the menu is a gauntlet for two: online it always is. */
  get isPicked(): boolean {
    return this.game.mode === 'gauntlet' && (this.secondSeat !== 'empty' || !!this.game.online);
  }

  /** ...of whom one is a computer that flies this well: never online. */
  get wingmanPicked(): Skill | undefined {
    const { online } = this.game;
    return this.isPicked && this.secondSeat === 'computer' && !online ? this.wingmanSkill : undefined;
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
    return new CoopRun(ships, this.game.config, seed, { pairs: opponents, wingman: this.wingmanPicked });
  }

  /** Online a guest may be ready without knowing it, as the host's word counts: their page may not reach the leaderboard. */
  override mayStart(): boolean {
    const { down, today } = this.daily;
    return (!this.game.decides && (down || today === null)) || super.mayStart();
  }

  /** The keys go through the ships, unless everyone flies the same today. */
  pickKeys(pick: PlayerPick, k: PlayerKeys): boolean {
    return !this.today && this.game.pickKeys(pick, k);
  }

  /** Who has the second seat, and how well a wingman flies, as the menu's choices are remembered. */
  get toRemember(): Pick<LocalChoices, 'together' | 'wingman' | 'wingmanSkill'> {
    return {
      ...(this.secondSeat !== 'empty' && { together: true }),
      ...(this.secondSeat === 'computer' && { wingman: true }),
      wingmanSkill: this.wingmanSkill,
    };
  }

  /** Back to who had it. (Older releases kept one level for the wingman and the opponent of a duel.) */
  restore({ together, wingman, players, wingmanSkill = players[1]?.skill ?? 'normal' }: LocalChoices): void {
    this.wingmanSkill = wingmanSkill;
    if (together) this.secondSeat = wingman ? 'computer' : 'player';
    else this.secondSeat = 'empty';
  }

  /** Two players side by side, or one. */
  setTogether(on: boolean): void {
    this.seatSecond(on && !this.game.touchOnly ? 'player' : 'empty');
  }

  /** A computer comes along as wingman. */
  addWingman(): void {
    this.seatSecond('computer');
  }

  private seatSecond(who: SecondSeat): void {
    this.secondSeat = who;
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
  override columnKeys(i: PlayerNumber, pick: PlayerPick, k: PlayerKeys): boolean {
    const { game } = this;
    if (!game.keys.consume(k.secondary)) return this.pickKeys(pick, k);
    if (i === PLAYER_2) this.secondSeat = 'empty';
    else game.gauntlet.todayPicked = !this.today;
    return true;
  }

  shipsToStart(): ShipConfig[] {
    if (this.today) return this.todays?.ships ?? [];
    return BOTH_PLAYERS.map((i) => this.game.ship(this.game.upcoming(i)));
  }

  // ---------------------------------------------------------------- a run

  /** One run for two, each with the ship of their column. The same seed brings the same pairs and offers. */
  start(seed = newSeed()): void {
    const { game } = this,
      todays = this.today ? this.daily.run : null;
    game.enter(this);
    game.trackMatch();
    game.gauntlet.nameGiven();
    if (todays) countEvent(`gauntlet/${this.wingmanPicked ? 'wingman' : 'coop'}-daily`);
    this.begin(this.newRun(game.resolveShips(), seed, todays), Date.now(), {
      of: todays && { day: todays.day, attempt: seed },
    });
    if (!this.run!.wingman) this.beside = nameToShow(this.partnerName) ?? ''; // (the service leaves out one that isn't fit to show)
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
          { wingman: this.wingmanPicked },
        );
  }

  /** This run, which began `at`, is on: here, or in what an online host has sent of it. `of`: its day, if it is a daily one. `whole`: from its first fight. */
  begin(run: CoopRun, at: number, { of = null, whole = true }: { of?: CoopMode['runOf']; whole?: boolean } = {}): void {
    this.game.enter(this);
    this.nothingSent();
    // (Of an online run it is the host who sends it: only their page plays just what counted, and flies the computers.)
    this.keys = whole && this.game.decides ? run.runs.slice(run.wingman ? 1 : 0).map(() => new KeyLog()) : null;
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
      { seats, seed, ...rules } = start;
    game.newWorld(namedSeats(seats, names), seed, { ...rules, crowd: this.crowdOf(start) });
  }

  /** Offer both something for a win, or show how the run went. */
  fightOver({ crew, failed }: DuelResult): void {
    const run = this.run!,
      { mission } = run.stop;
    run.finishFight(crew, { failed });
    this.save(run);
    if (this.countsHere) this.countFight(run, mission);
    if (run.over) this.sendEnded(this.sentRun(run));
    else {
      this.highlightFirst();
      this.offer();
    }
    this.game.online?.gauntlet.fightOver(run);
  }

  /** Each run and mission counts once: online on the host's page, or that of a guest who plays on alone. None counts while a run is brought back. */
  private get countsHere(): boolean {
    const { online } = this.game;
    return !online || ((online.isHost || online.gauntlet.alone) && !online.restoring);
  }

  /** Count how the `mission` went that was just flown, if it was one, and the run if that was its end. */
  private countFight(run: CoopRun, mission: GauntletMission | undefined): void {
    const who = run.wingman ? 'wingman' : 'coop';
    this.countMission(mission, run, `${who}-`);
    if (run.over) countEvent(`gauntlet/${who}-won-${run.won}`);
  }

  private highlightFirst(): void {
    this.choice.fill(0);
    this.choosingFor = PLAYER_1;
  }

  people(): number {
    return (this.run?.wingman ?? this.wingmanPicked) ? 1 : 2;
  }
  override upgradesOf(seat: ShipNumber): string[] {
    return this.run!.runs[seat]?.fitted.map((u) => u.id) ?? [];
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
      keys: this.keys![i]?.text() ?? '',
    }));
    return this.asReleased(run, this.keys, {
      ...own,
      seed: this.runOf?.attempt ?? run.runs[0].seed,
      day: this.runOf?.day,
      partner: { ...partner, ...(run.wingman ? { computer: run.wingman } : this.game.online && { online: true }) },
    });
  }

  /**
   * At one keyboard player 2's name is known since the run began (`start`). Online the host sends it, under the name of the guest who has flown it to its end too, as soon as their page says that it has the means to take
   * that off again. (So it is shared now, while they are there, even if the host has no name to send it under yet.)
   */
  protected override sendEnded(run: SentRun | null): void {
    const guest = this.game.online?.gauntlet.guestName;
    if (run && guest) this.shareWith(guest, run);
    super.sendEnded(run);
  }

  /** Online host: the run goes under the name of this guest too, if their page has its secret in time. */
  private shareWith(guest: string, run: SentRun): void {
    const { online, gauntlet } = this.game,
      { sent } = gauntlet.leaderboard,
      { secret } = sent.secretOf(run);
    this.beside = guest;
    this.shared = online!.gauntlet.share(secret).then((theyHaveIt) => {
      if (theyHaveIt) sent.nameBeside(secret, guest);
      else if (this.toSend === run) this.beside = '';
    });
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

  shipsToCome(): ShipConfig[] {
    const { runs, nextStarts } = this.run!;
    return [...runs.map((r) => r.ship), ...nextStarts.flatMap(({ seats }) => seats.slice(2).map((s) => s.ship))];
  }

  /** Go to the highlighted stop. */
  readonly flyThere = act(() => this.fly());

  /** With a wingman: take what is highlighted, for the ship that it is offered to. */
  private readonly take = act(() => this.choose(this.choosingFor, this.choice[this.choosingFor]));

  /** (A player who fires with Enter settles their own pick with it, and one who steers with it moves the highlight. The one of the number pad may be free even so.) */
  override choosingUses(): KeyUse[] {
    const { ways, wingman } = this.run!,
      { game } = this,
      isFree = (key: string) => !isFlownWith(game.config.controls, key, ['secondary']), // (which does nothing here)
      enter = { key: ['Enter', 'NumpadEnter'].find(isFree), tooSoon: game.goingOnline.dialogGrace > 0 };
    if (ways.length) return [{ ...enter, act: this.flyThere, onItsOwn: !!wingman, noButton: game.spectating }];
    return wingman ? [{ ...enter, act: this.take, onItsOwn: true, noButton: true }] : [];
  }

  /**
   * Both choose at once, each with their own keys (or on their own screen), and their fire key settles it. A fight may have ended under a finger
   * on that, so it only counts once the screen has been up for a moment, and the same key takes a pick back as long as the other hasn't made theirs.
   */
  override choosingKeys(): boolean {
    if (this.run!.wingman) return this.keysForBoth();
    const { online, config } = this.game;
    config.controls.players.forEach((k, player) => {
      const i = online ? online.me : player; // (online either set of keys is yours)
      if (i >= 0) this.keysOf(playerNumber(i), k); // (not a spectator's)
    });
    return false;
  }

  /** Player i moves their highlight with these keys, unless they have settled, or settles on what is under it. */
  private keysOf(i: PlayerNumber, k: PlayerKeys): void {
    const { game, choice } = this,
      run = this.run!,
      fires = this.fires(k),
      to = this.highlightBy(k, choice[i], run.choices(i) - 1);
    if (run.picked[i] === null && to !== choice[i]) {
      choice[i] = to;
      game.render();
    }
    if (fires) this.choose(i, choice[i]);
  }

  /** The fire key of these was pressed, and the screen has been up for long enough for that to count. */
  private fires({ primary }: PlayerKeys): boolean {
    return this.game.keys.consumeForScreen(primary) && this.game.goingOnline.dialogGrace <= 0;
  }

  /** With a wingman: go to the offers of this ship. */
  chooseFor(i: PlayerNumber): void {
    this.choosingFor = i;
    this.game.render();
  }

  /** One player picks for both ships, with any of the keys: left and right go from one ship's offers to the other's, and up and down through them. Without a key for down, left and right go through them all, one ship's after the other's. On the map all go through the ways. Returns whether they did anything. */
  private keysForBoth(): boolean {
    const { game } = this,
      before = this.highlighted;
    for (const k of game.steering) this.moveForBoth(k);
    const moved = before !== this.highlighted;
    if (moved) game.render();
    const fired = game.config.controls.players.filter((k) => this.fires(k)).length > 0; // (both keys are used up, whichever fired)
    if (fired) this.take.run();
    return moved || fired;
  }

  /** With a wingman: where the highlight is, and where it would be among each ship's offers, as text to compare. */
  private get highlighted(): string {
    return [this.choosingFor, ...this.choice].join();
  }

  /** What these keys do for both ships. */
  private moveForBoth(k: Partial<PlayerKeys>): void {
    const { keys } = this.game;
    if (keys.consume(k.left)) this.moveAcross(-1, !!k.down);
    if (keys.consume(k.right)) this.moveAcross(1, !!k.down);
    if (keys.consume(k.thrust)) this.moveWithin(-1);
    if (keys.consume(k.down)) this.moveWithin(1);
  }

  /** Left (-1) or right (1). `hasDown`: the player has a key for down, and so goes through the offers of a ship with that. */
  private moveAcross(by: -1 | 1, hasDown: boolean): void {
    if (this.run!.ways.length) this.moveWithin(by);
    else if (hasDown) this.choosingFor = by > 0 ? PLAYER_2 : PLAYER_1;
    else this.moveThroughAll(by);
  }

  /** Move the highlight among the ways, or the offers of the ship that it is on. */
  private moveWithin(by: -1 | 1): void {
    const { choice, choosingFor: i } = this;
    choice[i] = clamp(choice[i] + by, 0, this.run!.choices(i) - 1);
  }

  /** ...and from the last offer of one ship on to the first of the other, or back. */
  private moveThroughAll(by: -1 | 1): void {
    const { choice, choosingFor: i } = this,
      run = this.run!,
      other = by > 0 ? PLAYER_2 : PLAYER_1,
      atEnd = choice[i] === (by > 0 ? run.choices(i) - 1 : 0);
    if (!atEnd || other === i) this.moveWithin(by);
    else {
      this.choosingFor = other;
      choice[other] = by > 0 ? 0 : run.choices(other) - 1;
    }
  }

  /** Player i picks one of the things a win offered, or a way, or takes that back. Once both have, on to whatever is next to pick, or the next fight. */
  choose(i: PlayerNumber, index: number): void {
    const { game, run } = this,
      { online } = game;
    if (game.state !== 'between' || !run || index >= run.choices(i) || game.goingOnline.stranded) return;
    if (online && i !== online.me) return;
    this.choice[i] = index;
    if (online) {
      online.gauntlet.choose(index);
      return;
    }
    if (!run.ways.length && run.picked[i] !== index) game.acted('upgraded'); // (not for taking it back)
    if (run.wingman) this.seeToOther(run, i, index);
    if (!run.pick(i, index)) {
      game.render();
      return;
    }
    this.save(run);
    if (!run.choosing) {
      this.startFight(run);
      return;
    }
    this.highlightFirst();
    game.render();
  }

  /** With a wingman, as ship i is about to settle on `index` or take it back: the other goes along on a way, and of offers the highlight goes on to its own if it has none yet. */
  private seeToOther(run: CoopRun, i: PlayerNumber, index: number): void {
    const other = otherPlayer(i);
    if (run.ways.length) run.settle(other, index);
    else this.choosingFor = run.picked[other] === null && run.picked[i] !== index ? other : i;
  }

  /** A stop on the map is pressed, which only highlights it: online for this player, or else for all who haven't settled yet. Online it takes back what they had settled on. */
  lookAt(index: number): void {
    const { game, run, choice } = this,
      { online } = game;
    if (game.state !== 'between' || !run?.ways.length) return;
    if (online && run.picked[online.me] !== null) this.choose(online.me, choice[online.me]);
    for (const i of BOTH_PLAYERS) if (online ? i === online.me : run.picked[i] === null) choice[i] = index;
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
    for (const i of BOTH_PLAYERS) if (run.won === won && run.picked[i] === null) this.choose(i, choice[i]); // (a dock is passed at once, and the way on from there is a new choice)
  }

  winners(): ShipNumber[] {
    return this.run!.cleared ? [0, 1].map(shipNumber) : [2, 3].map(shipNumber);
  }
}

/** The seats of a fight, each with who flies there and what they are called. Online the players have `names`, and all keys come from the host. */
function namedSeats(seats: readonly Seat[], names?: readonly string[]): Seat[] {
  const places = placesInTeam(seats.map((s) => s.side!)),
    player = (seat: Seat, i: number) => names?.[i] ?? seat.name,
    foe = (seat: Seat, i: number) => seat.name ?? `Computer ${places[i] + 1}`;
  return seats.map((seat, i) => ({
    ...seat,
    human: !!names || !!seat.human,
    name: seat.side === THEIRS ? foe(seat, i) : player(seat, i),
  }));
}
