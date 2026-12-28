// The build's own settings (vite.config.ts).
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runInNewContext } from 'node:vm';
import { fileURLToPath } from 'node:url';
import { build, loadConfigFromFile, type Rolldown } from 'vite';
import { rulesHash } from '../src/gauntlet.ts';
import { loadConfig } from '../src/config.ts';
import { balanceOf } from '../tools/balance.ts';
import { readJson } from './helpers.ts';

const FILE = fileURLToPath(new URL('../vite.config.ts', import.meta.url));

/** Makes a thing when it is first asked for, and then gives the same one: loading the config or building takes seconds. */
function once<T>(make: () => Promise<T>): () => Promise<T> {
  let made: Promise<T> | undefined;
  return () => (made ??= make());
}

/** The config as it is loaded by a build of the commit `sha`, or by one that is no release. */
async function loaded(sha?: string) {
  const { GITHUB_SHA } = process.env;
  const set = (to: string | undefined) => { if (to === undefined) delete process.env.GITHUB_SHA; else process.env.GITHUB_SHA = to; };
  set(sha);
  try { return (await loadConfigFromFile({ command: 'build', mode: 'production' }, FILE))!; } finally { set(GITHUB_SHA); }
}
const noRelease = once(() => loaded()), release = once(() => loaded('a'.repeat(40)));

test('the dev server neither restarts at an edit of config/ nor needs it to be right', async () => {
  const { dependencies } = await noRelease();
  assert.deepEqual(dependencies.filter((d) => /(^|\/)(src|config|schemas)\//.test(d)), [], 'files that restart it');
});

test('a release knows the balance version', async () => {
  const { config } = await release();
  assert.equal(config.define!.__BALANCE__, JSON.stringify(balanceOf(path.dirname(FILE))));
});

test('a build that is no release has no balance version', async () => assert.equal((await noRelease()).config.define!.__BALANCE__, 'null'));

/** Does loading the config for this commit, or for no release, ask git anything? (A git of our own notes it. In CI's shallow clone the balance version is null either way.) */
async function asksGit(t: TestContext, sha?: string): Promise<boolean> {
  const folder = mkdtempSync(path.join(tmpdir(), 'vite-config-')), asked = path.join(folder, 'asked'), { PATH } = process.env;
  t.after(() => { process.env.PATH = PATH; rmSync(folder, { recursive: true }); });
  writeFileSync(path.join(folder, 'git'), `#!/bin/sh\n: > '${asked}'\nexit 1\n`, { mode: 0o755 });
  process.env.PATH = `${folder}${path.delimiter}${PATH}`;
  await loaded(sha);
  return existsSync(asked);
}

test('a release counts its balance version in git', async (t) => assert.ok(await asksGit(t, 'a'.repeat(40))));

test('a local build or server starts without waiting for git', async (t) => assert.ok(!await asksGit(t)));

test('a build that is no release has no hash of the rules', async () => assert.equal((await noRelease()).config.define!.__RULES__, '""'));

test('a release knows its rules', async () => {
  const { config } = await release();
  assert.equal(config.define!.__RULES__, JSON.stringify(rulesHash(await loadConfig(readJson))));
});

/** The files of a build, which writes nothing. `line`: added to the game's code. */
async function built(line = ''): Promise<Rolldown.RolldownOutput['output']> {
  const edit = { name: 'edit', transform: (code: string, id: string) => (id.endsWith('/src/boot.ts') ? `${code}\n${line}` : undefined) };
  const { output } = (await build({ configFile: FILE, logLevel: 'silent', build: { write: false, sourcemap: false }, plugins: line ? [edit] : [] })) as Rolldown.RolldownOutput;
  assert.equal(scriptsOf(output).some((f) => f.code.includes('an edited line')), !!line, 'the edit is in the build');
  return output;
}
const scriptsOf = (output: Rolldown.RolldownOutput['output']): Rolldown.OutputChunk[] => output.filter((f) => f.type === 'chunk');

/** What a file of the build is made of. */
const madeOf = (f: Rolldown.OutputChunk) => Object.entries(f.modules).filter(([, m]) => m.renderedLength).map(([id]) => id);

const unedited = once(() => built()), asItIs = async () => scriptsOf(await unedited());
/** The names of the files that players download again once this line is added to the game. */
async function downloadedAgain(line: string) {
  const before = await asItIs(), after = scriptsOf(await built(line)).map((f) => f.fileName);
  return before.filter((f) => !after.includes(f.fileName)).map((f) => f.name).sort();
}
// (What the game and the pilot arena's page both use is in a file of its own, which Vite names after one of its modules.)
const OURS = ['arena', 'editor', 'element', 'index'];
/** A module of the config editor, or of a library other than those that the page needs at once. */
const NOT_NEEDED_AT_ONCE = /\/src\/(editor|config-edits|config-text|config-docs|config-fields)\b|\/node_modules\/(?!three|react|scheduler)/;

test('a release that changes only the game leaves players the libraries they have', async () => {
  assert.deepEqual(await downloadedAgain(`console.debug('an edited line');`), OURS);
});

// (Of three.js, the build holds what the game uses.)
test('a release that uses more of three.js has players download it again', async () => {
  assert.deepEqual(await downloadedAgain(`import { TorusKnotGeometry } from 'three'; console.debug('an edited line', TorusKnotGeometry);`), [...OURS, 'three']);
});

test('the game\'s own files hold no library', async () => {
  const own = (await asItIs()).filter((f) => ['arena', 'element', 'index'].includes(f.name));
  assert.ok(own.length >= 3);
  assert.deepEqual(own.flatMap(madeOf).filter((id) => id.includes('/node_modules/')), []);
});

test('Sentry comes without what the game never uses', async () => {
  assert.deepEqual((await asItIs()).flatMap(madeOf).filter((id) => /@sentry\/(replay|feedback)/.test(id)), []);
});

test('what the page loads at the start leaves out the config editor, with the notes on every setting and its libraries', async () => {
  const files = await asItIs();
  const first = new Set([files.find((f) => f.isEntry && f.name === 'index')!.fileName]);
  for (const name of first) for (const more of files.find((f) => f.fileName === name)!.imports) first.add(more);
  const early = files.filter((f) => first.has(f.fileName)).flatMap(madeOf);
  assert.ok(early.some((id) => id.endsWith('/src/main.ts')));
  assert.deepEqual(early.filter((id) => NOT_NEEDED_AT_ONCE.test(id)), []);
});

/** What the page `name` of a build asks for by itself, as it opens. */
async function askedForBy(name: string): Promise<[file: string, options: RequestInit][]> {
  const page = (await unedited()).find((f) => f.type === 'asset' && f.fileName === name) as Rolldown.OutputAsset;
  const line = String(page.source).split('<script>').map((s) => s.split('</script>')[0]).find((s) => s.startsWith('earlyFiles'))!;
  const asked: [string, RequestInit][] = [];
  runInNewContext(line, { fetch: async (file: string, options: RequestInit) => { asked.push([file, { ...options }]); } });
  return asked;
}

for (const name of ['index.html', 'arena.html']) test(`${name} asks for every config file as it opens, and for none from the browser's cache without checking it`, async () => {
  const read: string[] = [];
  await loadConfig((file) => { read.push(file); return readJson(file); });
  assert.deepEqual(await askedForBy(name), read.sort().map((file) => [file, { cache: 'no-cache' }]));
});
