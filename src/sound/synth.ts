// The synthesizer: turns a recipe of config/sound.json into sound with the Web Audio API. No audio files: every sound is built
// from oscillators and noise with pitch, filter and volume envelopes, thickened with unison copies, FM, saturation and a shared
// space reverb, so mods can tweak or add sounds by editing JSON. What a recipe can say:
// src/config/sound-recipe.ts. Which sound is played when: src/sound/audio.ts.

import { FULL_TURN } from '../maths/angles.ts';
import { clamp01 } from '../maths/curves.ts';
import { clamp } from '../maths/util.ts';
import type { Freq, NoiseColor, Voice, Recipe, Vary, MasterSettings } from '../config/sound-recipe.ts';

/** Event fields a recipe can use: `time` for charge-ups, `intensity` scales the volume. */
export type SoundContext = {
  time?: number;
  intensity?: number;
  /** Per-play filter factor (vary). */
  filterK?: number;
};

/** A source to start and stop, with where to start reading a noise buffer. */
type Started = { node: AudioScheduledSourceNode; offset?: number };

/** A one-shot sound under way: its volume, its output (dry and reverb both hang off it), and when it ends (ctx time). */
export interface PlayedSound {
  gain: GainNode;
  out: StereoPannerNode;
  end: number;
}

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
  oneShot(r: Recipe, t0: number, panValue: number, context: SoundContext, vary: Vary | false = {}): PlayedSound {
    const out = this.output(r, panValue);
    const gain = this.ctx.createGain();
    gain.connect(out);
    const v = (r.vary ?? vary) || {};
    const detune = drawDetune(r, v);
    const ev = {
      ...context,
      intensity: (context.intensity ?? 1) * drawFactor(v.volume),
      filterK: drawFactor(v.filter),
    };
    return { gain, out, end: this.parts(r, gain, t0, detune, ev) };
  }

  /** The layers of a recipe at once, or the parts of its sequence one after another. Returns when the last ends. */
  private parts(r: Recipe, out: AudioNode, t0: number, detune: number, ev: SoundContext): number {
    let end = t0;
    if (r.sequence) {
      r.sequence.forEach((part, i) => {
        end = Math.max(end, this.voice(part, out, t0 + i * (r.step ?? 0.15), detune, ev));
      });
    } else {
      for (const part of r.layers ?? [r]) end = Math.max(end, this.voice(part, out, t0, detune, ev));
    }
    return end;
  }

  /** One layer, maybe repeated. Returns its end time. */
  voice(v: Voice, out: AudioNode, t0: number, detune: number, ev: SoundContext): number {
    let dur = v.duration === 'time' ? Number(ev.time) || 0.5 : (v.duration ?? 0.2);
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
    const t1 = t0 + dur;
    const { node, sources } = this.build(v, t0, t1, detune, 1, fk);
    const g = envelope(this.ctx, v, t0, dur, vol);
    node.connect(g);
    this.place(g, v.pan).connect(out);
    for (const s of sources) {
      begin(s, t0);
      s.node.stop(t1 + 0.02);
    }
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
  build(
    v: Voice,
    t0: number,
    t1: number | undefined,
    detune: number,
    pitch: number,
    fk = 1,
  ): { node: AudioNode; sources: Started[] } {
    const sources: Started[] = [];
    let node: AudioNode = this.unison(v, [t0, t1], detune, pitch, sources);
    if (v.drive) node = this.overdrive(v.drive, node);
    if (v.crush) node = this.crush(v.crush, node);
    if (v.ring) node = this.ring(v, node, t0, t1, detune, pitch, sources);
    if (v.resonate?.freqs?.length) node = this.resonate(v.resonate, node, detune, pitch);
    if (v.filter) node = this.filter(v.filter, node, t0, t1, pitch * fk, sources);
    if (v.tremolo) node = this.tremolo(v.tremolo, node, sources);
    return { node, sources };
  }

  /** The copies of a layer's source, spread in pitch and from side to side, mixed into one. */
  private unison(
    v: Voice,
    [t0, t1]: readonly [start: number, end: number | undefined],
    detune: number,
    pitch: number,
    sources: Started[],
  ): GainNode {
    const ctx = this.ctx;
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
    return mix;
  }

  /** Saturate it: see `shaper`. */
  private overdrive(drive: number, input: AudioNode): AudioNode {
    const ws = this.ctx.createWaveShaper();
    ws.curve = this.shaper(drive);
    ws.oversample = '2x';
    return input.connect(ws);
  }

  /** Round it to fewer bits: see `crusher`. */
  private crush(bits: number, input: AudioNode): AudioNode {
    const ws = this.ctx.createWaveShaper();
    ws.curve = this.crusher(bits);
    return input.connect(ws);
  }

  /** A struck-metal body: narrow bands that ring along with it, at the pitch it is played at. */
  private resonate(body: NonNullable<Voice['resonate']>, input: AudioNode, detune: number, pitch: number): AudioNode {
    const q = body.q ?? 40;
    const sum = this.ctx.createGain();
    // A narrow band passes little energy: make up for it so `volume` stays meaningful.
    sum.gain.value = Math.sqrt(q / body.freqs.length);
    const k = pitch * 2 ** (detune / 1200);
    for (const f of body.freqs) {
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = f * k;
      bp.Q.value = q;
      input.connect(bp).connect(sum);
    }
    return sum;
  }

  /** A wobble of the volume. */
  private tremolo(wobble: NonNullable<Voice['tremolo']>, input: AudioNode, sources: Started[]): AudioNode {
    const depth = clamp01(wobble.depth ?? 0.5);
    const g = this.ctx.createGain();
    g.gain.value = 1 - depth / 2;
    const lfo = this.ctx.createOscillator();
    lfo.frequency.value = wobble.rate ?? 8;
    const amount = this.ctx.createGain();
    amount.gain.value = depth / 2;
    lfo.connect(amount).connect(g.gain);
    sources.push({ node: lfo });
    return input.connect(g);
  }

  /** One oscillator (with its vibrato and FM) or noise source; adds what must be started to `sources`. */
  source(v: Voice, t0: number, t1: number | undefined, detune: number, pitch: number, sources: Started[]): AudioNode {
    if (v.wave === 'noise' || v.wave === 'pink' || v.wave === 'brown')
      return this.noiseSource(v.wave, detune, pitch, sources);
    const osc = this.ctx.createOscillator();
    osc.type = v.wave ?? 'sine';
    const [f0, f1] = pair(v.freq ?? 440);
    ramp(osc.frequency, f0 * pitch, f1 * pitch, t0, sweepEnd(t0, t1, v.sweep));
    osc.detune.value = detune;
    sources.push({ node: osc });
    if (v.vibrato) this.vibrate(osc, v.vibrato, pitch, sources);
    if (v.fm) this.modulate(osc, v, v.fm, [t0, t1], detune, pitch, sources);
    return osc;
  }

  private noiseSource(color: NoiseColor, detune: number, pitch: number, sources: Started[]): AudioNode {
    const src = this.ctx.createBufferSource();
    const buf = this.noise[color];
    src.buffer = buf;
    src.loop = true;
    src.playbackRate.value = pitch;
    src.detune.value = detune;
    // Each copy reads from its own random place, so unison noise is wide, not louder.
    sources.push({ node: src, offset: Math.random() * buf.duration * 0.9 });
    return src;
  }

  /** A wobble of an oscillator's pitch. */
  private vibrate(osc: OscillatorNode, wobble: NonNullable<Voice['vibrato']>, pitch: number, sources: Started[]): void {
    const lfo = this.ctx.createOscillator();
    const depth = this.ctx.createGain();
    lfo.frequency.value = wobble.rate ?? 8;
    depth.gain.value = (wobble.depth ?? 20) * pitch;
    lfo.connect(depth).connect(osc.frequency);
    sources.push({ node: lfo });
  }

  /** FM: a second oscillator drives the pitch of the one that layer `v` is played with. */
  private modulate(
    osc: OscillatorNode,
    v: Voice,
    fm: NonNullable<Voice['fm']>,
    [t0, t1]: readonly [start: number, end: number | undefined],
    detune: number,
    pitch: number,
    sources: Started[],
  ): void {
    const mod = this.ctx.createOscillator();
    mod.type = fm.wave ?? 'sine';
    const [f0, f1] = pair(v.freq ?? 440);
    const ratio = fm.ratio ?? 1;
    const [m0, m1] = fm.freq === undefined ? [f0 * ratio, f1 * ratio] : pair(fm.freq);
    ramp(mod.frequency, m0 * pitch, m1 * pitch, t0, sweepEnd(t0, t1, v.sweep));
    mod.detune.value = detune;
    const [d0, d1] = pair(fm.depth ?? f0);
    const depth = this.ctx.createGain();
    depth.gain.setValueAtTime(d0 * pitch, t0);
    if (d1 !== d0 && t1 !== undefined) depth.gain.linearRampToValueAtTime(d1 * pitch, t1);
    mod.connect(depth).connect(osc.frequency);
    sources.push({ node: mod });
  }

  filter(
    f: NonNullable<Voice['filter']>,
    input: AudioNode,
    t0: number,
    t1: number | undefined,
    pitch: number,
    sources: Started[],
  ): BiquadFilterNode {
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
  ring(
    v: Voice,
    input: AudioNode,
    t0: number,
    t1: number | undefined,
    detune: number,
    pitch: number,
    sources: Started[],
  ): AudioNode {
    const ctx = this.ctx;
    const r = v.ring!;
    const mix = clamp01(r.mix ?? 1);
    const g = ctx.createGain();
    g.gain.value = 1 - mix;
    const mod = ctx.createOscillator();
    mod.type = r.wave ?? 'sine';
    const [b0, b1] = pair(v.freq ?? 440);
    const [m0, m1] = r.freq === undefined ? [b0 * (r.ratio ?? 1.5), b1 * (r.ratio ?? 1.5)] : pair(r.freq);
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
      const n = 4096,
        steps = 2 ** (b - 1);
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
  startLoop(
    r: Recipe,
    t0: number,
    pitch: number,
  ): { node: GainNode; sources: AudioScheduledSourceNode[]; pan: StereoPannerNode } {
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
      for (const s of sources) {
        begin(s, t0);
        all.push(s.node);
      }
    }
    return { node, sources: all, pan };
  }
}

/** The volume of a note over time: up to `vol` in its attack, held there, and down to silence as it ends. */
function envelope(ctx: BaseAudioContext, v: Voice, t0: number, dur: number, vol: number): GainNode {
  const attack = Math.min(v.attack ?? 0.005, dur / 2);
  const hold = Math.min(
    Math.max(0, v.fadeOut === undefined ? (v.hold ?? 0) : dur - attack - v.fadeOut),
    dur - attack - 0.01,
  );
  const g = ctx.createGain();
  const peak = Math.max(0.0002, vol);
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(peak, t0 + attack);
  if (hold > 0) g.gain.setValueAtTime(peak, t0 + attack + hold);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  return g;
}

/** Master bus: soften harsh highs, add body, keep stacked explosions from clipping. Returns its input. */
function masterChain(ctx: BaseAudioContext, m: MasterSettings, dest: AudioNode): AudioNode {
  let tail: AudioNode = dest;
  const chain = (node: AudioNode) => {
    node.connect(tail);
    tail = node;
  };
  if (m.compressor) {
    const c = ctx.createDynamicsCompressor();
    c.threshold.value = -14;
    c.knee.value = 12;
    c.ratio.value = 4;
    c.attack.value = 0.003;
    c.release.value = 0.2;
    chain(c);
  }
  if (m.bassBoost) {
    const shelf = ctx.createBiquadFilter();
    shelf.type = 'lowshelf';
    shelf.frequency.value = 200;
    shelf.gain.value = m.bassBoost;
    chain(shelf);
  }
  if (m.lowpass) {
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = m.lowpass;
    lp.Q.value = 0.5;
    chain(lp);
  }
  return tail;
}

/** 1, give or take up to `x`, by chance. */
const drawFactor = (x = 0): number => 1 + (Math.random() * 2 - 1) * x;

/** Cents that one play of a recipe is off its pitch, by chance: within its own `detune`, and by what `vary` says of pitch. */
function drawDetune(r: Recipe, vary: Vary): number {
  const own = r.detune ? (Math.random() * 2 - 1) * r.detune : 0;
  return own + 1200 * Math.log2(drawFactor(vary.pitch));
}

/** Seconds a one-shot recipe lasts, before its reverb tail. */
export function recipeLength(r: Recipe, time = 0.5): number {
  const one = (v: Voice) => {
    const dur = v.duration === 'time' ? time : (v.duration ?? 0.2);
    const rep = v.repeat;
    const gaps =
      rep && (rep.count ?? 1) > 1 ? ((rep.count ?? 1) - 1) * (rep.every ?? 0.05) * (1 + (rep.jitter ?? 0)) : 0;
    return Math.max(0, v.delay ?? 0) + gaps + dur;
  };
  if (r.sequence) return Math.max(0, ...r.sequence.map((v, i) => i * (r.step ?? 0.15) + one(v)));
  return Math.max(0, ...(r.layers ?? [r]).map(one));
}

function begin(s: Started, t0: number): void {
  if (s.node instanceof AudioBufferSourceNode) s.node.start(t0, s.offset ?? 0);
  else s.node.start(t0);
}

function pair(v: Freq): [number, number] {
  return Array.isArray(v) ? [v[0], v[1] ?? v[0]] : [v, v];
}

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
  const white = make(),
    pink = make(),
    brown = make();
  const w = white.getChannelData(0),
    p = pink.getChannelData(0),
    br = brown.getChannelData(0);
  let b0 = 0,
    b1 = 0,
    b2 = 0,
    b3 = 0,
    b4 = 0,
    b5 = 0,
    b6 = 0,
    last = 0;
  for (let i = 0; i < len; i++) {
    const x = Math.random() * 2 - 1;
    w[i] = x;
    // Paul Kellet's pink filter.
    b0 = 0.99886 * b0 + x * 0.0555179;
    b1 = 0.99332 * b1 + x * 0.0750759;
    b2 = 0.969 * b2 + x * 0.153852;
    b3 = 0.8665 * b3 + x * 0.3104856;
    b4 = 0.55 * b4 + x * 0.5329522;
    b5 = -0.7616 * b5 - x * 0.016898;
    p[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + x * 0.5362) * 0.11;
    b6 = x * 0.115926;
    last = (last + 0.02 * x) / 1.02;
    br[i] = last;
  }
  // Pink and brown come out much quieter than white; bring them to a comparable loudness.
  for (const samples of [p, br]) levelOut(samples, 0.4);
  return { noise: white, pink, brown };
}

/** Scale samples to this loudness (their root mean square). */
function levelOut(samples: Float32Array, loudness: number): void {
  let sum = 0;
  for (const x of samples) sum += x * x;
  const k = loudness / Math.sqrt(sum / samples.length || 1);
  for (let i = 0; i < samples.length; i++) samples[i] *= k;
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
