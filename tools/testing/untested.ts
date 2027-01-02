#!/usr/bin/env node
// Finds what a branch changed that no test without a browser would notice: it breaks the changed lines of src/ in many small ways (a condition
// always true, a block left out), one at a time, and runs the tests that are about them on each. Whatever still passes is listed.
//
//   node tools/testing/untested.ts                                       # all that differs from main
//   node tools/testing/untested.ts src/sim/claw/claw.ts                  # only this file, or those in a folder
//   node tools/testing/untested.ts --tests unit/src/sim/claw/claw.test.ts,unit/src/ai/ai.guns.test.ts   # by these tests instead
//   node tools/testing/untested.ts --base 09bbffe~1                      # what differs from another commit
//   node tools/testing/untested.ts --minutes 120                         # with more time than the usual 20 minutes
//
// The tests it runs are those that the branch changes, and those that are named after the broken file or are among a few that import it. Quick
// ones go first; slower ones only get what those let pass, for as long as there is time. It names what it left out, and changed files that no test is about.
//
// Look at each line of the list: another test may notice that break, and some breaks change nothing that matters. And look by hand at what it never tries: numbers,
// words, plain assignments and calls, lines that are only taken out, an expression of which only a part is on changed lines, config files, and
// what only browser tests cover. New files count once git knows them (`git add`).
//
// The breaking is done by StrykerJS (stryker-mutator.io), which tools/testing/stryker/ installs the first time, apart from the game's packages.

