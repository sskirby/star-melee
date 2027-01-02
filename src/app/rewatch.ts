// Watching the fight that is over again: its end, with the controls of the replay, or its best moments (src/replay/highlights.ts) before the result.
// What a fight is played again from: src/replay/replay.ts. The keys for it are in src/app/screen-keys.ts, the buttons in src/ui/result-ui.tsx.

import { highlightsOf, type Highlight, type Moment } from '../replay/highlights.ts';
import { Replay } from '../replay/replay.ts';
import { settings } from '../settings/settings.ts';
import { countEvent } from '../telemetry/telemetry.ts';
import type { Game } from './main.ts';
import type { ShipNumber } from '../sim/world/seats.ts';

/** How long a frame may spend getting a replay to the part it shows, in milliseconds. */
const REPLAY_CATCH_UP_MS = 40;
/** How many steps the camera stays with a ship lost in a highlight, before it goes on to the next one that will be. */
const HIGHLIGHT_LINGER_STEPS = 60;

/** What is watched again now, if anything, and what there is to watch. */
export class Rewatch {
  private readonly g: Game;
  /** The replay, while it is watched or getting ready. The game's state stays 'over', so online play goes on as on the result screen. */
  replay: Replay | null = null;
  /** The best moments of the fight that is over. */
  highlights: Highlight[] | null = null;
  /** Those that the replay goes through now, which of them is on, and what shows the result after them. `again`: from the button on it. */
  reel: { clips: Highlight[]; at: number; then: () => void; again: boolean } | null = null;

  constructor(g: Game) {
    this.g = g;
  }

  /** Nothing of the last fight is watched again any more. */
  forget(): void {
    this.replay = this.reel = this.highlights = null;
  }

  /** The result screen can show the fight again. */
  get possible(): boolean {
    return this.g.state === 'over' && !!this.g.recording?.complete;
  }

  /** Watch the end of the fight again. It starts within a few frames. */
  watch(): void {
    if (!this.possible || this.replay) return; // (it may be getting ready)
    countEvent('replay');
    const { match } = this.g.config.game;
    this.replay = new Replay(this.g.recording!, match.replaySeconds + match.endDelay);
  }

  /** Play the best of the fight that has just ended, and `then` show its result. Returns whether there is anything to play. */
  showHighlights(then: () => void, skipped: boolean): boolean {
    this.highlights = this.possible ? this.pickHighlights() : null;
    if (!this.hasHighlights || skipped || !settings().highlights || this.g.goingOnline.stranded) return false;
    countEvent('highlights');
    this.playHighlights(then, { again: false });
    return true;
  }

  /** The result screen can show the highlights again. */
  get hasHighlights(): boolean {
    return this.possible && !!this.highlights?.length;
  }

  /** Watch the highlights from the result screen, and come back to it. */
  watchHighlights(): void {
    if (!this.hasHighlights || this.replay) return;
    countEvent('highlights/again');
    this.playHighlights(() => this.g.setOverlay('over'), { again: true });
  }

  private playHighlights(then: () => void, { again }: { again: boolean }): void {
    this.replay = new Replay(this.g.recording!);
    this.reel = { clips: this.highlights!, at: 0, then, again };
    this.playClip(0);
    this.g.setOverlay('highlights');
  }

  private pickHighlights(): Highlight[] {
    const { log, steps, world } = this.g.recording!;
    return highlightsOf({ losses: log.losses, steps, world }, this.g.config.game);
  }

  /** The highlight that is on, or that comes as soon as the replay has got to it. */
  get highlight(): Highlight | null {
    return this.reel?.clips[this.reel.at] ?? null;
  }

  /** The moment of it that has just happened, whose line is told, if one has. */
  get toldMoment(): Moment | null {
    return (!this.replay?.jumped && this.highlight?.moments.findLast((m) => m.at <= this.replay!.at)) || null;
  }

  /** Whose ship the camera stays with in it: that of the moment to come, or else of the last. */
  get seat(): ShipNumber | null {
    const moments = this.highlight?.moments;
    if (!moments) return null;
    const next = moments.find((m) => m.at + HIGHLIGHT_LINGER_STEPS > this.replay!.at) ?? moments.at(-1);
    return next?.seat ?? null;
  }

