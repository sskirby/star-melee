// The tool that finds changes no test would notice (tools/testing/untested.ts): what it breaks, by which tests, and what it says.
// The breaking itself is StrykerJS's, which CI doesn't install.
import '../../support/no-network.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  changedLines,
  failingIn,
  inRounds,
  inTurn,
  MANY,
  node,
  planned,
  SLOW,
  summary,
  testsAbout,
  testsNamed,
  together,
  totals,
  unnoticedPlaces,
  type Report,
  type Round,
} from '../../../tools/testing/untested.ts';

/** A diff of one file, with these headers of hunks. */
const diffOf = (file: string, ...hunks: string[]) =>
  [`diff --git a/${file} b/${file}`, `--- a/${file}`, `+++ b/${file}`, ...hunks].join('\n');

test('the lines that a branch adds or changes are found in each file', () => {
  const diff = [
    diffOf('src/ai/ai.ts', '@@ -3 +3 @@ function aim() {', '-old', '+new', '@@ -10,0 +11,3 @@', '+a', '+b', '+c'),
    diffOf('src/sim/fight.ts', '@@ -1,2 +1 @@', '+x'),
  ].join('\n');
  assert.deepEqual(
    [...changedLines(diff)],
    [
      [
        'src/ai/ai.ts',
        [
          [3, 3],
          [11, 13],
        ],
      ],
      ['src/sim/fight.ts', [[1, 1]]],
    ],
  );
});

test('lines that are only taken out leave nothing to break', () => {
  assert.deepEqual([...changedLines(diffOf('src/ai/ai.ts', '@@ -5,2 +4,0 @@', '-a', '-b'))], [['src/ai/ai.ts', []]]);
});

test('a line of code that looks like the name of a file is not taken for one', () => {
  assert.deepEqual(
    [...changedLines(diffOf('src/ai/ai.ts', '@@ -1 +1 @@', '+++ b/src/fake.ts')).keys()],
    ['src/ai/ai.ts'],
  );
});

const TESTS = new Map([
  ['unit/src/sim/claw/claw.test.ts', "import { clawsCatch } from '../../../../src/sim/claw/claw.ts';"],
  ['unit/src/sim/hazards/mine.test.ts', "import { Fight } from '../../../../src/sim/fight.ts';"],
]);

test('the tests about a file are those that import it', () => {
  assert.deepEqual(testsAbout('src/sim/fight.ts', TESTS), ['unit/src/sim/hazards/mine.test.ts']);
});

test('a test named after a file is about it, though it imports others', () => {
  assert.deepEqual(testsAbout('src/sim/hazards/mine.ts', TESTS), ['unit/src/sim/hazards/mine.test.ts']);
});

test('a test that is named after a file and imports it counts once', () => {
  assert.deepEqual(testsAbout('src/sim/claw/claw.ts', TESTS), ['unit/src/sim/claw/claw.test.ts']);
});

test('a test of one subject of a file, named after both, is about the file', () => {
  assert.deepEqual(
    testsAbout(
      'src/sim/space/arena.ts',
      new Map([
        ['unit/src/sim/space/arena.property.test.ts', ''],
        ['unit/src/sim/arena-edge.test.ts', ''],
      ]),
    ),
    ['unit/src/sim/space/arena.property.test.ts'],
  );
});

test('a test that plays the whole game is about the file of the same area that it is named after', () => {
  const tests = new Map([
    ['integration/ui/mode-tabs.test.ts', ''],
    ['integration/online/mode-tabs.test.ts', ''],
  ]);
  assert.deepEqual(testsAbout('src/ui/mode-tabs.tsx', tests), ['integration/ui/mode-tabs.test.ts']);
});

/** So many tests that import Fight. */
const importing = (count: number) =>
  new Map(
    Array.from({ length: count }, (_, i) => [`unit/${i}.test.ts`, "import { Fight } from '../src/sim/fight.ts';"]),
  );

test('a few tests that import a file are all about it', () => {
  assert.equal(testsAbout('src/sim/fight.ts', importing(MANY)).length, MANY);
});

test('what many tests import makes none of them a test about it', () => {
  assert.deepEqual(testsAbout('src/sim/fight.ts', importing(MANY + 1)), []);
});

