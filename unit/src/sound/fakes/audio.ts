// A stand-in for the browser's audio, for tests of what the synthesizer (src/sound/synth.ts) makes of a recipe: it plays nothing, but notes
// each node that is made, what its settings are given and when, and what it is connected to. It refuses what a browser does.

import { Synth, type SoundContext } from '../../../../src/sound/synth.ts';
import type { MasterSettings, Recipe, Vary } from '../../../../src/config/sound-recipe.ts';

/** What a setting is told: to be a value at once, or to get there in a straight line or a curve by a time. */
type Told = [how: 'at' | 'line' | 'curve', value: number, time: number];

/** A browser throws at a number that is none, and at a curve to 0. */
function check(...numbers: number[]): void {
  for (const n of numbers) if (!Number.isFinite(n)) throw new TypeError(`${n} is not a finite number`);
}

/** A setting of a node that can change over time, and what else moves it. */
export class FakeParam {
  private now = 0;
  told: Told[] = [];
  /** What is connected to it, and so wobbles it. */
  from: FakeNode[] = [];

  constructor(value = 0) {
    this.value = value;
  }

  get value(): number {
    return this.now;
  }
  set value(value: number) {
    check(value);
    this.now = value;
  }
  setValueAtTime(value: number, time: number): this {
    return this.tell('at', value, time);
  }
  linearRampToValueAtTime(value: number, time: number): this {
    return this.tell('line', value, time);
  }
  exponentialRampToValueAtTime(value: number, time: number): this {
    if (value === 0) throw new RangeError("a curve can't get to 0");
    return this.tell('curve', value, time);
  }
  private tell(...told: Told): this {
    check(told[1], told[2]);
    this.told.push(told);
    return this;
  }
}

export class FakeNode {
  readonly kind: string;
  /** What is connected to it. */
  from: FakeNode[] = [];
  /** What it is connected to. */
  to: (FakeNode | FakeParam)[] = [];
  gain = new FakeParam(1);
  pan = new FakeParam();
  frequency = new FakeParam(440);
  detune = new FakeParam();
  Q = new FakeParam(1);
  playbackRate = new FakeParam(1);
  threshold = new FakeParam();
  knee = new FakeParam();
  ratio = new FakeParam();
  attack = new FakeParam();
  release = new FakeParam();
  type = '';
  curve: Float32Array | null = null;
  buffer: FakeBuffer | null = null;
  loop = false;
  started: number | null = null;
  /** Where in its buffer it starts, in seconds. */
  offset: number | undefined;
  stopped: number | null = null;

  constructor(kind: string) {
    this.kind = kind;
  }

  connect<T extends FakeNode | FakeParam>(to: T): T {
    this.to.push(to);
    to.from.push(this);
    return to;
  }
  start(at: number, offset?: number): void {
    check(at, offset ?? 0);
    this.started = at;
    this.offset = offset;
  }
  stop(at: number): void {
    check(at);
    this.stopped = at;
  }
}

/** (The synthesizer asks whether a source is one of these.) */
class FakeBufferSource extends FakeNode {}
Object.assign(globalThis, { AudioBufferSourceNode: FakeBufferSource });

export class FakeBuffer {
  readonly channels: Float32Array[];
  readonly duration: number;
  constructor(channels: number, length: number, rate: number) {
    this.channels = Array.from({ length: channels }, () => new Float32Array(length));
    this.duration = length / rate;
  }
  getChannelData(channel: number): Float32Array {
    return this.channels[channel];
  }
}

/** Every node that was made is in `nodes`. */
export class FakeAudio {
  sampleRate: number;
  nodes: FakeNode[] = [];
  destination = new FakeNode('speakers');

  constructor(sampleRate: number) {
    this.sampleRate = sampleRate;
  }

  private make<T extends FakeNode>(node: T): T {
    this.nodes.push(node);
    return node;
  }
  createGain(): FakeNode {
    return this.make(new FakeNode('gain'));
  }
  createOscillator(): FakeNode {
    return this.make(new FakeNode('oscillator'));
  }
  createBufferSource(): FakeNode {
    return this.make(new FakeBufferSource('noise'));
  }
  createStereoPanner(): FakeNode {
    return this.make(new FakeNode('panner'));
  }
  createBiquadFilter(): FakeNode {
    return this.make(new FakeNode('filter'));
  }
  createWaveShaper(): FakeNode {
    return this.make(new FakeNode('shaper'));
  }
  createConvolver(): FakeNode {
    return this.make(new FakeNode('echo'));
  }
  createDynamicsCompressor(): FakeNode {
    return this.make(new FakeNode('compressor'));
  }
  createBuffer(channels: number, length: number, rate: number): FakeBuffer {
    return new FakeBuffer(channels, length, rate);
  }

  /** The nodes of this kind, in the order they were made. */
  all(kind: string): FakeNode[] {
    return this.nodes.filter((node) => node.kind === kind);
  }
}

/** No echo, and nothing done to the whole. */
const PLAIN: MasterSettings = { lowpass: 0, bassBoost: 0, compressor: false, reverb: false };

/** A synthesizer that plays into this stand-in. (`rate` is low, as it makes seconds of noise.) */
export function fakeAudio(master: Partial<MasterSettings> = {}, rate = 1000): { audio: FakeAudio; synth: Synth } {
  const audio = new FakeAudio(rate);
  return {
    audio,
    synth: new Synth(audio as unknown as BaseAudioContext, audio.destination as unknown as AudioNode, {
      ...PLAIN,
      ...master,
    }),
  };
}

/** What the nodes of one play of a recipe are, without those that every sound goes through. It starts at `at` seconds. */
export function play(
  recipe: Recipe,
  {
    at = 0,
    pan = 0,
    vary = false,
    master,
    ...event
  }: SoundContext & { at?: number; pan?: number; vary?: Vary | false; master?: Partial<MasterSettings> } = {},
) {
  const { audio, synth } = fakeAudio(master);
  audio.nodes = [];
  const { end, out } = synth.oneShot(recipe, at, pan, event, vary);
  return { audio, end, out: out as unknown as FakeNode };
}

/** The same for a sound that goes on until it is stopped. `pitch`: how much higher than written. */
export function playLoop(recipe: Recipe, { at = 0, pitch = 1 } = {}) {
  const { audio, synth } = fakeAudio();
  audio.nodes = [];
  synth.startLoop(recipe, at, pitch);
  return audio;
}

/** Every way that a sound goes from this node on, down to where it ends: the nodes on it. */
export const ways = (node: FakeNode): FakeNode[][] => {
  const next = node.to.filter((to) => to instanceof FakeNode);
  return next.length ? next.flatMap((to) => ways(to).map((rest) => [to, ...rest])) : [[]];
};

/** All that was made, in words that compare: each node, its settings, and which nodes it is connected to. */
export function sketch({ nodes }: FakeAudio): unknown[] {
  const params = ['gain', 'pan', 'frequency', 'detune', 'Q', 'playbackRate'] as const;
  const at = (to: FakeNode | FakeParam) =>
    to instanceof FakeNode
      ? nodes.indexOf(to)
      : nodes.flatMap((n, i) => params.filter((p) => n[p] === to).map((p) => `${i} ${p}`))[0];
  return nodes.map((n) => [
    n.kind,
    n.type,
    n.started,
    n.stopped,
    n.curve && [...n.curve],
    n.to.map(at),
    params.map((p) => [n[p].value, n[p].told]),
  ]);
}
