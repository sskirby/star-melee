#!/usr/bin/env node
// Finds what a branch changed that no unit test would notice: it breaks the changed lines of src/ in many small ways (a condition
// always true, a block left out), one at a time, and runs the tests that are about them on each. Whatever still passes is listed.
//
//   node tools/untested.ts                                       # all that differs from main
//   node tools/untested.ts src/sim/claw.ts                       # only this file, or those in a folder
//   node tools/untested.ts --tests test/claw.test.ts,test/ai.test.ts   # by these tests instead
//   node tools/untested.ts --base 09bbffe~1                      # what differs from another commit
//
// The tests it runs are those that the branch changes, and those that are named after the broken file or are among a few that import it. Another
// test may notice what is listed (slow ones are left out, and named), and some breaks change nothing that matters, so look at each. It doesn't see config files,
// words on the screen, a plain call that is left out, or what only the browser tests cover. New files count once git knows them (`git add`).
//
// The breaking is done by StrykerJS (stryker-mutator.io), which tools/stryker/ installs the first time, apart from the game's packages.

import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, openSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const ROOT = fileURLToPath(new URL('..', import.meta.url)), STRYKER = join(ROOT, 'tools/stryker');

/** The lines that a `git diff -U0` adds or changes, for each file. */
export function changedLines(diff: string): Map<string, [from: number, to: number][]> {
  const files = new Map<string, [number, number][]>();
  let ranges: [number, number][] = [], inHeader = true;
  for (const line of diff.split('\n')) {
    if (line.startsWith('diff --git ')) inHeader = true;
    else if (inHeader && line.startsWith('+++ b/')) files.set(line.slice('+++ b/'.length), ranges = []);
    const hunk = /^@@ -\S+ \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (!hunk) continue;
    inHeader = false;
    const from = Number(hunk[1]), count = Number(hunk[2] ?? 1);
    if (count) ranges.push([from, from + count - 1]);
  }
  return files;
}

/** What more test files than this import is the ground for many tests (the World, the types), so importing it doesn't make a test one about it. */
const MANY = 8;

/** Which of these tests (path -> text) are about a source file: they have its name or import it, if not too many do. */
export function testsAbout(file: string, tests: ReadonlyMap<string, string>): string[] {
  const named = `test/${basename(file).replace(/\.tsx?$/, '')}.test.ts`;
  const importing = [...tests].filter(([, text]) => text.includes(`'../${file}'`)).map(([path]) => path);
  return [...new Set([...(tests.has(named) ? [named] : []), ...(importing.length <= MANY ? importing : [])])];
}

const wasTried = (m: Mutant) => m.status !== 'Ignored' && m.status !== 'CompileError' && m.status !== 'RuntimeError';

/** Test files that take longer than this many seconds only get the breaks that the quicker ones let pass... */
const SLOW = 3;
/** ...and those that take longer than this are left out, unless they are asked for. */
const TOO_SLOW = 12;

/** The test files in the order they are run in: first those that are quick, then the others, for what those let pass. */
export function inRounds(times: ReadonlyMap<string, number>, tooSlow = TOO_SLOW): { rounds: string[][]; tooSlow: string[] } {
  const between = (from: number, to: number) => [...times].filter(([, s]) => s > from && s <= to).map(([file]) => file);
  return { rounds: [between(0, SLOW), between(SLOW, tooSlow)].filter((r) => r.length), tooSlow: between(tooSlow, Infinity) };
}

/** After this many minutes it stops, and says what it knows by then. */
const MINUTES = 9;

interface Place { line: number; column: number }
interface Mutant { status: string; replacement?: string; mutatorName: string; location: { start: Place; end: Place } }
/** What we read of Stryker's report (mutation-testing-report-schema). */
export interface Report { files: Record<string, { source: string; mutants: Mutant[] }> }

const short = (text: string, most = 100) => { const line = text.replace(/\s+/g, ' ').trim(); return line.length > most ? `${line.slice(0, most - 3)}...` : line; };

/** The text between two places of a file, which count from 1. */
function between(source: string, { start, end }: Mutant['location']): string {
  const lines = source.split('\n').slice(start.line - 1, end.line);
  lines[lines.length - 1] = lines.at(-1)!.slice(0, end.column - 1);
  lines[0] = lines[0].slice(start.column - 1);
  return lines.join('\n');
}