/** The changes of a branch that changes line 1 of these files. */
const line1Of = (...files: string[]) => new Map(files.map((file): [string, [number, number][]] => [file, [[1, 1]]]));
/** What is broken, and by which tests, when a branch changes line 1 of these files. */
const plan = (files: string[], asked?: string[]) => planned(line1Of(...files), TESTS, asked);
const filesOf = ({ broken }: ReturnType<typeof plan>) => broken.map(([file]) => file);

test('only code in src/ is broken, without the descriptions of the config', () => {
  assert.deepEqual(
    filesOf(
      plan([
        'README.md',
        'tools/pull-requests/pr.ts',
        'src/ui/ui.tsx',
        'src/config/config-fields/game.ts',
        'src/styles.css',
      ]),
    ),
    ['src/ui/ui.tsx'],
  );
});

test('a file that only lost lines is not broken', () => {
  assert.deepEqual(filesOf(planned(new Map([['src/sim/fight.ts', []]]), TESTS)), []);
});

for (const [how, path] of [
  ['its name', 'src/sim/claw/claw.ts'],
  ['./ in front', './src/sim/claw/claw.ts'],
  ['its folder', 'src/sim/'],
  ['its full path', fileURLToPath(new URL('../../../src/sim/claw/claw.ts', import.meta.url))],
]) {
  test(`one file can be asked for by ${how}`, () => {
    assert.deepEqual(filesOf(plan(['src/simple.ts', 'src/sim/claw/claw.ts'], [path])), ['src/sim/claw/claw.ts']);
  });
}

test('the changed files that were not asked for are counted, but not those that are never broken', () => {
  assert.equal(
    plan(['src/sim/fight.ts', 'src/ai/ai.ts', 'src/sim/claw/claw.ts', 'README.md'], ['src/ai/ai.ts']).leftAlone,
    2,
  );
});

test('asking for a file that has not changed is refused, not answered with an empty list', () => {
  assert.throws(() => plan(['src/sim/fight.ts'], ['src/sim/fight.ts', 'src/smi.ts']), /has changed in src\/smi\.ts$/);
});

test('the tests that the branch changed are told from the others', () => {
  const { own, about } = plan(['src/sim/fight.ts', 'src/sim/claw/claw.ts', 'unit/src/sim/claw/claw.test.ts']);
  assert.deepEqual(
    { own, about },
    { own: ['unit/src/sim/claw/claw.test.ts'], about: ['unit/src/sim/hazards/mine.test.ts'] },
  );
});

test('a changed file that no test is about is named', () => {
  assert.deepEqual(plan(['src/sim/fight.ts', 'src/ai/ai.ts']).alone, ['src/ai/ai.ts']);
});

test('a file that no test is about is tried by the tests of its directory', () => {
  assert.deepEqual(plan(['src/sim/claw/cargo.ts']).about, ['unit/src/sim/claw/claw.test.ts']);
});

test('a file with a test of its own is tried by no others of its directory', () => {
  const both = new Map([...TESTS, ['unit/src/sim/claw/cargo.test.ts', '']]);
  assert.deepEqual(planned(line1Of('src/sim/claw/cargo.ts'), both).about, ['unit/src/sim/claw/cargo.test.ts']);
});

test('tests are named with commas between them, and spaces if you like', () => {
  assert.deepEqual(testsNamed('unit/src/sim/claw/claw.test.ts, unit/src/sim/hazards/mine.test.ts', TESTS), [
    'unit/src/sim/claw/claw.test.ts',
    'unit/src/sim/hazards/mine.test.ts',
  ]);
});

test('the name of a test that does not exist is refused', () => {
  assert.throws(
    () => testsNamed('unit/src/sim/claw/claw.test.ts,unit/nope.test.ts', TESTS),
    /^Error: No such test: unit\/nope\.test\.ts /,
  );
});

test('a test about two changed files is run once', () => {
  const both = new Map([['unit/both.test.ts', "'../src/sim/fight.ts' '../src/ai/ai.ts'"]]);
  assert.deepEqual(planned(line1Of('src/sim/fight.ts', 'src/ai/ai.ts'), both).about, ['unit/both.test.ts']);
});