import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import {
  closeSync,
  copyFileSync,
  existsSync,
  globSync,
  mkdtempSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { basename, join, posix, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { TEST_FILES } from '../../unit/support/test-files.ts';

/** What stops this through no fault of its own: only its message is shown. */
class Unable extends Error {}

const ROOT = fileURLToPath(new URL('../..', import.meta.url)),
  STRYKER = join(ROOT, 'tools/testing/stryker');

type Ranges = [from: number, to: number][];

/** The lines that a `git diff -U0` adds or changes, for each file. */
export function changedLines(diff: string): Map<string, Ranges> {
  const files = new Map<string, Ranges>();
  let ranges: Ranges = [],
    inHeader = true;
  for (const line of diff.split('\n')) {
    if (line.startsWith('diff --git ')) inHeader = true;
    else if (inHeader && line.startsWith('+++ b/')) files.set(line.slice('+++ b/'.length), (ranges = []));
    const hunk = /^@@ -\S+ \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (!hunk) continue;
    inHeader = false;
    const from = Number(hunk[1]),
      count = Number(hunk[2] ?? 1);
    if (count) ranges.push([from, from + count - 1]);
  }
  return files;
}

/** What more test files than this import is the ground for many tests (the World, the types), so importing it doesn't make a test one about it. */
export const MANY = 8;

/** Which of these tests (path -> text) are about a source file: they have its name or import it, if not too many do. */
export function testsAbout(file: string, tests: ReadonlyMap<string, string>): string[] {
  const start = `unit/${file.replace(/\.tsx?$/, '')}.`; // (then `test.ts`, or a subject before that)
  const whole = `integration/${file.split('/')[1]}/${basename(start)}`; // (which plays the game, and doesn't import the file)
  const named = [...tests.keys()].filter((path) => path.startsWith(start) || path.startsWith(whole));
  const importing = [...tests]
    .filter(([path, text]) => text.includes(`'${posix.relative(posix.dirname(path), file)}'`))
    .map(([path]) => path);
  return [...new Set([...named, ...(importing.length <= MANY ? importing : [])])];
}

const wasTried = (m: Mutant) => m.status !== 'Ignored' && m.status !== 'CompileError' && m.status !== 'RuntimeError';

/** What to break and by which tests: the changed files of src/ (or those of them that are asked for, and how many are then `leftAlone`), the tests that the branch changed (`own`), the
 *  others that are about these files (`about`), and the files that no test is about (`alone`: those are tried by the tests of their directory, unless these are too many). `filesOf`: which files a test is about. `all` has the text of each test file. */
export function planned(changed: ReadonlyMap<string, Ranges>, all: ReadonlyMap<string, string>, asked: string[] = []) {
  const can = [...changed].filter(
    ([file, ranges]) => /^src\/(?!config\/config-fields\/).*\.tsx?$/.test(file) && ranges.length,
  ); // (config-fields/ is all words)
  const wanted = asked.map((path) => relative(ROOT, resolve(ROOT, path)).split(sep).join('/')),
    isIn = (file: string, path: string) => file === path || file.startsWith(`${path}/`);
  const none = asked.filter((_, i) => !can.some(([file]) => isIn(file, wanted[i])));
  if (none.length) throw new Unable(`Nothing in src/ that can be broken has changed in ${none.join(', ')}`);
  const broken = can.filter(([file]) => !asked.length || wanted.some((path) => isIn(file, path)));
  const own = [...changed.keys()].filter((file) => all.has(file)),
    testsOf = broken.map(([file]) => {
      const tests = testsAbout(file, all);
      return { file, alone: !tests.length, tests: tests.length ? tests : testsBeside(file, all) };
    });
  const filesOf = (test: string) => testsOf.filter(({ tests }) => tests.includes(test)).map(({ file }) => file);
  return {
    broken,
    leftAlone: can.length - broken.length,
    own,
    filesOf,
    about: [...new Set(testsOf.flatMap(({ tests }) => tests))].filter((t) => !own.includes(t)),
    alone: testsOf.filter(({ alone }) => alone).map(({ file }) => file),
  };
}

/** The tests beside where those of this file would be: a directory's files are often tested together. None if they are too many. */
function testsBeside(file: string, tests: ReadonlyMap<string, string>): string[] {
  const beside = [...tests.keys()].filter((path) => posix.dirname(path) === `unit/${posix.dirname(file)}`);
  return beside.length <= MANY ? beside : [];
}

/** Tests that are run together, on the breaks in these files, or in all. */
export interface Round {
  tests: string[];
  files?: string[];
}

/** Test files that take at most this many seconds are run together, first. The others follow one by one, and only get what is still unnoticed. */
export const SLOW = 3;
/** One that takes longer than this is only run if it is asked for. */
const TOO_SLOW = 90;
/** After this many minutes, unless it is told another number, it stops, and lists what is unnoticed by then (if the first tests are done). */
const MINUTES = 20;

/** The rounds in which test files (with the seconds each takes) are run: the quick ones, then each slow one on the files it is about, then each slow one on
 *  the rest. Among the slow, the branch's own go first, then the quickest. */
export function inRounds(
  times: ReadonlyMap<string, number>,
  own: string[] = [],
  filesOf: (test: string) => string[] = () => [],
): Round[] {
  const quick = [...times].filter(([, s]) => s <= SLOW).map(([file]) => file);
  const slow = [...times]
    .filter(([, s]) => s > SLOW)
    .toSorted(([a, s], [b, t]) => Number(own.includes(b)) - Number(own.includes(a)) || s - t)
    .map(([file]) => file);
  const first = slow.map((test) => ({ tests: [test], files: filesOf(test) })).filter(({ files }) => files.length);
  return [...(quick.length ? [{ tests: quick }] : []), ...first, ...slow.map((test) => ({ tests: [test] }))];
}

interface Place {
  line: number;
  column: number;
}
interface Mutant {
  status: string;
  replacement?: string;
  mutatorName: string;
  location: { start: Place; end: Place };
}
/** What we read of Stryker's report (mutation-testing-report-schema). */
export interface Report {
  files: Record<string, { source: string; mutants: Mutant[] }>;
}

const wasNoticed = (m: Mutant) => m.status !== 'Survived' && m.status !== 'NoCoverage';

/** The place of a break, as Stryker takes it. */
const placeOf = (file: string, { location: { start, end } }: Mutant) =>
  `${file}:${start.line}:${start.column - 1}-${end.line}:${end.column - 1}`;

/** The places of the breaks that no test noticed. */
export const unnoticedPlaces = (report: Report): string[] => [
  ...new Set(
    Object.entries(report.files).flatMap(([file, { mutants }]) =>
      mutants.filter((m) => !wasNoticed(m) && wasTried(m)).map((m) => placeOf(file, m)),
    ),
  ),
];

/** The first report, with what became of the breaks that were tried again by other tests. (Those also tried some that lie inside of these.) */
export function together(first: Report, again: Report): Report {
  return {
    files: Object.fromEntries(
      Object.entries(first.files).map(([file, { source, mutants }]) => {
        const later = new Map(again.files[file]?.mutants.map((m) => [keyOf(m), m]));
        return [
          file,
          {
            source,
            mutants: mutants.map((m) => {
              const then = wasNoticed(m) ? undefined : later.get(keyOf(m));
              return then && (wasNoticed(then) || m.status === 'NoCoverage') ? then : m;
            }),
          },
        ];
      }),
    ),
  };
}

/** What tells one break of a file from the others. */
const keyOf = (m: Mutant) => JSON.stringify([m.mutatorName, m.replacement, m.location]);

const isBefore = (a: Place, b: Place) => a.line < b.line || (a.line === b.line && a.column < b.column);
const isSame = (a: Mutant, b: Mutant) => JSON.stringify(a.location) === JSON.stringify(b.location);
const isInside = (a: Mutant, b: Mutant) =>
  !isSame(a, b) && !isBefore(a.location.start, b.location.start) && !isBefore(b.location.end, a.location.end);

/** What came of a run, in numbers: tools/testing/untested-record.ts puts them on the pull request. */
export interface Totals {
  /** The breaks that were tried, those of them that no test noticed, and at how many places (lines of the list) those are. */
  tried: number;
  unnoticed: number;
  places: number;
  /** How many of the unnoticed breaks some test never got to, for lack of time. */
  unfinished: number;
  /** How many changed files it was told to leave alone, by naming others. */
  leftAlone: number;
  minutes: number;
}

/** The breaks of a file that no test noticed, and those of them that don't lie inside of another. */
function missedIn(mutants: Mutant[]) {
  const missed = mutants.filter((m) => wasTried(m) && !wasNoticed(m));
  return { missed, outer: missed.filter((m) => !missed.some((o) => isInside(m, o))) };
}

/** The numbers of a report. `slow`: the tests that ran out of time, `had`: the places that each test did try and let pass. */
export function totals(
  report: Report,
  slow: string[],
  had: ReadonlyMap<string, ReadonlySet<string>>,
  leftAlone: number,
  minutes: number,
): Totals {
  const out: Totals = { tried: 0, unnoticed: 0, places: 0, unfinished: 0, leftAlone, minutes };
  for (const [file, { mutants }] of Object.entries(report.files)) {
    const { missed, outer } = missedIn(mutants);
    out.tried += mutants.filter(wasTried).length;
    out.unnoticed += missed.length;
    out.places += new Set(outer.map((m) => placeOf(file, m))).size;
    out.unfinished += missed.filter((m) => slow.some((test) => !had.get(test)?.has(placeOf(file, m)))).length;
  }
  return out;
}

/** How the last line of the output starts, which has the totals. */
const RECORD = 'For the record: ';
export const recordLine = (t: Totals): string => RECORD + JSON.stringify(t);
/** The totals in what this printed, if it came to a list. */
export function recordIn(output: string): Totals | undefined {
  const line = output.trim().split('\n').at(-1)!;
  return line.startsWith(RECORD) ? (JSON.parse(line.slice(RECORD.length)) as Totals) : undefined;
}

/** What the person who ran this reads: the places whose breaks no test noticed, and the totals. What lies inside of such a place is only counted. */
export function summary(report: Report): string {
  const lines: string[] = [];
  let tried = 0,
    unnoticed = 0;
  for (const [file, { source, mutants }] of Object.entries(report.files)) {
    const { missed, outer } = missedIn(mutants);
    tried += mutants.filter(wasTried).length;
    unnoticed += missed.length;
    for (const m of outer.toSorted(byStart)) {
      const here = outer.filter((o) => isSame(o, m));
      if (here[0] !== m) continue;
      const within = missed.filter((o) => isInside(o, m)).length;
      lines.push(lineOfPlace(file, source, here, within));
    }
  }
  return [...lines, `${tried} breaks tried, ${unnoticed} that these tests did not notice`].join('\n');
}

const byStart = (a: Mutant, b: Mutant): number =>
  Number(isBefore(b.location.start, a.location.start)) - Number(isBefore(a.location.start, b.location.start));

/** One place that no test noticed: what stands there, what it was broken to, and how many more breaks lie inside. */
function lineOfPlace(file: string, source: string, here: Mutant[], within: number): string {
  const [{ location }] = here,
    broken = here.map((o) => short(o.replacement ?? o.mutatorName, 60)).join('  or  ');
  return (
    `${file}:${location.start.line}  ${short(between(source, location))}  ->  ${broken}` +
    (within ? `  (and ${within} more inside)` : '') +
    (here.every((o) => o.status === 'NoCoverage') ? `  (${NEVER_RUN})` : '')
  );
}

const short = (text: string, most = 100) => {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > most ? `${line.slice(0, most - 3)}...` : line;
};

/** The text between two places of a file, which count from 1. */
function between(source: string, { start, end }: Mutant['location']): string {
  const lines = source.split('\n').slice(start.line - 1, end.line);
  lines[lines.length - 1] = lines.at(-1)!.slice(0, end.column - 1);
  lines[0] = lines[0].slice(start.column - 1);
  return lines.join('\n');
}

/** Stryker sees what a test runs in its own process, and tries no break that is outside of that. */
const NEVER_RUN = 'not run, unless in a worker or a process of its own';

// Everything started here has a process group of its own, so that it can be stopped with all that it started: a break can make an endless loop.
// Only when this is itself killed with SIGKILL does that go on, and has to be stopped by hand.
const running = new Set<ChildProcess>(),
  folders = new Set<string>();

const stop = (child: ChildProcess) => {
  try {
    process.kill(-child.pid!, 'SIGKILL');
  } catch {
    /* it has ended, with all of its group */
  }
};

/** Run Node with these arguments. Gives the exit code, or 'late' if it had to be stopped, after `ms`. */
export async function node(args: string[], out: 'ignore' | number, ms: number): Promise<number | null | 'late'> {
  const child = spawn(process.execPath, args, { cwd: ROOT, stdio: ['ignore', out, out], detached: true });
  running.add(child);
  let late = false;
  const timer = setTimeout(
    () => {
      late = true;
      stop(child);
    },
    Math.min(Math.max(0, ms), 2 ** 31 - 1),
  );
  const [code] = (await once(child, 'exit')) as [number | null];
  clearTimeout(timer);
  stop(child);
  running.delete(child);
  return late ? 'late' : code;
}

function cleanUp(): void {
  running.forEach(stop);
  for (const folder of folders) rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
}

/** The tests that Stryker's log says fail before anything is broken. (It stops at the first.) */
export function failingIn(log: string, tests: string[]): string[] {
  if (
    ![
      'One or more tests failed in the initial test run',
      'One or more tests resulted in an error',
      'Initial test run timed out',
    ].some((what) => log.includes(what))
  )
    return [];
  return tests.length === 1
    ? tests
    : tests.filter((test) => log.includes(`\n\t${test}\n`) || log.includes(`Error running file "${test}"`));
}

/** Let one round of tests after another try what is still unnoticed, and what they haven't tried yet. `breakThem` is `breakAll`, for these places and tests,
 *  in all the time that is left, or `half` of it: the first tests and the last get all, and the others half, so that none takes it all from the rest. */
export async function inTurn(
  places: string[],
  rounds: Round[],
  breakThem: (places: string[], tests: string[], half: boolean) => Promise<Report | 'late' | string[]>,
) {
  const ran = new Set<string>(),
    failing = new Set<string>(),
    late = new Set<string>(),
    tried = new Map<string, Set<string>>();
  let report: Report | undefined;
  for (const [i, { tests: all, files }] of rounds.entries()) {
    for (;;) {
      const tests = all.filter((t) => !failing.has(t));
      const left = report ? leftToTry(report, tests, files, tried) : places;
      if (!left.length || !tests.length) break;
      const othersWait = rounds.slice(i + 1).some((other) => other.tests.some((t) => !tests.includes(t)));
      const result = await breakThem(left, tests, i > 0 && othersWait);
      if (Array.isArray(result)) {
        for (const test of result) failing.add(test);
        continue;
      }
      if (result === 'late') {
        for (const test of tests) late.add(test);
        break;
      }
      const passed = unnoticedPlaces(result);
      for (const test of tests) {
        ran.add(test);
        if (!files) late.delete(test); // (it was late with some of them, and has now tried all that is left)
        tried.set(test, new Set([...(tried.get(test) ?? []), ...passed]));
      }
      report = report ? together(report, result) : result;
      break;
    }
  }
  return { report, ran: [...ran], failing: [...failing], late: [...late], tried };
}

/** The places that `report` has as unnoticed, in the files that these tests are about, that not all of them have tried. */
function leftToTry(
  report: Report,
  tests: readonly string[],
  files: readonly string[] | undefined,
  tried: ReadonlyMap<string, ReadonlySet<string>>,
): string[] {
  // (The first to finish tries everything, as a break that isn't in its report would be forgotten.)
  return unnoticedPlaces(report).filter(
    (place) =>
      (!files || files.some((file) => place.startsWith(`${file}:`))) && !tests.every((t) => tried.get(t)?.has(place)),
  );
}

/** The test files in what was given to --tests. */
export function testsNamed(list: string, all: ReadonlyMap<string, string>): string[] {
  const tests = list.split(',').map((t) => t.trim()),
    unknown = tests.filter((t) => !all.has(t));
  if (unknown.length)
    throw new Unable(`No such test: ${unknown.join(', ')} (name them like unit/src/sim/claw/claw.test.ts)`);
  return tests;
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      base: { type: 'string' },
      tests: { type: 'string' },
      minutes: { type: 'string', default: String(MINUTES) },
    },
  });
  const minutes = Number(values.minutes),
    started = Date.now(),
    deadline = started + minutes * 60_000;
  if (!(minutes > 0)) throw new Unable('--minutes takes a number');
  if (!existsSync(join(ROOT, 'node_modules')))
    throw new Unable('Install the packages first: mise run install, or npm ci');
  let base = values.base;
  if (!base) {
    git('fetch', '--quiet', 'origin', 'main');
    base = git('merge-base', 'HEAD', 'FETCH_HEAD').trim();
  }
  const all = new Map(globSync(TEST_FILES, { cwd: ROOT }).map((f) => [f, readFileSync(join(ROOT, f), 'utf8')]));
  const changed = changedLines(
    git('diff', '-U0', '--no-color', '--no-ext-diff', '--src-prefix=a/', '--dst-prefix=b/', base, '--'),
  );
  const { broken, leftAlone, own, about, alone, filesOf } = planned(
    changed,
    all,
    positionals.map((path) => resolve(path)),
  );
  if (!broken.length) {
    console.log('No changed lines in src/ to break.');
    return;
  }

  const asked = values.tests === undefined ? undefined : testsNamed(values.tests, all),
    tests = asked ?? [...own, ...about];
  console.log(`Breaking ${broken.map(([file]) => file).join(', ')}`);
  if (alone.length && !asked)
    console.log(
      `No test is about ${alone.join(', ')}, so many others may notice what is listed there: try the likeliest with --tests`,
    );
  if (!tests.length) throw new Unable('No test to run: name some with --tests');

  install();
  const { times, failing, tooSlow } = await timesOf(tests, asked ? Infinity : TOO_SLOW);
  const rounds = asked ? [...times.keys()].map((test) => ({ tests: [test] })) : inRounds(times, own, filesOf);
  const places = broken.flatMap(([file, ranges]) => ranges.map(([from, to]) => `${file}:${from}-${to}`));
  const {
    report,
    ran,
    failing: failingThere,
    late,
    tried,
  } = await inTurn(places, rounds, (left, round, half) =>
    breakAll(left, round, half ? (Date.now() + deadline) / 2 : deadline, !!asked),
  );
  sayLeftOut({ failing, failingThere, tooSlow, late });
  if (!report)
    throw new Unable(
      late.length
        ? `Nothing to tell after ${minutes} minutes: name fewer files, those that matter most, or quicker tests`
        : 'No test was left to run: mend these, or name others with --tests',
    );
  const record = totals(report, [...late, ...tooSlow], tried, leftAlone, Math.ceil((Date.now() - started) / 60_000));
  console.log(`Tests: ${ran.join(', ')}\n${summary(report)}`);
  if (record.unfinished) console.log(`${record.unfinished} of those were not tried by every test, for lack of time`);
  console.log(recordLine(record));
}

