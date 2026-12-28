// Sound effects, synthesized on the fly with the Web Audio API from the
// recipes in config/sound.json. No audio files: every sound is built from
// oscillators and noise with pitch, filter and volume envelopes, thickened with
// unison copies, FM, saturation and a shared space reverb, so mods can tweak or
// add sounds by editing JSON.

import type { World, Ship, SimEvent } from './sim.ts';
import type { Hazard, HitBy } from './entities.ts';
import type { Ability, NonNegative, Slot, WholeNumber, SoundConfig } from './types.ts';
import type { Arena } from './arena.ts';
import { FULL_TURN } from './angles.ts';
import { clamp01, rampUp } from './curves.ts';
import { keep } from './storage.ts';
import { ShipWatch, type ResultCue } from './fight-cues.ts';
import { clamp } from './util.ts';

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
type Freq = Amount | [Amount, Amount] | [Amount];

/** (Not "custom", which needs a wave table.) */
type Wave = 'sine' | 'square' | 'sawtooth' | 'triangle';

type NoiseColor = 'noise' | 'pink' | 'brown';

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
  filter?: { type?: BiquadFilterType; freq?: Freq; q?: Amount; sweep?: Duration; lfo?: { rate?: Amount; depth?: Amount } };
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
type Decay = number;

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
export interface MasterSettings { lowpass: Amount; bassBoost: Amount; compressor: boolean; reverb: ReverbSettings | false }

/** Event fields a recipe can use: `time` for charge-ups, `intensity` scales the volume. */
type SoundContext = { time?: number; intensity?: number; /** Per-play filter factor (vary). */ filterK?: number };

/** A source to start and stop, with where to start reading a noise buffer. */
type Started = { node: AudioScheduledSourceNode; offset?: number };

/** A one-shot sound under way: its volume, its output (dry and reverb both hang off it), and when it ends (ctx time). */
export interface PlayedSound { gain: GainNode; out: StereoPannerNode; end: number }

/** Something that is heard until it is over: what builds up to something, or jets that fire. Its event's name, where it is, and the seconds left. */
interface Lasting { key: string; event: string; x: number; left: number }
/** The sound of it: when that will have run its course (ctx time). */
interface LastingSound { gain: GainNode; done: number }

const chargeKey = (ship: number, slot: Slot) => `charge:${ship}:${slot}`, spoolKey = (ship: number) => `spool:${ship}`;
const hazardKey = (hazard: Hazard['type'], phase: Hazard['phase']) => `${phase}:${hazard}`;
/** A flare warns, and then goes off with a bang that rings out. Jets warn, and roar for as long as they fire. */
const hazardLasts = (hazard: Hazard['type'], phase: Hazard['phase']) => phase === 'warning' || (phase === 'firing' && hazard === 'jets');

/** Shots that charge, jumps that spool up, flares and jets that give warning, jets that fire, and gates that open. */
function* whatLasts(world: World): Generator<Lasting> {
  for (const { alive, id, x, charging, holdCharge, spool } of world.ships) {
    if (!alive) continue;
    if (charging) yield { key: chargeKey(id, charging.slot), event: 'charge', x, left: charging.t };
    if (holdCharge) yield { key: chargeKey(id, holdCharge.slot), event: 'charge', x, left: holdCharge.ab.holdCharge!.maxTime - holdCharge.t };
    if (spool) yield { key: spoolKey(id), event: 'spool', x, left: spool.t };
  }
  for (const h of world.hazards) if (hazardLasts(h.type, h.phase)) yield { key: hazardKey(h.type, h.phase), event: `hazard.${h.type}.${h.phase}`, x: h.x, left: h.t };
  // (Those that go back to closed do so in silence: all of them once the fight is decided, or one whose side is leaving.)
  if (world.endTimer === null) for (const g of world.gates) if (g.t > 0 && (g.exit || world.sides[g.player] !== world.leaving)) yield { key: `gate:${g.player}`, event: 'gate.opening', x: g.x, left: g.t };
}
/** Seconds such a sound takes to fade when it is cut short, and how near its end it counts as finished. */
const LASTING_FADE = 0.05;
const LASTING_MARGIN = 0.1;
/** What has fewer seconds left than this is not heard, unless it has only just begun. */
const LASTING_LEAST = 0.2;
/** Seconds for everything to fade out as the fight is paused. */
const PAUSE_FADE = 0.02;

interface Loop { sources: AudioScheduledSourceNode[]; gain: GainNode; pan: StereoPannerNode; r: Recipe }

const MUTE_STORAGE_KEY = 'kirbyMelee.muted';
const VOLUME_STORAGE_KEY = 'kirbyMelee.volume';
/** Ship radius at which sizePitch loops play at their written pitch. */
const REFERENCE_RADIUS = 30;
const MAX_UNISON = 8;

/**
 * Builds sounds into one audio context. The game uses one on the live
 * context; tests and the sound board use one on an OfflineAudioContext.
 */
export class Synth {
  ctx: BaseAudioContext;
  /** Straight to the speakers (through the master chain). */
  dry: AudioNode;
  /** Into the space reverb, if there is one. */
  wet: AudioNode | null;
  defaultSend: number;
  noise: Record<NoiseColor, AudioBuffer>;
  shapers = new Map<number, Float32Array<ArrayBuffer>>();

  constructor(ctx: BaseAudioContext, dest: AudioNode, master: MasterSettings) {
    this.ctx = ctx;
    this.dry = ctx.createGain();
    this.dry.connect(masterChain(ctx, master, dest));
    this.noise = makeNoise(ctx);
    const rv = master.reverb;
    this.wet = null;
    this.defaultSend = 0;
    if (rv) {
      const conv = ctx.createConvolver();
      conv.buffer = makeImpulse(ctx, rv.seconds, rv.damping);
      const ret = ctx.createGain();
      ret.gain.value = rv.volume;
      conv.connect(ret).connect(this.dry);
      this.wet = conv;
      this.defaultSend = rv.send;
    }
  }

