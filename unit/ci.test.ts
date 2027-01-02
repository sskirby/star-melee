import './support/no-network.ts';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, globSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ROUNDS } from '../pilots/authors/contestants.ts';
import { checkFound, deal, slowIn } from '../tools/testing/e2e-part.ts';
import { FOLDERS } from '../tools/library-age.ts';
import { STAMPS } from '../tools/pull-requests/stamp.ts';

const root = new URL('../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const workflow = read('.github/workflows/test.yml');

const tlaFiles = readdirSync(new URL('tla/', root));
const models = tlaFiles
  .filter((f) => f.endsWith('.cfg'))
  .map((f) => f.slice(0, -4))
  .sort();

/** The names of models that each machine of the TLA+ job is given. A name is one model or all of a module's, as in tools/testing/tla.ts. */
const namesByMachine = () =>
  /models: \[(.*?)\]/
    .exec(workflow)![1]
    .split(', ')
    .map((names) => names.split(' '));

test('CI checks every TLA+ model, each on one machine', () => {
  const checked = namesByMachine().flatMap((names) =>
    models.filter((m) => names.some((n) => m === n || m.startsWith(`${n}.`))),
  );
  assert.deepEqual(checked.sort(), models);
});

test('every TLA+ module has a model for CI to check', () => {
  const modules = tlaFiles.filter((f) => f.endsWith('.tla')).map((f) => f.slice(0, -4));
  assert.deepEqual(
    modules.filter((m) => !models.some((model) => model.startsWith(`${m}.`))),
    [],
    'modules with no model to check',
  );
});

/** The files whose change has CI check the TLA+ models again. */
const MODELS_CHECKED_WHEN = /git diff --quiet "\$BEFORE" -- (.*?) \|\|/;
/** What a TypeScript file imports, at the top or when it gets there. */
const IMPORTS = /\bfrom\s+['"](.+?)['"]|\bimport\s*\(?\s*['"](.+?)['"]/g;

test('CI checks the TLA+ models again whenever something they are checked with changes', () => {
  assert.deepEqual(MODELS_CHECKED_WHEN.exec(workflow)![1].split(' '), [
    'tla',
    'tools/testing/tla.ts',
    'mise.toml',
    '.github/workflows/test.yml',
  ]);
  // The tool stands alone: a file of ours it imported would have to be on the list too.
  const imports = [...read('tools/testing/tla.ts').matchAll(IMPORTS)].map((m) => m[1] ?? m[2]);
  assert.ok(imports.length > 3);
  assert.deepEqual(
    imports.filter((i) => !i.startsWith('node:')),
    [],
  );
});

/** A machine of the unit tests: its system, and what it runs. */
const UNIT_MACHINE = /^ +- \{ os: (\S+), run: (.+?) \}$/gm;
/** What the machines with this system run. */
const unitRuns = (system: string) =>
  [...workflow.matchAll(UNIT_MACHINE)].filter(([, os]) => os === system).map(([, , run]) => run);

test('CI has one ARM machine for each part of the unit tests', () => {
  const runs = unitRuns('ubuntu-24.04-arm');
  assert.ok(runs.length > 1);
  assert.deepEqual(
    runs,
    runs.map((_, i) => `node tools/testing/unit-part.ts ${i + 1} ${runs.length}`),
  );
});

test('the tests that show whether fights are the same on every processor run on x64 too', () => {
  assert.deepEqual(unitRuns('ubuntu-latest'), [
    'npm test -- unit/ci.test.ts unit/src/gauntlet/gauntlet-fights.replays.test.ts unit/src/maths/trig.test.ts',
  ]);
});

test('CI looks for maths and colours written out by hand', () =>
  assert.ok(workflow.includes('        run: node tools/lint/lint.ts\n')));

test('CI looks for code that is not formatted', () =>
  assert.ok(workflow.includes('        run: npx biome format --reporter=summary\n')));

test('each machine of the unit tests runs its own', () =>
  assert.ok(workflow.includes('        run: ${{ matrix.run }}\n')));

/** A checkout with all of the history, as it goes on after `actions/checkout`. */
const ALL_HISTORY = /^@\S+.*\n +with:\n(?: +ref:.*\n)? +fetch-depth: 0/;

for (const [file, step] of [
  ['pages.yml', '- run: npx vite build'],
  ['leaderboard-check.yml', '- run: node services/leaderboard/github-actions/runs.ts replay'],
])
  test(`what counts the balance version in ${file} has all of main's history`, () => {
    const checkout = read(`.github/workflows/${file}`).split(step)[0].split('actions/checkout').at(-1)!;
    assert.match(checkout, ALL_HISTORY);
  });

/** The step that runs one machine's part of the browser tests. */
const RUN_PART =
  /^        run: node tools\/testing\/e2e-part\.ts \$\{\{ matrix\.part \}\} \$\{\{ strategy\.job-total \}\}$/m;

test('CI has one machine for each part of the browser tests', () => {
  const parts = /^        part: \[(.*?)\]$/m.exec(workflow)![1].split(', ').map(Number);
  assert.deepEqual(
    parts,
    parts.map((_, i) => i + 1),
  );
  assert.match(workflow, RUN_PART);
});

/** A group for each PR, and for each commit on main, in which a new run stops the old one. */
const ONE_RUN_A_PR =
  /^concurrency:\n  group: tests-\$\{\{ github\.event\.pull_request\.number \|\| github\.sha \}\}\n  cancel-in-progress: true$/m;

test("a new push stops the tests of the PR's last one, but never those of another PR or of main", () => {
  assert.match(workflow, ONE_RUN_A_PR);
});

const checking = read('.github/workflows/leaderboard-check.yml');
/** The whole workflow's concurrency group: the same for every run of it, and stopping none. */
const ONE_AT_A_TIME = /^concurrency:\n  group: leaderboard-check(?: #[^\n]*)?\n\n/m;
/** The top of a job that waits for another one. */
const jobAfter = (job: string, needs: string) => new RegExp(`^  ${job}:\\n    needs: ${needs}$`, 'm');
/** The job that runs when any of the others failed or ran out of time. */
const ON_FAILURE =
  /^  failed:\n    needs: \[fetch, replay, save\]\n    if: always\(\) && \(contains\(needs\.\*\.result, 'failure'\) \|\| contains\(needs\.\*\.result, 'cancelled'\)\)\n/m;

test('one check of the leaderboard runs at a time, however many runs are sent', () =>
  assert.match(checking, ONE_AT_A_TIME));

test('a check of the leaderboard runs on one machine, one job after another', () => {
  assert.match(checking, jobAfter('replay', 'fetch'));
  assert.match(checking, jobAfter('save', '\\[fetch, replay\\]'));
  assert.doesNotMatch(checking, /matrix:/);
});

test('whichever job of a leaderboard check fails or runs out of time, the owner hears of it', () => {
  assert.match(checking, ON_FAILURE);
  assert.match(checking, /node services\/leaderboard\/github-actions\/runs\.ts failed$/m);
});

/** The steps of the job that saves what the leaderboard check found. */
const stepsOfSave = () => /^  save:\n([\s\S]*?)^  failed:/m.exec(checking)![1].split(/^      - /m);

test('whatever goes wrong with the names, the check saves the runs, and says so', () => {
  const steps = stepsOfSave();
  const names = steps.filter((s) => /rude-names\/check\.ts|npm ci/.test(s));
  assert.equal(names.length, 4);
  for (const step of names) assert.match(step, /continue-on-error: true\n {8}timeout-minutes: \d\n/);
  assert.match(names[3], /^if: contains\(steps\.\*\.outcome, 'failure'\)\n/);
  assert.match(names[3], /rude-names\/check\.ts failed verdicts\.json/);
  assert.match(
    steps.at(-1)!,
    /^if: needs\.fetch\.outputs\.runs != '0'\n {8}run: node services\/leaderboard\/github-actions\/runs\.ts save/,
  );
});

test('new names are judged also when no run waits', () => {
  assert.match(checking, /needs\.replay\.result == 'skipped' && needs\.fetch\.outputs\.names != '0'/);
  assert.match(checking, /^ {6}names: \$\{\{ steps\.fetch\.outputs\.names \}\}$/m);
  assert.match(
    read('services/leaderboard/github-actions/runs.ts'),
    /GITHUB_OUTPUT, `runs=\$\{runs\.length\}\\nnames=\$\{names\.length\}\\n`/,
  );
});

const LISTING = `Listing tests:
  [chromium] › a.spec.ts:1:1 › one
  [chromium] › a.spec.ts:2:1 › two
  [chromium] › b.spec.ts:1:1 › group › three
Total: 3 tests in 2 files
`;

test('the browser tests are dealt out to the machines, each test to one', () => {
  assert.deepEqual(deal(LISTING, 1, 2, {}), [
    '[chromium] › a.spec.ts:1:1 › one',
    '[chromium] › b.spec.ts:1:1 › group › three',
  ]);
  assert.deepEqual(deal(LISTING, 2, 2, {}), ['[chromium] › a.spec.ts:2:1 › two']);
});

test('the slow browser tests are shared out so that the machines finish together', () => {
  const [one, two, three] = LISTING.split('\n')
    .slice(1, 4)
    .map((l) => l.trim());
  // The slowest comes last in the list, and still goes first.
  assert.deepEqual(
    [1, 2].map((part) => deal(LISTING, part, 2, { 'a.spec.ts › one': 9, 'b.spec.ts › group › three': 10 })),
    [[three], [one, two]],
  );
  // Without a list of its own, it goes by e2e/slow-tests.json.
  const [[slowest, seconds]] = Object.entries(JSON.parse(read('e2e/slow-tests.json')) as Record<string, number>);
  assert.ok(seconds > 5);
  const last = `[chromium] › ${slowest.replace(' › ', ':9:1 › ')}`;
  assert.deepEqual(deal(LISTING.replace('Total: 3', `  ${last}\nTotal: 4`), 1, 2), [last]);
});

test('every browser test runs on one machine, whatever the list of slow ones says', () => {
  const names = Array.from({ length: 40 }, (_, i) => `[chromium] › a.spec.ts:${i + 1}:1 › test ${i}`);
  const listing = `${names.join('\n')}\nTotal: 40 tests in 1 file\n`;
  const slow = {
    'a.spec.ts › test 3': 500,
    'a.spec.ts › test 9': 4,
    'a.spec.ts › a test since deleted': 8,
    'a.spec.ts › test 5': '24',
    'a.spec.ts › test 0': 'abc',
    'a.spec.ts › test 6': {},
    'a.spec.ts › test 7': NaN,
    'a.spec.ts › test 8': Infinity,
    'a.spec.ts › test 4': -3,
  };
  for (const parts of [1, 3, 7])
    assert.deepEqual(
      Array.from({ length: parts }, (_, i) => deal(listing, i + 1, parts, slow))
        .flat()
        .sort(),
      names.toSorted(),
      `${parts} parts`,
    );
});

/** What CI prints as it runs browser tests. */
const CI_LOG = `2026-12-23T08:31:31.4Z Running 4 tests using 1 worker
2026-12-23T08:31:40.0Z   ✓  1 [chromium] › e2e/a.spec.ts:10:1 › one (320ms)
2026-12-23T08:31:40.1Z   ✓  2 [chromium] › e2e/a.spec.ts:20:3 › group › two (it waits) (4.4s)
2026-12-23T08:31:40.2Z   ✓  3 [chromium] › e2e/b.spec.ts:30:1 › three (1.1m)
2026-12-23T08:31:40.3Z   ✓  4 [chromium] › e2e/b.spec.ts:40:1 › four (2.9s)
`;

test('the slow browser tests are read from the logs of CI, slowest first', () => {
  assert.deepEqual(Object.entries(slowIn([CI_LOG])), [
    ['b.spec.ts › three', 66],
    ['a.spec.ts › group › two (it waits)', 4],
    ['b.spec.ts › four', 3],
  ]);
});

test('of the times of a browser test in several runs, the middle one counts', () => {
  const other = (seconds: number) => CI_LOG.replace('(1.1m)', `(${seconds}.0s)`);
  assert.equal(slowIn([CI_LOG, other(5), other(6)])['b.spec.ts › three'], 6);
});

test('a log of CI with no tests in it is not taken', () =>
  assert.throws(() => slowIn([CI_LOG, 'nothing']), /No tests in these logs/));

/** Whether the code of the file that it names still has the test's title. (`test`: "a.spec.ts › group › title".) */
function isStillThere(test: string): boolean {
  const [file, ...titles] = test.split(' › ');
  const code = globSync(`e2e/${file}`, { cwd: root }).map(read).join('').replaceAll("\\'", "'");
  return code.includes(titles.at(-1)!);
}

test('the list of slow browser tests names real ones', () => {
  // or none would be found, and nothing would say so
  const slow = Object.keys(JSON.parse(read('e2e/slow-tests.json')) as object);
  const found = slow.filter(isStillThere);
  assert.ok(
    found.length > slow.length / 2,
    `only ${found.length} of ${slow.length} are still there: note them again with \`mise exec -- node tools/testing/e2e-part.ts times <run ids>\``,
  );
});

test('noting the slow tests without naming a run says how', () => {
  const { status, stderr } = spawnSync(process.execPath, ['tools/testing/e2e-part.ts', 'times'], {
    cwd: root,
    encoding: 'utf8',
  });
  assert.equal(status, 1);
  assert.match(stderr, /^Usage: /);
});

test('a list of browser tests that cannot be read stops CI', () => {
  assert.throws(() => deal(LISTING.replaceAll('›', '>'), 1, 2), /Read 0 tests from a list of 3/);
  assert.throws(
    () => deal(LISTING.replace('chromium] › ', 'chromium] ').replace('ts:1:1 › one', 'ts:1:1 one'), 1, 2),
    /Read 2 tests from a list of 3/,
  );
  assert.throws(() => deal('Listing tests:\nTotal: 0 tests in 0 files\n', 1, 2), /Read 0 tests/);
});

test('browser tests that playwright does not find again stop CI', () => {
  assert.doesNotThrow(() => checkFound(deal(LISTING, 2, 2), 'Total: 1 test in 1 file\n'));
  assert.throws(() => checkFound(deal(LISTING, 1, 2), 'Total: 1 test in 1 file\n'), /found 1 of these 2 tests/);
});

const jobs = workflow.split(/^jobs:\n/m)[1];
const passed = jobs.slice(jobs.search(/^  passed:/m));

test('the "CI passed" job waits for every other job of the tests', () => {
  const names = [...jobs.matchAll(/^  ([\w-]+):\s*(#.*)?$/gm)].map((m) => m[1]).filter((n) => n !== 'passed');
  assert.deepEqual(/^    needs: \[(.*?)\]/m.exec(passed)?.[1].split(', ').sort(), names.sort());
});

/** The shell script of the "CI passed" job. */
const PASSED_SCRIPT = /^        run: \|\n((?:          .*\n)+)/m;

/**
 * Runs that script as if the other jobs had ended like this (all well, but for `results`), and `models` were what the
 * `changes` job said of the TLA+ models. Returns how it exits.
 */
function passedExit(results: Record<string, string>, models?: string) {
  const needs = Object.fromEntries(
    Object.entries({ unit: 'success', changes: 'success', tla: 'success', ui: 'success', ...results }).map(
      ([job, result]) => [job, { result, outputs: job === 'changes' ? { models } : {} }],
    ),
  );
  return spawnSync('bash', ['-e', '-c', PASSED_SCRIPT.exec(passed)![1]], {
    env: { ...process.env, NEEDS: JSON.stringify(needs) },
  }).status;
}

/** The shell script of CI's look for merges in a PR's branch. */
const MERGES_SCRIPT =
  /name: The branch has no merge commits\n {8}if: github\.event_name == 'pull_request'\n {8}run: \|\n((?: {10}.*\n)+)/;

/** Runs CI's look for merges in a PR's branch that was brought up to date with main by this command. Returns how it exits. */
function mergesExit(t: TestContext, ...upToDate: string[]): number | null {
  const folder = mkdtempSync(path.join(tmpdir(), 'star-merges-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const git = (...args: string[]) =>
    execFileSync(
      'git',
      ['-c', 'user.name=a', '-c', 'user.email=a@example.com', '-c', 'commit.gpgsign=false', ...args],
      { cwd: folder, stdio: 'ignore' },
    );
  const commit = (name: string) => git('commit', '-q', '--allow-empty', '-m', name);
  git('init', '-q', '-b', 'main');
  commit('one');
  git('checkout', '-q', '-b', 'flak');
  commit('flak');
  git('checkout', '-q', 'main');
  commit('two');
  git('checkout', '-q', 'flak');
  git(...upToDate);
  // GitHub tests a PR as merged into main.
  git('checkout', '-q', 'main');
  git('merge', '-q', '--no-ff', '-m', 'Merge flak into main', 'flak');
  return spawnSync('bash', ['-e', '-c', MERGES_SCRIPT.exec(workflow)![1]], { cwd: folder }).status;
}

test("CI fails when main was merged into a PR's branch", (t) =>
  assert.equal(mergesExit(t, 'merge', '-q', '-m', 'Merge main', 'main'), 1));

test("CI passes when a PR's branch was rebased onto main", (t) =>
  assert.equal(mergesExit(t, 'rebase', '-q', '--empty=keep', 'main'), 0));

// (GitHub counts a skipped check as passed.)
test('the "CI passed" job always runs', () => assert.match(passed, /^    if: always\(\)/m));

test('CI passes when all the other jobs did', () => assert.equal(passedExit({}), 0));

test('CI passes without the TLA+ models when none changed', () => assert.equal(passedExit({ tla: 'skipped' }), 0));

test('CI fails when the TLA+ models were skipped though one changed', () =>
  assert.notEqual(passedExit({ tla: 'skipped' }, 'true'), 0));

test('CI fails when nobody knows whether a TLA+ model changed', () =>
  assert.notEqual(passedExit({ changes: 'failure', tla: 'skipped' }), 0));

for (const job of ['unit', 'changes', 'tla', 'ui'])
  for (const bad of ['failure', 'cancelled']) {
    test(`CI fails when the ${job} job ends in ${bad}`, () => assert.notEqual(passedExit({ [job]: bad }), 0));
  }

for (const job of ['unit', 'changes', 'ui'])
  test(`CI fails when the ${job} job is skipped`, () => assert.notEqual(passedExit({ [job]: 'skipped' }), 0));

/** A workflow without its comments. */
const code = (file: string) => read(`.github/workflows/${file}`).replace(/(^|\s)#.*$/gm, '');

test('no workflow uses pull_request_target, which GitHub blocks in public repositories by default', () => {
  for (const f of readdirSync(new URL('.github/workflows/', root)))
    assert.doesNotMatch(code(f), /pull_request_target/, f);
});

test("a PR is judged by main's copy of the stamps tool", () => {
  assert.match(code('stamps.yml'), /uses: actions\/checkout@\S+\s+with:\s+ref: main\s/);
});

/** Permissions that let a job set a commit's status. */
const MAY_SET_STATUSES = /^permissions:\n(  .*\n)*  statuses: write\s/m;

test('the job that looks for the stamps shows what it finds as their check, and may do so', () => {
  assert.match(code('stamps.yml'), MAY_SET_STATUSES);
  assert.match(code('stamps.yml'), /run: node .*\btools\/pull-requests\/stamp\.ts .*\bcheck .* --report\s/);
});

test("the job that looks for the stamps has the name that tools/pull-requests/pr.ts knows, which is not their check's", () => {
  const name = /^    name: (.*?)\s*$/m.exec(code('stamps.yml'))![1];
  assert.equal(name, /STAMPS_JOB = '(.*?)'/.exec(read('tools/pull-requests/pr.ts'))![1]);
  assert.notEqual(name, STAMPS); // or the job, which passes without the stamps, would pass for the check
});

/** The name of an artifact that a step uploads or deploys. */
const ARTIFACT_NAME = /^          (?:artifact_)?name: ([^#\n]*[^#\n ])/gm;

test("a deploy that is run again finds the site it uploaded, not the first try's too", () => {
  const names = [...read('.github/workflows/pages.yml').matchAll(ARTIFACT_NAME)].map((m) => m[1]);
  assert.deepEqual(names, Array(3).fill('github-pages-${{ github.run_attempt }}')); // the upload, and both tries at deploying it
});

/** A file of ours that a workflow or a mise task starts. */
const STARTED = /\bnode (?:--\S+ )*([\w./-]+\.ts)\b/g;

/** The files that start others of ours. */
const STARTERS = [
  'mise.toml',
  ...globSync('.github/workflows/*.yml', { cwd: root }).filter((f) => read(f).search(STARTED) >= 0),
];

for (const starter of STARTERS)
  test(`${starter} starts only files that are there`, () => {
    const started = [...read(starter).matchAll(STARTED)].map((m) => m[1]);
    assert.ok(started.length > 0);
    assert.deepEqual(
      started.filter((file) => !existsSync(new URL(file, root))),
      [],
    );
  });

/** An import of one of our own files that is there when the code runs. */
const OWN_IMPORT = /^import (?!type )[^;]*?from '(\.[^']+)'/gm;

/** Our services on Cloudflare, with how many files each is made of at least. */
const SERVICES = { leaderboard: 40, usage: 6 };

/** A file of the repository, and every file of ours that it imports, and that one imports, and so on. */
function reachedFrom(file: string, seen = new Set<string>()): Set<string> {
  if (seen.has(file)) return seen;
  seen.add(file);
  if (file.endsWith('.ts'))
    for (const [, from] of read(file).matchAll(OWN_IMPORT))
      reachedFrom(new URL(from, new URL(file, root)).href.slice(root.href.length), seen);
  return seen;
}
/** Which of these files a change of wouldn't start the workflow. */
function notListed(workflow: string, files: Iterable<string>): string[] {
  const listed = [...read(`.github/workflows/${workflow}`).matchAll(/^      - ([\w./*-]+)/gm)].map((m) => m[1]);
  const covers = (entry: string, file: string) =>
    entry.endsWith('/**') ? file.startsWith(entry.slice(0, -2)) : file === entry;
  return [...files].filter((f) => !listed.some((entry) => covers(entry, f)));
}

for (const [service, files] of Object.entries(SERVICES))
  test(`the ${service} service is deployed again when any file of it changes`, () => {
    const seen = reachedFrom(`services/${service}/cloudflare/worker.ts`);
    reachedFrom('services/deploy.ts', seen); // what the deploy does first
    seen.add('services/package-lock.json'); // the wrangler that deploys it
    assert.ok(seen.size > files);
    assert.deepEqual(notListed(`${service}-deploy.yml`, seen), []);
  });

for (const service of Object.keys(SERVICES)) {
  test(`whatever the deploy of the ${service} service has wrangler do is for that service`, () => {
    const commands = code(`${service}-deploy.yml`).match(/npx wrangler [^;)\n]+/g)!;
    assert.ok(commands.length > 4);
    assert.deepEqual(
      commands.filter((c) => !c.endsWith(` --config ${service}/cloudflare/wrangler.json`)),
      [],
    );
  });

  test(`the deploy of the ${service} service prepares that service`, () => {
    assert.deepEqual(
      [...code(`${service}-deploy.yml`).matchAll(/deploy\.ts prepare (\S+)/g)].map((m) => m[1]),
      [`services/${service}/cloudflare`],
    );
  });

  test(`the deploy of the ${service} service runs wrangler from the folder that has it`, () => {
    const steps = code(`${service}-deploy.yml`)
      .split(/^      - /m)
      .filter((step) => /npm ci|npx wrangler/.test(step));
    assert.ok(steps.length > 3);
    assert.deepEqual(
      steps.filter((step) => !step.includes('\n        working-directory: services\n')),
      [],
    );
  });
}

/** What a file imports from our own files, types too. */
const importsOf = (file: string) =>
  [...read(file).matchAll(/(?:from|import) *\(?'(\.[^']+)'/g)].map(([, from]) =>
    new URL(from, new URL(file, root)).href.slice(root.href.length),
  );

for (const folder of [...Object.keys(SERVICES), 'shared'])
  test(`services/${folder}/ takes nothing from another service`, () => {
    const files = globSync(`services/${folder}/**/*.ts`, { cwd: root });
    assert.ok(files.length > 1);
    const others = files
      .flatMap(importsOf)
      .filter(
        (f) => f.startsWith('services/') && !f.startsWith(`services/${folder}/`) && !f.startsWith('services/shared/'),
      );
    assert.deepEqual(others, []);
  });

test('SERVICES has every service, so that these tests look at each', () => {
  assert.deepEqual(
    globSync('services/*/cloudflare/wrangler.json', { cwd: root })
      .map((f) => f.split('/')[1])
      .sort(),
    Object.keys(SERVICES).sort(),
  );
});

/** A workflow that may only read the repository. */
const READ_ONLY = /^permissions:\n  contents: read$/m;
/** A job that can get at something: a secret, a token, or an author who is asked with one. */
const HAS_ACCESS = /secrets\.|github\.token|id-token|authors\/ask\.ts/;
/** A job that runs only once the Cloudflare account is set up, and on main. */
const ONCE_SET_UP = /^    if: vars\.CLOUDFLARE_ACCOUNT_ID && github\.ref == 'refs\/heads\/main'$/m;
/** A checkout of main with all its history. */
const ALL_OF_MAIN = /ref: main\n\s+fetch-depth: 0/;

/** The leaderboard check's workflow, and its three jobs that do the work. */
function leaderboardCheck() {
  const workflow = code('leaderboard-check.yml'),
    jobs = workflow.split(/^  (?=\w+:$)/m).filter((j) => /^(fetch|replay|save):/.test(j));
  assert.equal(jobs.length, 3);
  const [fetch, replay] = jobs;
  return { workflow, jobs, fetch, replay };
}

test("the job that plays strangers' leaderboard runs never has a secret, and the ones with the token never play a run", () => {
  for (const job of leaderboardCheck().jobs) {
    const plays = /runs\.ts replay/.test(job);
    assert.equal(/secrets\.|github\.token/.test(job), !plays, job.split('\n')[0]);
  }
});

test('the leaderboard check may only read the repository', () => assert.match(leaderboardCheck().workflow, READ_ONLY));

// (Or a release newer than the job would be unknown to it.)
test('leaderboard runs are played on a checkout of main with all its history', () =>
  assert.match(leaderboardCheck().replay, ALL_OF_MAIN));

test('no leaderboard run is played when none were fetched', () =>
  assert.match(leaderboardCheck().replay, /if: needs\.fetch\.outputs\.runs != '0'/));

test('nothing happens to the leaderboard before the account is set up', () => {
  for (const job of [
    leaderboardCheck().fetch,
    code('leaderboard-remove.yml'),
    code('leaderboard-deploy.yml'),
    code('usage-deploy.yml'),
  ])
    assert.match(job, ONCE_SET_UP);
});

for (const file of ['leaderboard-check.yml', 'leaderboard-remove.yml', 'leaderboard-deploy.yml', 'usage-deploy.yml']) {
  test(`${file}: what a person or a stranger typed goes in through the environment, not into a command`, () => {
    for (const [line] of code(file).matchAll(/run: .*/g)) assert.doesNotMatch(line, /\$\{\{/);
  });
}

const PILOT_WORKFLOWS = ['pilot-round.yml', 'pilot-arena.yml'];
/** Each `run:` of a workflow, with the whole of a script of several lines. */
const RUNS = /^ +(?:- )?run: (?:\|\n(?: {10}.*\n)+|.*)/gm;

/** The jobs of the pilot workflows that have a machine of their own: the one that asks models, and those that fly. */
function pilotJobs() {
  const jobs = PILOT_WORKFLOWS.flatMap((f) =>
    code(f)
      .split(/^jobs:\n/m)[1]
      .split(/^  (?=[\w-]+:$)/m)
      .filter((j) => j.includes('runs-on:')),
  );
  assert.deepEqual(
    jobs.map((j) => j.split(':')[0]),
    ['ask', 'practise', 'rate'],
  );
  return jobs;
}

test('the jobs that fly pilots written by models have access to nothing, and the one that asks for them never flies any', () => {
  for (const job of pilotJobs()) {
    const flies = /practise\.ts|pilots\/run\.ts/.test(job);
    assert.equal(flies, !HAS_ACCESS.test(job), job.split(':')[0]);
    if (flies) assert.doesNotMatch(job, /permissions:/);
  }
});

for (const file of PILOT_WORKFLOWS) {
  test(`${file} may only read the repository`, () => assert.match(code(file), READ_ONLY));

  test(`${file}: what was typed goes in through the environment, not into a command`, () => {
    const runs = [...code(file).matchAll(RUNS)];
    assert.ok(runs.length > 0);
    for (const [line] of runs) assert.doesNotMatch(line, /\$\{\{/);
  });
}

test('the pilot arena has as many rounds as the contest', () =>
  assert.equal(code('pilot-arena.yml').match(/uses: .*pilot-round\.yml/g)!.length, ROUNDS));

test('only a run on main asks models for pilots', () =>
  assert.match(pilotJobs()[0], /if: github\.ref == 'refs\/heads\/main'/));

// (The library would use a key in place of the job's own identity.)
test('the job that asks models has no API key', () => assert.doesNotMatch(pilotJobs()[0], /ANTHROPIC_API_KEY/));

/** An action of somebody else's that a workflow uses, with its line. */
const USED_ACTION = /^[ -]*uses: (?!\.\/)(\S+).*$/gm;
/** A commit, and the version it is, in a comment. */
const BY_COMMIT = /@[0-9a-f]{40} # v\d+\.\d+\.\d+/;
/** The setting that pins mise's version. */
const MISE_VERSION = /with: \{ version: \d+\.\d+\.\d+ \}/;

test('every GitHub Action is named by its commit, as a tag can be moved to other code', () => {
  let found = 0;
  for (const f of readdirSync(new URL('.github/workflows/', root)))
    for (const [line, action] of read(`.github/workflows/${f}`).matchAll(USED_ACTION)) {
      found++;
      assert.match(line, BY_COMMIT, `${f}: ${action}`);
    }
  assert.ok(found > 20);
});

// Without a version, the action takes the newest mise there is.
test('mise is named by its version wherever a workflow sets it up', () => {
  for (const f of readdirSync(new URL('.github/workflows/', root))) {
    const steps = code(f)
      .split(/^ +- /m)
      .filter((step) => step.includes('jdx/mise-action@'));
    for (const step of steps) assert.match(step, MISE_VERSION, f);
  }
});

/** The job that says what changed. */
const CHANGES_JOB = /^  changes:\n(?:(?:    .*)?\n)+/m;
/** The files that its step for libraries looks at. */
const LIBRARY_FILES = /id: libraries\n[^]*?git diff --quiet "\$BEFORE" -- (.*?) \|\| echo changed=true/;
/** The step that then checks the versions against the commit before. */
const CHECK_AGES =
  /if: steps\.libraries\.outputs\.changed\n        env:\n          BEFORE: .*\n        run: node tools\/library-age\.ts "\$BEFORE"\n/;

test('CI checks the age of new library versions whenever a lockfile or its .npmrc changes', () => {
  const job = CHANGES_JOB.exec(code('test.yml'))![0];
  const files = FOLDERS.flatMap((f) => [`${f}package-lock.json`, `${f}.npmrc`]);
  const listed = LIBRARY_FILES.exec(job)![1].split(' ');
  assert.deepEqual(listed.sort(), files.sort());
  assert.match(job, CHECK_AGES);
  // The commit without the change, for the list and the check alike (and the TLA+ models), which has to be there.
  const before = "${{ github.event_name == 'push' && github.event.before || 'HEAD^' }}";
  assert.deepEqual(
    [...job.matchAll(/BEFORE: (.*)/g)].map((m) => m[1]),
    [before, before, before],
  );
  assert.match(job, /fetch-depth: 0\n/);
});

test('the source maps go to Sentry after each run of the workflow that deploys', () => {
  const name = /^name: (.*)$/m.exec(read('.github/workflows/pages.yml'))![1];
  assert.ok(read('.github/workflows/source-maps.yml').includes(`    workflows: [${name}]\n`), name);
});
