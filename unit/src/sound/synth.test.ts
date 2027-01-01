// What the synthesizer (src/sound/synth.ts) makes of each thing that a recipe can say, on a stand-in for the browser's audio. That
// the real one renders them all: e2e/sound/sound.spec.ts.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { fakeAudio, FakeNode, play, playLoop, sketch, ways, type FakeAudio, type FakeParam } from './fakes/audio.ts';
import type { Recipe } from '../../../src/config/sound-recipe.ts';
import { near } from '../../support/helpers.ts';

/** Whatever is drawn by chance comes out the same: 0 the least, 0.5 the middle, 1 the most. */
const always = (t: TestContext, value: number) => t.mock.method(Math, 'random', () => value);
/** Each draw is another number. */
function drawing(t: TestContext): void {
  let n = 0;
  t.mock.method(Math, 'random', () => (n = (n + 0.37) % 1));
}
/** That two numbers are the same, but for rounding. */
const same = (is: number, should: number, what = 'it') => near(is, should, 1e-6, what);
/** What wobbles a setting: how fast, and how far each way. */
function wobble(param: FakeParam) {
  const [depth] = param.from,
    [source] = depth.from;
  return { rate: source.frequency.value, depth: depth.gain.value, started: source.started };
}
/** What a sound goes through from this node to the speakers, where there is one way only. */
function way(node: FakeNode): FakeNode[] {
  const all = ways(node);
  assert.equal(all.length, 1, 'ways to the speakers');
  return all[0];
}
const kinds = (nodes: FakeNode[]) => nodes.map(({ kind }) => kind);
/** How far off pitch each oscillator is, in the order they were made. */
const detunes = (audio: FakeAudio) => audio.all('oscillator').map((osc) => osc.detune.value);
/** The node two on from a source: past the mix of its copies. */
const pastTheMix = (source: FakeNode) => (source.to[0] as FakeNode).to[0] as FakeNode;
/** The oscillator that rings the first of a sound with one layer. */
const ringer = (recipe: Recipe) => play(recipe).audio.all('oscillator')[1];
/** How far to a side each panner on its way puts it. */
const sides = (node: FakeNode) =>
  way(node)
    .filter(({ kind }) => kind === 'panner')
    .map(({ pan }) => pan.value);
/** The first node of a kind, of a sound with one layer. */
const first = (recipe: Recipe, kind = 'oscillator') => play(recipe).audio.all(kind)[0];
/** The envelope of each layer: the volume it is told, and when. */
const envelopes = (nodes: FakeNode[]) =>
  nodes.filter((n) => n.kind === 'gain' && n.gain.told.some(([how]) => how === 'curve')).map((n) => n.gain.told);
/** When each note of a sound starts, and how loud it gets. */
const notes = (recipe: Recipe, options = {}) =>
  envelopes(play(recipe, options).audio.nodes).map((told) => ({ at: told[0][2], loud: told[1][1] }));

// ---------------------------------------------------------------- pitch

test('a sound without a wave or a pitch is a sine of 440 Hz', () => {
  const osc = first({});
  assert.deepEqual([osc.type, osc.frequency.told], ['sine', [['at', 440, 0]]]);
});

test('an oscillator has the wave that its recipe says', () =>
  assert.equal(first({ wave: 'sawtooth' }).type, 'sawtooth'));

test('a pitch of two numbers sweeps from the first to the second over the whole layer', () => {
  assert.deepEqual(first({ freq: [800, 200], duration: 0.4 }).frequency.told, [
    ['at', 800, 0],
    ['curve', 200, 0.4],
  ]);
});

test('a sweep that is given a time gets there by then', () => {
  assert.deepEqual(first({ freq: [800, 200], duration: 0.4, sweep: 0.1 }).frequency.told, [
    ['at', 800, 0],
    ['curve', 200, 0.1],
  ]);
});

test('the time of a sweep counts from the start of its layer', () => {
  assert.deepEqual(first({ freq: [800, 200], delay: 1, duration: 0.4, sweep: 0.1 }).frequency.told, [
    ['at', 800, 1],
    ['curve', 200, 1.1],
  ]);
});