  /** A stereo output for one sound: dry, plus a reverb send. */
  output(r: Recipe, panValue: number): StereoPannerNode {
    const out = this.ctx.createStereoPanner();
    out.pan.value = panValue;
    out.connect(this.dry);
    const send = r.reverb ?? this.defaultSend;
    if (this.wet && send > 0) {
      const g = this.ctx.createGain();
      g.gain.value = send;
      out.connect(g).connect(this.wet);
    }
    return out;
  }

  /** Play a one-shot recipe at t0. Returns its volume (1), its output node and when it ends. */
  oneShot(r: Recipe, t0: number, panValue: number, ev: SoundContext, vary: Vary | false = {}): PlayedSound {
    const out = this.output(r, panValue);
    const gain = this.ctx.createGain();
    gain.connect(out);
    const v = (r.vary ?? vary) || {};
    const rnd = (x = 0) => 1 + (Math.random() * 2 - 1) * x;
    const detune = (r.detune ? (Math.random() * 2 - 1) * r.detune : 0) + 1200 * Math.log2(rnd(v.pitch));
    ev = { ...ev, intensity: (ev.intensity ?? 1) * rnd(v.volume), filterK: rnd(v.filter) };
    let end = t0;
    if (r.sequence) {
      r.sequence.forEach((part, i) => { end = Math.max(end, this.voice(part, gain, t0 + i * (r.step ?? 0.15), detune, ev)); });
    } else {
      for (const part of r.layers ?? [r]) end = Math.max(end, this.voice(part, gain, t0, detune, ev));
    }
    return { gain, out, end };
  }

  /** One layer, maybe repeated. Returns its end time. */
  voice(v: Voice, out: AudioNode, t0: number, detune: number, ev: SoundContext): number {
    let dur = v.duration === 'time' ? Number(ev.time) || 0.5 : v.duration ?? 0.2;
    dur = Math.max(0.02, dur);
    const vol = (v.volume ?? 0.2) * (ev.intensity ?? 1);
    const rep = v.repeat;
    const count = clamp(Math.round(rep?.count ?? 1), 1, 64);
    let start = t0 + Math.max(0, v.delay ?? 0);
    let end = start;
    for (let i = 0; i < count; i++) {
      if (i > 0) start += (rep!.every ?? 0.05) * (1 + (rep!.jitter ?? 0) * (Math.random() * 2 - 1));
      const k = i === 0 ? 1 : (rep!.decay ?? 1) ** i;
      const cents = i === 0 ? 0 : (rep!.detune ?? 0) * (Math.random() * 2 - 1);
      end = Math.max(end, this.note(v, out, start, dur, vol * k, detune + cents, ev.filterK ?? 1));
    }
    return end;
  }

  /** One note of a layer with its volume envelope. Returns its end time. */
  note(v: Voice, out: AudioNode, t0: number, dur: number, vol: number, detune: number, fk = 1): number {
    const ctx = this.ctx;
    const attack = Math.min(v.attack ?? 0.005, dur / 2);
    const hold = Math.min(Math.max(0, v.fadeOut === undefined ? v.hold ?? 0 : dur - attack - v.fadeOut), dur - attack - 0.01);
    const t1 = t0 + dur;
    const { node, sources } = this.build(v, t0, t1, detune, 1, fk);
    const g = ctx.createGain();
    const peak = Math.max(0.0002, vol);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(peak, t0 + attack);
    if (hold > 0) g.gain.setValueAtTime(peak, t0 + attack + hold);
    g.gain.exponentialRampToValueAtTime(0.0001, t1);
    node.connect(g);
    this.place(g, v.pan).connect(out);
    for (const s of sources) { begin(s, t0); s.node.stop(t1 + 0.02); }
    return t1;
  }

  /** Shift a layer left or right within its sound. */
  place(node: AudioNode, panValue: number | undefined): AudioNode {
    if (!panValue) return node;
    const p = this.ctx.createStereoPanner();
    p.pan.value = clamp(panValue, -1, 1);
    return node.connect(p);
  }

  /**
   * The sources of a layer and what shapes them: unison copies, drive,
   * filter and tremolo. `t1` undefined means it runs until stopped (loops);
   * `pitch` scales every frequency, `fk` the filter cutoffs (vary).
   */
  build(v: Voice, t0: number, t1: number | undefined, detune: number, pitch: number, fk = 1): { node: AudioNode; sources: Started[] } {
    const ctx = this.ctx;
    const sources: Started[] = [];
    const n = Math.max(1, Math.min(MAX_UNISON, Math.round(v.unison ?? 1)));
    const spread = v.spread ?? 15;
    const width = v.width ?? 0.5;
    const mix = ctx.createGain();
    mix.gain.value = 1 / Math.sqrt(n);
    for (let k = 0; k < n; k++) {
      const off = n > 1 ? (k / (n - 1)) * 2 - 1 : 0;
      const src = this.source(v, t0, t1, detune + (off * spread) / 2, pitch, sources);
      if (off && width) {
        const p = ctx.createStereoPanner();
        p.pan.value = off * Math.min(1, width);
        src.connect(p).connect(mix);
      } else {
        src.connect(mix);
      }
    }
    let node: AudioNode = mix;
    if (v.drive) {
      const ws = ctx.createWaveShaper();
      ws.curve = this.shaper(v.drive);
      ws.oversample = '2x';
      node = node.connect(ws);
    }
    if (v.crush) {
      const ws = ctx.createWaveShaper();
      ws.curve = this.crusher(v.crush);
      node = node.connect(ws);
    }
    if (v.ring) node = this.ring(v, node, t0, t1, detune, pitch, sources);
    if (v.resonate?.freqs?.length) {
      const q = v.resonate.q ?? 40;
      const sum = ctx.createGain();
      // A narrow band passes little energy: make up for it so `volume` stays meaningful.
      sum.gain.value = Math.sqrt(q / v.resonate.freqs.length);
      const k = pitch * 2 ** (detune / 1200);
      for (const f of v.resonate.freqs) {
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = f * k;
        bp.Q.value = q;
        node.connect(bp).connect(sum);
      }
      node = sum;
    }
    if (v.filter) node = this.filter(v.filter, node, t0, t1, pitch * fk, sources);
    if (v.tremolo) {
      const depth = clamp01(v.tremolo.depth ?? 0.5);
      const g = ctx.createGain();
      g.gain.value = 1 - depth / 2;
      const lfo = ctx.createOscillator();
      lfo.frequency.value = v.tremolo.rate ?? 8;
      const amount = ctx.createGain();
      amount.gain.value = depth / 2;
      lfo.connect(amount).connect(g.gain);
      sources.push({ node: lfo });
      node = node.connect(g);
    }
    return { node, sources };
  }

