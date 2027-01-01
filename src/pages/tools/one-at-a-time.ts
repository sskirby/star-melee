// What the sound board plays when its buttons are pressed: one sound at a time, and only what was asked for last. It knows nothing of the page or of audio, which it is given.

/** A sound that has started. */
export interface Playing {
  stop(): void;
  /** Settles once it has ended, by itself or because it was stopped. */
  ended: Promise<void>;
  /** Shows on its card that it is heard, or no longer is. */
  highlight(on: boolean): void;
}

/** Gets a sound ready, which takes a while, and gives what starts it, or nothing if there is no such sound. */
export type Ready = () => Promise<(() => Playing) | undefined>;

export class OneAtATime {
  private presses = 0;
  /** The press whose sounds are heard. */
  private heard = 0;
  private current?: Playing;

  /** Plays these one after another, until they have all ended or a sound that was asked for later starts. What is heard goes on until the first is ready. */
  async play(...sounds: Ready[]): Promise<void> {
    const press = ++this.presses;
    for (const ready of sounds) {
      const start = await ready();
      if (press < this.heard) return;
      if (!start) continue;
      this.heard = press;
      await this.hear(start);
    }
  }

  private async hear(start: () => Playing): Promise<void> {
    this.current?.stop();
    this.current?.highlight(false);
    const playing = (this.current = start());
    playing.highlight(true);
    await playing.ended;
    if (this.current === playing) playing.highlight(false); // (otherwise the same card may be lit for the next)
  }
}
