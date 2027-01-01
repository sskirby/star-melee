// The music on the sound board: a card for each piece, with where the game plays it, its wave and how far it has got.
// In the small bar (music-bar.ts), a card is a line: its button, its name, its wave and the time.

import type { SoundSettings } from '../../config/sound-recipe.ts';
import { Downloads, PIECES } from '../../sound/music.ts';
import { MusicPlayer } from './music-player.ts';
import { element, showWave } from './sound-card.ts';
import { musicPieces, type PieceOnBoard } from './when-music-plays.ts';

/** Enough to draw a wave by, and little to keep in memory. */
const WAVE_SAMPLE_RATE = 8000;

/** Fills the row of the music, which goes on while sounds are played. Settles once each card shows its wave, or that it has none. */
export async function showMusic(row: HTMLElement, cfg: SoundSettings, audio: () => AudioContext): Promise<void> {
  const downloads = new Downloads();
  const player = new MusicPlayer({
    audio,
    downloads,
    cfg,
    onChange: () => cards.forEach((card) => card.update()),
  });
  const cards = musicPieces(cfg.music).map((piece) => new MusicCard(piece, player, downloads));
  row.replaceChildren(...cards.map((card) => card.element));
  await Promise.all(cards.map((card) => card.load()));
}

class MusicCard {
  readonly element: HTMLElement;
  private readonly name: string;
  private readonly player: MusicPlayer;
  private readonly downloads: Downloads;
  private readonly button = movable('button', 'board-button shrunk:py-0', 'Play');
  private readonly time = movable(
    'span',
    'stats ml-auto min-w-[11ch] text-right text-2xs text-board-quiet tabular-nums shrunk:order-3 shrunk:pt-1 shrunk:max-[1150px]:[display:none]',
  );
  /** Dims the part of the wave that is still to come. */
  private readonly rest = element('div', 'absolute inset-y-0 right-0 bg-board-wave/60');
  private seconds: number | undefined;
  private failed = false;
  private nextFrame = 0;

  constructor({ name, title, when }: PieceOnBoard, player: MusicPlayer, downloads: Downloads) {
    this.downloads = downloads;
    this.name = name;
    this.player = player;
    this.seconds = PIECES[name]?.loop;
    this.element = element(
      'div',
      'card flex min-w-0 flex-col rounded-md border border-board-line bg-board-card px-2.5 py-2 shrunk:flex-row shrunk:items-start shrunk:gap-x-2 shrunk:py-1 shrunk:max-[560px]:flex-wrap shrunk:max-[560px]:px-1.5 [&.playing]:border-board-gold',
    );
    this.element.dataset.name = name;
    this.element.dataset.morphs = 'height';
    this.button.addEventListener('click', () => void this.press());
    this.element.append(
      movable(
        'div',
        'shrink-0 truncate font-semibold text-board-name shrunk:shrink shrunk:order-1 shrunk:max-w-1/2 shrunk:max-[560px]:max-w-full shrunk:max-[560px]:order-none shrunk:max-[560px]:basis-full shrunk:max-[560px]:text-xs',
        title,
      ),
      element('div', 'when mt-0.5 mb-auto shrink-0 pb-1.5 text-xs shrunk:[display:none]', when),
      this.waveFrame(),
      this.buttons(),
    );
    this.update();
  }

  private waveFrame(): HTMLElement {
    const frame = element('div', 'relative h-9 shrink-0 shrunk:order-2 shrunk:h-5 shrunk:min-w-0 shrunk:flex-1');
    frame.dataset.morphs = 'size';
    frame.append(element('canvas', 'size-full rounded-[3px] bg-board-wave'), this.rest);
    return frame;
  }

  private buttons(): HTMLElement {
    const row = element('div', 'mt-1.5 flex shrink-0 flex-wrap items-center gap-1.5 shrunk:contents');
    row.append(this.button, this.time);
    return row;
  }

  /** Gets the piece, and shows its wave and how long it is, or that it can't be played. */
  async load(): Promise<void> {
    const buffer = await this.downloads.unpacked(new OfflineAudioContext(1, 1, WAVE_SAMPLE_RATE), this.name);
    this.failed = !buffer;
    if (buffer) {
      this.seconds ??= buffer.duration;
      showWave(this.element.querySelector('canvas')!, buffer);
    }
    this.update();
  }

  private async press(): Promise<void> {
    await this.player.press(this.name);
    if (this.failed && this.player.name === this.name) await this.load(); // (this time it did come)
  }

  /** Show whether it is heard and, for as long as it is, how far it has got. */
  readonly update = (): void => {
    const on = this.player.name === this.name;
    this.element.classList.toggle('playing', on);
    this.button.textContent = on ? 'Stop' : 'Play';
    if (this.failed && !on) this.time.textContent = "It can't be played";
    else this.showProgress(on ? this.player.position : null);
    cancelAnimationFrame(this.nextFrame);
    if (on) this.nextFrame = requestAnimationFrame(this.update);
  };

  private showProgress(position: number | null): void {
    if (!this.seconds) return;
    this.rest.style.width = position === null ? '0' : `${100 * (1 - position / this.seconds)}%`;
    this.time.textContent = (position === null ? '' : `${clock(position)} / `) + clock(this.seconds);
  }
}

/** An element that glides to its new place when the bar shrinks or grows (music-bar.ts). */
const movable: typeof element = (tag, className, text) => {
  const el = element(tag, className, text);
  el.dataset.morphs = 'place';
  return el;
};

const clock = (seconds: number): string =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
