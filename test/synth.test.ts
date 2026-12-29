// What the synthesizer (src/synth.ts) makes of each thing that a recipe can say, on a stand-in for the browser's audio. That
// the real one renders them all: e2e/sound.spec.ts.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { fakeAudio, FakeNode, play, playLoop, way, type FakeParam } from './fakes/audio.ts';
import type { Recipe } from '../src/synth.ts';

/** Whatever is drawn by chance comes out the same: 0 the least, 0.5 the middle, 1 the most. */
const always = (t: TestContext, value: number) => t.mock.method(Math, 'random', () => value);
const near = (is: number, should: number, what?: string) => assert.ok(Math.abs(is - should) < 1e-6, `${what ?? 'it'} is ${is}, not ${should}`);
/** What wobbles a setting: how fast, and how far each way. */
function wobble(param: FakeParam) {
  const [depth] = param.from, [source] = depth.from;
  return { rate: source.frequency.value, depth: depth.gain.value, started: source.started };
}
/** The first source of a kind, of a sound with one layer. */
const first = (recipe: Recipe, kind = 'oscillator') => play(recipe).audio.all(kind)[0];
/** The envelope of each layer: the volume it is told, and when. */
const envelopes = (nodes: FakeNode[]) => nodes.filter((n) => n.kind === 'gain' && n.gain.told.some(([how]) => how === 'curve')).map((n) => n.gain.told);
/** When each note of a sound starts, and how loud it gets. */
const notes = (recipe: Recipe, options = {}) => envelopes(play(recipe, options).audio.nodes).map((told) => ({ at: told[0][2], loud: told[1][1] }));

// ---------------------------------------------------------------- pitch

test('a sound without a wave or a pitch is a sine of 440 Hz', () => {
  const osc = first({});
  assert.deepEqual([osc.type, osc.frequency.told], ['sine', [['at', 440, 0]]]);
});

test('an oscillator has the wave that its recipe says', () => assert.equal(first({ wave: 'sawtooth' }).type, 'sawtooth'));

test('a pitch of two numbers sweeps from the first to the second over the whole layer', () => {
  assert.deepEqual(first({ freq: [800, 200], duration: 0.4 }).frequency.told, [['at', 800, 0], ['curve', 200, 0.4]]);
});

test('a sweep that is given a time gets there by then', () => {
  assert.deepEqual(first({ freq: [800, 200], duration: 0.4, sweep: 0.1 }).frequency.told, [['at', 800, 0], ['curve', 200, 0.1]]);
});

test('a sweep ends with its layer at the latest', () => {
  assert.deepEqual(first({ freq: [800, 200], duration: 0.4, sweep: 2 }).frequency.told[1], ['curve', 200, 0.4]);
});

test('a sweep down to nothing stops short of it, which the browser can\'t reach', () => {
  assert.deepEqual(first({ freq: [800, 0], duration: 0.4 }).frequency.told[1], ['curve', 0.01, 0.4]);
});

test('vibrato wobbles the pitch as fast and as far as it says', () => {
  assert.deepEqual(wobble(first({ vibrato: { rate: 6, depth: 30 } }).frequency), { rate: 6, depth: 30, started: 0 });
});

test('vibrato is 20 Hz each way, 8 times a second, unless it says otherwise', () => {
  assert.deepEqual(wobble(first({ vibrato: {} }).frequency), { rate: 8, depth: 20, started: 0 });
});

/** The oscillator that modulates the pitch of the first, and how far it does. */
function modulator(recipe: Recipe) {
  const [depth] = first(recipe).frequency.from, [osc] = depth.from;
  return { osc, depth: depth.gain.told };
}

test('frequency modulation follows the pitch at its ratio, sweep and all', () => {
  const { osc } = modulator({ freq: [400, 100], duration: 0.2, fm: { ratio: 2, wave: 'square' } });
  assert.deepEqual([osc.type, osc.frequency.told], ['square', [['at', 800, 0], ['curve', 200, 0.2]]]);
});

test('frequency modulation with a pitch of its own keeps to that', () => {
  assert.deepEqual(modulator({ freq: 400, fm: { ratio: 2, freq: 30 } }).osc.frequency.told, [['at', 30, 0]]);
});

test('the depth of frequency modulation can go from one number to another', () => {
  assert.deepEqual(modulator({ duration: 0.2, fm: { depth: [500, 50] } }).depth, [['at', 500, 0], ['line', 50, 0.2]]);
});

// ---------------------------------------------------------------- noise

