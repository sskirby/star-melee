// The music behind the menu, the map and the fights: which piece plays, and how one fades into the next. The pieces are recordings
// (src/sound/music/), too big to come with the game: each is only downloaded when it is first to be heard. How loud: src/sound/audio.ts.
// They were written for the game and played with FluidSynth by the FluidR3 instruments, whose licence goes with them: public/fluidr3-license.txt.

import type { MusicSettings } from '../config/sound-recipe.ts';
import { keepPrivate, reportPlayerProblem, reportSurvived, warnOnlyHere } from '../telemetry/telemetry.ts';

/** Where there is music of its own. The map is also any other screen between two fights. */
export type MusicPlace = 'menu' | 'map' | 'fight';

/** A recording. `title`: what players are told it is called. `loop`: the seconds after which it repeats itself, in a file that goes on for EXTRA seconds more: an MP3 has a gap at its ends, which would be heard each time around. */
interface Piece {
  title: string;
  url: string;
  loop: number;
}

/** The game's own pieces, by the names that config/sound.json has for them. */
export const PIECES: Readonly<Record<string, Piece>> = {
  anthem: { title: 'Anthem', url: new URL('./music/anthem.mp3', import.meta.url).href, loop: 56.84210884 },
  voyage: { title: 'Long voyage', url: new URL('./music/voyage.mp3', import.meta.url).href, loop: 51.42857143 },
  // lint-ok retired-word: the name of the piece
  stations: { title: 'Battle stations', url: new URL('./music/stations.mp3', import.meta.url).href, loop: 41.14285714 },
};

const EXTRA = 0.5;

/** How fast a piece comes up and goes (time constants, in seconds: it is all but done after three of them). */
const FADE_IN = 0.5;
const FADE_OUT = 0.35;

/** A piece that is heard: `offset` seconds into it at `since` (ctx time). */
interface Playing {
  place: MusicPlace;
  source: AudioBufferSourceNode;
  gain: GainNode;
  since: number;
  offset: number;
  loop: number;
}

/** The file could not be had, which is the connection's fault, or that of an old page whose files are gone. */
class NotDownloaded extends Error {}

export class Music {
  private readonly cfg: MusicSettings;
  /** What all of it plays into, and how loud that is. */
  private out: GainNode | null = null;
  private level = 0;
  private place: MusicPlace | null = null;
  private playing: Playing | null = null;
  /** The piece that is being fetched, to be played when it is there. Another takes its place if the player goes on meanwhile. */
  private coming: { place: MusicPlace } | null = null;
  /** The place whose piece could not be played: it is tried again when the player next comes there. */
  private failed: MusicPlace | null = null;
  private readonly downloads = new Downloads();
  /** How far into its piece each place was left. */
  private readonly leftAt = new Map<MusicPlace, number>();

  constructor(cfg: MusicSettings) {
    this.cfg = cfg;
  }

  /** How loud it is from now on, 0 to 1. It gets there by this time constant (seconds). */
  setLevel(ctx: AudioContext, level: number, seconds: number): void {
    this.level = level;
    this.out?.gain.cancelScheduledValues(ctx.currentTime);
    this.out?.gain.setTargetAtTime(level, ctx.currentTime, seconds);
  }

  /**
   * The player is at this place (null: one without music), and may hear music (`audible`) or not. Called on every frame.
   * The menu's and the map's pieces go on where they were left, and a fight begins its piece afresh.
   */
  play(ctx: AudioContext, place: MusicPlace | null, audible: boolean): void {
    if (place !== this.place) {
      this.stop(ctx);
      this.leftAt.delete('fight');
      this.place = place;
      this.failed = null;
    }
    if (!place || !audible) this.stop(ctx);
    else if (!this.playing && !this.coming && this.failed !== place) void this.begin(ctx, place);
  }

  private async begin(ctx: AudioContext, place: MusicPlace): Promise<void> {
    const name = this.cfg[place];
    if (!name) return;
    const coming = (this.coming = { place }),
      buffer = await this.downloads.unpacked(ctx, name);
    if (this.coming !== coming) return;
    this.coming = null;
    if (buffer) this.start(ctx, place, loopOf(ctx, name, buffer));
    else this.failed = place;
  }

