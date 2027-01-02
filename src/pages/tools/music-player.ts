// What the sound board does with the music: one piece at a time, which goes on under the sounds until its button is pressed again. It knows nothing of the page.

import type { SoundSettings } from '../../config/sound-recipe.ts';
import { type Downloads, loopOf } from '../../sound/music.ts';

/** The piece that is heard. */
interface Playing {
  source: AudioBufferSourceNode;
  /** When it began (ctx time), and how long each round of it is. */
  since: number;
  seconds: number;
}

interface PlayerOptions {
  /** Only asked for once a button is pressed: before that, a browser lets no sound out. */
  audio: () => AudioContext;
  downloads: Downloads;
  /** The music is as loud beside the sounds as in the game. */
  cfg: Pick<SoundSettings, 'masterVolume' | 'music'>;
  /** Another piece is wanted, or none. */
  onChange: () => void;
}

export class MusicPlayer {
  private readonly options: PlayerOptions;
  /** The piece that was asked for last, which may still be coming. */
  private wanted: { name: string } | null = null;
  private playing: Playing | null = null;

  constructor(options: PlayerOptions) {
    this.options = options;
  }

  /** The piece that is heard or on its way. */
  get name(): string | null {
    return this.wanted?.name ?? null;
  }

  /** How many seconds of its round have been heard. */
  get position(): number {
    if (!this.playing) return 0;
    const { since, seconds } = this.playing;
    return (this.options.audio().currentTime - since) % seconds;
  }

  /** The button of a piece is pressed: play it instead of any other, or stop it. */
  async press(name: string): Promise<void> {
    const wanted = name === this.name ? null : { name };
    this.switchTo(wanted);
    if (!wanted) return;
    const ctx = this.options.audio();
    await ctx.resume();
    const buffer = await this.options.downloads.unpacked(ctx, name);
    if (this.wanted !== wanted) return;
    if (buffer) this.start(ctx, name, buffer);
    else this.switchTo(null);
  }

  private switchTo(wanted: { name: string } | null): void {
    this.playing?.source.stop();
    this.playing = null;
    this.wanted = wanted;
    this.options.onChange();
  }

  private start(ctx: AudioContext, name: string, buffer: AudioBuffer): void {
    const { masterVolume, music } = this.options.cfg,
      { source, seconds } = loopOf(ctx, name, buffer),
      gain = ctx.createGain(),
      since = ctx.currentTime;
    gain.gain.value = masterVolume * music.volume;
    source.connect(gain).connect(ctx.destination);
    source.onended = () => gain.disconnect();
    source.start(since);
    this.playing = { source, since, seconds };
  }
}