  /** One oscillator (with its vibrato and FM) or noise source; adds what must be started to `sources`. */
  source(v: Voice, t0: number, t1: number | undefined, detune: number, pitch: number, sources: Started[]): AudioNode {
    const ctx = this.ctx;
    if (v.wave === 'noise' || v.wave === 'pink' || v.wave === 'brown') {
      const src = ctx.createBufferSource();
      const buf = this.noise[v.wave];
      src.buffer = buf;
      src.loop = true;
      src.playbackRate.value = pitch;
      src.detune.value = detune;
      // Each copy reads from its own random place, so unison noise is wide, not louder.
      sources.push({ node: src, offset: Math.random() * buf.duration * 0.9 });
      return src;
    }
    const osc = ctx.createOscillator();
    osc.type = v.wave ?? 'sine';
    const [f0, f1] = pair(v.freq ?? 440);
    const te = sweepEnd(t0, t1, v.sweep);
    ramp(osc.frequency, f0 * pitch, f1 * pitch, t0, te);
    osc.detune.value = detune;
    sources.push({ node: osc });
    const vib = v.vibrato;
    if (vib) {
      const lfo = ctx.createOscillator();
      const depth = ctx.createGain();
      lfo.frequency.value = vib.rate ?? 8;
      depth.gain.value = (vib.depth ?? 20) * pitch;
      lfo.connect(depth).connect(osc.frequency);
      sources.push({ node: lfo });
    }
    const fm = v.fm;
    if (fm) {
      const mod = ctx.createOscillator();
      mod.type = fm.wave ?? 'sine';
      const ratio = fm.ratio ?? 1;
      const [m0, m1] = fm.freq !== undefined ? pair(fm.freq) : [f0 * ratio, f1 * ratio];
      ramp(mod.frequency, m0 * pitch, m1 * pitch, t0, te);
      mod.detune.value = detune;
      const [d0, d1] = pair(fm.depth ?? f0);
      const depth = ctx.createGain();
      depth.gain.setValueAtTime(d0 * pitch, t0);
      if (d1 !== d0 && t1 !== undefined) depth.gain.linearRampToValueAtTime(d1 * pitch, t1);
      mod.connect(depth).connect(osc.frequency);
      sources.push({ node: mod });
    }
    return osc;
  }

  filter(f: NonNullable<Voice['filter']>, input: AudioNode, t0: number, t1: number | undefined, pitch: number, sources: Started[]): BiquadFilterNode {
    const biquad = this.ctx.createBiquadFilter();
    biquad.type = f.type ?? 'lowpass';
    biquad.Q.value = f.q ?? 1;
    const [f0, f1] = pair(f.freq ?? 1000);
    ramp(biquad.frequency, Math.min(20000, f0 * pitch), Math.min(20000, f1 * pitch), t0, sweepEnd(t0, t1, f.sweep));
    if (f.lfo) {
      const lfo = this.ctx.createOscillator();
      lfo.frequency.value = f.lfo.rate ?? 4;
      const depth = this.ctx.createGain();
      depth.gain.value = f.lfo.depth ?? 600;
      lfo.connect(depth).connect(biquad.detune);
      sources.push({ node: lfo });
    }
    input.connect(biquad);
    return biquad;
  }

  /** Ring modulation: the layer times an oscillator, blended with the dry layer by `mix`. */
  ring(v: Voice, input: AudioNode, t0: number, t1: number | undefined, detune: number, pitch: number, sources: Started[]): AudioNode {
    const ctx = this.ctx;
    const r = v.ring!;
    const mix = clamp01(r.mix ?? 1);
    const g = ctx.createGain();
    g.gain.value = 1 - mix;
    const mod = ctx.createOscillator();
    mod.type = r.wave ?? 'sine';
    const [b0, b1] = pair(v.freq ?? 440);
    const [m0, m1] = r.freq !== undefined ? pair(r.freq) : [b0 * (r.ratio ?? 1.5), b1 * (r.ratio ?? 1.5)];
    ramp(mod.frequency, m0 * pitch, m1 * pitch, t0, sweepEnd(t0, t1, v.sweep));
    mod.detune.value = detune;
    const depth = ctx.createGain();
    depth.gain.value = mix;
    mod.connect(depth).connect(g.gain);
    sources.push({ node: mod });
    return input.connect(g);
  }

  /** A staircase curve: the wave rounded to `bits` bits. */
  crusher(bits: number): Float32Array<ArrayBuffer> {
    const b = clamp(Math.round(bits), 1, 12);
    const key = -b; // shares the shaper cache with drive curves (keys >= 0)
    let curve = this.shapers.get(key);
    if (!curve) {
      const n = 4096, steps = 2 ** (b - 1);
      curve = new Float32Array(n);
      for (let i = 0; i < n; i++) curve[i] = Math.round(((i / (n - 1)) * 2 - 1) * steps) / steps;
      this.shapers.set(key, curve);
    }
    return curve;
  }

  /** A soft-clipping curve; stronger `drive` pushes harder into it. */
  shaper(drive: number): Float32Array<ArrayBuffer> {
    const k = Math.round(Math.max(0, drive) * 100) / 100;
    let curve = this.shapers.get(k);
    if (!curve) {
      const gain = 1 + k * 12;
      const n = 1024;
      curve = new Float32Array(n);
      const norm = Math.tanh(gain);
      for (let i = 0; i < n; i++) {
        const x = (i / (n - 1)) * 2 - 1;
        curve[i] = Math.tanh(x * gain) / norm;
      }
      this.shapers.set(k, curve);
    }
    return curve;
  }

