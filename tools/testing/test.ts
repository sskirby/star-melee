#!/usr/bin/env node
// Runs the unit and integration tests (`npm test`, `mise run test`), printing only what went wrong and a line of totals:
//
//   node tools/testing/test.ts                                     # all of them
//   node tools/testing/test.ts unit/src/sim/beam/beam.test.ts     # only these files
//   node tools/testing/test.ts unit/src/sim integration            # all in these folders
//   node tools/testing/test.ts --test-name-pattern="tractor beam"  # only these tests (an option needs its `=`)
//
// On CI (or with CI=1) it prints a line for each test too, which shows how long each took and is
// what tools/pull-requests/pr.ts reads. Node's own short format, `dot`, leaves out why a file didn't load.

import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { availableParallelism } from 'node:os';
import { globSync, statSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { TEST_FILES } from '../../unit/support/test-files.ts';
import { testEnv } from './unit-part.ts';

const args = process.argv.slice(2);
const options = args.filter((a) => a.startsWith('-')),
  files = args
    .filter((a) => !a.startsWith('-'))
    .map((path) =>
      statSync(path, { throwIfNoEntry: false })?.isDirectory() ? `${path.replace(/\/$/, '')}/**/*.test.ts` : path,
    );
const empty = files.find((path) => path.endsWith('/**/*.test.ts') && !globSync(path).length);
if (empty) {
  console.error(`No tests in ${empty.replace('/**/*.test.ts', '')}. (The browser tests run with \`mise run e2e\`.)`);
  process.exit(1);
}
const whole = !!process.env.CI;
// One file at a time for each core. By itself node leaves a core free, which here would stand idle: this process only waits.
const atOnce = `--test-concurrency=${availableParallelism()}`;
const child = spawn(
  process.execPath,
  ['--test', '--test-reporter=spec', atOnce, ...options, ...(files.length ? files : [TEST_FILES])],
  { stdio: ['inherit', whole ? 'inherit' : 'pipe', 'inherit'], env: testEnv() },
);

// Stopped by hand, node names the files that were still running. Ctrl-C reaches it by itself.
process.on('SIGINT', () => {
  setTimeout(() => child.kill('SIGINT'), 1000).unref();
}); // (or the signal was for this process alone)
process.on('SIGTERM', () => child.kill('SIGINT'));

if (child.stdout) {
  process.stdout.on('error', () => {}); // whoever read this stopped, as `head` does: the tests still finish, for the exit code
  let totals: string[] = [],
    listed = false;
  for await (const line of createInterface({ input: child.stdout })) {
    // Then come the failures again, each with its error, which may hold anything.
    listed ||= line.startsWith('✖ failing tests:');
    const total = !listed && /^ℹ (tests|suites|pass|fail|cancelled|skipped|todo|duration_ms) ([\d.]+)$/.exec(line);
    if (total) {
      if (total[1] === 'tests') totals = []; // (one before it was printed by a test)
      if (total[2] !== '0')
        totals.push(total[1] === 'duration_ms' ? `${Math.round(Number(total[2]) / 1000)}s` : `${total[1]} ${total[2]}`);
    } else if (line.trim() && (listed || !/^\s*✔ .* \([\d.]+ms\)/.test(line))) console.log(line);
  }
  console.log(totals.join(', '));
}
if (child.exitCode === null && child.signalCode === null) await once(child, 'exit');
if (child.signalCode) console.error(`The tests were stopped by ${child.signalCode}.`);
process.exitCode = child.exitCode ?? 1; // (process.exit() would lose what a slow reader hasn't read yet)