test('a sweep ends with its layer at the latest', () => {
  assert.deepEqual(first({ freq: [800, 200], duration: 0.4, sweep: 2 }).frequency.told[1], ['curve', 200, 0.4]);
});

test("a sweep down to nothing stops short of it, which the browser can't reach", () => {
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
  const [depth] = first(recipe).frequency.from,
    [osc] = depth.from;
  return { osc, depth: depth.gain.told };
}

test('frequency modulation follows a sweep of the pitch at its ratio', () => {
  const { osc } = modulator({ freq: [400, 100], duration: 0.2, fm: { ratio: 2, wave: 'square' } });
  assert.deepEqual(
    [osc.type, osc.frequency.told],
    [
      'square',
      [
        ['at', 800, 0],
        ['curve', 200, 0.2],
      ],
    ],
  );
});

test('frequency modulation sweeps as fast as the pitch', () => {
  assert.deepEqual(
    modulator({ freq: [400, 100], duration: 0.2, sweep: 0.05, fm: { ratio: 2 } }).osc.frequency.told[1],
    ['curve', 200, 0.05],
  );
});

test('frequency modulation can sweep between two pitches of its own', () => {
  assert.deepEqual(modulator({ freq: 400, duration: 0.2, fm: { freq: [30, 90] } }).osc.frequency.told, [
    ['at', 30, 0],
    ['curve', 90, 0.2],
  ]);
});

test('frequency modulation with a pitch of its own keeps to that', () => {
  assert.deepEqual(modulator({ freq: 400, fm: { ratio: 2, freq: 30 } }).osc.frequency.told, [['at', 30, 0]]);
});

test('the depth of frequency modulation can go from one number to another', () => {
  assert.deepEqual(modulator({ duration: 0.2, fm: { depth: [500, 50] } }).depth, [
    ['at', 500, 0],
    ['line', 50, 0.2],
  ]);
});

// ---------------------------------------------------------------- noise

for (const wave of ['noise', 'pink', 'brown'] as const) {
  test(`${wave === 'noise' ? 'white' : wave} noise reads from a buffer of its own, over and over`, () => {
    const { audio, synth } = fakeAudio();
    synth.oneShot({ wave }, 0, 0, {});
    const [source] = audio.all('noise');
    assert.deepEqual([source.buffer === (synth.noise[wave] as unknown), source.loop], [true, true]);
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
  for (const noise of [pink, brown]) near(loudness(noise.getChannelData(0)), 0.4, 0.001);
});

test('pink noise hisses less than white, and brown less than pink', () => {
  const { noise, pink, brown } = fakeAudio().synth.noise,
    [a, b, c] = [noise, pink, brown].map((buffer) => hiss(buffer.getChannelData(0)));
  assert.ok(a > b * 1.2 && b > c * 1.2, `${a}, ${b}, ${c}`);
});

test('noise goes up and down with the pitch of its play', (t) => {
  always(t, 1);
  assert.equal(play({ wave: 'noise', detune: 100 }).audio.all('noise')[0].detune.value, 100);
});

test('noise stays in bounds at the rate of a real browser', () => {
  for (const [name, buffer] of Object.entries(fakeAudio({}, 48000).synth.noise))
    assert.ok(
      buffer.getChannelData(0).every((x) => Math.abs(x) < 10),
      name,
    );
});

test('there are two seconds of each noise', () => {
  assert.deepEqual(
    Object.values(fakeAudio().synth.noise).map((buffer) => buffer.duration),
    [2, 2, 2],
  );
});

// ---------------------------------------------------------------- loudness over time

/** The envelope of a layer of a second that starts at 2 seconds. */
const held = () => envelopes(play({ volume: 0.4, duration: 1, attack: 0.1, hold: 0.3 }, { at: 2 }).audio.nodes)[0];
test('a layer swells from nothing to its volume in its attack', () =>
  assert.deepEqual(held().slice(0, 2), [
    ['at', 0.0001, 2],
    ['curve', 0.4, 2.1],
  ]));
test('a layer keeps its volume for as long as its hold', () => assert.deepEqual(held()[2], ['at', 0.4, 2.4]));
test('a layer has faded out by its end', () => assert.deepEqual(held()[3], ['curve', 0.0001, 3]));

test('a layer with a volume of 0 plays unheard', () => assert.ok(notes({ volume: 0 })[0].loud < 0.001));

test('a sound gets to the speakers', () => assert.equal(way(first({})).at(-1)!.kind, 'speakers'));

for (const [what, time, end] of [
  ['the time that its event says', 1.5, 1.5],
  ['half a second if its event says none', undefined, 0.5],
] as const) {
  test(`a layer that lasts as long as its event takes ${what}`, () =>
    same(play({ duration: 'time' }, { time }).end, end));
}

test('a layer too short for its swell is at its loudest halfway', () => {
  same(envelopes(play({ duration: 0.2, attack: 1 }).audio.nodes)[0][1][2], 0.1);
});

test('a layer that says when to fade out is at full volume until then', () => {
  const [told] = envelopes(play({ volume: 0.4, duration: 1, attack: 0.1, fadeOut: 0.3 }).audio.nodes);
  same(told[2][2], 0.7, 'the start of the fade');
  assert.equal(told[2][1], 0.4);
});

test('a layer held for longer than it lasts still fades out by its end', () => {
  const [told] = envelopes(play({ duration: 0.5, attack: 0.1, hold: 9 }).audio.nodes);
  same(told[2][2], 0.49, 'the start of the fade');
  assert.equal(told[3][2], 0.5);
});

test("an event's intensity scales the volume", () => same(notes({ volume: 0.4 }, { intensity: 0.5 })[0].loud, 0.2));

test('a layer starts after its delay, and everything of it stops with it', () => {
  const layer = { delay: 0.5, duration: 0.2 },
    { audio, end } = play(
      {
        layers: [
          { ...layer, vibrato: {} },
          { ...layer, wave: 'noise' },
        ],
      },
      { at: 1 },
    );
  same(end, 1.7);
  const sources = [...audio.all('oscillator'), ...audio.all('noise')];
  assert.equal(sources.length, 3);
  for (const source of sources) {
    assert.equal(source.started, 1.5);
    same(source.stopped!, 1.72);
  }
});

test('tremolo wobbles the volume between full and as much less as its depth', () => {
  const [osc] = play({ tremolo: { rate: 5, depth: 0.6 } }).audio.all('oscillator'),
    trembling = pastTheMix(osc);
  same(trembling.gain.value, 0.7, 'the middle');
  assert.deepEqual(wobble(trembling.gain), { rate: 5, depth: 0.3, started: 0 });
});

/** A layer that plays three times, each half as loud. */
const thrice = () => notes({ volume: 0.4, repeat: { count: 3, every: 0.1, decay: 0.5 } });
test('a repeated layer plays as often as it says', () => assert.equal(thrice().length, 3));
test('the repeats of a layer start as far apart as it says', () =>
  thrice().forEach(({ at }, i) => same(at, i * 0.1, `the start of note ${i}`)));
test('each repeat of a layer is fainter by its decay', () =>
  thrice().forEach(({ loud }, i) => same(loud, 0.4 * 0.5 ** i, `the volume of note ${i}`)));

// What is drawn by chance goes as far one way as the other: at the least that can be drawn, a bit above it, and at the most.
for (const [draw, off] of [
  [0, -1],
  [0.25, -0.5],
  [1, 1],
] as const) {
  test(`jitter moves a repeat by ${off} of its share of the time between two when chance draws ${draw}`, (t) => {
    always(t, draw);
    same(notes({ repeat: { count: 2, every: 0.1, jitter: 0.5 } })[1].at, 0.1 + 0.05 * off);
  });

  test(`a repeat, but not the first note, is off pitch by ${off} of its detune when chance draws ${draw}`, (t) => {
    always(t, draw);
    assert.deepEqual(detunes(play({ repeat: { count: 2, detune: 40 } }).audio), [0, 40 * off]);
  });

  test(`a play is off pitch by ${off} of its recipe's detune when chance draws ${draw}`, (t) => {
    always(t, draw);
    same(first({ detune: 30 }).detune.value, 30 * off);
  });

  test(`a play is louder by ${off} of its variation when chance draws ${draw}`, (t) => {
    always(t, draw);
    same(notes({ volume: 0.4 }, { vary: { volume: 0.5 } })[0].loud, 0.4 * (1 + 0.5 * off));
  });
}

// ---------------------------------------------------------------- several at once, or in turn

test('the layers of a sound start together', () => {
  assert.deepEqual(notes({ layers: [{ volume: 0.1 }, { volume: 0.3 }] }), [
    { at: 0, loud: 0.1 },
    { at: 0, loud: 0.3 },
  ]);
});

test('the parts of a sequence start one step after another', () => {
  assert.deepEqual(
    notes({ step: 0.25, sequence: [{}, {}, {}] }).map(({ at }) => at),
    [0, 0.25, 0.5],
  );
});

test('the parts of a sequence are 0.15 seconds apart unless it says otherwise', () => {
  assert.deepEqual(
    notes({ sequence: [{}, {}] }).map(({ at }) => at),
    [0, 0.15],
  );
});

test('every part of a sequence is as loud as its event is intense', () => {
  assert.deepEqual(
    notes({ sequence: [{ volume: 0.4 }, { volume: 0.2 }] }, { intensity: 0.5 }).map(({ loud }) => loud),
    [0.2, 0.1],
  );
});

test('every part of a sequence is off pitch by the same', (t) => {
  drawing(t);
  const [a, b] = detunes(play({ detune: 30, sequence: [{}, {}] }).audio);
  assert.ok(a !== 0 && a === b, `${a}, ${b}`);
});

for (const [which, first, second, end] of [
  ['first', 1, 0.2, 1],
  ['last', 0.2, 1, 1.1],
] as const) {
  test(`a sequence lasts until all its parts have ended, when its ${which} goes on for longest`, () => {
    same(play({ step: 0.1, sequence: [{ duration: first }, { duration: second }] }).end, end);
  });
}

/** Three copies of one layer. */
const three = () => play({ unison: 3, spread: 20, width: 0.8 }).audio.all('oscillator');
test('unison copies are detuned across their spread', () =>
  assert.deepEqual(
    three().map((osc) => osc.detune.value),
    [-10, 0, 10],
  ));
test('unison copies are spread from side to side', () =>
  assert.deepEqual(
    three().map((osc) => sides(osc)[0]),
    [-0.8, 0, 0.8],
  ));
test('unison copies are no louder together than one', () => {
  for (const osc of three())
    same(way(osc).find(({ kind }) => kind === 'gain')!.gain.value, 1 / Math.sqrt(3), 'the volume of the mix');
});
test('the modulation of each unison copy is detuned with it', () => {
  assert.deepEqual(detunes(play({ unison: 2, spread: 20, fm: {} }).audio), [-10, -10, 10, 10]);
});

test('there are at most 8 unison copies', () => assert.equal(play({ unison: 50 }).audio.all('oscillator').length, 8));

// ---------------------------------------------------------------- grit and colour

/** What a shaper makes of a wave at this height, from -1 to 1. */
const shaped = ({ curve }: FakeNode, x: number) => curve![Math.round(((x + 1) / 2) * (curve!.length - 1))];
/** How many heights a wave can still have after it. */
const heights = ({ curve }: FakeNode) => new Set(curve).size;

test('drive makes the quiet parts of a wave louder, and more of it louder still', () => {
  const at = (drive: number) => shaped(first({ drive }, 'shaper'), 0.1);
  assert.ok(at(0.1) > 0.15 && at(0.3) > 0.35 && at(1) > 0.8, `${at(0.1)}, ${at(0.3)}, ${at(1)}`);
});

test('drive leaves the peaks of a wave as high', () => same(shaped(first({ drive: 1 }, 'shaper'), 1), 1));

test('a layer with as much crush as another has drive is still crushed', () => {
  const { audio } = play({ layers: [{ drive: 4 }, { crush: 4 }] });
  assert.deepEqual(
    audio.all('shaper').map((shaper) => heights(shaper) === 17),
    [false, true],
  );
});

test('crush rounds the wave to so many bits', () =>
  assert.deepEqual(
    [2, 4].map((crush) => heights(first({ crush }, 'shaper'))),
    [5, 17],
  ));

test('crush leaves silence silent and the peaks as they are', () => {
  const crushed = first({ crush: 2 }, 'shaper');
  assert.deepEqual(
    [-1, 0, 1].map((x) => shaped(crushed, x) + 0),
    [-1, 0, 1],
  );
});

test('ring modulation multiplies the layer by an oscillator, as much of it as its mix', () => {
  const [osc] = play({ freq: 200, ring: { ratio: 3, mix: 0.7, wave: 'square' } }).audio.all('oscillator'),
    ring = pastTheMix(osc);
  const [depth] = ring.gain.from,
    [by] = depth.from;
  same(ring.gain.value, 0.3, 'what stays as it was');
  assert.deepEqual([depth.gain.value, by.type, by.frequency.told], [0.7, 'square', [['at', 600, 0]]]);
});

test('ring modulation follows the pitch as fast as that sweeps', () => {
  assert.deepEqual(ringer({ freq: [200, 100], sweep: 0.05, ring: { ratio: 2 } }).frequency.told, [
    ['at', 400, 0],
    ['curve', 200, 0.05],
  ]);
});

test('ring modulation can sweep between two pitches of its own', () => {
  assert.deepEqual(ringer({ duration: 0.2, ring: { freq: [90, 30] } }).frequency.told, [
    ['at', 90, 0],
    ['curve', 30, 0.2],
  ]);
});

test('ring modulation is off pitch with its layer', (t) => {
  always(t, 1);
  assert.deepEqual(detunes(play({ detune: 30, ring: {} }).audio), [30, 30]);
});

test('ring modulation with a pitch of its own keeps to that', () => {
  assert.deepEqual(ringer({ freq: 200, ring: { freq: 90 } }).frequency.told, [['at', 90, 0]]);
});

test('a struck body rings at each of its pitches, narrow and made up for', () => {
  const bands = play({ wave: 'noise', resonate: { freqs: [300, 700], q: 50 } }).audio.all('filter');
  assert.deepEqual(
    bands.map((band) => [band.type, band.frequency.value, band.Q.value]),
    [
      ['bandpass', 300, 50],
      ['bandpass', 700, 50],
    ],
  );
  assert.equal(bands[0].to[0], bands[1].to[0]);
  same((bands[0].to[0] as FakeNode).gain.value, 5, 'the volume of both');
});

test('a struck body goes up and down with the pitch of its play', (t) => {
  always(t, 1);
  same(play({ detune: 1200, resonate: { freqs: [300] } }).audio.all('filter')[0].frequency.value, 600);
});

test('a filter has the kind and the sharpness that it says', () => {
  const filter = first({ filter: { type: 'highpass', q: 4 } }, 'filter');
  assert.deepEqual([filter.type, filter.Q.value], ['highpass', 4]);
});

for (const [when, sweep, by] of [
  ['over the whole layer', undefined, 0.5],
  ['in the time it is given', 0.2, 0.2],
] as const) {
  test(`the cutoff of a filter sweeps ${when}`, () => {
    assert.deepEqual(first({ duration: 0.5, filter: { freq: [3000, 500], sweep } }, 'filter').frequency.told, [
      ['at', 3000, 0],
      ['curve', 500, by],
    ]);
  });
}

test('a filter goes no higher than anybody hears', () => {
  assert.deepEqual(first({ filter: { freq: 50000 } }, 'filter').frequency.told, [['at', 20000, 0]]);
});

test("a filter's cutoff wobbles as fast and as far as it says", () => {
  assert.deepEqual(wobble(first({ filter: { lfo: { rate: 12, depth: 900 } } }, 'filter').detune), {
    rate: 12,
    depth: 900,
    started: 0,
  });
});

test('a layer goes through drive, crush, ring, body, filter and tremolo in that order', () => {
  const { audio } = play({ drive: 1, crush: 4, ring: {}, resonate: { freqs: [500] }, filter: {}, tremolo: {} });
  // (The copies' mix; two shapers; the ring; the body's filter and its volume; the filter; the tremolo, the envelope and the sound's own volume.)
  assert.deepEqual(kinds(way(audio.all('oscillator')[0])).slice(0, 10), [
    'gain',
    'shaper',
    'shaper',
    'gain',
    'filter',
    'gain',
    'filter',
    'gain',
    'gain',
    'gain',
  ]);
  assert.deepEqual(
    audio
      .all('shaper')
      .map(heights)
      .map((n) => n > 100),
    [true, false],
    'drive before crush',
  );
});

// ---------------------------------------------------------------- where it comes from

test('a sound comes from the side it is played on', () =>
  assert.deepEqual(sides(play({}, { pan: -0.4 }).audio.all('oscillator')[0]), [-0.4]));

test('a layer can be to one side within its sound', () => {
  assert.deepEqual(
    play({ layers: [{ pan: 0.5 }, {}] }, { pan: 0.1 })
      .audio.all('oscillator')
      .map(sides),
    [[0.5, 0.1], [0.1]],
  );
});

for (const [side, pan, most] of [
  ['left', -7, -1],
  ['right', 7, 1],
] as const) {
  test(`a layer is all the way to the ${side} at most`, () => assert.deepEqual(sides(first({ pan })), [most, 0]));
}

/** All that can be done to the whole. */
const ALL = { lowpass: 7000, bassBoost: 3, compressor: true };
const ECHO = { reverb: { seconds: 0.5, damping: 200, send: 0.2, volume: 0.9 } };
/** How much of a sound reaches the echo, and so the speakers by that way: null if there is no such way. */
function echoOf(recipe: Recipe, loop = false): number | null {
  const { audio, synth } = fakeAudio(ECHO);
  if (loop) synth.startLoop(recipe, 0, 1);
  else synth.oneShot(recipe, 0, 0, {});
  const through = ways(audio.all('oscillator')[0]).find((nodes) => nodes.some(({ kind }) => kind === 'echo'));
  if (!through) return null;
  assert.equal(through.at(-1)!.kind, 'speakers');
  return through[through.findIndex(({ kind }) => kind === 'echo') - 1].gain.value;
}

for (const [what, loop] of [
  ['a sound', false],
  ['a loop', true],
] as const) {
  test(`${what} sends as much to the echo as its recipe says`, () => assert.equal(echoOf({ reverb: 0.6 }, loop), 0.6));
  test(`${what} that says nothing of echo sends what the settings say`, () => assert.equal(echoOf({}, loop), 0.2));
  test(`${what} with an echo of 0 has none`, () => assert.equal(echoOf({ reverb: 0 }, loop), null));
}

test('the echo goes through the bass boost and the like with everything else', () => {
  const [echo] = fakeAudio({ ...ECHO, ...ALL }).audio.all('echo');
  assert.deepEqual(kinds(way(echo)), ['gain', 'gain', 'filter', 'filter', 'compressor', 'speakers']);
});

test('there is no echo at all if the settings say so', () =>
  assert.deepEqual(fakeAudio({ reverb: false }).audio.all('echo'), []));

/** The echo's own node, with these settings. */
const echoing = (change = {}, rate?: number) =>
  fakeAudio({ reverb: { ...ECHO.reverb, ...change } }, rate).audio.all('echo')[0];
const samples = (echo: FakeNode) => echo.buffer!.getChannelData(0);

test('the echo is as loud as the settings say', () => assert.equal(way(echoing())[0].gain.value, 0.9));
test('the echo lasts as long as the settings say', () => assert.equal(echoing().buffer!.duration, 0.5));
test('the echo dies away', () =>
  assert.ok(loudness(samples(echoing()).slice(20, 200)) > 5 * loudness(samples(echoing()).slice(400))));

test('an echo that is damped lower is duller', () => {
  const [low, high] = [500, 8000].map((damping) => hiss(samples(echoing({ damping }, 44100))));
  assert.ok(low < high / 2, `${low}, ${high}`);
});

test('an echo loses its highs as it fades', () => {
  const heard = samples(echoing({ damping: 4000 }, 44100)),
    part = heard.length / 4;
  const [early, late] = [heard.slice(part * 0.2, part), heard.slice(part * 3, part * 3.8)].map(hiss);
  assert.ok(late < early * 0.8, `${early}, ${late}`);
});

// ---------------------------------------------------------------- each play is a little different

test('each play is off by up to its share of pitch, volume and filter', (t) => {
  always(t, 1);
  const { audio } = play({ volume: 0.4, filter: { freq: 1000 } }, { vary: { pitch: 0.1, volume: 0.5, filter: 0.2 } });
  same(audio.all('oscillator')[0].detune.value, 1200 * Math.log2(1.1), 'the pitch, in cents');
  same(envelopes(audio.nodes)[0][1][1], 0.6, 'the volume');
  same(audio.all('filter')[0].frequency.told[0][1], 1200, 'the cutoff');
});

for (const [what, vary, loud] of [
  ['own variation goes before that of the settings', { volume: 0.25 }, 0.5],
  ['lack of variation goes before what the settings say', false, 0.4],
] as const) {
  test(`a recipe's ${what}`, (t) => {
    always(t, 1);
    same(notes({ volume: 0.4, vary }, { vary: { volume: 0.5 } })[0].loud, loud);
  });
}

test('all layers of one play are off pitch by the same', (t) => {
  drawing(t);
  const [a, b] = detunes(play({ detune: 30, layers: [{}, {}] }).audio);
  assert.ok(a !== 0 && a === b, `${a}, ${b}`);
});

// ---------------------------------------------------------------- sounds that go on

test('a loop starts all that it is made of, and stops none of it', () => {
  const audio = playLoop({ layers: [{ wave: 'noise' }, { tremolo: {} }] }, { at: 2 });
  assert.deepEqual(
    [...audio.all('noise'), ...audio.all('oscillator')].map((source) => [source.started, source.stopped]),
    [
      [2, null],
      [2, null],
      [2, null],
    ],
  );
});

test('each layer of a loop has its own volume', () => {
  // (Past the mix of its copies.)
  assert.deepEqual(
    playLoop({ layers: [{ volume: 0.3 }, { volume: 0.05 }] })
      .all('oscillator')
      .map((osc) => way(osc)[1].gain.value),
    [0.3, 0.05],
  );
});

test('a loop for a small ship sounds higher, its filter and its vibrato too', () => {
  const audio = playLoop({ freq: 100, vibrato: { depth: 10 }, filter: { freq: 500 } }, { pitch: 2 }),
    [osc] = audio.all('oscillator');
  assert.deepEqual(
    [osc.frequency.told[0][1], wobble(osc.frequency).depth, audio.all('filter')[0].frequency.told[0][1]],
    [200, 20, 1000],
  );
});

test('a loop for a small ship has its modulation, its ring and its body higher too', () => {
  const audio = playLoop(
      { freq: 100, fm: { ratio: 2, depth: 50 }, ring: { ratio: 3 }, resonate: { freqs: [300] } },
      { pitch: 2 },
    ),
    [osc, fm, ring] = audio.all('oscillator');
  assert.deepEqual(
    [fm, ring].map((of) => of.frequency.told[0][1]),
    [400, 600],
  );
  assert.equal(osc.frequency.from[0].gain.told[0][1], 100, 'how far the modulation goes');
  assert.equal(audio.all('filter')[0].frequency.value, 600);
});

test('noise in a loop for a small ship is higher too', () =>
  assert.equal(playLoop({ wave: 'noise' }, { pitch: 2 }).all('noise')[0].playbackRate.value, 2));

test('the modulation of a loop stays as deep as it begins', () => {
  assert.deepEqual(playLoop({ fm: { depth: [50, 500] } }).all('oscillator')[0].frequency.from[0].gain.told, [
    ['at', 50, 0],
  ]);
});

test('a loop stays at the first pitch of a sweep, as it has no end', () => {
  assert.deepEqual(playLoop({ freq: [300, 100], sweep: 0.5 }).all('oscillator')[0].frequency.told, [['at', 300, 0]]);
});

test('every layer of a loop gets to the speakers', () => {
  assert.deepEqual(
    playLoop({ layers: [{}, { pan: 0.5 }] })
      .all('oscillator')
      .map((osc) => way(osc).at(-1)!.kind),
    ['speakers', 'speakers'],
  );
});

test('a loop begins silent and hands over all its sources, to be faded in and stopped', () => {
  const { synth } = fakeAudio(),
    { node, sources } = synth.startLoop({ layers: [{ vibrato: {} }, { wave: 'noise' }] }, 0, 1);
  assert.deepEqual([node.gain.value, sources.length], [0, 3]);
});

test('a layer of a loop can be to one side, and the loop with its ship to another', () => {
  const { audio, synth } = fakeAudio(),
    { pan } = synth.startLoop({ layers: [{ pan: -0.5 }, {}] }, 0, 1);
  pan.pan.value = 0.3;
  assert.deepEqual(audio.all('oscillator').map(sides), [[-0.5, 0.3], [0.3]]);
});

// ---------------------------------------------------------------- what a recipe leaves out, and what is too much

/** Do these two make the same sound, whatever is left out of one? */
const assertSoundsAlike = (t: TestContext, a: Recipe, b: Recipe) => {
  always(t, 0.75);
  assert.deepEqual(sketch(play(a).audio), sketch(play(b).audio));
};

const LEFT_OUT: [what: string, short: Recipe, full: Recipe][] = [
  ['a layer', {}, { wave: 'sine', freq: 440, volume: 0.2, duration: 0.2, attack: 0.005, delay: 0, hold: 0 }],
  ['a repeat', { repeat: { count: 3 } }, { repeat: { count: 3, every: 0.05, decay: 1, jitter: 0, detune: 0 } }],
  ['unison', { unison: 2 }, { unison: 2, spread: 15, width: 0.5 }],
  ['a struck body', { resonate: { freqs: [300] } }, { resonate: { freqs: [300], q: 40 } }],
  ['tremolo', { tremolo: {} }, { tremolo: { rate: 8, depth: 0.5 } }],
  ['frequency modulation', { freq: 300, fm: {} }, { freq: 300, fm: { wave: 'sine', ratio: 1, depth: 300 } }],
  ['a filter', { filter: {} }, { filter: { type: 'lowpass', freq: 1000, q: 1 } }],
  ["a filter's wobble", { filter: { lfo: {} } }, { filter: { lfo: { rate: 4, depth: 600 } } }],
  ['ring modulation', { ring: {} }, { ring: { wave: 'sine', ratio: 1.5, mix: 1 } }],
];
for (const [what, short, full] of LEFT_OUT)
  test(`${what} that says no more has the usual settings`, (t) => assertSoundsAlike(t, short, full));

const TOO_MUCH: [what: string, much: Recipe, most: Recipe][] = [
  ['more than 64 repeats are', { repeat: { count: 500 } }, { repeat: { count: 64 } }],
  ['tremolo deeper than 1 is', { tremolo: { depth: 5 } }, { tremolo: { depth: 1 } }],
  ["a ring's mix above 1 is", { ring: { mix: 5 } }, { ring: { mix: 1 } }],
  ['a unison wider than 1 is', { unison: 2, width: 5 }, { unison: 2, width: 1 }],
];
for (const [what, much, most] of TOO_MUCH) test(`${what} cut down to that`, (t) => assertSoundsAlike(t, much, most));

test('a layer of a loop has a volume of 0.1 unless it says otherwise', () =>
  assert.deepEqual(sketch(playLoop({})), sketch(playLoop({ volume: 0.1 }))));

// ---------------------------------------------------------------- the whole

/** What everything goes through on its way to the speakers. */
const whole = (master: Parameters<typeof fakeAudio>[0]) => way(fakeAudio(master).synth.dry as unknown as FakeNode);

test('everything goes through the lowpass, the bass boost and the compressor, in that order', () => {
  assert.deepEqual(
    whole(ALL).map(({ kind, type }) => type || kind),
    ['lowpass', 'lowshelf', 'compressor', 'speakers'],
  );
});

test('everything loses its harshest highs, gently', () => {
  const [{ frequency, Q }] = whole(ALL);
  assert.deepEqual([frequency.value, Q.value], [7000, 0.5]);
});

test('everything gains bass, below 200 Hz', () => {
  const [, { frequency, gain }] = whole(ALL);
  assert.deepEqual([frequency.value, gain.value], [200, 3]);
});

test('sounds that add up to too much are pressed to a quarter above -14 dB, quickly', () => {
  const { threshold, knee, ratio, attack, release } = whole(ALL)[2];
  assert.deepEqual(
    [threshold, knee, ratio, attack, release].map(({ value }) => value),
    [-14, 12, 4, 0.003, 0.2],
  );
});

test('without any of those a sound goes straight to the speakers', () =>
  assert.deepEqual(kinds(whole({})), ['speakers']));