  /** Start a held sound: every layer runs until stopped. `pitch` scales it (ship size). */
  startLoop(r: Recipe, t0: number, pitch: number): { node: GainNode; sources: AudioScheduledSourceNode[]; pan: StereoPannerNode } {
    const ctx = this.ctx;
    const pan = this.output(r, 0);
    const node = ctx.createGain();
    node.gain.value = 0;
    node.connect(pan);
    const all: AudioScheduledSourceNode[] = [];
    for (const layer of r.layers ?? [r]) {
      const { node: out, sources } = this.build(layer, t0, undefined, 0, pitch);
      const g = ctx.createGain();
      g.gain.value = layer.volume ?? 0.1;
      out.connect(g);
      this.place(g, layer.pan).connect(node);
      for (const s of sources) { begin(s, t0); all.push(s.node); }
    }
    return { node, sources: all, pan };
  }
}

/** Master bus: soften harsh highs, add body, keep stacked explosions from clipping. Returns its input. */
function masterChain(ctx: BaseAudioContext, m: MasterSettings, dest: AudioNode): AudioNode {
  let tail: AudioNode = dest;
  const chain = (node: AudioNode) => { node.connect(tail); tail = node; };
  if (m.compressor) {
    const c = ctx.createDynamicsCompressor();
    c.threshold.value = -14; c.knee.value = 12; c.ratio.value = 4; c.attack.value = 0.003; c.release.value = 0.2;
    chain(c);
  }
  if (m.bassBoost) {
    const shelf = ctx.createBiquadFilter();
    shelf.type = 'lowshelf'; shelf.frequency.value = 200; shelf.gain.value = m.bassBoost;
    chain(shelf);
  }
  if (m.lowpass) {
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass'; lp.frequency.value = m.lowpass; lp.Q.value = 0.5;
    chain(lp);
  }
  return tail;
}

export class Sound {
  cfg: SoundSettings;
  ctx: AudioContext | null = null;
  master: GainNode | null = null;
  synth: Synth | null = null;
  muted = readMuted();
  /** The player's own volume, 0 to 1, on top of masterVolume. */
  volume = readVolume();
  /** The volume before the slider was taken hold of: what unmuting goes back to once it has been turned down to nothing. */
  private before = this.volume;
  /** The key now going down is the one that lets sound start. */
  private unlockingKey = false;
  /** The fight is paused, and every sound with it (see hold). */
  private paused = false;
  /** What was playing when it paused has been thrown away. */
  private dropped = false;
  /** The browser's audio is stopped, or starting again, because of a pause: to the player, sound is still on. */
  private asleep = false;
  private pauseTimer: ReturnType<typeof setTimeout> | undefined;
  /** Plays the volume blip while the fight's own audio is stopped by a pause. */
  private aside: { ctx: AudioContext; master: GainNode; synth: Synth } | null = null;
  /** One-shot sounds that may still be heard. */
  private playing = new Set<PlayedSound>();
  /** The "sound on" chime has played. */
  chimed = false;
  /** Sound name -> ctx time, for minInterval throttling. */
  lastPlayed = new Map<string, number>();
  /** `${loopName}:${shipId}` -> running loop nodes. */
  loops = new Map<string, Loop>();
  /** Looped ability sounds being held down: `${soundName}:${shipId}` -> until when (ctx time) it keeps going. */
  held = new Map<string, { name: string; ship: number; until: number }>();
  /** The sounds that were started of what lasts, for as long as it does (see `updateLasting`). */
  private lasting = new Map<string, LastingSound>();
  /** The keys of those that began since the last `update`. */
  private begun = new Set<string>();
  /** How fast the fight is shown: less than 1 in a slow-motion replay. */
  private pace = 1;
  listener: { x: number; halfWidth: number; arena?: Arena } = { x: 0, halfWidth: 1000 };
  /** The players flying from this screen: only they hear that their ship is low on crew or energy. */
  ownSeats: ReadonlySet<number> = new Set();
  watch = new ShipWatch();
  /** True while the demo plays behind the menu. */
  ambient = false;
  /** Called when muted/ready changes, for the on-screen indicator. */
  onChange: (() => void) | null = null;

  constructor(cfg: SoundConfig) {
    this.cfg = cfg;
    if (!this.cfg.enabled || typeof window === 'undefined') return;
    // Browsers only allow audio after a user gesture, so create/resume lazily.
    const unlock = () => this.unlock();
    window.addEventListener('keydown', (e) => {
      if (!e.repeat) this.unlockingKey = this.status === 'locked';
      unlock();
    });
    // A touch counts as a gesture only once the finger lifts.
    for (const type of ['pointerdown', 'pointerup', 'click']) window.addEventListener(type, unlock);
  }

  unlock(): void {
    if (!this.cfg.enabled || (this.paused && this.asleep)) return;
    const AC = audioContextClass();
    if (!AC) return;
    if (!this.ctx) {
      const ctx = new AC();
      this.ctx = ctx;
      this.connect(ctx);
      ctx.addEventListener('statechange', () => {
        if (this.paused && ctx.state === 'running') { this.asleep = true; this.sleep(); } // unlocked on the pause screen
        if (this.ready && !this.chimed) { this.chimed = true; this.sample(); }
        this.onChange?.();
      });
    }
    // Safari can also report "interrupted" (e.g. after another tab took the audio).
    if (this.ctx.state !== 'running' && this.ctx.state !== 'closed') this.ctx.resume().catch(() => {});
  }

  /** Make what every sound plays into, in place of what was there: the sounds, and the echo, under way in that are gone. */
  private connect(ctx: AudioContext): void {
    this.master?.disconnect();
    this.playing.clear();
    this.master = ctx.createGain();
    this.master.connect(ctx.destination);
    this.synth = new Synth(ctx, this.master, this.cfg.master);
    this.applyVolume(true);
  }

  get ready(): boolean { return !!this.ctx && (this.ctx.state === 'running' || this.asleep); }