test('quick tests run together, then the slow ones one by one, the quickest first', () => {
  assert.deepEqual(
    inRounds(
      new Map([
        ['slower', SLOW + 5],
        ['slow', SLOW + 1],
        ['quick', 1],
        ['just quick', SLOW],
      ]),
    ),
    [{ tests: ['quick', 'just quick'] }, { tests: ['slow'] }, { tests: ['slower'] }],
  );
});

test("among the slow tests, the branch's own go first", () => {
  assert.deepEqual(
    inRounds(
      new Map([
        ['slow', SLOW + 1],
        ['own', SLOW + 5],
      ]),
      ['own'],
    ),
    [{ tests: ['own'] }, { tests: ['slow'] }],
  );
});

test('every slow test first tries the files it is about, before any of them tries the rest', () => {
  const about = (name: string) => (name === 'claw' ? ['src/sim/claw/claw.ts'] : []);
  assert.deepEqual(
    inRounds(
      new Map([
        ['any', SLOW + 1],
        ['claw', SLOW + 5],
      ]),
      [],
      about,
    ),
    [{ tests: ['claw'], files: ['src/sim/claw/claw.ts'] }, { tests: ['any'] }, { tests: ['claw'] }],
  );
});

test('a test is about the changed files that it is named after or imports', () => {
  assert.deepEqual(
    plan(['src/sim/fight.ts', 'src/sim/hazards/mine.ts', 'src/ai/ai.ts']).filesOf('unit/src/sim/hazards/mine.test.ts'),
    ['src/sim/fight.ts', 'src/sim/hazards/mine.ts'],
  );
});

test('a test that fails before anything is broken is found in what Stryker says', () => {
  const log =
    'Running unit/src/ai/ai.test.ts and unit/tools/pull-requests/pr.test.ts\nERROR One or more tests failed in the initial test run:\n\tunit/tools/pull-requests/pr.test.ts\n\t\tno git here';
  assert.deepEqual(failingIn(log, ['unit/src/ai/ai.test.ts', 'unit/tools/pull-requests/pr.test.ts']), [
    'unit/tools/pull-requests/pr.test.ts',
  ]);
});

test('a test file that breaks off is found in what Stryker says, not one that its error mentions', () => {
  const log =
    'ERROR One or more tests resulted in an error:\n\tError running file "unit/tools/pull-requests/pr.test.ts". Tap process exited with code 1.\n at unit/src/ai/ai.test.ts';
  assert.deepEqual(failingIn(log, ['unit/src/ai/ai.test.ts', 'unit/tools/pull-requests/pr.test.ts']), [
    'unit/tools/pull-requests/pr.test.ts',
  ]);
});

test('a test that was run alone is the one that fails, though its name is not said', () => {
  assert.deepEqual(
    failingIn('ERROR One or more tests failed in the initial test run:\n\tAll tests', [
      'unit/tools/pull-requests/pr.test.ts',
    ]),
    ['unit/tools/pull-requests/pr.test.ts'],
  );
});

test('no test is blamed when Stryker stops for another reason', () => {
  assert.deepEqual(failingIn('ERROR out of memory in unit/src/ai/ai.test.ts', ['unit/src/ai/ai.test.ts']), []);
});

const sleep = (ms: number) =>
  new Promise((done) => {
    setTimeout(done, ms);
  }); // lint-ok sleep: between two looks at another process

/** Runs what starts an endless loop in a process of its own, and gives the loop's process id, once it has been stopped or its parent has ended. */
async function loopStartedBy(parentGoesOn: boolean) {
  const folder = mkdtempSync(join(tmpdir(), 'loop-')),
    file = join(folder, 'pid');
  const script = `const loop = require('child_process').spawn(process.execPath, ['-e', 'for (;;) {}']);
    require('fs').writeFileSync(${JSON.stringify(file)}, String(loop.pid));
    ${parentGoesOn ? '' : 'process.exit(0);'}`;
  const ended = await node(['-e', script], 'ignore', 1500),
    pid = Number(readFileSync(file, 'utf8'));
  rmSync(folder, { recursive: true });
  return { ended, pid };
}

