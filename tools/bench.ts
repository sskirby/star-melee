#!/usr/bin/env node
// How long one simulation step takes. Flies AI-vs-AI fights with no graphics,
// the way the saved-fight test does, timing the step and the AI separately.
// Run it before and after a change to the simulation: the times say whether it
// got slower, and the hash says whether any fight played out differently.
//
//   node tools/bench.ts            # 1800 steps per fight, 5 timed runs
//   node tools/bench.ts 600 3      # 600 steps per fight, 3 timed runs
//
// Times move by about a tenth from run to run on a busy machine, so compare
// several runs, taken turn about, before believing a small difference.

import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { performance, PerformanceObserver } from 'node:perf_hooks';
import v8 from 'node:v8';
import { loadConfig } from '../src/config.ts';
import { World } from '../src/sim.ts';
import { AIPilot } from '../src/ai.ts';
import { hashWorld } from '../src/netstate.ts';
import type { ReadJson } from '../src/types.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readJson: ReadJson = async (p) => JSON.parse(await readFile(path.join(root, p), 'utf8'));

const STEPS = Number(process.argv[2]) || 1800;
const RUNS = Number(process.argv[3]) || 5;

const { game, ships } = loadConfig(readJson);
// Every ship against the next three in the roster, so each appears in six fights.
const fights: [number, number][] = [];
for (let i = 0; i < ships.length; i++) for (const k of [1, 2, 3]) fights.push([i, (i + k) % ships.length]);

interface Pass { stepMs: number; aiMs: number; steps: number; hash: number; each: number[]; things: number; mostThings: number }

/** Fly every fight once. `keepEach` also records each step's time, for the percentiles. */
function flyAll(keepEach: boolean): Pass {
  const out: Pass = { stepMs: 0, aiMs: 0, steps: 0, hash: 0, each: [], things: 0, mostThings: 0 };
  for (const [i, j] of fights) {
    const world = new World(game, [ships[i], ships[j]], { seed: 5000 + i * 31 + j });
    const pilots = world.ships.map((s) => new AIPilot(world, s));
    for (let t = 0; t < STEPS; t++) {
      const t0 = performance.now();
      const inputs = pilots.map((p) => p.update());
      const t1 = performance.now();
      world.step(inputs);
      const t2 = performance.now();
      world.events.length = 0;
      out.aiMs += t1 - t0; out.stepMs += t2 - t1; out.steps++;
      if (keepEach) out.each.push(t2 - t0);
      const things = world.ships.length + world.projectiles.length + world.drones.length + world.asteroids.length;
      out.things += things;
      if (things > out.mostThings) out.mostThings = things;
    }
    out.hash = (Math.imul(out.hash, 31) + hashWorld(world)) >>> 0;
  }
  return out;
}

const allocated = () => (v8.getHeapStatistics() as unknown as { total_allocated_bytes: number }).total_allocated_bytes;

flyAll(false); // warm up, so the timed runs measure optimized code

let collections = 0, collectMs = 0, longestCollect = 0;
new PerformanceObserver((list) => {
  for (const e of list.getEntries()) { collections++; collectMs += e.duration; longestCollect = Math.max(longestCollect, e.duration); }
}).observe({ entryTypes: ['gc'] });

const before = allocated();
const stepUs: number[] = [], aiUs: number[] = [];
let last = flyAll(RUNS === 1);
for (let r = 0; ; r++) {
  stepUs.push((last.stepMs / last.steps) * 1000);
  aiUs.push((last.aiMs / last.steps) * 1000);
  if (r === RUNS - 1) break;
  last = flyAll(r === RUNS - 2);
}
const bytesPerStep = (allocated() - before) / (RUNS * last.steps);
await new Promise((r) => setTimeout(r, 20)); // let the last collections be reported

const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
const spread = (a: number[]) => Math.sqrt(mean(a.map((x) => (x - mean(a)) ** 2)));
const sorted = last.each.sort((a, b) => a - b);
const at = (fraction: number) => (sorted[Math.floor(sorted.length * fraction)] * 1000).toFixed(1);
const frame = 1e6 / 60, perFrame = Math.round(1 / (game.physics.timestep * 60));

console.log(`node ${process.version}: ${fights.length} fights x ${STEPS} steps = ${last.steps} steps a run, ${RUNS} runs after a warm-up`);
console.log(`step      ${mean(stepUs).toFixed(2)} us  (sd ${spread(stepUs).toFixed(2)}, min ${Math.min(...stepUs).toFixed(2)}, max ${Math.max(...stepUs).toFixed(2)})`);
console.log(`AI        ${mean(aiUs).toFixed(2)} us a step, both pilots  (sd ${spread(aiUs).toFixed(2)})`);
console.log(`step+AI   p50 ${at(0.5)}  p99 ${at(0.99)}  p99.9 ${at(0.999)}  slowest ${(sorted[sorted.length - 1] * 1000).toFixed(1)} us (last run)`);
console.log(`a frame   ${perFrame} steps = ${(((mean(stepUs) + mean(aiUs)) * perFrame * 100) / frame).toFixed(2)}% of a 60 fps frame`);
console.log(`memory    ${bytesPerStep.toFixed(0)} bytes a step (this script's own arrays included); ${collections} collections, ${collectMs.toFixed(0)} ms in all, longest ${longestCollect.toFixed(2)} ms`);
console.log(`world     ${(last.things / last.steps).toFixed(1)} things a step, most ${last.mostThings}`);
console.log(`hash      ${last.hash.toString(16).padStart(8, '0')}  (changes when any fight plays out differently)`);