for (const wave of ['noise', 'pink', 'brown'] as const) {
  test(`${wave === 'noise' ? 'white' : wave} noise reads from a buffer of its own, over and over`, () => {
    const { audio, synth } = fakeAudio();
    synth.oneShot({ wave }, 0, 0, {});
    const [source] = audio.all('noise');
    assert.deepEqual([source.buffer === synth.noise[wave] as unknown, source.loop], [true, true]);
  });
}

test('each copy of a noise starts at another place in it', (t) => {
  let n = 0;
  t.mock.method(Math, 'random', () => (n++ % 10) / 10);
  const [a, b] = play({ wave: 'noise', unison: 2 }).audio.all('noise');
  assert.notEqual(a.offset, b.offset);
});

/** How loud a buffer is, on the whole. */
const loudness = (samples: Float32Array) => Math.sqrt(samples.reduce((sum, x) => sum + x * x, 0) / samples.length);
/** How much a sound changes from one sample to the next, for how loud it is: a hiss a lot, a rumble little. */
const hiss = (samples: Float32Array) => loudness(samples.map((x, i) => x - (samples[i - 1] ?? 0))) / loudness(samples);

test('pink and brown noise are as loud as each other', () => {
  const { pink, brown } = fakeAudio().synth.noise;
  for (const noise of [pink, brown]) assert.ok(Math.abs(loudness(noise.getChannelData(0)) - 0.4) < 0.001);
});

test('pink noise hisses less than white, and brown less than pink', () => {
  const { noise, pink, brown } = fakeAudio().synth.noise, [a, b, c] = [noise, pink, brown].map((buffer) => hiss(buffer.getChannelData(0)));
  assert.ok(a > b * 1.2 && b > c * 1.2, `${a}, ${b}, ${c}`);
});

test('there are two seconds of each noise', () => {
  assert.deepEqual(Object.values(fakeAudio().synth.noise).map((buffer) => buffer.duration), [2, 2, 2]);
});

// ---------------------------------------------------------------- loudness over time

test('a layer swells to its volume, holds it and fades out by its end', () => {
  const [told] = envelopes(play({ volume: 0.4, duration: 1, attack: 0.1, hold: 0.3 }, { at: 2 }).audio.nodes);
  assert.deepEqual(told, [['at', 0.0001, 2], ['curve', 0.4, 2.1], ['at', 0.4, 2.4], ['curve', 0.0001, 3]]);
});

test('a sound gets to the speakers', () => assert.equal(way(first({})).at(-1), 'speakers'));

for (const [what, time, end] of [['the time that its event says', 1.5, 1.5], ['half a second if its event says none', undefined, 0.5]] as const) {
  test(`a layer that lasts as long as its event takes ${what}`, () => near(play({ duration: 'time' }, { time }).end, end));
}

test('a layer too short for its swell is at its loudest halfway', () => {
  near(envelopes(play({ duration: 0.2, attack: 1 }).audio.nodes)[0][1][2], 0.1);
});

test('a layer that says when to fade out is at full volume until then', () => {
  const [told] = envelopes(play({ volume: 0.4, duration: 1, attack: 0.1, fadeOut: 0.3 }).audio.nodes);
  near(told[2][2], 0.7, 'the start of the fade');
});

test('a layer held for longer than it lasts still fades out by its end', () => {
  const [told] = envelopes(play({ duration: 0.5, attack: 0.1, hold: 9 }).audio.nodes);
  near(told[2][2], 0.49, 'the start of the fade');
  assert.equal(told[3][2], 0.5);
});

test('an event\'s intensity scales the volume', () => near(notes({ volume: 0.4 }, { intensity: 0.5 })[0].loud, 0.2));

test('a layer starts after its delay, and everything of it stops with it', () => {
  const { audio, end } = play({ delay: 0.5, duration: 0.2, vibrato: {} }, { at: 1 });
  near(end, 1.7);
  assert.equal(audio.all('oscillator').length, 2);
  for (const osc of audio.all('oscillator')) { assert.equal(osc.started, 1.5); near(osc.stopped!, 1.72); }
});

test('tremolo wobbles the volume between full and as much less as its depth', () => {
  const [osc] = play({ tremolo: { rate: 5, depth: 0.6 } }).audio.all('oscillator'), trembling = (osc.to[0] as FakeNode).to[0] as FakeNode;
  near(trembling.gain.value, 0.7, 'the middle');
  assert.deepEqual(wobble(trembling.gain), { rate: 5, depth: 0.3, started: 0 });
});

