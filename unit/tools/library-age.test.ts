import '../support/no-network.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { added, check, FOLDERS, problem, rules, rulesFor } from '../../tools/library-age.ts';

const root = new URL('../../', import.meta.url);
const NOW = Date.parse('2026-12-25T12:00:00Z');
const week = { days: 7, exempt: [] };
const lib = (name: string, version: string) => ({
  name,
  version,
  resolved: `https://registry.npmjs.org/${name}/-/${name.split('/').pop()}-${version}.tgz`,
  integrity: 'sha512-x',
  bundled: false,
});
const lock = (packages: Record<string, object>) => JSON.stringify({ packages: { '': { name: 'game' }, ...packages } });

/** A file that says which versions npm installs. */
const LOCKFILE = /(^|\/)(package-lock|npm-shrinkwrap)\.json$/;

test('every folder with a lockfile makes npm wait a week for new versions', () => {
  // npm would read an npm-shrinkwrap.json instead of the lockfile beside it.
  const files = spawnSync('git', ['ls-files', '-co', '--exclude-standard'], {
    cwd: root,
    encoding: 'utf8',
  }).stdout.split('\n');
  assert.deepEqual(files.filter((f) => LOCKFILE.test(f)).sort(), FOLDERS.map((f) => `${f}package-lock.json`).sort());
  for (const folder of FOLDERS) assert.equal(rules(readFileSync(new URL(`${folder}.npmrc`, root), 'utf8')).days, 7);
});

test("an .npmrc says how long versions wait and which packages needn't", () => {
  assert.deepEqual(
    rules('# why\nmin-release-age=5\nmin-release-age-exclude[]=vite\nmin-release-age-exclude[]=@sentry/browser\n'),
    { days: 5, exempt: ['vite', '@sentry/browser'] },
  );
  assert.throws(() => rules('#min-release-age=5\n'));
  assert.throws(() => rules('min-release-age=0\n'), 'no wait at all');
  // What npm would read otherwise than the check, or that sends it elsewhere.
  for (const line of [
    'registry=https://example.com/',
    '@a:registry=https://example.com/',
    'min-release-age-exclude[]=three*',
    'min-release-age-exclude[] = three',
    ' min-release-age=1',
    '# why\rregistry=https://example.com/',
    '#\rmin-release-age-exclude[]=*',
  ]) {
    assert.throws(() => rules(`min-release-age=7\n${line}\n`), line);
  }
});

test('an exemption only counts in the pull request that adds it', () => {
  const one = 'min-release-age=7\nmin-release-age-exclude[]=vite\n',
    two = `${one}min-release-age-exclude[]=three\n`;
  assert.deepEqual(rulesFor('min-release-age=7\n', one).exempt, ['vite']);
  assert.deepEqual(rulesFor(one, two).exempt, ['three']);
  assert.deepEqual(rulesFor(undefined, one), { days: 7, exempt: ['vite'] });
});

/** A lockfile's entry for vite, with this changed. */
const vite = (changed: object = {}) => ({ version: '1.0.0', resolved: lib('vite', '1.0.0').resolved, ...changed });

test('a changed lockfile is checked for what is new in it, the libraries of libraries too', () => {
  const before = lock({ 'node_modules/vite': vite() });
  const after = lock({
    'node_modules/vite': vite(),
    'node_modules/vite/node_modules/@a/deep': lib('@a/deep', '2.0.0'),
    'node_modules/other/node_modules/@a/deep': lib('@a/deep', '2.0.0'), // (the same one twice)
    'node_modules/alias': { ...lib('real', '3.0.0') },
  });
  assert.deepEqual(added(before, after), [lib('@a/deep', '2.0.0'), lib('real', '3.0.0')]);
  assert.equal(added(undefined, after).length, 3, 'a new lockfile');
});

test('a version that now comes from elsewhere, or with other contents, is new', () => {
  const before = lock({ 'node_modules/vite': vite() }),
    now = (changed: object) => added(before, lock({ 'node_modules/vite': vite(changed) }));
  assert.equal(now({ resolved: 'https://example.com/vite.tgz' }).length, 1, 'the same version from elsewhere');
  assert.equal(now({ integrity: 'sha512-other' }).length, 1, 'other contents');
});

/** A library that comes inside another package's file. */
const inside = () =>
  added(undefined, lock({ 'node_modules/a/node_modules/@b/b': { version: '1.0.0', inBundle: true } }))[0];
const LONG_AGO = '2020-01-01T00:00:00Z';

test("what comes inside another package's file has no address, and is as old as npm says, as npm may download it after all", () => {
  const bundled = inside();
  assert.equal(problem(bundled, { '1.0.0': LONG_AGO }, week, NOW), undefined);
  const tooNew = problem(bundled, { '1.0.0': '2026-12-24T00:00:00Z' }, week, NOW)!;
  assert.ok(tooNew.includes('@b/b 1.0.0 is less than 7 days old'), tooNew);
  assert.ok(problem({ ...bundled, resolved: 'https://example.com/b.tgz' }, { '1.0.0': LONG_AGO }, week, NOW));
});

