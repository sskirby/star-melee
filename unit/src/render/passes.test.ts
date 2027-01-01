// How several things are drawn together into the smoothed buffer (src/render/passes.ts). That it works on a real GL: e2e/render/draw-cost.spec.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { drawTogether, frameBuffer } from '../../../src/render/passes.ts';

test('only the last thing drawn together has the smoothed buffer resolved', () => {
  const buffer = frameBuffer(true),
    samples: number[] = [],
    draw = () => samples.push(buffer.samples);
  drawTogether(buffer, [draw, draw, draw]);
  assert.deepEqual(samples, [0, 0, 4]); // (three.js resolves a buffer that has samples)
});

test('the buffer is as smooth as before after something that could not be drawn', () => {
  const buffer = frameBuffer(true);
  const fails = () => {
    throw new Error('no such shape');
  };
  assert.throws(() => drawTogether(buffer, [fails, () => {}]), /no such shape/);
  assert.equal(buffer.samples, 4);
});