  /**
   * Stop every sound where it is while the fight is paused, and go on from there with it, so that a flare's warning
   * still ends as the flare fires. It fades out first: cut off in mid-wave, it would click.
   */
  hold(on: boolean): void {
    if (on === this.paused) return;
    this.paused = on;
    this.dropped = false;
    clearTimeout(this.pauseTimer);
    if (on) {
      this.asleep = this.ready;
      this.applyVolume();
      this.pauseTimer = setTimeout(() => this.sleep(), PAUSE_FADE * 1000);
      return;
    }
    this.aside?.ctx.close().catch(() => {});
    this.aside = null;
    this.applyVolume();
    // A spectator's hidden page can catch up with a fight that has gone on, but draws nothing that would stop its engines.
    if (document.visibilityState === 'hidden') this.reset();
    if (!this.asleep || !this.ctx) return;
    const ctx = this.ctx;
    const awake = () => {
      if (this.paused || !this.asleep) return;
      this.asleep = false;
      if (this.ready) return;
      // It didn't start again: ask for a key or a tap. The fight goes on meanwhile, so what was held is out of date.
      this.reset();
      this.connect(ctx);
      this.onChange?.();
    };
    ctx.resume().then(awake, awake);
    this.pauseTimer = setTimeout(awake, 1000); // (a browser may leave the promise waiting)
  }

  private sleep(): void {
    if (this.paused && this.asleep) this.ctx?.suspend().catch(() => {});
  }

  /** Nothing is drawn while the page is hidden, so nothing else would stop an engine or a beam sounding. */
  pageHidden(): void {
    if (!this.paused) { this.reset(); return; }
    this.sleep(); // at once: timers run late on a hidden page
    this.aside?.ctx.suspend().catch(() => {});
  }

  /** "off" (disabled in config), "muted", "locked" (waiting for a key press or click) or "on". */
  get status(): 'off' | 'muted' | 'locked' | 'on' {
    if (!this.cfg.enabled) return 'off';
    if (this.muted) return 'muted';
    return this.ready ? 'on' : 'locked';
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    keep(MUTE_STORAGE_KEY, this.muted ? '1' : '0');
    this.applyVolume();
    if (!this.muted) this.sample();
    this.onChange?.();
    return this.muted;
  }

  /** The mute key was pressed. If that press is what let sound start, it does only that: it would mute it again at once. */
  muteKey(): void {
    if (this.unlockingKey) this.unlockingKey = false;
    else this.toggleMute();
  }

  /** The volume slider moved (0 to 1). All the way down is muted (unmuting goes back to the volume before), and turning it up takes the mute off. */
  setVolume(volume: number): void {
    this.muted = volume <= 0;
    this.volume = this.muted ? this.before : clamp01(volume);
    this.applyVolume();
    this.onChange?.();
  }

  /** The slider was taken hold of, by a pointer or by the keyboard. */
  startVolume(): void { this.before = this.volume; }

  /** The slider was let go, or a key moved it: save where it is, and let the player hear how loud that is. */
  settleVolume(): void {
    keep(VOLUME_STORAGE_KEY, String(this.volume));
    keep(MUTE_STORAGE_KEY, this.muted ? '1' : '0');
    this.sample();
  }

  /** The blip that says sound is on, and how loud. */
  sample(): void {
    const name = this.cfg.events.unlock;
    if (!this.paused) { this.play(name); return; }
    const recipe = name ? this.cfg.sounds[name] : undefined, AC = audioContextClass();
    if (!recipe || this.muted || !this.cfg.enabled || !AC) return;
    if (!this.aside) {
      const ctx = new AC(), master = ctx.createGain();
      master.connect(ctx.destination);
      this.aside = { ctx, master, synth: new Synth(ctx, master, this.cfg.master) };
    }
    const { ctx, synth } = this.aside;
    if (ctx.state !== 'running') ctx.resume().catch(() => {});
    this.applyVolume();
    synth.oneShot(recipe, ctx.currentTime, 0, {}, this.cfg.vary);
  }

  /** Quieter while the AI demo plays behind the menu. */
  setAmbient(on: boolean): void {
    if (this.ambient === on) return;
    this.ambient = on;
    this.applyVolume();
  }

  /** How loud everything is to be, from the config, the player's volume and the mute. */
  private level(): number {
    return this.muted ? 0 : this.cfg.masterVolume * loudness(this.volume) * (this.ambient ? this.cfg.menuVolume : 1);
  }

  applyVolume(instant = false): void {
    if (this.aside) this.aside.master.gain.value = this.level();
    if (!this.master || !this.ctx) return;
    const v = this.paused ? 0 : this.level();
    const g = this.master.gain;
    g.cancelScheduledValues(this.ctx.currentTime);
    if (instant) g.value = v;
    else g.setTargetAtTime(v, this.ctx.currentTime, this.paused ? PAUSE_FADE / 4 : 0.05);
  }

  /** Another fight starts, with these players flying from this screen. */
  newFight(ownSeats: ReadonlySet<number>): void {
    this.reset();
    // Left from the pause screen, the last fight's sounds must not go on in this one.
    // (Once a pause: a replay's timeline comes here on every frame of a drag, and making the echo again takes too long for that.)
    if (this.paused && this.ctx && !this.dropped) { this.connect(this.ctx); this.dropped = true; }
    this.watch.reset();
    this.ownSeats = ownSeats;
  }

  /** Stop every running loop, and the sound of whatever lasts (new match, menu, hidden page, a stalled online match). */
  reset(): void {
    this.held.clear();
    this.begun.clear();
    for (const key of [...this.lasting.keys()]) this.stopLasting(key);
    for (const key of [...this.loops.keys()]) this.stopLoop(key, true);
  }

  // ---------------------------------------------------------------- game hooks