/** Whether a process ends within some seconds, without being stopped here. (One that was killed goes a moment later.) */
async function isGone(pid: number) {
  for (let i = 0; i < 100; i++) {
    // (Without an init, as in some containers, one that has ended stays on the list as a zombie, Z.)
    const { stdout } = spawnSync('ps', ['-o', 'stat=', '-p', String(pid)], { encoding: 'utf8' });
    if (!stdout.trim() || stdout.startsWith('Z')) return true;
    await sleep(50);
  }
  process.kill(pid, 'SIGKILL');
  return false;
}

test('what runs too long is stopped with all that it started', async () => {
  const { ended, pid } = await loopStartedBy(true);
  assert.deepEqual({ ended, gone: await isGone(pid) }, { ended: 'late', gone: true });
});

test('what ends by itself leaves nothing running either', async () => {
  const { ended, pid } = await loopStartedBy(false);
  assert.deepEqual({ ended, gone: await isGone(pid) }, { ended: 0, gone: true });
});

const SOURCE = 'const a = 1;\nif (a > 0 && b) go();\n';
/** A break of the condition in SOURCE that ended like this. */
const broken = (status: string, replacement = 'true') => ({
  status,
  replacement,
  mutatorName: 'ConditionalExpression',
  location: { start: { line: 2, column: 5 }, end: { line: 2, column: 10 } },
});
const said = (...mutants: Report['files'][string]['mutants']) =>
  summary({ files: { 'src/a.ts': { source: SOURCE, mutants } } });

test('a break that no test noticed is shown with its line, and what became of the code', () => {
  assert.equal(
    said(broken('Survived')),
    'src/a.ts:2  a > 0  ->  true\n1 breaks tried, 1 that these tests did not notice',
  );
});

test('a break in code that no test runs says so', () => {
  assert.ok(
    said(broken('NoCoverage')).startsWith(
      'src/a.ts:2  a > 0  ->  true  (not run, unless in a worker or a process of its own)\n',
    ),
  );
});

test('a break that a test noticed, or that hung it, is only counted', () => {
  assert.equal(said(broken('Killed'), broken('Timeout')), '2 breaks tried, 0 that these tests did not notice');
});

for (const status of ['Ignored', 'CompileError', 'RuntimeError'])
  test(`a break that Stryker calls ${status} is not counted as tried`, () => {
    assert.equal(said(broken(status)), '0 breaks tried, 0 that these tests did not notice');
  });

test('code over several lines is shown on one', () => {
  const over = {
    ...broken('Survived', '{}'),
    location: { start: { line: 1, column: 7 }, end: { line: 2, column: 4 } },
  };
  assert.ok(said(over).startsWith('src/a.ts:1  a = 1; if  ->  {}\n'));
});

/** The same break at these columns of line 2. */
const at = (from: number, to: number, status = 'Survived') => ({
  ...broken(status),
  location: { start: { line: 2, column: from }, end: { line: 2, column: to } },
});

/** The same break at these columns of line 1. */
const onLine1 = (from: number, to: number) => ({
  ...broken('Survived'),
  location: { start: { line: 1, column: from }, end: { line: 1, column: to } },
});

test('the list goes by the order of the code', () => {
  const first = onLine1(7, 8);
  assert.deepEqual(said(at(14, 15), at(5, 6), first).split('\n').slice(0, 3), [
    'src/a.ts:1  a  ->  true',
    'src/a.ts:2  a  ->  true',
    'src/a.ts:2  b  ->  true',
  ]);
});

test('several breaks of one place share a line', () => {
  assert.ok(
    said(broken('Survived', 'true'), broken('Survived', 'a >= 0')).startsWith(
      'src/a.ts:2  a > 0  ->  true  or  a >= 0\n2 breaks tried, 2',
    ),
  );
});

test('breaks inside of a place that no test notices are only counted', () => {
  assert.ok(
    said(at(5, 15), at(5, 10), at(14, 15)).startsWith(
      'src/a.ts:2  a > 0 && b  ->  true  (and 2 more inside)\n3 breaks tried, 3',
    ),
  );
});

test('a break inside of a place that a test notices is shown', () => {
  assert.ok(said(at(5, 15, 'Killed'), at(5, 10)).startsWith('src/a.ts:2  a > 0  ->  true\n'));
});