  private start(ctx: AudioContext, place: MusicPlace, { source, seconds: loop }: Loop): void {
    if (!this.out) {
      this.out = ctx.createGain();
      this.out.gain.value = this.level;
      this.out.connect(ctx.destination);
    }
    const gain = ctx.createGain(),
      since = ctx.currentTime,
      offset = this.leftAt.get(place) ?? 0;
    gain.gain.value = 0;
    gain.gain.setTargetAtTime(1, since, FADE_IN);
    source.connect(gain).connect(this.out);
    source.start(since, offset);
    this.playing = { place, source, gain, since, offset, loop };
  }

  /** Fade out what is heard, and forget what is still coming, until `play` is called again. */
  stop(ctx: AudioContext): void {
    this.coming = null;
    if (!this.playing) return;
    const { place, source, gain, since, offset, loop } = this.playing,
      now = ctx.currentTime;
    this.playing = null;
    this.leftAt.set(place, (offset + now - since) % loop);
    if (ctx.state !== 'running') {
      // In a pause the clock stands still: a fade would only be heard once that is over.
      source.stop();
      gain.disconnect();
      return;
    }
    gain.gain.cancelScheduledValues(now);
    gain.gain.setTargetAtTime(0, now, FADE_OUT);
    source.onended = () => gain.disconnect();
    source.stop(now + FADE_OUT * 6);
  }
}

/** A piece that goes round and round once it is started. `seconds`: how long each round is. */
interface Loop {
  source: AudioBufferSourceNode;
  seconds: number;
}

/** What plays this piece, a player's own from end to end. */
export function loopOf(ctx: AudioContext, name: string, buffer: AudioBuffer): Loop {
  const source = ctx.createBufferSource(),
    seconds = PIECES[name]?.loop ?? buffer.duration;
  source.buffer = buffer;
  source.loop = true;
  source.loopStart = seconds < buffer.duration ? EXTRA / 2 : 0;
  source.loopEnd = source.loopStart + seconds;
  return { source, seconds };
}

/** The pieces that were downloaded. */
export class Downloads {
  /** The files are kept still packed: unpacked, a minute of music takes 20 MB. */
  private readonly files = new Map<string, Promise<ArrayBuffer>>();
  /** The pieces that were said not to play. */
  private readonly told = new Set<string>();

  /** This piece (a name or an address, as config/sound.json has it), ready to play. null if it can't be played, which is then reported, and a later call tries again. */
  async unpacked(ctx: BaseAudioContext, name: string): Promise<AudioBuffer | null> {
    try {
      if (!(name in PIECES)) checkOwn(name);
      const file = await this.file(name);
      return await ctx.decodeAudioData(file.slice(0)); // (which takes what it is given away)
    } catch (cause) {
      this.files.delete(name);
      if (!this.told.has(name)) tell(name, cause);
      this.told.add(name);
      return null;
    }
  }

  private file(name: string): Promise<ArrayBuffer> {
    let file = this.files.get(name);
    if (!file) this.files.set(name, (file = download(PIECES[name]?.url ?? name)));
    return file;
  }
}

/** A player's own piece is an address. Anything else is a misspelt name. */
function checkOwn(name: string): void {
  if (!/[/:]/.test(name)) throw new NotDownloaded(`it has to be ${Object.keys(PIECES).join(', ')} or an address`);
  keepPrivate(name);
}

async function download(url: string): Promise<ArrayBuffer> {
  let res: Response;
  try {
    res = await fetch(url, { priority: 'low' });
    // (A hotel's sign-in page may come in its place.)
    if (res.ok && !res.headers.get('content-type')?.startsWith('text/')) return await res.arrayBuffer();
  } catch (cause) {
    throw new NotDownloaded('The music did not come', { cause });
  }
  throw new NotDownloaded(`The music did not come: ${res.status}`);
}

/** The game goes on without the music. A player's own piece (an address in their tweaks) is theirs to mend, and its address isn't told. */
function tell(name: string, cause: unknown): void {
  const ours = name in PIECES;
  if (ours && !(cause instanceof NotDownloaded)) {
    reportSurvived('The music', cause, 'music');
    return;
  }
  warnOnlyHere(`No music: "${name}" can't be played: ${String(cause)}`, 'music did not play');
  reportPlayerProblem(new Error('The music did not play'), { piece: ours ? name : 'their own', why: String(cause) });
}