test('a repeated layer plays so many times, so far apart, each fainter than the last', () => {
  const all = notes({ volume: 0.4, repeat: { count: 3, every: 0.1, decay: 0.5 } });
  assert.equal(all.length, 3);
  all.forEach(({ at, loud }, i) => { near(at, i * 0.1, `the start of note ${i}`); near(loud, 0.4 * 0.5 ** i, `the volume of note ${i}`); });
});

test('jitter moves the repeats of a layer by up to its share of the time between them', (t) => {
  always(t, 1);
  near(notes({ repeat: { count: 2, every: 0.1, jitter: 0.5 } })[1].at, 0.15);
});

test('the repeats of a layer are off pitch by up to their detune, but not the first', (t) => {
  always(t, 1);
  assert.deepEqual(play({ repeat: { count: 2, detune: 40 } }).audio.all('oscillator').map((osc) => osc.detune.value), [0, 40]);
});

// ---------------------------------------------------------------- several at once, or in turn

test('the layers of a sound start together', () => {
  assert.deepEqual(notes({ layers: [{ volume: 0.1 }, { volume: 0.3 }] }), [{ at: 0, loud: 0.1 }, { at: 0, loud: 0.3 }]);
});

test('the parts of a sequence start one step after another', () => {
  assert.deepEqual(notes({ step: 0.25, sequence: [{}, {}, {}] }).map(({ at }) => at), [0, 0.25, 0.5]);
});

test('the parts of a sequence are 0.15 seconds apart unless it says otherwise', () => {
  assert.deepEqual(notes({ sequence: [{}, {}] }).map(({ at }) => at), [0, 0.15]);
});

test('a sequence ends when the last of its parts does', () => near(play({ step: 0.1, sequence: [{ duration: 1 }, { duration: 0.2 }] }).end, 1));

test('unison copies are spread over their cents and from side to side, and no louder together', () => {
  const { audio } = play({ unison: 3, spread: 20, width: 0.8 }), copies = audio.all('oscillator');
  assert.deepEqual(copies.map((osc) => osc.detune.value), [-10, 0, 10]);
  assert.deepEqual(copies.map((osc) => (osc.to[0] as FakeNode).pan.value), [-0.8, 0, 0.8]);
  near(audio.all('gain').find((g) => g.from.length === 3)!.gain.value, 1 / Math.sqrt(3), 'the volume of the mix');
});

test('there are at most 8 unison copies', () => assert.equal(play({ unison: 50 }).audio.all('oscillator').length, 8));

// ---------------------------------------------------------------- grit and colour

/** What a shaper makes of a wave at this height, from -1 to 1. */
const shaped = ({ curve }: FakeNode, x: number) => curve![Math.round((x + 1) / 2 * (curve!.length - 1))];
/** How many heights a wave can still have after it. */
const heights = ({ curve }: FakeNode) => new Set(curve).size;

test('drive makes the quiet parts of a wave louder and leaves its peaks', () => {
  const soft = first({ drive: 0.1 }, 'shaper'), hard = first({ drive: 1 }, 'shaper');
  near(shaped(hard, 1), 1, 'the peak');
  assert.ok(shaped(hard, 0.1) > shaped(soft, 0.1) && shaped(soft, 0.1) > 0.1, `${shaped(hard, 0.1)}, ${shaped(soft, 0.1)}`);
});

test('crush rounds the wave to so many bits', () => assert.deepEqual([2, 4].map((crush) => heights(first({ crush }, 'shaper'))), [5, 17]));

test('crush leaves silence silent and the peaks as they are', () => {
  const crushed = first({ crush: 2 }, 'shaper');
  assert.deepEqual([-1, 0, 1].map((x) => shaped(crushed, x) + 0), [-1, 0, 1]);
});

test('ring modulation multiplies the layer by an oscillator, as much of it as its mix', () => {
  const [osc] = play({ freq: 200, ring: { ratio: 3, mix: 0.7, wave: 'square' } }).audio.all('oscillator'), ring = (osc.to[0] as FakeNode).to[0] as FakeNode;
  const [depth] = ring.gain.from, [by] = depth.from;
  near(ring.gain.value, 0.3, 'what stays as it was');
  assert.deepEqual([depth.gain.value, by.type, by.frequency.told], [0.7, 'square', [['at', 600, 0]]]);
});

test('ring modulation with a pitch of its own keeps to that', () => {
  assert.deepEqual(play({ freq: 200, ring: { freq: 90 } }).audio.all('oscillator')[1].frequency.told, [['at', 90, 0]]);
});