const wasNoticed = (m: Mutant) => m.status !== 'Survived' && m.status !== 'NoCoverage';
/** What tells one break of a file from the others. */
const keyOf = (m: Mutant) => JSON.stringify([m.mutatorName, m.replacement, m.location]);

/** The places of the breaks that no test noticed, as Stryker takes them. */
export const unnoticedPlaces = (report: Report): string[] => [...new Set(Object.entries(report.files).flatMap(([file, { mutants }]) => mutants.filter((m) => !wasNoticed(m) && wasTried(m))
  .map(({ location: { start, end } }) => `${file}:${start.line}:${start.column - 1}-${end.line}:${end.column - 1}`)))];

/** The first report, with what became of the breaks that were tried again by other tests. (Those also tried some that lie inside of these.) */
export function together(first: Report, again: Report): Report {
  return { files: Object.fromEntries(Object.entries(first.files).map(([file, { source, mutants }]) => {
    const later = new Map(again.files[file]?.mutants.map((m) => [keyOf(m), m]));
    return [file, { source, mutants: mutants.map((m) => {
      const then = wasNoticed(m) ? undefined : later.get(keyOf(m));
      return then && (wasNoticed(then) || m.status === 'NoCoverage') ? then : m;
    }) }];
  })) };
}

/** What the person who ran this reads: each break that no test noticed, and the totals. */
export function summary(report: Report): string {
  const lines: string[] = [];
  let tried = 0, unnoticed = 0;
  for (const [file, { source, mutants }] of Object.entries(report.files)) {
    for (const m of mutants.toSorted((a, b) => a.location.start.line - b.location.start.line || a.location.start.column - b.location.start.column)) {
      if (!wasTried(m)) continue;
      tried++;
      if (wasNoticed(m)) continue;
      unnoticed++;
      lines.push(`${file}:${m.location.start.line}  ${short(between(source, m.location))}  ->  ${short(m.replacement ?? m.mutatorName)}${m.status === 'NoCoverage' ? '  (these tests never run it)' : ''}`);
    }
  }
  return [...lines, `${tried} breaks tried, ${unnoticed} that no test noticed`].join('\n');
}

const git = (...args: string[]) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 1e9 });

