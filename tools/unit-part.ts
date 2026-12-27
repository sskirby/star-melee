#!/usr/bin/env node
// Run one part of the unit tests, for CI, which spreads them over several machines.
//
//   node tools/unit-part.ts 2 3     # the second of three parts
//   node tools/unit-part.ts times   # note the slow files again (about 4 minutes; do nothing else on the computer meanwhile)
//
// The files are dealt out by how long they take (tools/deal.ts), which is in test/slow-files.json. One that isn't there counts
// as an ordinary one. A list that is out of date only makes the parts less even: every file still runs.
//
// Within a part the slowest files start first. `node --test` goes by name, and a slow one near the end of the alphabet then
// runs on alone after the others. (To run tests by hand: tools/test.ts.)

import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { globSync, readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { run } from 'node:test';
import { spec } from 'node:test/reporters';
import { fileURLToPath } from 'node:url';
import { noted, shareOf } from './deal.ts';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SLOW_FILES = new URL('../test/slow-files.json', import.meta.url);
/** A file that takes at least this long is noted as slow. */
const SLOW_SECONDS = 5;
/** What an ordinary file takes. */
const ORDINARY_SECONDS = 2;
/** How many files run at once while they are timed: as many as on CI's machines, as they slow each other. */
const CI_CORES = 4;

/** All the files with unit tests. */
export const unitFiles = (): string[] => globSync('test/*.test.ts', { cwd: ROOT }).sort();

/** The files that part `part` (from 1) of `parts` runs, slowest first, given how many seconds the slow ones take. */
export const dealFiles = (files: string[], part: number, parts: number, slow = JSON.parse(readFileSync(SLOW_FILES, 'utf8')) as Record<string, unknown>): string[] =>
  shareOf(files, (file) => noted(slow, file, ORDINARY_SECONDS), part, parts);

/** Runs these test files, starting them in this order, and prints them as `node --test` does. Did all pass? */
export async function runInOrder(files: string[]): Promise<boolean> {
  let passed = false;
  const tests = run({ cwd: ROOT, files, concurrency: availableParallelism() });
  tests.on('test:summary', ({ file, success }) => { if (file === undefined) passed = success; }); // (each file has one too)
  const report = tests.compose(spec);
  report.pipe(process.stdout);
  await once(report, 'end');
  return passed;
}

/** How many seconds each file takes, with others beside it. */
async function timeFiles(files: string[]): Promise<Record<string, number>> {
  const left = [...files], took: Record<string, number> = {};
  await Promise.all(Array.from({ length: CI_CORES }, async () => {
    for (let file = left.shift(); file; file = left.shift()) {
      const start = performance.now();
      const [code] = await once(spawn(process.execPath, ['--test', file], { cwd: ROOT, stdio: 'ignore' }), 'exit') as [number | null];
      if (code !== 0) throw new Error(`${file} fails, which says nothing about how long it takes`);
      took[file] = (performance.now() - start) / 1000;
    }
  }));
  return took;
}

if (import.meta.main && process.argv[2] === 'times') {
  const slow = Object.entries(await timeFiles(unitFiles())).filter(([, s]) => s >= SLOW_SECONDS).sort(([, a], [, b]) => b - a);
  writeFileSync(SLOW_FILES, JSON.stringify(Object.fromEntries(slow.map(([file, s]) => [file, Math.round(s)])), null, 1) + '\n');
  console.log(`Noted ${slow.length} slow files in test/slow-files.json.`);
} else if (import.meta.main) {
  const [part, parts] = process.argv.slice(2).map(Number);
  if (!(part >= 1 && part <= parts)) {
    console.error('Usage: node tools/unit-part.ts <part> <parts>\n       node tools/unit-part.ts times');
    process.exit(1);
  }
  process.exitCode = await runInOrder(dealFiles(unitFiles(), part, parts)) ? 0 : 1;
}
