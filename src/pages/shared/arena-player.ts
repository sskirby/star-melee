// Plays the pilot arena's saved fights (src/replay/saved-fight.ts) on its page: the game's own renderer on a canvas that is part of
// a page, and a replay's controls. The page around it: src/pages/arena.tsx.

import type { SavedFight } from '../../replay/saved-fight.ts';
import { recordingOf, winnerOf } from '../../replay/saved-fight.ts';
import { rampUp } from '../../maths/curves.ts';
import { unpackInput } from '../../replay/packed-input.ts';
import { Renderer } from '../../render/render.ts';
import { Replay } from '../../replay/replay.ts';
import type { Config, Skill } from '../../config/types.ts';

/** How long a frame may spend getting to the moment to show, in milliseconds. */
const CATCH_UP_MS = 40;
/** A frame that comes later than this many seconds (another tab was in front) doesn't make up for it. */
const LONGEST_FRAME = 0.1;
/** For how many seconds the arena moves on after the fight, its engines off, while the last explosion fades. */
const AFTERMATH = 2;
const IDLE = [unpackInput(0), unpackInput(0)];

/** The game's renderer, as big as the box that its canvas is in. */
class BoxedRenderer extends Renderer {
  private get box(): HTMLElement {
    return this.canvas.parentElement!;
  }
  override get windowHeight(): number {
    return this.box.clientHeight;
  }
  override resize(): void {
    const { clientWidth: w, clientHeight: h } = this.box;
    if (!w || !h) return;
    this.followDensity();
    this.gl.setSize(w, h);
    this.sizeView(w, h);
  }
}

export class ArenaPlayer {
  fight: SavedFight | null = null;
  replay: Replay | null = null;
  /** The fight has been shown to its end. */
  ended = false;
  /** Called when something changes that the page's buttons show, and after every frame. */
  onChange: () => void = () => {};
  onFrame: () => void = () => {};
  readonly renderer: Renderer;
  private readonly config: Config;
  private acc = 0;
  private last = 0;
  private inSight = true;
  /** How long the arena has moved on since the fight. */
  private since = 0;
  /** Who wins the fight, by its seat. */
  winner: ReturnType<typeof winnerOf> = 'unknown';

  constructor(canvas: HTMLCanvasElement, config: Config) {
    this.config = config;
    this.renderer = new BoxedRenderer(canvas, config.game);
    const box = canvas.parentElement!;
    new ResizeObserver(() => this.renderer.resize()).observe(box);
    new IntersectionObserver(([entry]) => {
      this.inSight = entry.isIntersecting;
    }).observe(box);
  }

  /** Show this fight from its start. `skills`: how well each seat's computer pilot flies, if one flies there. */
  show(fight: SavedFight, skills: readonly (Skill | undefined)[], paused: boolean): void {
    this.fight = fight;
    this.replay = new Replay(recordingOf(this.config.game, this.config.ships, fight, skills));
    this.replay.paused = paused;
    this.winner = winnerOf(this.replay.recording);
    this.ended = false;
    this.renderer.reset();
    this.renderer.setTheme(this.replay.world.theme);
    this.onChange();
  }

  pause(): void {
    if (!this.replay) return;
    if (this.ended) {
      this.seek(0);
      this.replay.paused = false;
    } else this.replay.paused = !this.replay.paused;
    this.onChange();
  }

  /** From 0, the start, to 1, the end. */
  seek(position: number): void {
    this.replay?.seek(position);
    this.ended = false;
    this.onChange();
  }

  /** The timeline was taken hold of, or let go. */
  hold(held: boolean): void {
    if (this.replay) this.replay.held = held;
  }

  /** Play from now on. */
  start(): void {
    const frame = (now: number) => {
      const dt = Math.min((now - this.last) / 1000, LONGEST_FRAME);
      this.last = now;
      if (this.inSight) this.tick(dt);
      requestAnimationFrame(frame);
    };
    requestAnimationFrame((now) => {
      this.last = now;
      frame(now);
    });
  }

  /** `dt` seconds have passed. */
  tick(dt: number): void {
    const { replay, renderer } = this;
    if (!replay) return;
    const { world } = replay;
    let passed = 0;
    if (replay.jumped) {
      replay.catchUp(CATCH_UP_MS);
      if (!replay.ready) return; // (the picture stays as it is until then)
      this.landOnMoment(replay);
    } else if (replay.still)
      renderer.shake = 0; // (or it would shake on for as long as nothing passes)
    else {
      this.playOn(replay, dt);
      passed = dt; // (after the end too: the last explosion still fades)
    }
    renderer.render(world, passed, dt, rampUp(this.acc, world.dt));
    this.onFrame();
    if (replay.over && !replay.held && !this.ended) {
      this.ended = true;
      this.onChange();
    }
  }

  /** Show the moment that the replay has got to. */
  private landOnMoment(replay: Replay): void {
    const { renderer } = this,
      { world } = replay;
    renderer.buildTheme(); // (the rocks go by its colours)
    renderer.cut(world, replay.rockOrigins);
    replay.land((seconds) => renderer.runOn(world, seconds));
    renderer.updateCamera(world, 'at once');
    this.acc = this.since = 0;
  }

  /** Take the steps that `dt` seconds more make due: of the fight, and once its end is shown, of the arena after it. */
  private playOn(replay: Replay, dt: number): void {
    const { world } = replay;
    this.acc += dt;
    for (; this.acc >= world.dt && this.since < AFTERMATH; this.acc -= world.dt) {
      if (!replay.over) replay.advance();
      else if (this.ended) {
        world.step(IDLE);
        this.since += world.dt;
      }
    }
    if (this.since >= AFTERMATH) this.acc = world.dt; // (nothing moves any more: drawn where its last step took it)
  }
}