  /** One simulation event (see World.emit). */
  onEvent(ev: SimEvent, world: World): void {
    if (!this.ready) return;
    if (ev.type === 'charge') this.begin(chargeKey(ev.id, ev.slot)); // (while muted as well: it may be heard before it ends)
    if (ev.type === 'spool') this.begin(spoolKey(ev.id));
    if (ev.type === 'hazard' && hazardLasts(ev.hazard, ev.phase)) this.begin(hazardKey(ev.hazard, ev.phase));
    if (this.muted) return;
    const ev2sound = this.cfg.events;
    switch (ev.type) {
      case 'ability': {
        const ship = world.ships.find((s) => s.id === ev.id);
        const ab = ship?.cfg[ev.slot];
        if (!ab) return;
        const name = this.abilitySound(ab);
        const r = name ? this.cfg.sounds[name] : undefined;
        if (r?.loop && this.ctx) {
          // A looped sound for an ability (a flamethrower's roar) runs while the trigger keeps firing.
          this.held.set(`${name}:${ship!.id}`, { name: name as string, ship: ship!.id, until: this.ctx.currentTime + (r.holdFor ?? 0.3) });
          return;
        }
        this.play(name, ship!.x);
        return;
      }
      case 'over': return; // the game says when, and how it ended for the players here: see `result`
      case 'refused':
        for (const s of world.ships) if (s.id === ev.id && this.ownSeats.has(s.player)) this.play(ev2sound.refused, s.x);
        return;
      case 'charge': case 'spool': return; // these last: see `updateLasting`
      case 'explosion': {
        // By what blew up ("explosion.ship", "explosion.asteroid"...), else plain "explosion".
        const key = `explosion.${ev.what}`;
        this.play(key in ev2sound ? ev2sound[key] : ev2sound.explosion, ev.x);
        return;
      }
      case 'bump': {
        // Louder the harder things hit; rock-on-rock clacks are quieter still.
        const k = rampUp(ev.speed ?? 0, this.cfg.bumpMaxVolumeSpeed) * (ev.rocks ? 0.4 : 1);
        if (k > 0.05) this.play(ev2sound.bump, ev.x, { intensity: k });
        return;
      }
      case 'beam': {
        // Sweeping beams emit a beam event every step; per-sound minInterval keeps that sane.
        const ship = world.ships.find((s) => s.id === ev.owner);
        const ab = ship && [ship.cfg.primary, ship.cfg.secondary].find((a) => a?.type === 'beam' && a.color === ev.color);
        if (ab && ab.sound !== undefined) { this.play(ab.sound, ev.x); return; }
        this.play(ev2sound.beam, ev.x);
        return;
      }
      case 'hazard': {
        // "hazard.flare.firing"... (What lasts: see `updateLasting`.)
        if (!hazardLasts(ev.hazard, ev.phase)) this.play(ev2sound[`hazard.${ev.hazard}.${ev.phase}`], ev.x, { time: ev.time });
        return;
      }
      case 'gate': this.play(ev2sound['gate.arrived'], ev.x); return;
      case 'fizzle': if (!ev.spent) this.play(ev2sound.fizzle, ev.x); return;
      case 'powerUp': this.play(ev2sound[`powerUp.${ev.phase}`], ev.x); return;
      case 'hit': case 'impact': case 'deflect': {
        // By weapon: "hit.<look>", then "hit.kinetic" / "hit.energy", then plain "hit".
        let x: number | undefined = ev.x;
        if (x === undefined && ev.type !== 'impact') x = world.ships.find((s) => s.id === ev.id)?.x;
        const shot = ev.type === 'hit' && ev.by && ev.by.look !== 'beam';
        const k = shot && this.cfg.hitMaxVolumeDamage > 0 ? Math.min(1, this.cfg.hitMinVolume + (1 - this.cfg.hitMinVolume) * ev.amount / this.cfg.hitMaxVolumeDamage) : 1;
        this.play(this.weaponSound(ev.type, ev.by), x, { intensity: k });
        return;
      }
      default: {
        const e = ev as Partial<{ x: number; id: number; time: number }>;
        let x = e.x;
        if (x === undefined && e.id !== undefined) x = world.ships.find((s) => s.id === e.id)?.x;
        this.play(ev2sound[ev.type], x, e);
      }
    }
  }

  /** A duel or a whole battle ended: "over.draw", "over.loss" or "over.duel" if events lists it, else plain "over". */
  result(cue: ResultCue): void {
    const map = this.cfg.events;
    this.play(cue in map ? map[cue] : map.over);
  }

  /** Online, someone has joined this player's room. It plays in a hidden tab too, which is where the host often waits. */
  joined(): void { this.play(this.cfg.events.joined); }

  /** A campaign's ark has built a ship, which flies into its dock meanwhile (`Docks` in campaign-ui.tsx). */
  built(): void { this.play(this.cfg.events.built); }

  /** The sound for being struck by a weapon: the most specific of "<type>.<look>", "<type>.kinetic|energy", "<type>" in events. */
  weaponSound(type: string, by?: HitBy): string | false | null | undefined {
    const map = this.cfg.events;
    if (by) for (const key of [`${type}.${by.look}`, `${type}.${by.kinetic ? 'kinetic' : 'energy'}`]) if (key in map) return map[key];
    return map[type];
  }

  /** Sound for using an ability: its own "sound" field, else events "ability.<type>.<look>" or "ability.<type>". */
  abilitySound(ab: Ability): string | false | null {
    if (ab.type === 'beam') return null; // the beam event itself makes the sound
    if (ab.sound !== undefined) return ab.sound;
    const map = this.cfg.events;
    const byLook = ab.type === 'projectile' && ab.look ? map[`ability.${ab.type}.${ab.look}`] : undefined;
    return byLook ?? map[`ability.${ab.type}`] ?? null;
  }

  /** Per-frame: continuous sounds (engines, tractor beams), shields that ran out, low crew, what lasts (see `updateLasting`), and the stereo listener. `told`: see ShipWatch.look. `pace`: how fast the fight is shown. */
  update(world: World | null | undefined, view?: { x: number; width?: number }, told?: readonly Ship[], pace = 1): void {
    if (!world) return;
    const cues = this.watch.look(world.ships, told); // even while nothing can be heard, or old news would sound once it can
    if (!this.ready) return;
    this.letGo();
    if (view) this.listener = { x: view.x, halfWidth: Math.max(200, (view.width || world.arena.width /* a window of no size has no width */) / 2), arena: world.arena };
    for (const { cue, ship } of cues) if (cue !== 'lowCrew' || this.ownSeats.has(ship.player)) this.play(this.cfg.events[cue], ship.x);
    const want = new Set<string>();
    for (const s of world.ships) {
      if (!s.alive) continue;
      const hidden = s.cloak > 0; // cloaked ships run silent
      if (s.thrusting && !hidden) want.add(this.loop('thrust', s));
      if (s.channel) want.add(this.loop(s.channel.trail ? 'lightWall' : s.channel.damagePerSecond > 0 ? 'channelBeam' : 'tractor', s));
    }
    const now = this.ctx?.currentTime ?? 0;
    for (const [key, h] of this.held) {
      const ship = world.ships.find((s) => s.id === h.ship);
      if (!ship?.alive || now > h.until) { this.held.delete(key); continue; }
      want.add(this.loopSound(h.name, ship));
    }
    for (const key of [...this.loops.keys()]) if (!want.has(key)) this.stopLoop(key);
    this.updateLasting(world, pace);
  }