/** Install Stryker, unless what is there is what the lockfile says. */
function install(): void {
  const installed = join(STRYKER, 'node_modules/.package-lock.json');
  if (existsSync(installed) && statSync(installed).mtimeMs > statSync(join(STRYKER, 'package-lock.json')).mtimeMs) return;
  execFileSync('npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: STRYKER, stdio: ['ignore', 'ignore', 'inherit'] });
}

/** How long each of these test files takes, in seconds. One that fails with nothing broken would seem to notice everything, so that ends it. */
async function timesOf(tests: string[]): Promise<Map<string, number>> {
  const times = new Map<string, number>(), waiting = [...tests], failed: string[] = [];
  await Promise.all(Array.from({ length: availableParallelism() }, async () => {
    for (let file = waiting.shift(); file; file = waiting.shift()) {
      const start = performance.now(), [status] = await once(spawn(process.execPath, ['--test', file], { cwd: ROOT, stdio: 'ignore' }), 'exit') as [number | null];
      if (status !== 0) failed.push(file);
      times.set(file, (performance.now() - start) / 1000);
    }
  }));
  if (failed.length) throw new Error(`Fails before anything is broken: ${failed.join(', ')}`);
  return times;
}

/** Break these places (`file:from-to`), each time running these tests, and say how it went. Nothing, if that isn't done by `deadline` (`Date.now()`). */
async function breakAll(places: string[], tests: string[], deadline: number): Promise<Report | undefined> {
  const work = mkdtempSync(join(tmpdir(), 'untested-')), config = join(work, 'config.json'), report = join(work, 'report.json'), log = join(work, 'log.txt');
  symlinkSync(realpathSync(join(ROOT, 'node_modules')), join(work, 'node_modules')); // (Stryker finds none that is a link itself; Node looks here too)
  writeFileSync(config, JSON.stringify({
    testRunner: 'tap', plugins: [join(STRYKER, 'node_modules/@stryker-mutator/tap-runner/dist/src/index.js')], checkers: [],
    tap: { testFiles: tests, nodeArgs: ['--test-reporter=tap', '-r', '{{hookFile}}', '{{testFile}}'] },
    mutate: places, mutator: { excludedMutations: ['StringLiteral'] }, // (mostly words, which a test would only repeat)
    coverageAnalysis: 'perTest', concurrency: availableParallelism(), disableTypeChecks: false,
    ignorePatterns: ['dist', '.verify', '.claude', 'tools/stryker', 'test-results'], tempDirName: join(work, 'sandbox'), symlinkNodeModules: false,
    reporters: ['json'], jsonReporter: { fileName: report }, allowConsoleColors: false,
  }));
  const out = openSync(log, 'w');
  const stryker = spawn(process.execPath, [join(STRYKER, 'node_modules/@stryker-mutator/core/bin/stryker.js'), 'run', config], { cwd: ROOT, stdio: ['ignore', out, out] });
  // When this is stopped, Stryker goes too, and leaves nothing behind.
  let late = false;
  const stop = () => { stryker.kill(); void once(stryker, 'exit').then(() => { rmSync(work, { recursive: true, force: true }); process.exit(1); }); };
  const timer = setTimeout(() => { late = true; stryker.kill(); }, Math.max(0, deadline - Date.now()));
  process.once('SIGTERM', stop).once('SIGINT', stop);
  const [status] = await once(stryker, 'exit') as [number | null];
  process.off('SIGTERM', stop).off('SIGINT', stop);
  clearTimeout(timer);
  if (late) {
    rmSync(work, { recursive: true, force: true, maxRetries: 5 });
    return undefined;
  }
  if (status !== 0 || !existsSync(report)) {
    console.error(readFileSync(log, 'utf8').trim().split('\n').slice(-15).join('\n'));
    throw new Error(`Stryker could not finish. All it said is in ${log}`);
  }
  const found = JSON.parse(readFileSync(report, 'utf8')) as Report;
  rmSync(work, { recursive: true, force: true });
  return found;
}

async function main(): Promise<void> {
  const deadline = Date.now() + MINUTES * 60_000;
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { base: { type: 'string' }, tests: { type: 'string' } } });
  let base = values.base;
  if (!base) {
    git('fetch', '--quiet', 'origin', 'main');
    base = git('merge-base', 'HEAD', 'FETCH_HEAD').trim();
  }
  const wanted = (file: string) => !positionals.length || positionals.some((p) => file === p || file.startsWith(`${p.replace(/\/$/, '')}/`));
  const changed = changedLines(git('diff', '-U0', '--no-color', '--no-ext-diff', '--src-prefix=a/', '--dst-prefix=b/', base, '--'));
  const broken = [...changed].filter(([file, ranges]) => /^src\/(?!config-fields\/).*\.tsx?$/.test(file) && ranges.length && wanted(file)); // (config-fields/ is all words)
  if (!broken.length) { console.log('No changed lines in src/ to break.'); return; }

  const all = new Map(readdirSync(join(ROOT, 'test')).filter((f) => f.endsWith('.test.ts')).map((f) => [`test/${f}`, readFileSync(join(ROOT, 'test', f), 'utf8')]));
  const own = [...changed.keys()].filter((f) => all.has(f)), about = [...new Set(broken.flatMap(([file]) => testsAbout(file, all)))].filter((t) => !own.includes(t));
  const tests = values.tests?.split(',') ?? [...own, ...about];
  if (!tests.length) throw new Error('No test is about these files: name some with --tests');
  const times = await timesOf(tests), { rounds, tooSlow } = inRounds(times, values.tests ? Infinity : TOO_SLOW);
  if (!rounds.length) throw new Error(`Only slow tests are about these files (${tooSlow.join(', ')}): name some with --tests`);
  console.log(`Breaking ${broken.map(([file]) => file).join(', ')}\nTests: ${rounds.flat().join(', ')}${tooSlow.length ? `\nLeft out, as they are slow: ${tooSlow.join(', ')}` : ''}`);

  install();
  const places = broken.flatMap(([file, ranges]) => ranges.map(([from, to]) => `${file}:${from}-${to}`));
  const first = await breakAll(places, rounds[0], deadline);
  if (!first) throw new Error(`Not done after ${MINUTES} minutes: name fewer files, those that matter most`);
  const left = unnoticedPlaces(first), again = rounds[1] && left.length ? await breakAll(left, rounds[1], deadline) : { files: {} };
  if (!again) console.log(`No time was left for ${rounds[1].join(', ')}: these may notice some of what follows`);
  console.log(summary(again ? together(first, again) : first));
}

if (import.meta.main) await main();