  private playClip(at: number): void {
    const { reel, replay } = this;
    reel!.at = at;
    replay!.seek(reel!.clips[at].start / this.g.recording!.steps);
  }

  /** On to the result. */
  skip(): void {
    if (!this.reel) return;
    if (!this.reel.again) countEvent('highlights/skipped');
    this.end();
  }

  /** Go to another moment of the fight, from 0 (its start) to 1 (its end). Within a few frames, if it hasn't been played that far. */
  seek(position: number): void {
    if (!this.replay) return;
    this.replay.seek(position);
    this.g.render();
  }

  /** The replay's timeline was taken hold of, or let go. */
  hold(held: boolean): void {
    if (!this.replay) return;
    this.replay.held = held;
    this.g.holdSound();
    if (!held && !this.replay.jumped) this.waitAtEnd();
  }

  /** Sent to the very end, a replay stops there: the result screen would take the timeline away from whoever is using it. */
  waitAtEnd(): void {
    if (this.replay?.over && !this.replay.paused) this.pause();
  }

  /** Back to the result screen, as it was, or on to it from the highlights. */
  end(): void {
    const { reel } = this,
      result = this.g.resultWorld;
    this.replay = this.g.resultWorld = this.reel = null;
    this.g.showHands(Infinity);
    if (reel) this.g.showOwn(); // (the camera has followed others)
    if (result) this.g.switchWorld(result);
    if (reel) reel.then();
    else this.g.setOverlay('over');
  }

  pause(): void {
    if (!this.replay) return;
    this.replay.paused = !this.replay.paused;
    this.g.holdSound();
    this.g.render();
  }

  slow(): void {
    if (!this.replay) return;
    this.replay.slow = !this.replay.slow;
    this.g.render();
  }

  /** `dt` seconds of the replay. Returns whether the fight that has just ended goes on behind it meanwhile. */
  play(dt: number): boolean {
    const replay = this.replay!;
    if (replay.jumped) return this.bringToMoment(replay);
    if (!replay.still) this.playOn(replay, dt);
    return false;
  }

  /** Bring the replay to the moment it was sent to, and show that once it is there. Returns as `play` does. */
  private bringToMoment(replay: Replay): boolean {
    const { world } = replay;
    replay.catchUp(REPLAY_CATCH_UP_MS);
    if (!replay.ready) return !!this.reel && this.g.world !== world; // the screen stays as it is until then (see Game.show), or the wrecks of the fight that has just ended drift on
    this.showReplayWorld(world);
    this.g.renderer.cut(world, replay.rockOrigins);
    replay.land(this.g.rendering ? (dt) => this.g.renderer.runOn(world, dt) : undefined);
    this.g.acc = 0;
    this.g.showHands(replay.at);
    if (this.reel) this.g.renderer.followed = this.seat;
    this.g.renderer.updateCamera(world, 'at once');
    if (!this.reel && !replay.held) this.waitAtEnd();
    return false;
  }

  /** Put the replay's world on screen in place of the result's. If it is on already, have its sounds start afresh. */
  private showReplayWorld(world: Replay['world']): void {
    if (this.g.world === world) {
      this.g.sound.newFight(this.g.renderer.ownSeats);
      return;
    }
    world.onEvent = (ev, w) => {
      if (ev.type !== 'over') this.g.sound.onEvent(ev, w);
    };
    this.g.resultWorld = this.g.world;
    this.g.switchWorld(world);
    if (!this.reel) this.g.setOverlay('replay');
  }

  /** Play `dt` seconds more of it, and go on from a highlight, or from the replay, that has ended. */
  private playOn(replay: Replay, dt: number): void {
    const { world } = replay;
    for (this.g.acc += dt; this.g.acc >= world.dt && !replay.over; this.g.acc -= world.dt) replay.advance();
    this.g.showHands(replay.at);
    const { reel, highlight } = this;
    if (reel) this.g.renderer.followed = this.seat;
    const clipDone = !!highlight && replay.at >= highlight.end;
    if (reel && clipDone && reel.at + 1 < reel.clips.length) {
      this.playClip(reel.at + 1);
      this.g.render();
    } else if (replay.over || clipDone) this.end();
  }
}