test('long code is cut short', () => {
  assert.ok(
    said(broken('Survived', 'x'.repeat(200)))
      .split('\n')[0]
      .endsWith('xxx...'),
  );
});

test('a break that puts nothing in place is shown by its kind', () => {
  assert.ok(said({ ...broken('Survived'), replacement: undefined }).includes('->  ConditionalExpression'));
});

/** A report on SOURCE with these breaks. */
const reported = (...mutants: Report['files'][string]['mutants']): Report => ({
  files: { 'src/a.ts': { source: SOURCE, mutants } },
});

test('only the places that no test noticed are tried again', () => {
  const elsewhere = onLine1(11, 12);
  assert.deepEqual(unnoticedPlaces(reported(broken('Killed'), broken('Ignored'), elsewhere)), ['src/a.ts:1:10-1:11']);
});

test('two breaks of one place are tried again as one', () => {
  assert.deepEqual(unnoticedPlaces(reported(broken('Survived', 'true'), broken('Survived', 'false'))), [
    'src/a.ts:2:4-2:9',
  ]);
});

test('a break that other tests notice after all is not listed', () => {
  assert.equal(
    summary(together(reported(broken('Survived')), reported(broken('Killed')))),
    '1 breaks tried, 0 that these tests did not notice',
  );
});

test('a break stays noticed, whatever other tests make of its place', () => {
  assert.equal(
    summary(together(reported(broken('Killed')), reported(broken('Survived')))),
    '1 breaks tried, 0 that these tests did not notice',
  );
});

for (const [other, change] of Object.entries({
  'at the same place': { replacement: 'false' },
  'of another kind': { mutatorName: 'BooleanLiteral' },
  elsewhere: { location: at(14, 15).location },
})) {
  test(`a break is told from one ${other}`, () => {
    assert.ok(
      summary(together(reported(broken('Survived')), reported({ ...broken('Killed'), ...change }))).endsWith(
        '1 breaks tried, 1 that these tests did not notice',
      ),
    );
  });
}

test('a file that later tests did not try again stays as it was', () => {
  assert.deepEqual(together(reported(broken('Survived')), { files: {} }), reported(broken('Survived')));
});

test('what the first tests never run, and others run without noticing, is not said to be never run', () => {
  assert.ok(!summary(together(reported(broken('NoCoverage')), reported(broken('Survived')))).includes('not run'));
});

const SURVIVED = reported(broken('Survived')),
  KILLED = reported(broken('Killed'));
/** A report on two files, src/a.ts and src/b.ts, where nothing was noticed. */
const BOTH: Report = { files: { ...SURVIVED.files, 'src/b.ts': SURVIVED.files['src/a.ts'] } };
const A = 'src/a.ts:2:4-2:9',
  B = 'src/b.ts:2:4-2:9',
  ALL = 'all of it';

/** Lets these rounds of tests try ALL. Each turn of a test (or tests, 'a+b') ends as told, one after the other. Also says who tried what, and with how much time. */
async function turns(rounds: (string | Round)[], ends: Record<string, (Report | 'late' | string[])[]>) {
  const tries: string[] = [],
    times: string[] = [];
  const result = await inTurn(
    [ALL],
    rounds.map((round) => (typeof round === 'string' ? { tests: round.split('+') } : round)),
    async (places, tests, half) => {
      const who = tests.join('+');
      tries.push(`${who}: ${places.join()}`);
      times.push(`${who}: ${half ? 'half' : 'all'}`);
      return ends[who].shift()!;
    },
  );
  return { ...result, tries, times };
}

test('later tests only try what the first ones let pass', async () => {
  assert.deepEqual((await turns(['quick', 'slow'], { quick: [SURVIVED], slow: [KILLED] })).tries, [
    `quick: ${ALL}`,
    `slow: ${A}`,
  ]);
});

test('once all is noticed, no other test is run', async () => {
  assert.deepEqual((await turns(['quick', 'slow'], { quick: [KILLED] })).ran, ['quick']);
});