test('a struck body rings at each of its pitches, narrow and made up for', () => {
  const bands = play({ wave: 'noise', resonate: { freqs: [300, 700], q: 50 } }).audio.all('filter');
  assert.deepEqual(bands.map((band) => [band.type, band.frequency.value, band.Q.value]), [['bandpass', 300, 50], ['bandpass', 700, 50]]);
  assert.equal(bands[0].to[0], bands[1].to[0]);
  near((bands[0].to[0] as FakeNode).gain.value, 5, 'the volume of both');
});

test('a struck body goes up and down with the pitch of its play', (t) => {
  always(t, 1);
  near(play({ detune: 1200, resonate: { freqs: [300] } }).audio.all('filter')[0].frequency.value, 600);
});

test('a filter has its kind, sharpness and sweep', () => {
  const filter = first({ duration: 0.5, filter: { type: 'highpass', freq: [3000, 500], q: 4, sweep: 0.2 } }, 'filter');
  assert.deepEqual([filter.type, filter.Q.value, filter.frequency.told], ['highpass', 4, [['at', 3000, 0], ['curve', 500, 0.2]]]);
});

test('a filter goes no higher than anybody hears', () => {
  assert.deepEqual(first({ filter: { freq: 50000 } }, 'filter').frequency.told, [['at', 20000, 0]]);
});

test('a filter\'s cutoff wobbles as fast and as far as it says', () => {
  assert.deepEqual(wobble(first({ filter: { lfo: { rate: 12, depth: 900 } } }, 'filter').detune), { rate: 12, depth: 900, started: 0 });
});

test('a layer goes through drive, crush, ring, body, filter and tremolo in that order', () => {
  const { audio } = play({ drive: 1, crush: 4, ring: {}, resonate: { freqs: [500] }, filter: {}, tremolo: {} });
  // (The copies' mix; two shapers; the ring; the body's filter and its volume; the filter; the tremolo, the envelope and the sound's own volume.)
  assert.deepEqual(way(audio.all('oscillator')[0]).slice(0, 10), ['gain', 'shaper', 'shaper', 'gain', 'filter', 'gain', 'filter', 'gain', 'gain', 'gain']);
  assert.deepEqual(audio.all('shaper').map(heights).map((n) => n > 100), [true, false], 'drive before crush');
});

// ---------------------------------------------------------------- where it comes from

test('a sound comes from the side it is played on', () => assert.equal(play({}, { pan: -0.4 }).out.pan.value, -0.4));

test('a layer can be to one side within its sound', () => {
  const { audio, out } = play({ layers: [{ pan: 0.5 }, {}] });
  assert.deepEqual(audio.all('panner').filter((p) => p !== out).map((p) => p.pan.value), [0.5]);
});

test('a layer is all the way to one side at most', () => assert.equal(play({ layers: [{ pan: 7 }] }).audio.all('panner')[1].pan.value, 1));

const ECHO = { reverb: { seconds: 0.5, damping: 200, send: 0.2, volume: 0.9 } };
/** How much of a sound goes to the echo: null if nothing is connected to it. */
function echoOf(recipe: Recipe): number | null {
  const { audio, synth } = fakeAudio(ECHO);
  synth.oneShot(recipe, 0, 0, {});
  return audio.all('echo')[0].from[0]?.gain.value ?? null;
}

test('a sound sends as much to the echo as its recipe says', () => assert.equal(echoOf({ reverb: 0.6 }), 0.6));
test('a sound that says nothing of echo sends what the settings say', () => assert.equal(echoOf({}), 0.2));
test('a sound with an echo of 0 has none', () => assert.equal(echoOf({ reverb: 0 }), null));

test('the echo is as loud and as long as the settings say, and dies away', () => {
  const [echo] = fakeAudio(ECHO).audio.all('echo'), heard = echo.buffer!.getChannelData(0), loudest = (part: Float32Array) => Math.max(...part.map(Math.abs));
  assert.equal(echo.buffer!.duration, 0.5);
  assert.equal((echo.to[0] as FakeNode).gain.value, 0.9);
  assert.ok(loudest(heard.slice(0, 200)) > 5 * loudest(heard.slice(400)), 'the end is fainter');
});

// ---------------------------------------------------------------- each play is a little different

