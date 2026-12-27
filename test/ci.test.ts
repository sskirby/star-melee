import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { globSync, readFileSync, readdirSync } from 'node:fs';
import { ROUNDS } from '../pilots/authors/contestants.ts';
import { checkFound, deal, slowIn } from '../tools/e2e-part.ts';
import { FOLDERS } from '../tools/library-age.ts';
import { STAMPS } from '../tools/stamp.ts';

const root = new URL('../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const workflow = read('.github/workflows/test.yml');

test('CI checks every TLA+ model, each on one machine', () => {
  const files = readdirSync(new URL('tla/', root));
  const models = files.filter((f) => f.endsWith('.cfg')).map((f) => f.slice(0, -4)).sort();
  const machines = /models: \[(.*?)\]/.exec(workflow)![1].split(', ').map((names) => names.split(' '));
  // A name is one model or all of a module's, as in tools/tla.ts.
  const checked = machines.flatMap((names) => models.filter((m) => names.some((n) => m === n || m.startsWith(`${n}.`))));
  assert.deepEqual(checked.sort(), models);
  const modules = files.filter((f) => f.endsWith('.tla')).map((f) => f.slice(0, -4));
  assert.deepEqual(modules.filter((m) => !models.some((model) => model.startsWith(`${m}.`))), [], 'modules with no model to check');
});

test('CI checks the TLA+ models again whenever something they are checked with changes', () => {
  assert.deepEqual(/git diff --quiet "\$BEFORE" -- (.*?) \|\|/.exec(workflow)![1].split(' '), ['tla', 'tools/tla.ts', 'mise.toml', '.github/workflows/test.yml']);
  // The tool stands alone: a file of ours it imported would have to be on the list too.
  const imports = [...read('tools/tla.ts').matchAll(/\bfrom\s+['"](.+?)['"]|\bimport\s*\(?\s*['"](.+?)['"]/g)].map((m) => m[1] ?? m[2]);
  assert.ok(imports.length > 3);
  assert.deepEqual(imports.filter((i) => !i.startsWith('node:')), []);
});

test('CI runs every unit test file once, and those that show whether fights are the same on every processor on ARM too', () => {
  const machines = [...workflow.matchAll(/^ +- \{ os: (\S+), files: '(.+?)' \}$/gm)].map(([, os, files]) => ({ os, files }));
  const all = globSync('test/*.test.ts', { cwd: root }).sort();
  assert.ok(all.length > 50);
  const on = (os: string) => machines.filter((m) => m.os === os).flatMap((m) => globSync(m.files, { cwd: root })).sort();
  assert.deepEqual(on('ubuntu-latest'), all);
  assert.deepEqual(on('ubuntu-24.04-arm'), ['test/replays.test.ts', 'test/trig.test.ts']);
  assert.match(workflow, /^        run: npm test -- test\/ci\.test\.ts '\$\{\{ matrix\.files \}\}'$/m);
});

test('what counts the balance version has all of main\'s history', () => {
  for (const [file, before] of [['pages.yml', '- run: npx vite build'], ['leaderboard-check.yml', '- run: node tools/leaderboard.ts replay']]) {
    const job = read(`.github/workflows/${file}`).split(before)[0].split('actions/checkout').at(-1)!;
    assert.match(job, /^@\S+.*\n +with:\n(?: +ref:.*\n)? +fetch-depth: 0/, file);
  }
});

test('CI has one machine for each part of the browser tests', () => {
  const parts = /^        part: \[(.*?)\]$/m.exec(workflow)![1].split(', ').map(Number);
  assert.deepEqual(parts, parts.map((_, i) => i + 1));
  assert.match(workflow, /^        run: node tools\/e2e-part\.ts \$\{\{ matrix\.part \}\} \$\{\{ strategy\.job-total \}\}$/m);
});

test('a new push stops the tests of the PR\'s last one, but never those of another PR or of main', () => {
  assert.match(workflow, /^concurrency:\n  group: tests-\$\{\{ github\.event\.pull_request\.number \|\| github\.sha \}\}\n  cancel-in-progress: true$/m);
});

test('one check of the leaderboard runs at a time, on one machine, however many runs are sent', () => {
  const checking = read('.github/workflows/leaderboard-check.yml');
  assert.match(checking, /^concurrency:\n  group: leaderboard-check(?: #[^\n]*)?\n\n/m); // the whole workflow's, the same for every run of it, and stopping none
  assert.match(checking, /^  replay:\n    needs: fetch$/m);
  assert.match(checking, /^  save:\n    needs: \[fetch, replay\]$/m);
  assert.doesNotMatch(checking, /matrix:/);
  // Whichever of them fails or runs out of time, the owner hears of it.
  assert.match(checking, /^  failed:\n    needs: \[fetch, replay, save\]\n    if: always\(\) && \(contains\(needs\.\*\.result, 'failure'\) \|\| contains\(needs\.\*\.result, 'cancelled'\)\)\n/m);
  assert.match(checking, /node tools\/leaderboard\.ts failed$/m);
});

test('whatever goes wrong with the names, the check saves the runs, and says so', () => {
  const save = /^  save:\n([\s\S]*?)^  failed:/m.exec(read('.github/workflows/leaderboard-check.yml'))![1], steps = save.split(/^      - /m);
  const names = steps.filter((s) => /leaderboard-names\.ts|npm ci/.test(s));
  assert.equal(names.length, 4);
  for (const step of names) assert.match(step, /continue-on-error: true\n {8}timeout-minutes: \d\n/);
  assert.match(names[3], /^if: contains\(steps\.\*\.outcome, 'failure'\)\n/);
  assert.match(names[3], /leaderboard-names\.ts failed verdicts\.json/);
  assert.match(steps.at(-1)!, /^if: needs\.fetch\.outputs\.runs != '0'\n {8}run: node tools\/leaderboard\.ts save/);
});

test('new names are judged also when no run waits', () => {
  const checking = read('.github/workflows/leaderboard-check.yml');
  assert.match(checking, /needs\.replay\.result == 'skipped' && needs\.fetch\.outputs\.names != '0'/);
  assert.match(checking, /^ {6}names: \$\{\{ steps\.fetch\.outputs\.names \}\}$/m);
  assert.match(read('tools/leaderboard.ts'), /GITHUB_OUTPUT, `runs=\$\{runs\.length\}\\nnames=\$\{names\.length\}\\n`/);
});

const LISTING = `Listing tests:
  [chromium] › a.spec.ts:1:1 › one
  [chromium] › a.spec.ts:2:1 › two
  [chromium] › b.spec.ts:1:1 › group › three
Total: 3 tests in 2 files
`;

test('the browser tests are dealt out to the machines, each test to one', () => {
  assert.deepEqual(deal(LISTING, 1, 2, {}), ['[chromium] › a.spec.ts:1:1 › one', '[chromium] › b.spec.ts:1:1 › group › three']);
  assert.deepEqual(deal(LISTING, 2, 2, {}), ['[chromium] › a.spec.ts:2:1 › two']);
});

test('the slow browser tests are shared out so that the machines finish together', () => {
  const [one, two, three] = LISTING.split('\n').slice(1, 4).map((l) => l.trim());
  // The slowest comes last in the list, and still goes first.
  assert.deepEqual([1, 2].map((part) => deal(LISTING, part, 2, { 'a.spec.ts › one': 9, 'b.spec.ts › group › three': 10 })), [[three], [one, two]]);
  // Without a list of its own, it goes by e2e/slow-tests.json.
  const [[slowest, seconds]] = Object.entries(JSON.parse(read('e2e/slow-tests.json')) as Record<string, number>);
  assert.ok(seconds > 5);
  const last = `[chromium] › ${slowest.replace(' › ', ':9:1 › ')}`;
  assert.deepEqual(deal(LISTING.replace('Total: 3', `  ${last}\nTotal: 4`), 1, 2), [last]);
});

test('every browser test runs on one machine, whatever the list of slow ones says', () => {
  const names = Array.from({ length: 40 }, (_, i) => `[chromium] › a.spec.ts:${i + 1}:1 › test ${i}`);
  const listing = `${names.join('\n')}\nTotal: 40 tests in 1 file\n`;
  const slow = { 'a.spec.ts › test 3': 500, 'a.spec.ts › test 9': 4, 'a.spec.ts › a test since deleted': 8, 'a.spec.ts › test 5': '24', 'a.spec.ts › test 0': 'abc', 'a.spec.ts › test 6': {}, 'a.spec.ts › test 7': NaN, 'a.spec.ts › test 8': Infinity, 'a.spec.ts › test 4': -3 };
  for (const parts of [1, 3, 7]) assert.deepEqual(Array.from({ length: parts }, (_, i) => deal(listing, i + 1, parts, slow)).flat().sort(), names.toSorted(), `${parts} parts`);
});

test('the slow browser tests are read from the logs of CI', () => {
  const log = `2026-12-23T08:31:31.4Z Running 4 tests using 1 worker
2026-12-23T08:31:40.0Z   ✓  1 [chromium] › e2e/a.spec.ts:10:1 › one (320ms)
2026-12-23T08:31:40.1Z   ✓  2 [chromium] › e2e/a.spec.ts:20:3 › group › two (it waits) (4.4s)
2026-12-23T08:31:40.2Z   ✓  3 [chromium] › e2e/b.spec.ts:30:1 › three (1.1m)
2026-12-23T08:31:40.3Z   ✓  4 [chromium] › e2e/b.spec.ts:40:1 › four (2.9s)
`;
  assert.deepEqual(Object.entries(slowIn([log])), [['b.spec.ts › three', 66], ['a.spec.ts › group › two (it waits)', 4], ['b.spec.ts › four', 3]]);
  // Of several runs, the middle one counts.
  const other = (seconds: number) => log.replace('(1.1m)', `(${seconds}.0s)`);
  assert.equal(slowIn([log, other(5), other(6)])['b.spec.ts › three'], 6);
  assert.throws(() => slowIn([log, 'nothing']), /No tests in these logs/);
});

test('the list of slow browser tests names real ones', () => { // or none would be found, and nothing would say so
  const slow = Object.keys(JSON.parse(readFileSync(new URL('e2e/slow-tests.json', root), 'utf8')) as object);
  const found = slow.filter((test) => {
    const [file, ...titles] = test.split(' › ');
    const code = globSync(`e2e/${file}`, { cwd: root }).map((f) => readFileSync(new URL(f, root), 'utf8')).join('').replaceAll("\\'", "'");
    return code.includes(titles.at(-1)!);
  });
  assert.ok(found.length > slow.length / 2, `only ${found.length} of ${slow.length} are still there: note them again with \`mise exec -- node tools/e2e-part.ts times <run ids>\``);
});

test('noting the slow tests without naming a run says how', () => {
  const { status, stderr } = spawnSync(process.execPath, ['tools/e2e-part.ts', 'times'], { cwd: root, encoding: 'utf8' });
  assert.equal(status, 1);
  assert.match(stderr, /^Usage: /);
});

test('a list of browser tests that cannot be read, or tests playwright does not find again, stop CI', () => {
  assert.throws(() => deal(LISTING.replaceAll('›', '>'), 1, 2), /Read 0 tests from a list of 3/);
  assert.throws(() => deal(LISTING.replace('chromium] › ', 'chromium] ').replace('ts:1:1 › one', 'ts:1:1 one'), 1, 2), /Read 2 tests from a list of 3/);
  assert.throws(() => deal('Listing tests:\nTotal: 0 tests in 0 files\n', 1, 2), /Read 0 tests/);
  assert.doesNotThrow(() => checkFound(deal(LISTING, 2, 2), 'Total: 1 test in 1 file\n'));
  assert.throws(() => checkFound(deal(LISTING, 1, 2), 'Total: 1 test in 1 file\n'), /found 1 of these 2 tests/);
});

const jobs = workflow.split(/^jobs:\n/m)[1];
const passed = jobs.slice(jobs.search(/^  passed:/m));

test('the "CI passed" job waits for every other job of the tests', () => {
  const names = [...jobs.matchAll(/^  ([\w-]+):\s*(#.*)?$/gm)].map((m) => m[1]).filter((n) => n !== 'passed');
  assert.deepEqual(/^    needs: \[(.*?)\]/m.exec(passed)?.[1].split(', ').sort(), names.sort());
});

test('the "CI passed" job always runs, and passes only if all the others did', () => {
  assert.match(passed, /^    if: always\(\)/m); // GitHub counts a skipped check as passed
  const script = /^        run: \|\n((?:          .*\n)+)/m.exec(passed)![1];
  const exit = (results: Record<string, string>, models?: string) => {
    const needs = Object.fromEntries(Object.entries({ unit: 'success', changes: 'success', tla: 'success', ui: 'success', ...results }).map(([job, result]) => [job, { result, outputs: job === 'changes' ? { models } : {} }]));
    return spawnSync('bash', ['-e', '-c', script], { env: { ...process.env, NEEDS: JSON.stringify(needs) } }).status;
  };
  assert.equal(exit({}), 0);
  assert.equal(exit({ tla: 'skipped' }), 0, 'no model changed');
  assert.notEqual(exit({ tla: 'skipped' }, 'true'), 0, 'a model changed');
  assert.notEqual(exit({ changes: 'failure', tla: 'skipped' }), 0, 'nobody knows whether a model changed');
  for (const job of ['unit', 'changes', 'tla', 'ui']) for (const bad of ['failure', 'cancelled']) assert.notEqual(exit({ [job]: bad }), 0, `${job} ${bad}`);
  for (const job of ['unit', 'changes', 'ui']) assert.notEqual(exit({ [job]: 'skipped' }), 0, `${job} skipped`);
});

/** A workflow without its comments. */
const code = (file: string) => read(`.github/workflows/${file}`).replace(/(^|\s)#.*$/gm, '');

test('no workflow uses pull_request_target, which GitHub blocks in public repositories by default', () => {
  for (const f of readdirSync(new URL('.github/workflows/', root))) assert.doesNotMatch(code(f), /pull_request_target/, f);
});

test('a PR is judged by main\'s copy of the stamps tool', () => {
  assert.match(code('stamps.yml'), /uses: actions\/checkout@\S+\s+with:\s+ref: main\s/);
});

test('the job that looks for the stamps shows what it finds as their check, and may do so', () => {
  assert.match(code('stamps.yml'), /^permissions:\n(  .*\n)*  statuses: write\s/m);
  assert.match(code('stamps.yml'), /run: node tools\/stamp\.ts check .* --report\s/);
});

test('the job that looks for the stamps has the name that tools/pr.ts knows, which is not their check\'s', () => {
  const name = /^    name: (.*?)\s*$/m.exec(code('stamps.yml'))![1];
  assert.equal(name, /STAMPS_JOB = '(.*?)'/.exec(read('tools/pr.ts'))![1]);
  assert.notEqual(name, STAMPS); // or the job, which passes without the stamps, would pass for the check
});

test('a deploy that is run again finds the site it uploaded, not the first try\'s too', () => {
  const names = [...read('.github/workflows/pages.yml').matchAll(/^          (?:artifact_)?name: ([^#\n]*[^#\n ])/gm)].map((m) => m[1]);
  assert.deepEqual(names, Array(3).fill('github-pages-${{ github.run_attempt }}')); // the upload, and both tries at deploying it
});

test('the leaderboard is deployed again when any file of its service changes', () => {
  const seen = new Set<string>(), visit = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    if (file.endsWith('.ts')) for (const [, from] of read(file).matchAll(/^import (?!type )[^;]*?from '(\.[^']+)'/gm)) visit(new URL(from, new URL(file, root)).href.slice(root.href.length));
  };
  visit('leaderboard/worker.ts');
  assert.ok(seen.size > 40);
  const listed = [...read('.github/workflows/leaderboard-deploy.yml').matchAll(/^      - ([\w./*-]+)/gm)].map((m) => m[1]);
  assert.deepEqual([...seen].filter((f) => !listed.some((l) => (l.endsWith('/**') ? f.startsWith(l.slice(0, -2)) : f === l))), []);
});

test('the job that plays strangers\' leaderboard runs never has a secret, and the ones with the token never play a run', () => {
  const workflow = code('leaderboard-check.yml'), jobs = workflow.split(/^  (?=\w+:$)/m).filter((j) => /^(fetch|replay|save):/.test(j));
  assert.equal(jobs.length, 3);
  for (const job of jobs) {
    const plays = /leaderboard\.ts replay/.test(job);
    assert.equal(/secrets\.|github\.token/.test(job), !plays, job.split('\n')[0]);
  }
  assert.match(workflow, /^permissions:\n  contents: read$/m);
  const [fetch, replay] = jobs;
  assert.match(replay, /ref: main\n\s+fetch-depth: 0/, 'or a release newer than the job would be unknown to it');
  assert.match(replay, /if: needs\.fetch\.outputs\.runs != '0'/);
  // Nothing happens before the account is set up.
  for (const job of [fetch, code('leaderboard-remove.yml'), code('leaderboard-deploy.yml')]) assert.match(job, /^    if: vars\.CLOUDFLARE_ACCOUNT_ID && github\.ref == 'refs\/heads\/main'$/m);
  // What a person or a stranger typed goes in through the environment, not into a command.
  for (const f of ['leaderboard-check.yml', 'leaderboard-remove.yml', 'leaderboard-deploy.yml']) for (const [line] of code(f).matchAll(/run: .*/g)) assert.doesNotMatch(line, /\$\{\{/, f);
});

test('the jobs that fly pilots written by models have access to nothing, and the one that asks for them never flies any', () => {
  const round = code('pilot-round.yml'), arena = code('pilot-arena.yml');
  const jobs = [round, arena].flatMap((w) => w.split(/^jobs:\n/m)[1].split(/^  (?=[\w-]+:$)/m).filter((j) => j.includes('runs-on:')));
  assert.deepEqual(jobs.map((j) => j.split(':')[0]), ['ask', 'practise', 'rate']);
  for (const job of jobs) {
    const flies = /practise\.ts|pilots\/run\.ts/.test(job);
    assert.equal(flies, !/secrets\.|github\.token|id-token|authors\/ask\.ts/.test(job), job.split(':')[0]);
    if (flies) assert.doesNotMatch(job, /permissions:/);
  }
  for (const w of [round, arena]) {
    assert.match(w, /^permissions:\n  contents: read$/m);
    for (const [line] of w.matchAll(/^ +(?:- )?run: (?:\|\n(?: {10}.*\n)+|.*)/gm)) assert.doesNotMatch(line, /\$\{\{/, 'what was typed goes in through the environment');
  }
  assert.equal(arena.match(/uses: .*pilot-round\.yml/g)!.length, ROUNDS);
  assert.match(jobs[0], /if: github\.ref == 'refs\/heads\/main'/);
  assert.doesNotMatch(jobs[0], /ANTHROPIC_API_KEY/, 'which the library would use in place of the job\'s own identity');
});

test('every GitHub Action is named by its commit, as a tag can be moved to other code, and mise by its version', () => {
  let found = 0;
  for (const f of readdirSync(new URL('.github/workflows/', root))) {
    for (const [line, action] of read(`.github/workflows/${f}`).matchAll(/^[ -]*uses: (?!\.\/)(\S+).*$/gm)) {
      found++;
      assert.match(line, /@[0-9a-f]{40} # v\d+\.\d+\.\d+/, `${f}: ${action}`);
    }
    // Without a version, the action takes the newest mise there is.
    const steps = code(f).split(/^ +- /m).filter((step) => step.includes('jdx/mise-action@'));
    for (const step of steps) assert.match(step, /with: \{ version: \d+\.\d+\.\d+ \}/, f);
  }
  assert.ok(found > 20);
});

test('CI checks the age of new library versions whenever a lockfile or its .npmrc changes', () => {
  const job = /^  changes:\n(?:(?:    .*)?\n)+/m.exec(code('test.yml'))![0];
  const files = FOLDERS.flatMap((f) => [`${f}package-lock.json`, `${f}.npmrc`]);
  const listed = /id: libraries\n[^]*?git diff --quiet "\$BEFORE" -- (.*?) \|\| echo changed=true/.exec(job)![1].split(' ');
  assert.deepEqual(listed.sort(), files.sort());
  assert.match(job, /if: steps\.libraries\.outputs\.changed\n        env:\n          BEFORE: .*\n        run: node tools\/library-age\.ts "\$BEFORE"\n/);
  // The commit without the change, for the list and the check alike (and the TLA+ models), which has to be there.
  const before = "${{ github.event_name == 'push' && github.event.before || 'HEAD^' }}";
  assert.deepEqual([...job.matchAll(/BEFORE: (.*)/g)].map((m) => m[1]), [before, before, before]);
  assert.match(job, /fetch-depth: 0\n/);
});