test('tests that fail with nothing broken are left out, and the others still run', async () => {
  const { ran, failing } = await turns(['a+bad+worse'], {
    'a+bad+worse': [['bad']],
    'a+worse': [['worse']],
    a: [SURVIVED],
  });
  assert.deepEqual({ ran, failing }, { ran: ['a'], failing: ['bad', 'worse'] });
});

test('a round of which every test fails does not stop the next', async () => {
  assert.deepEqual((await turns(['bad', 'good'], { bad: [['bad']], good: [KILLED] })).ran, ['good']);
});

test('what was found is kept when later tests run out of time', async () => {
  const { report, late } = await turns(['quick', 'slow'], { quick: [SURVIVED], slow: ['late'] });
  assert.deepEqual({ report, late }, { report: SURVIVED, late: ['slow'] });
});

test('a round for some files does not try the others', async () => {
  assert.deepEqual(
    (await turns(['quick', { tests: ['slow'], files: ['src/b.ts'] }], { quick: [BOTH], slow: [BOTH] })).tries,
    [`quick: ${ALL}`, `slow: ${B}`],
  );
});

test('a test does not try again what it let pass', async () => {
  const { tries } = await turns(['quick', { tests: ['slow'], files: ['src/b.ts'] }, 'slow'], {
    quick: [BOTH],
    slow: [{ files: { 'src/b.ts': BOTH.files['src/b.ts'] } }, SURVIVED],
  });
  assert.deepEqual(tries, [`quick: ${ALL}`, `slow: ${B}`, `slow: ${A}`]);
});

test('the first tests that finish try every file, whichever they are about', async () => {
  assert.deepEqual(
    (await turns(['quick', { tests: ['slow'], files: ['src/b.ts'] }], { quick: ['late'], slow: [BOTH] })).tries,
    [`quick: ${ALL}`, `slow: ${ALL}`],
  );
});

test('the first tests and the last get all the time that is left, and the others half', async () => {
  assert.deepEqual((await turns(['quick', 'slow', 'slower'], { quick: [BOTH], slow: [BOTH], slower: [BOTH] })).times, [
    'quick: all',
    'slow: half',
    'slower: all',
  ]);
});

test('a slow test that no other waits for gets all the time', async () => {
  assert.deepEqual(
    (
      await turns(['quick', { tests: ['slow'], files: ['src/b.ts'] }, 'slow'], {
        quick: [BOTH],
        slow: ['late', 'late'],
      })
    ).times,
    ['quick: all', 'slow: all', 'slow: all'],
  );
});

test('a test that was late with its own files, and then tried all that was left, is not named as late', async () => {
  const { late } = await turns(['quick', { tests: ['slow'], files: ['src/b.ts'] }, 'slower', 'slow'], {
    quick: [BOTH],
    slow: ['late', SURVIVED],
    slower: [BOTH],
  });
  assert.deepEqual(late, []);
});

/** The totals of BOTH after 3 minutes, when these tests ran out of time and each test had let these places pass. */
const totalsOf = (slow: string[], had: Record<string, string[]> = {}) =>
  totals(BOTH, slow, new Map(Object.entries(had).map(([test, places]) => [test, new Set(places)])), 0, 3);

test('the totals count breaks, and the places they are at', () => {
  const report = reported(at(5, 15), at(5, 10), at(5, 10), at(14, 15, 'Killed'), at(1, 2, 'Ignored'));
  assert.deepEqual(totals(report, [], new Map(), 2, 3), {
    tried: 4,
    unnoticed: 3,
    places: 1,
    unfinished: 0,
    leftAlone: 2,
    minutes: 3,
  });
});

test('a break that a test had no time for counts as unfinished', () => {
  assert.equal(totalsOf(['slow'], { quick: [A, B] }).unfinished, 2);
});

test('a break that the slow test did try before its time was up is finished', () => {
  assert.equal(totalsOf(['slow'], { slow: [B] }).unfinished, 1);
});

test('each test is remembered by what it let pass', async () => {
  const { tried } = await turns(['quick', 'slow'], { quick: [BOTH], slow: [SURVIVED] });
  assert.deepEqual(
    tried,
    new Map([
      ['quick', new Set([A, B])],
      ['slow', new Set([A])],
    ]),
  );
});
