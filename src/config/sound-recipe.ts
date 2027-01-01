// What config/sound.json can say: a sound is a recipe, which the synthesizer plays (src/sound/synth.ts). Which sound is played when: src/sound/audio.ts.

import type { NonNegative, WholeNumber } from './types.ts';

/**
 * Any number a sound uses: the browser's audio stops the game with an error at far bigger ones.
 * @minimum -1000000
 * @maximum 1000000
 */
export type Amount = number;

/**
 * Seconds.
 * @minimum 0
 * @maximum 1000000
 */
export type Duration = number;

/**
 * @minimum 0
 * @maximum 1
 */
export type Share = number;

/** A frequency in Hz, or [start, end] for a sweep. */
export type Freq = Amount | [Amount, Amount] | [Amount];

/** (Not "custom", which needs a wave table.) */
export type Wave = 'sine' | 'square' | 'sawtooth' | 'triangle';

export type NoiseColor = 'noise' | 'pink' | 'brown';

/** One oscillator or noise source (see config/sound.json and the README's Sound section). */
export interface Voice {
  wave?: Wave | NoiseColor;
  freq?: Freq;
  /** Seconds, or "time" to last as long as the event's `time` (charge-ups, jets that fire). */
  duration?: Amount | 'time';
  /** Seconds after the sound starts before this layer starts. */
  delay?: Amount;
  attack?: Duration;
  /** Seconds held at full volume before the fade-out. */
  hold?: Amount;
  /** Seconds the fade-out takes, at full volume until then, however long the layer lasts (in place of `hold`). */
  fadeOut?: Duration;
  volume?: Amount;
  /** Copies played together, detuned across `spread` cents and panned across `width`. */
  unison?: Amount;
  spread?: Amount;
  width?: Amount;
  /** Frequency modulation: a second oscillator at `ratio` x the pitch (or at `freq`) wobbling the pitch by `depth` Hz. */
  fm?: { ratio?: Amount; freq?: Freq; depth?: Freq; wave?: Wave };
  vibrato?: { rate?: Amount; depth?: Amount };
  /** Volume wobble: `depth` 0 to 1. */
  tremolo?: { rate?: Amount; depth?: Amount };
  /** Saturation: 0 is clean, 1 is gritty, more is fuzz. */
  drive?: Amount;
  /** Seconds the `freq` sweep takes (default: the whole layer), then it holds: a fast "pew" drop. */
  sweep?: Duration;
  /** `sweep`: seconds the cutoff sweep takes; `lfo`: cutoff wobble, `depth` in cents (1200 = an octave each way). */
  filter?: {
    type?: BiquadFilterType;
    freq?: Freq;
    q?: Amount;
    sweep?: Duration;
    lfo?: { rate?: Amount; depth?: Amount };
  };
  /** Ring modulation: multiply by an oscillator at `freq` (or `ratio` x the pitch); `mix` 0 to 1. Metallic, robotic, bell-like. */
  ring?: { freq?: Freq; ratio?: Amount; mix?: Amount; wave?: Wave };
  /** Bitcrush: round the wave to this many bits (2 is harsh, 6 is a light grit). */
  crush?: Amount;
  /** Struck-metal body: narrow band-pass filters ringing at these frequencies (Hz), `q` how narrow (default 40). */
  resonate?: { freqs: Amount[]; q?: NonNegative };
  /** Stereo offset of this layer, -1 (left) to 1 (right). */
  pan?: Amount;
  /** Play this layer `count` times, `every` seconds apart (randomized by `jitter`, 0 to 1), each `decay` x as loud and up to `detune` cents off. */
  repeat?: { count?: WholeNumber; every?: Duration; jitter?: Share; decay?: Decay; detune?: Amount };
  /** Looped sounds: fade in and out over this long. */
  fade?: Duration;
}

/** A named sound: one voice, layers played together, or a sequence played one after another. */
export interface Recipe extends Voice {
  layers?: Voice[];
  sequence?: Voice[];
  step?: Duration;
  detune?: Amount;
  minInterval?: Duration;
  positional?: boolean;
  loop?: boolean;
  /** Loops played for a held trigger (an ability's sound): keep going this long after the last shot (default 0.3 s). */
  holdFor?: Duration;
  /** Loops: a one-shot sound to play when the loop starts (a whoosh before a roar). */
  start?: string;
  /** How much goes to the space reverb, 0 to 1 (default master.reverb.send). */
  reverb?: Amount;
  /** Per-play randomness (default: the file's top-level `vary`); false for none. */
  vary?: Vary | false;
  /** Loops: pitch follows ship size, (30 / radius) ^ sizePitch, so small ships whine and big ones rumble. */
  sizePitch?: Amount;
}

/**
 * How loud each repeat is next to the one before. (Much more than 2 gets too loud for a number.)
 * @minimum 0
 * @maximum 2
 */
export type Decay = number;

/** Each play picks a factor within ± these fractions: 0.08 = ±8%. */
export interface Vary {
  /**
   * @minimum 0
   * @exclusiveMaximum 1
   */
  pitch?: number;
  filter?: Share;
  /**
   * @minimum 0
   * @maximum 1000
   */
  volume?: number;
}

export interface ReverbSettings {
  /**
   * (Longer takes the page too long to work out.)
   * @minimum 0
   * @maximum 10
   */
  seconds: number;
  damping: Amount;
  send: Amount;
  volume: Amount;
}

export interface MasterSettings {
  lowpass: Amount;
  bassBoost: Amount;
  compressor: boolean;
  reverb: ReverbSettings | false;
}

/**
 * The music of a place: one of the game's own pieces (anthem, uncharted, stations), or the address of a sound file of your own. false for none.
 * @minLength 1
 */
export type MusicPiece = string | false;

export interface MusicSettings {
  volume: Share;
  menu: MusicPiece;
  map: MusicPiece;
  fight: MusicPiece;
}

/** config/sound.json. */
export interface SoundSettings {
  enabled: boolean;
  masterVolume: Amount;
  menuVolume: Amount;
  stereoWidth: Amount;
  /** Event name -> sound name (false or missing = silent). */
  events: Record<string, string | false>;
  sounds: Record<string, Recipe>;
  bumpMaxVolumeSpeed: Amount;
  /** Per-play randomness for every one-shot that doesn't set its own. */
  vary: Vary | false;
  /** A shot doing this much damage hits at full volume; a 0-damage one at hitMinVolume. */
  hitMaxVolumeDamage: Amount;
  hitMinVolume: Amount;
  master: MasterSettings;
  music: MusicSettings;
}
