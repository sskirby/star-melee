#!/usr/bin/env node
// Run one part of the browser tests, for CI, which spreads them over several machines.
//
//   node tools/e2e-part.ts 3 6               # the third of six parts
//   node tools/e2e-part.ts times <run ids>   # note the slow tests again, from the logs of green runs of the Tests workflow
//
// The machines should finish together, as CI waits for the last. So the slow tests are dealt out first, the
// slowest one before the others, each to the machine with the least to do. How long they take is in
// e2e/slow-tests.json, and any test that isn't there counts as an ordinary one. A list that is out of date only makes the
// parts less even: every test still runs. A test's time also depends on the machine, and on the test before it (what that
// drew may still be on its way), so note them from three runs or so.

import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stripVTControlCharacters } from 'node:util';

/** How many tests a `playwright test --list` says it found. */
export const total = (listing: string): number => Number(/^Total: (\d+) tests? in /m.exec(listing)?.[1] ?? 0);

const SLOW_TESTS = new URL('../e2e/slow-tests.json', import.meta.url);
/** A test that takes at least this long is noted as slow. */
const SLOW_SECONDS = 2;
/** What an ordinary test takes. */
const ORDINARY_SECONDS = 0.7;

/** A test's name without its line number, which changes with every edit above it, or the folder, which CI's logs name and --list doesn't. */
const named = (line: string): string => line.replace(/^\[\w+\] › (?:e2e\/)?([^ ]+\.spec\.ts):\d+:\d+/, '$1');

/** The lines of a `playwright test --list` that part `part` (from 1) of `parts` runs, given how many seconds the slow tests take (anything but a number of them is ignored). */
export function deal(listing: string, part: number, parts: number, slow: Record<string, unknown> = JSON.parse(readFileSync(SLOW_TESTS, 'utf8')) as Record<string, unknown>): string[] {
  const tests = listing.split('\n').filter((line) => line.includes(' › ')).map((line) => line.trim());
  if (!tests.length || tests.length !== total(listing)) throw new Error(`Read ${tests.length} tests from a list of ${total(listing)}: has the format of playwright's --list changed?`);
  const seconds = new Map(tests.map((test) => {
    const noted = slow[named(test)];
    return [test, typeof noted === 'number' && noted > 0 ? noted : ORDINARY_SECONDS];
  }));
  const work = Array<number>(parts).fill(0), mine = new Set<string>();
  for (const test of tests.toSorted((a, b) => seconds.get(b)! - seconds.get(a)!)) { // (equals keep their order, so every machine deals alike)
    const to = work.indexOf(Math.min(...work));
    work[to] += seconds.get(test)!;
    if (to === part - 1) mine.add(test);
  }
  return tests.filter((test) => mine.has(test));
}

/** The slow tests in the logs of CI's browser tests, one text for each run, slowest first: the middle of the seconds each took. */
export function slowIn(logs: string[]): Record<string, number> {
  const times = new Map<string, number[]>();
  for (const log of logs) {
    const found = [...stripVTControlCharacters(log).matchAll(/ ✓ +\d+ (\[\w+\] › .*) \(([\d.]+)(ms|s|m)\)\r?$/gm)];
    if (!found.length) throw new Error('No tests in these logs: has the format of playwright\'s list reporter changed?');
    for (const [, test, time, unit] of found) times.set(named(test), [...(times.get(named(test)) ?? []), Number(time) * { ms: 0.001, s: 1, m: 60 }[unit]!]);
  }
  const middle = [...times].map(([test, all]) => [test, all.sort((a, b) => a - b)[Math.floor(all.length / 2)]] as const);
  return Object.fromEntries(middle.filter(([, s]) => s >= SLOW_SECONDS).sort(([, a], [, b]) => b - a).map(([test, s]) => [test, Math.round(s)]));
}

/** Fail if playwright found another number of tests than the ones it was told to run. */
export function checkFound(asked: string[], listing: string): void {
  if (total(listing) !== asked.length) throw new Error(`Playwright found ${total(listing)} of these ${asked.length} tests. (A title can't hold " › " or extra spaces.)\n${asked.join('\n')}`);
}

/** Stops with how to use this. */
function usage(): never {
  console.error('Usage: node tools/e2e-part.ts <part> <parts>\n       node tools/e2e-part.ts times <run id>...');
  process.exit(1);
}

if (import.meta.main && process.argv[2] === 'times') {
  const get = (path: string) => execFileSync('gh', ['api', `repos/{owner}/{repo}/actions/${path}`], { cwd: import.meta.dirname, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  const runs = process.argv.slice(3);
  if (!runs.length || !runs.every((r) => /^\d+$/.test(r))) usage();
  const slow = slowIn(runs.map((run) => {
    const { jobs } = JSON.parse(get(`runs/${run}/jobs?per_page=100`)) as { jobs: { id: number; name: string; conclusion: string }[] };
    const ui = jobs.filter((j) => j.name.startsWith('ui '));
    if (!ui.length || ui.some((j) => j.conclusion !== 'success')) throw new Error(`Name runs whose browser tests all passed: ${run} is not one.`); // or some would be missing
    return ui.map((j) => get(`jobs/${j.id}/logs`)).join('\n');
  }));
  writeFileSync(SLOW_TESTS, JSON.stringify(slow, null, 1) + '\n');
  console.log(`Noted ${Object.keys(slow).length} slow tests in e2e/slow-tests.json.`);
} else if (import.meta.main) {
  const [part, parts] = process.argv.slice(2).map(Number);
  if (!(part >= 1 && part <= parts)) usage();
  const list = (...args: string[]) => {
    const run = spawnSync('npx', ['playwright', 'test', '--list', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
    if (run.status !== 0) { console.error(run.stdout); process.exit(1); }
    return run.stdout;
  };
  const mine = deal(list(), part, parts);
  const file = join(mkdtempSync(join(tmpdir(), 'e2e-part-')), 'tests.txt');
  writeFileSync(file, mine.join('\n') + '\n');
  checkFound(mine, list('--test-list', file));
  process.exit(spawnSync('npx', ['playwright', 'test', '--test-list', file, '--workers', '1'], { stdio: 'inherit' }).status ?? 1);
}