test('a name or a version that npm would take for an address is refused', () => {
  for (const odd of [{ name: 'b@https://example.com/b.tgz?' }, { version: 'https://example.com/b.tgz' }]) {
    const sent = { ...inside(), ...odd };
    assert.match(problem(sent, { [sent.version]: LONG_AGO }, week, NOW)!, /isn't a name and a version/);
  }
});

test('a version waits until it is a week old, unless its package is exempt', () => {
  const published = { '1.0.0': '2026-12-18T11:00:00Z', '1.0.1': '2026-12-18T13:00:00Z' };
  assert.equal(problem(lib('vite', '1.0.0'), published, week, NOW), undefined);
  const waiting = problem(lib('vite', '1.0.1'), published, week, NOW)!;
  assert.ok(waiting.includes('vite 1.0.1 is less than 7 days old: it can be used from 2026-12-25T13:00'), waiting);
  assert.equal(problem(lib('vite', '1.0.1'), published, { days: 7, exempt: ['vite'] }, NOW), undefined);
  assert.ok(problem(lib('vite', '1.0.1'), published, { days: 7, exempt: ['three'] }, NOW));
});

test('a library from anywhere but its own place on npm, or gone from it, is refused, exempt or not', () => {
  const published = { '1.0.0': LONG_AGO },
    exempt = { days: 7, exempt: ['vite'] };
  /** What is wrong with an exempt vite that is said to come from there. */
  const from = (resolved: string) => problem({ ...lib('vite', '1.0.0'), resolved }, published, exempt, NOW);
  assert.match(from('https://example.com/vite-1.0.0.tgz')!, /example\.com/);
  assert.match(from(lib('vite', '1.0.1').resolved)!, /vite-1\.0\.1/, "another version's file");
  assert.match(from(lib('evil', '1.0.0').resolved)!, /evil/);
  assert.ok(from(''));
  assert.match(problem(lib('vite', '9.9.9'), published, exempt, NOW)!, /isn't on npm/);
});

/** An npm where every package was published today. */
const young = async () => ({ '1.0.0': '2026-12-25T00:00:00Z' });

test('a folder is checked with the exemptions of this pull request alone', async () => {
  const plain = 'min-release-age=7\n',
    exempt = `${plain}min-release-age-exclude[]=vite\n`;
  const lockfile = lock({ 'node_modules/vite': lib('vite', '1.0.0') }),
    after = { lockfile, npmrc: exempt };
  assert.deepEqual((await check({ npmrc: plain }, after, young, NOW)).problems, []);
  assert.equal((await check({ npmrc: exempt }, after, young, NOW)).problems.length, 1);
  assert.deepEqual((await check({ lockfile, npmrc: exempt }, after, young, NOW)).problems, [], 'nothing new');
});

test("an npm that doesn't answer about a package fails the check, which goes on with the others", async () => {
  const two = {
    lockfile: lock({ 'node_modules/vite': lib('vite', '1.0.0'), 'node_modules/three': lib('three', '1.0.0') }),
    npmrc: 'min-release-age=7\n',
  };
  const npm = async (name: string) => (name === 'vite' ? Promise.reject(new Error('HTTP 503')) : young());
  const { problems } = await check({}, two, npm, NOW);
  assert.match(problems[0], /vite 1\.0\.0 .*HTTP 503/);
  assert.match(problems[1], /three 1\.0\.0 is less than/);
});

/** Runs the tool on all that the lockfiles have, with an npm that gives every version this age, or lacks it. */
function run(days: number, versions = 'time') {
  const npm = `const { readFileSync } = await import('node:fs'), { packages } = JSON.parse(readFileSync('package-lock.json', 'utf8'));
    const others = ${JSON.stringify(FOLDERS.filter(Boolean))}.map((folder) => JSON.parse(readFileSync(folder + 'package-lock.json', 'utf8')).packages), locks = [packages, ...others];
    const time = Object.fromEntries(locks.flatMap(Object.values).map((p) => [p.version, new Date(Date.now() - ${days} * 864e5).toISOString()]));
    globalThis.fetch = async () => Response.json({ time, versions: ${versions} });`;
  const nothing = '4b825dc642cb6eb9a060e54bf8d69288fbee4904'; // git's empty folder
  return spawnSync(
    process.execPath,
    ['--import', `data:text/javascript,${encodeURIComponent(npm)}`, 'tools/library-age.ts', nothing],
    { cwd: fileURLToPath(root), encoding: 'utf8' },
  );
}

/** What the tool says of the lockfiles when nothing is wrong with them. */
const ALL_ACCEPTED =
  /^package-lock\.json: \d{3} new versions, 0 refused\nservices\/package-lock\.json: \d+ new versions, 0 refused\ntools\/testing\/stryker\/package-lock\.json: \d+ new versions, 0 refused\n$/;

test('the tool passes lockfiles whose versions are all old enough, and counts them', () => {
  const { status, stdout, stderr } = run(8);
  assert.equal(status, 0, stderr);
  assert.match(stdout, ALL_ACCEPTED);
});

test('the tool fails when a lockfile has a version that is too new, and names it', () => {
  const { status, stderr } = run(6);
  assert.equal(status, 1);
  assert.match(stderr, /^services\/package-lock\.json: wrangler \S+ is less than 7 days old/m);
});

test('the tool fails when a lockfile has a version that was taken down', () => {
  const { status, stderr } = run(8, '{}');
  assert.equal(status, 1);
  assert.ok(stderr.includes("isn't on npm"), stderr);
});
