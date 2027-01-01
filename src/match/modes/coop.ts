// The gauntlet for two, side by side against pairs of computers: at one keyboard, or online (src/online/online-gauntlet.ts, which says when a
// fight begins there). How a run goes is in src/gauntlet/coop.ts, and its screens are in src/gauntlet/ui/coop-ui.tsx.

import { loadCoopRuns, saveCoopRun } from '../choices.ts';
import { coopRecord, CoopRun, type CoopRecord } from '../../gauntlet/coop.ts';
import type { PlayerPick } from '../../melee/player-pick.ts';
import { placesInTeam } from '../../sim/world/sides.ts';
import type { DuelResult } from '../../fight-setup/teams.ts';
import { countEvent } from '../../telemetry/telemetry.ts';
import type { PlayerKeys, ShipConfig } from '../../config/types.ts';
import { RunMode, stopInfo } from './run.ts';
import { newSeed } from '../../maths/chance.ts';

export class CoopMode extends RunMode {
  readonly id = 'coop';
  run: CoopRun | null = null;
  /** On the menu, the gauntlet is for two players rather than one. */
  together = false;
  /** The highlighted choice of each player between two fights. */
  readonly choice = [0, 0];
  /** This browser's best runs of two players, best first. */
  bestRuns: CoopRecord[] = loadCoopRuns();

  // ---------------------------------------------------------------- menu

  /** What is on the menu is a gauntlet for two: online it always is. */
  get isPicked(): boolean {
    return this.game.mode === 'gauntlet' && (this.together || !!this.game.online);
  }

  /** Two players side by side, or one. */
  setTogether(on: boolean): void {
    this.together = on && !this.game.touchOnly;
    this.game.rememberChoices();
    this.game.render();
  }

  /** Player 2's key sends them off again. */
  override columnKeys(i: number, pick: PlayerPick, k: PlayerKeys): boolean {
    const { game } = this;
    if (!i || !game.keys.consume(k.secondary)) return game.pickKeys(pick, k);
    this.together = false;
    return true;
  }

  shipsToStart(): ShipConfig[] {
    return [0, 1].map((i) => this.game.ship(this.game.upcoming(i)));
  }

  // ---------------------------------------------------------------- a run

  /** One run for two, each with the ship of their column. The same seed brings the same pairs and offers. */
  start(seed = newSeed()): void {
    const { game } = this;
    game.enter(this);
    game.trackMatch();
    game.gauntlet.nameGiven();
    this.begin(
      new CoopRun(
        game.resolveShips().map((id) => game.ship(id)),
        game.config,
        seed,
      ),
      Date.now(),
    );
    this.startFight(this.run!);
  }

  /** This run, which began `at`, is on: here, or in what an online host has sent of it. */
  begin(run: CoopRun, at: number): void {
    this.game.enter(this);
    this.run = run;
    this.startedAt = at;
  }

  clear(): void {
    this.run = null;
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
      this.game.showResult();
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
    if (run.won && this.keepsRuns && !this.game.spectating)
      this.bestRuns = saveCoopRun(coopRecord(run, this.startedAt), this.bestRuns);
  }

  get itsBestRuns(): readonly CoopRecord[] {
    return this.bestRuns;
  }

  shipsToCome(): ShipConfig[] {
    const { runs, nextStarts } = this.run!;
    return [...runs.map((r) => r.ship), ...nextStarts.flatMap(({ seats }) => seats.slice(2).map((s) => s.ship))];
  }

  /**
   * Both choose at once, each with their own keys (or on their own screen), and their fire key settles it. A fight may have ended under a finger
   * on that, so it only counts once the screen has been up for a moment, and the same key takes a pick back as long as the other hasn't made theirs.
   */
  choosingKeys(): void {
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
    if (run.ways.length && keys.consumeEnter() && game.dialogGrace <= 0) this.fly();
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
