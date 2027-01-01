// The glow of a hull that is hit (src/render/fx/hit-flash.ts).
import '../../../support/chance.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HitGlow } from '../../../../src/render/fx/hit-flash.ts';

const TICK = 1 / 60;
/** The glow's level at each frame of `seconds`, with these hits (frame -> damage) and a beam of 5 crew a second held until frame `beamEnds`. */
function glowOver(seconds: number, hits: Record<number, number>, beamEnds = 0, byBeam = beamEnds > 0): number[] {
  const glow = new HitGlow(),
    levels: number[] = [];
  for (let i = 0; i < seconds / TICK; i++) {
    if (hits[i]) glow.hit(hits[i], byBeam);
    levels.push(glow.level);
    glow.update(TICK, i < beamEnds ? 5 : 0);
  }
  return levels;
}

test('one hit lights the hull for about an eighth of a second, brighter the harder it is', () => {
  const light = glowOver(0.5, { 0: 1 }),
    hard = glowOver(0.5, { 0: 6 });
  assert.ok(light[0] > 0.3 && hard[0] === 1 && light[0] < hard[0]);
  for (const lit of [light, hard]) assert.ok(lit[6] > 0 && lit[8] < 1e-6, `lit until 0.12 s: ${lit.slice(0, 10)}`);
});

test('a volley landing all at once is one flash, not a held beam', () => {
  const glow = new HitGlow();
  for (let i = 0; i < 3; i++) glow.hit(1);
  for (let i = 0; i < 8; i++) glow.update(TICK);
  assert.ok(glow.level < 1e-6, `${glow.level}`);
});

/** A hit every 12 frames, as the Zealot Lantern's projector burns: 5 crew a second. */
const beamHits = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [i * 12, 1]));

test('a held beam makes the hull glow steadily rather than flicker, and the glow goes out with the beam', () => {
  const levels = glowOver(3, beamHits, 110);
  const during = levels.slice(0, 110);
  assert.ok(Math.max(...during) - Math.min(...during) < 0.01, `${Math.min(...during)} to ${Math.max(...during)}`);
  assert.ok(during[0] > 0.3);
  assert.ok(levels[110 + 8] < 1e-6, `dark within an eighth of a second: ${levels.slice(110, 120)}`);
});

test('a beam that is still held but has slid off the ship stops lighting it', () => {
  const levels = glowOver(3, beamHits, 180); // the last hit is at frame 108
  assert.ok(levels[108 + 12] > 0.3 && levels[108 + 24] < 1e-6, `${levels.slice(108, 134)}`);
});

test('a shot that hits while a held beam misses is one short flash', () => {
  const levels = glowOver(1, { 0: 6 }, 60, false);
  assert.ok(levels[6] > 0 && levels[8] < 1e-6, `${levels.slice(0, 10)}`);
});

test('a hard hit still flashes above the steady glow', () => {
  const levels = glowOver(1, { 0: 1, 12: 1, 24: 6 }, 60);
  assert.ok(levels[24] === 1 && levels[23] < 0.5 && levels[36] < 0.5 && levels[36] > 0.3);
});