test('each play is off by up to its share of pitch, volume and filter', (t) => {
  always(t, 1);
  const { audio } = play({ volume: 0.4, filter: { freq: 1000 } }, { vary: { pitch: 0.1, volume: 0.5, filter: 0.2 } });
  near(audio.all('oscillator')[0].detune.value, 1200 * Math.log2(1.1), 'the pitch, in cents');
  near(envelopes(audio.nodes)[0][1][1], 0.6, 'the volume');
  near(audio.all('filter')[0].frequency.told[0][1], 1200, 'the cutoff');
});

test('a recipe\'s own variation goes before that of the settings', (t) => {
  always(t, 1);
  near(notes({ volume: 0.4, vary: false }, { vary: { volume: 0.5 } })[0].loud, 0.4);
});

test('all layers of one play are off pitch by the same', (t) => {
  let n = 0;
  t.mock.method(Math, 'random', () => (n = (n + 0.37) % 1));
  const [a, b] = play({ detune: 30, layers: [{}, {}] }).audio.all('oscillator').map((osc) => osc.detune.value);
  assert.ok(a !== 0 && a === b, `${a}, ${b}`);
});

// ---------------------------------------------------------------- sounds that go on

test('a loop starts every layer at its own volume, and stops none of them', () => {
  const audio = playLoop({ layers: [{ volume: 0.3 }, { volume: 0.05, tremolo: {} }] }, { at: 2 }), sources = audio.all('oscillator');
  assert.deepEqual(sources.map((osc) => [osc.started, osc.stopped]), [[2, null], [2, null], [2, null]]);
  assert.deepEqual([0.3, 0.05].map((volume) => audio.all('gain').some((g) => g.gain.value === volume)), [true, true]);
});

test('a loop for a small ship sounds higher, its filter and its vibrato too', () => {
  const audio = playLoop({ freq: 100, vibrato: { depth: 10 }, filter: { freq: 500 } }, { pitch: 2 }), [osc] = audio.all('oscillator');
  assert.deepEqual([osc.frequency.told[0][1], wobble(osc.frequency).depth, audio.all('filter')[0].frequency.told[0][1]], [200, 20, 1000]);
});

test('a loop for a small ship has its modulation, its ring and its body higher too', () => {
  const audio = playLoop({ freq: 100, fm: { ratio: 2, depth: 50 }, ring: { ratio: 3 }, resonate: { freqs: [300] } }, { pitch: 2 }), [osc, fm, ring] = audio.all('oscillator');
  assert.deepEqual([fm, ring].map((of) => of.frequency.told[0][1]), [400, 600]);
  assert.equal(osc.frequency.from[0].gain.told[0][1], 100, 'how far the modulation goes');
  assert.equal(audio.all('filter')[0].frequency.value, 600);
});

test('a loop stays at the first pitch of a sweep, as it has no end', () => {
  assert.deepEqual(playLoop({ freq: [300, 100], sweep: 0.5 }).all('oscillator')[0].frequency.told, [['at', 300, 0]]);
});

test('every layer of a loop gets to the speakers', () => {
  for (const osc of playLoop({ layers: [{}, { pan: 0.5 }] }).all('oscillator')) assert.equal(way(osc).at(-1), 'speakers');
});

test('a loop begins silent and hands over all its sources, to be faded in and stopped', () => {
  const { synth } = fakeAudio(), { node, sources } = synth.startLoop({ layers: [{ vibrato: {} }, {}] }, 0, 1);
  assert.deepEqual([node.gain.value, sources.length], [0, 3]);
});

test('a layer of a loop can be to one side', () => assert.ok(playLoop({ layers: [{ pan: -0.5 }] }).all('panner').some((p) => p.pan.value === -0.5)));

// ---------------------------------------------------------------- the whole

/** What everything goes through on its way to the speakers. */
const whole = (master: Parameters<typeof fakeAudio>[0]) => { const { audio, synth } = fakeAudio(master); return { audio, kinds: way(synth.dry as unknown as FakeNode) }; };

test('everything loses its harshest highs, gains bass and is kept from clipping, in that order', () => {
  const { audio, kinds } = whole({ lowpass: 7000, bassBoost: 3, compressor: true });
  assert.deepEqual(kinds, ['filter', 'filter', 'compressor', 'speakers']);
  const [highs, bass] = ['lowpass', 'lowshelf'].map((type) => audio.all('filter').find((f) => f.type === type)!);
  assert.deepEqual([highs.frequency.value, bass.gain.value, highs.to[0] === bass], [7000, 3, true]);
});

test('without any of those a sound goes straight to the speakers', () => assert.deepEqual(whole({}).kinds, ['speakers']));