const git = (...args: string[]) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 1e9 });

/** Install Stryker, unless what is there is what the lockfile says. In a folder beside it first, so that nobody finds half of it. */
function install(): void {
  const modules = join(STRYKER, 'node_modules'),
    installed = join(modules, '.package-lock.json');
  const isThere = () =>
    existsSync(installed) && statSync(installed).mtimeMs > statSync(join(STRYKER, 'package-lock.json')).mtimeMs;
  if (isThere()) return;
  const beside = mkdtempSync(join(STRYKER, '.installing-'));
  folders.add(beside);
  for (const file of ['package.json', 'package-lock.json', '.npmrc'])
    copyFileSync(join(STRYKER, file), join(beside, file));
  execFileSync('npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund'], {
    cwd: beside,
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  if (isThere()) return; // (another run was first)
  rmSync(modules, { recursive: true, force: true });
  renameSync(join(beside, 'node_modules'), modules);
  rmSync(beside, { recursive: true });
}

/** How long each of these test files takes, in seconds, those that fail with nothing broken, and those that take longer than `most` seconds. */
async function timesOf(tests: string[], most: number) {
  const times = new Map<string, number>(),
    waiting = [...tests],
    failing: string[] = [],
    tooSlow: string[] = [];
  await Promise.all(
    Array.from({ length: availableParallelism() }, async () => {
      for (let file = waiting.shift(); file; file = waiting.shift()) {
        const start = performance.now(),
          code = await node(['--test', file], 'ignore', most * 1000);
        if (code === 'late') tooSlow.push(file);
        else if (code === 0) times.set(file, (performance.now() - start) / 1000);
        else failing.push(file);
      }
    }),
  );
  return { times, failing, tooSlow };
}

/** Break these places (`file:from-to`), each time running these tests, and say how it went: 'late' if that isn't done by `deadline` (`Date.now()`), or
 *  the tests that fail in Stryker's copy of the checkout, which has no git. `asked`: on every break, also those that seem not to run the broken code. */
async function breakAll(
  places: string[],
  tests: string[],
  deadline: number,
  asked: boolean,
): Promise<Report | 'late' | string[]> {
  const work = mkdtempSync(join(tmpdir(), 'untested-')),
    config = join(work, 'config.json'),
    report = join(work, 'report.json'),
    log = join(work, 'log.txt');
  folders.add(work);
  symlinkSync(realpathSync(join(ROOT, 'node_modules')), join(work, 'node_modules')); // (Stryker finds none that is a link itself; Node looks here too)
  writeFileSync(
    config,
    JSON.stringify({
      // (The tap runner always goes by what a test runs in its own process. A command doesn't, but takes all of its tests as one.)
      testRunner: asked ? 'command' : 'tap',
      commandRunner: { command: `"${process.execPath}" --test ${tests.join(' ')}` },
      plugins: [join(STRYKER, 'node_modules/@stryker-mutator/tap-runner/dist/src/index.js')],
      checkers: [],
      tap: { testFiles: tests, nodeArgs: ['--test-reporter=tap', '-r', '{{hookFile}}', '{{testFile}}'] },
      mutate: places,
      mutator: { excludedMutations: ['StringLiteral'] }, // (mostly words, which a test would only repeat)
      coverageAnalysis: asked ? 'off' : 'perTest',
      concurrency: availableParallelism(),
      disableTypeChecks: false,
      ignorePatterns: ['dist', '.verify', '.claude', 'tools/testing/stryker', 'test-results'],
      tempDirName: join(work, 'sandbox'),
      symlinkNodeModules: false,
      reporters: ['json'],
      jsonReporter: { fileName: report },
      allowConsoleColors: false,
    }),
  );
  const out = openSync(log, 'w');
  const code = await node(
    [join(STRYKER, 'node_modules/@stryker-mutator/core/bin/stryker.js'), 'run', config],
    out,
    deadline - Date.now(),
  );
  closeSync(out);
  if (code === 'late') return 'late';
  if (code === 0 && existsSync(report)) return JSON.parse(readFileSync(report, 'utf8')) as Report;
  const said = readFileSync(log, 'utf8'),
    failing = failingIn(said, tests); // (a command runs one file at a time)
  if (failing.length) return failing;
  folders.delete(work);
  throw new Unable(
    `${said.trim().split('\n').slice(-15).join('\n')}\nStryker could not finish. All it said is in ${log}`,
  );
}

/** Says which tests were left out, and why, and what there was no time to try. */
function sayLeftOut({ failing, failingThere, tooSlow, late }: Record<string, string[]>): void {
  if (failing.length) console.log(`Left out, as they fail with nothing broken: ${failing.join(', ')}`);
  if (failingThere.length)
    console.log(
      `Left out, as they fail in the copy that the breaking is done in, which has no git: ${failingThere.join(', ')}`,
    );
  if (tooSlow.length) console.log(`Left out, as they take over ${TOO_SLOW} seconds: ${tooSlow.join(', ')}`);
  if (late.length) console.log(`No time to try these on everything: ${late.join(', ')}`);
}

if (import.meta.main) {
  process.on('exit', cleanUp);
  for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) process.on(signal, () => process.exit(1));
  await main().catch((error: unknown) => {
    if (!(error instanceof Unable)) throw error;
    console.log(error.message);
    process.exitCode = 1;
  });
}
