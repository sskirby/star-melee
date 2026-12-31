// Sparks, exhaust and the like, given off by time passed (src/render/emission.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Emission } from '../../../src/render/emission.ts';

/** How many come out over `seconds` drawn at `fps`. */
function over(seconds: number, fps: number, rate: number): number {
  const e = new Emission();
  let n = 0;
  for (let i = 0; i < seconds * fps; i++) n += e.due(rate, 1 / fps);
  return n;
}

test('as many come out in the same time at any frame rate, slow ones included', () => {
  for (const fps of [10, 30, 60, 144, 240]) {
    const n = over(10, fps, 18);
    assert.ok(Math.abs(n - 180) <= 1, `${n} at ${fps} frames a second`);
  }
});

test('nothing comes out while no time passes, and what was part-way due still is afterwards', () => {
  const e = new Emission();
  assert.equal(e.due(10, 0.0625), 0);
  for (let i = 0; i < 1000; i++) assert.equal(e.due(10, 0), 0);
  assert.equal(e.due(10, 0.0625), 1);
});