  /**
   * Sounds that build up to something, and last until it comes, and those of jets, which last while they fire. That is
   * watched, rather than told of by an event, so that one that was cut short, by a stall online say, is heard again for the
   * time it has left. It falls silent if what it announces comes early, or not at all, or if the jets are gone early with
   * their black hole, and plays out otherwise.
   */
  private updateLasting(world: World, pace: number): void {
    const now = this.ctx!.currentTime, lasts = [...whatLasts(world)];
    // Slow motion goes on or off: what is under way would end too early or too late.
    if (pace !== this.pace) for (const [key, b] of this.lasting) if (now < b.done) this.stopLasting(key);
    this.pace = pace;
    for (const key of [...this.lasting.keys()]) if (!lasts.some((c) => c.key === key)) this.stopLasting(key);
    for (const { key, event, x, left } of lasts) {
      const time = left / pace;
      if (this.lasting.has(key) || (time < LASTING_LEAST && !this.begun.has(key))) continue;
      const played = this.play(this.cfg.events[event], x, { time });
      if (played) this.lasting.set(key, { gain: played.gain, done: now + time - LASTING_MARGIN });
    }
    this.begun.clear();
  }

  /** Something that lasts begins: its sound starts at the next `update`, taking over from that of the one before (a quick second press). */
  private begin(key: string): void {
    this.stopLasting(key);
    this.begun.add(key);
  }

  private stopLasting(key: string): void {
    const b = this.lasting.get(key);
    if (!b) return;
    this.lasting.delete(key);
    if (this.ctx && this.ctx.currentTime < b.done) b.gain.gain.setTargetAtTime(0, this.ctx.currentTime, LASTING_FADE / 3);
  }

  // ---------------------------------------------------------------- playing

  pan(x: number | null | undefined): number {
    if (x === undefined || x === null) return 0;
    const { x: lx, halfWidth, arena } = this.listener;
    const dx = arena ? arena.shortX(x - lx) : x - lx; // the short way across the wraparound edge
    const p = (dx / halfWidth) * this.cfg.stereoWidth;
    return clamp(p, -1, 1);
  }

  /**
   * Play a named recipe. `x` (arena units) places it in stereo; `ev` lets a
   * recipe use event fields, e.g. "duration": "time" for charge-up sounds.
   * Returns what is playing, or null if nothing is.
   */
  play(name: string | false | null | undefined, x?: number, ev: SoundContext = {}): PlayedSound | null {
    if (!name || !this.ctx || !this.synth || !this.ready || this.muted) return null;
    const recipe = this.cfg.sounds[name];
    if (!recipe) { warnOnce(`Unknown sound "${name}" (add it to config/sound.json "sounds")`); return null; }
    const now = this.ctx.currentTime;
    if (recipe.minInterval && now - (this.lastPlayed.get(name) ?? -1) < recipe.minInterval) return null;
    this.lastPlayed.set(name, now);
    const played = this.synth.oneShot(recipe, now, recipe.positional === false ? 0 : this.pan(x), ev, this.cfg.vary);
    this.playing.add(played);
    return played;
  }

  /** Disconnect the one-shot sounds that have ended, by the audio's own clock, which stands still in a pause. */
  private letGo(): void {
    for (const p of this.playing) {
      if (this.ctx!.currentTime < p.end + 0.2) continue;
      p.out.disconnect();
      this.playing.delete(p);
    }
  }

  /** Start (or keep) a looped sound for a ship; returns its key. */
  loop(name: string, ship: Ship): string {
    return this.loopSound(this.cfg.events[name] || '', ship, `${name}:${ship.id}`);
  }

  /** Start (or keep) a looped recipe by its sound name for a ship; returns its key. */
  loopSound(sound: string, ship: Ship, key = `${sound}:${ship.id}`): string {
    const r = this.cfg.sounds[sound];
    const ctx = this.ctx;
    if (!r || !ctx || !this.synth) return key;
    let l = this.loops.get(key);
    const now = ctx.currentTime;
    if (!l) {
      const pitch = r.sizePitch ? (REFERENCE_RADIUS / Math.max(4, ship.cfg.radius || REFERENCE_RADIUS)) ** r.sizePitch : 1;
      const { node, sources, pan } = this.synth.startLoop(r, now, pitch);
      l = { sources, gain: node, pan, r };
      this.loops.set(key, l);
      if (r.start) this.play(r.start, ship.x);
    }
    // Loops are keyed per ship so both players' engines can be heard at once.
    l.gain.gain.setTargetAtTime(1, now, (r.fade ?? 0.08) / 3);
    l.pan.pan.setTargetAtTime(this.pan(ship.x), now, 0.05);
    return key;
  }

  stopLoop(key: string, instant = false): void {
    const l = this.loops.get(key);
    if (!l || !this.ctx) return;
    this.loops.delete(key);
    const now = this.ctx.currentTime;
    const fade = instant ? 0.01 : (l.r.fade ?? 0.08);
    l.gain.gain.cancelScheduledValues(now);
    l.gain.gain.setTargetAtTime(0, now, fade / 3);
    for (const s of l.sources) s.stop(now + fade + 0.05);
    setTimeout(() => l.pan.disconnect(), (fade + 0.2) * 1000);
  }

