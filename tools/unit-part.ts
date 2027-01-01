#!/usr/bin/env node
// Run one part of the unit and integration tests, for CI, which spreads them over several machines.
//
//   node tools/unit-part.ts 2 3     # the second of three parts
//   node tools/unit-part.ts times   # note the slow files again (about 4 minutes; do nothing else on the computer meanwhile)
//
// The files are dealt out by how long they take (tools/deal.ts), which is in unit/slow-files.json. One that isn't there counts
// as an ordinary one. A list that is out of date only makes the parts less even: every file still runs.
//
// Within a part the slowest files start first. `node --test` goes by name, and a slow one near the end of the alphabet then
// runs on alone after the others. (To run tests by hand: tools/test.ts.)

import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { globSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { run } from 'node:test';
import { spec } from 'node:test/reporters';
import { noted, shareOf } from './deal.ts';

// (All in the folder this is run from, so that its test can give it a small one.)
const SLOW_FILES = 'unit/slow-files.json';
/** Runs on every machine: it checks that there is one for each part, and would be lost with its own. */
const ON_EACH = 'unit/ci.test.ts';
/** A file that takes at least this long is noted as slow. */
const SLOW_SECONDS = 5;
/** What an ordinary file takes. */
const ORDINARY_SECONDS = 2;
/** How many files run at once while they are timed: as many as on CI's machines, as they slow each other. */
const CI_CORES = 4;
/** After this many seconds the files still running are named and stopped: before CI stops the machine (`timeout-minutes`), which says nothing. */
const PATIENCE = 8 * 60;

/** The unit and integration tests, all that need no browser. */
export const TEST_FILES = '{unit,integration}/**/*.test.ts';
export const testFiles = (): string[] => globSync(TEST_FILES).sort();

/** Where the test files' processes leave the code that they compiled for each other. */
const COMPILED = join(import.meta.dirname, '../node_modules/.cache/node-compile');
/** That folder is emptied when it has more files than this. A run of all tests leaves about 4,000, and adds some hundreds each time, for what tests write in new folders. */
const MOST_COMPILED = 12_000;

/** Empties this folder if it holds more than `most` files. */
export function emptyIfFull(folder: string, most: number): void {
  const held = globSync('**', { cwd: folder, withFileTypes: true }).filter((f) => f.isFile()).length;
  if (held > most) rmSync(folder, { recursive: true, force: true, maxRetries: 5 }); // (another run may be writing there)
}

/** The environment of the test files' processes, which share the code they compile, as starting one is mostly compiling: with the whole game 1 s of
 *  the processor, or 0.5 s with this. Node compiles a changed file anew, and leaves this out by itself while it measures coverage. */
export function testEnv(): NodeJS.ProcessEnv {
  emptyIfFull(COMPILED, MOST_COMPILED);
  return { NODE_COMPILE_CACHE: COMPILED, ...process.env };
}

/** The files that part `part` (from 1) of `parts` runs, slowest first, given how many seconds the slow ones take. */
export const dealFiles = (
  files: string[],
  part: number,
  parts: number,
  slow = JSON.parse(readFileSync(SLOW_FILES, 'utf8')) as Record<string, unknown>,
): string[] => shareOf(files, (file) => noted(slow, file, ORDINARY_SECONDS), part, parts);

/** Runs these test files, starting them in this order, and prints them as `node --test` does. Did all pass, within so many seconds? */
async function runInOrder(files: string[], patience: number): Promise<boolean> {
  let passed = false;
  const stop = new AbortController(),
    running = new Set<string>();
  const tests = run({ files, concurrency: availableParallelism(), signal: stop.signal, env: testEnv() });
  // (These two come at once. The rest is held back until the files before it have ended.)
  tests.on('test:dequeue', ({ name, nesting }) => {
    if (!nesting && files.includes(name)) running.add(name);
  });
  tests.on('test:complete', ({ name, nesting }) => {
    if (!nesting) running.delete(name);
  });
  tests.on('test:summary', ({ file, success }) => {
    if (file === undefined) passed = success;
  }); // (each file has one too)
  const report = tests.compose(spec);
  report.pipe(process.stdout);
  const late = setTimeout(() => {
    console.error(`Stopped after ${patience} seconds, while running: ${[...running].join(', ')}`);
    stop.abort();
  }, patience * 1000);
  await once(report, 'end');
  clearTimeout(late);
  return passed;
}

/** Runs a file, and prints how many seconds it and all it started took: by the clock, and of the processor. */
const TIMED = 'TIMEFORMAT="%R %U %S"; time "$0" --test "$1" > /dev/null 2>&1';

/** How many seconds of one core that was, by what it printed. Waiting counts, as the core's place is taken, and so does each of several cores used at once. */
export function coreSeconds(printed: string): number {
  const [clock, user, system] = printed.trim().split(' ').map(Number);
  return Math.max(clock, user + system);
}

/** How many seconds of one core each file takes, with others beside it. */
async function timeFiles(files: string[]): Promise<Record<string, number>> {
  const left = [...files],
    env = testEnv(),
    took: Record<string, number> = {},
    failed: string[] = [];
  await Promise.all(
    Array.from({ length: CI_CORES }, async () => {
      for (let file = left.shift(); file && !failed.length; file = left.shift()) {
        const child = spawn('bash', ['-c', TIMED, process.execPath, file], {
          stdio: ['ignore', 'ignore', 'pipe'],
          env,
        });
        let said = '';
        child.stderr.on('data', (data) => {
          said += data;
        });
        const [code] = (await once(child, 'close')) as [number | null];
        if (code !== 0) failed.push(file);
        took[file] = coreSeconds(said);
      }
    }),
  );
  if (failed.length) throw new Error(`Failed, which says nothing about how long it takes: ${failed.join(', ')}`);
  return took;
}

if (import.meta.main && process.argv[2] === 'times') {
  const slow = Object.entries(await timeFiles(testFiles()))
    .filter(([, s]) => s >= SLOW_SECONDS)
    .sort(([, a], [, b]) => b - a);
  writeFileSync(
    SLOW_FILES,
    JSON.stringify(Object.fromEntries(slow.map(([file, s]) => [file, Math.round(s)])), null, 1) + '\n',
  );
  console.log(`Noted ${slow.length} slow files in ${SLOW_FILES}.`);
} else if (import.meta.main) {
  const [part, parts, patience = PATIENCE] = process.argv.slice(2).map(Number);
  const mine = Number.isInteger(part) && part >= 1 && part <= parts ? dealFiles(testFiles(), part, parts) : [];
  if (!mine.length) {
    console.error(
      'No such part. Usage: node tools/unit-part.ts <part> <parts> [seconds to wait]\n       node tools/unit-part.ts times',
    );
    process.exit(1);
  }
  process.exitCode = (await runInOrder([...new Set([...mine, ON_EACH])], patience)) ? 0 : 1;
}
