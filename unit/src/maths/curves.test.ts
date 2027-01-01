// The shapes behind fades, pulses and smooth following (src/maths/curves.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  approach,
  clamp01,
  drain,
  flicker,
  lerp,
  quickening,
  rampDown,
  rampUp,
  shareClosed,
  wave,
} from '../../../src/maths/curves.ts';
import { FULL_TURN } from '../../../src/maths/angles.ts';
import { near } from '../../support/helpers.ts';

/** That two numbers are the same, but for rounding. */
const same = (a: number, b: number) => near(a, b, 1e-9);

test('lerp goes part of the way between two values', () => {
  assert.deepEqual([lerp(10, 20, 0), lerp(10, 20, 0.5), lerp(10, 20, 1)], [10, 15, 20]);
});

test('clamp01 keeps a value within 0 to 1', () => {
  assert.deepEqual([clamp01(-0.2), clamp01(0.3), clamp01(7)], [0, 0.3, 1]);
});

test('a ramp up rises in a straight line and then holds', () => {
  assert.deepEqual([rampUp(0, 2), rampUp(1, 2), rampUp(5, 2)], [0, 0.5, 1]);
});

test('a ramp down falls in a straight line and then holds', () => {
  assert.deepEqual([rampDown(0, 2), rampDown(1, 2), rampDown(5, 2)], [1, 0.5, 0]);
});

test('a wave swings between -1 and 1, once every full turn of rate times time', () => {
  same(wave(0, 3), 0);
  same(wave(1, FULL_TURN / 4), 1); // a quarter of the way round: the top of the swing
  same(wave(1, (FULL_TURN * 3) / 4), -1); // three quarters: the bottom
  same(wave(0, 3, FULL_TURN / 4), 1); // a phase starts it part-way through
  same(wave(2.5, 4), wave(2.5 + FULL_TURN / 4, 4)); // and it repeats
});

test('a flicker jumps about between 0 and 1, a new value 60 times a second', () => {
  const seen = Array.from({ length: 600 }, (_, i) => flicker((i + 0.5) / 60));
  assert.ok(seen.every((v) => v >= 0 && v < 1));
  assert.ok(Math.min(...seen) < 0.05 && Math.max(...seen) > 0.95);
  near(seen.reduce((a, b) => a + b) / seen.length, 0.5, 0.05, 'the mean');
  assert.ok(new Set(seen).size > 590);
});

test('a flicker holds still when time does', () => assert.equal(flicker(3.001), flicker(3.002)));

test('a flicker differs from one phase to the next', () => assert.notEqual(flicker(3, 1), flicker(3, 2)));

test('a quickening pulse speeds up steadily from its first rate to its last', () => {
  const beats = (t: number) => quickening(t, 3, 1, 2) / FULL_TURN;
  same(beats(0), 0);
  same(beats(3), 4.5); // three seconds at 1.5 beats a second on average
  const rate = (t: number) => (beats(t + 0.001) - beats(t - 0.001)) / 0.002;
  same(rate(0), 1);
  same(rate(1.5), 1.5);
  same(rate(3), 2);
});

test('approach closes the same share of the gap however the time is cut up', () => {
  const oneStep = approach(0, 100, 3, 0.1);
  const twoSteps = approach(approach(0, 100, 3, 0.05), 100, 3, 0.05);
  same(oneStep, twoSteps);
  assert.ok(oneStep > 0 && oneStep < 100);
  same(oneStep, 100 * shareClosed(3, 0.1));
  assert.equal(approach(40, 40, 3, 0.1), 40);
});

test('drain runs a value down and stops at nothing', () => {
  assert.equal(drain(1, 0.25), 0.75);
  assert.equal(drain(0.1, 0.25), 0);
});