  /**
   * Render one sound offline, as the speakers would get it at full volume
   * (for the sound board and the tests). Loops play for `seconds`.
   */
  async render(name: string, { seconds, time, intensity }: { seconds?: number; time?: number; intensity?: number } = {}): Promise<AudioBuffer> {
    const r = this.cfg.sounds[name];
    if (!r) throw new Error(`Unknown sound "${name}"`);
    const rate = 44100;
    const tail = this.cfg.master.reverb ? this.cfg.master.reverb.seconds : 0.2;
    const len = r.loop ? (seconds ?? 1.5) : recipeLength(r, time) + tail;
    const ctx = new OfflineAudioContext(2, Math.ceil((len + 0.1) * rate), rate);
    const synth = new Synth(ctx, ctx.destination, this.cfg.master);
    if (r.loop) {
      const { node, sources } = synth.startLoop(r, 0, 1);
      const fade = r.fade ?? 0.08;
      node.gain.setTargetAtTime(1, 0, fade / 3);
      node.gain.setTargetAtTime(0, len - fade, fade / 3);
      for (const s of sources) s.stop(len);
    } else {
      synth.oneShot(r, 0, 0, { time, intensity }, this.cfg.vary);
    }
    return ctx.startRendering();
  }
}

/** Seconds a one-shot recipe lasts, before its reverb tail. */
function recipeLength(r: Recipe, time = 0.5): number {
  const one = (v: Voice) => {
    const dur = v.duration === 'time' ? time : v.duration ?? 0.2;
    const rep = v.repeat;
    const gaps = rep && (rep.count ?? 1) > 1 ? ((rep.count ?? 1) - 1) * (rep.every ?? 0.05) * (1 + (rep.jitter ?? 0)) : 0;
    return (v.delay ?? 0) + gaps + dur;
  };
  if (r.sequence) return Math.max(0, ...r.sequence.map((v, i) => i * (r.step ?? 0.15) + one(v)));
  return Math.max(0, ...(r.layers ?? [r]).map(one));
}

function begin(s: Started, t0: number): void {
  if (s.node instanceof AudioBufferSourceNode) s.node.start(t0, s.offset ?? 0);
  else s.node.start(t0);
}

function pair(v: Freq): [number, number] { return Array.isArray(v) ? [v[0], v[1] ?? v[0]] : [v, v]; }

/** When a sweep of `sweep` seconds starting at t0 ends: never after the layer does. */
function sweepEnd(t0: number, t1: number | undefined, sweep: number | undefined): number | undefined {
  return sweep && t1 !== undefined ? Math.min(t1, t0 + Math.max(0.005, sweep)) : t1;
}

/** Set a value at t0 and, if it changes and has an end, sweep it exponentially to t1. */
function ramp(p: AudioParam, a: number, b: number, t0: number, t1: number | undefined): void {
  p.setValueAtTime(a, t0);
  if (b !== a && t1 !== undefined) p.exponentialRampToValueAtTime(Math.max(0.01, b), t1);
}

/** Two seconds each of white, pink (softer, fuller) and brown (deep rumble) noise. */
function makeNoise(ctx: BaseAudioContext): Record<NoiseColor, AudioBuffer> {
  const len = ctx.sampleRate * 2;
  const make = () => ctx.createBuffer(1, len, ctx.sampleRate);
  const white = make(), pink = make(), brown = make();
  const w = white.getChannelData(0), p = pink.getChannelData(0), br = brown.getChannelData(0);
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, last = 0;
  for (let i = 0; i < len; i++) {
    const x = Math.random() * 2 - 1;
    w[i] = x;
    // Paul Kellet's pink filter.
    b0 = 0.99886 * b0 + x * 0.0555179; b1 = 0.99332 * b1 + x * 0.0750759; b2 = 0.969 * b2 + x * 0.153852;
    b3 = 0.8665 * b3 + x * 0.3104856; b4 = 0.55 * b4 + x * 0.5329522; b5 = -0.7616 * b5 - x * 0.016898;
    p[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + x * 0.5362) * 0.11;
    b6 = x * 0.115926;
    last = (last + 0.02 * x) / 1.02;
    br[i] = last;
  }
  // Pink and brown come out much quieter than white; bring them to a comparable loudness.
  for (const d of [p, br]) {
    let sum = 0;
    for (let i = 0; i < len; i++) sum += d[i] * d[i];
    const k = 0.4 / Math.sqrt(sum / len || 1);
    for (let i = 0; i < len; i++) d[i] *= k;
  }
  return { noise: white, pink, brown };
}

/** A stereo impulse response for a big, dark space: decaying noise that loses its highs as it fades. */
function makeImpulse(ctx: BaseAudioContext, seconds: number, damping: number): AudioBuffer {
  const rate = ctx.sampleRate;
  const len = Math.max(1, Math.floor(rate * Math.max(0.1, seconds)));
  const buf = ctx.createBuffer(2, len, rate);
  const preDelay = Math.floor(rate * 0.02);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    let lp = 0;
    for (let i = preDelay; i < len; i++) {
      const t = (i - preDelay) / (len - preDelay);
      // The one-pole lowpass closes from `damping` Hz down to a quarter of it.
      const cutoff = damping * (1 - 0.75 * t);
      const a = Math.exp((-FULL_TURN * cutoff) / rate);
      lp = (1 - a) * (Math.random() * 2 - 1) + a * lp;
      d[i] = lp * (1 - t) ** 3;
    }
  }
  return buf;
}

function audioContextClass(): typeof AudioContext | undefined {
  return window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
}

function readMuted(): boolean {
  try { return typeof localStorage !== 'undefined' && localStorage.getItem(MUTE_STORAGE_KEY) === '1'; } catch { return false; }
}

function readVolume(): number {
  try {
    const saved = typeof localStorage === 'undefined' ? null : localStorage.getItem(VOLUME_STORAGE_KEY);
    const v = saved ? Number(saved) : NaN;
    return Number.isFinite(v) ? clamp01(v) : 1;
  } catch { return 1; }
}

/** How much to scale the sound for a slider at `volume` (0 to 1). Squared, as ears hear it: halfway sounds about half as loud. */
const loudness = (volume: number): number => volume * volume;

const warned = new Set<string>();
function warnOnce(msg: string): void {
  if (warned.has(msg)) return;
  warned.add(msg);
  console.warn(msg);
}
