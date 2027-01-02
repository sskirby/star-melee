// The build's own settings (vite.config.ts).
import { after, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  build,
  createServer,
  type HotPayload,
  loadConfigFromFile,
  resolveConfig,
  type InlineConfig,
  type Rolldown,
  type ViteDevServer,
} from 'vite';
import { rulesHash } from '../src/gauntlet/gauntlet.ts';
import { loadConfig } from '../src/config/config.ts';
import { releaseIn } from '../src/browser/release.ts';
import { balanceOf } from '../src/leaderboard/balance-version.ts';
import { readJson } from './support/helpers.ts';
import { once } from './support/once.ts';

const FILE = fileURLToPath(new URL('../vite.config.ts', import.meta.url));

/** The config as it is loaded by a build of the commit `sha`, or by one that is no release. */
async function loaded(sha?: string) {
  const { GITHUB_SHA } = process.env;
  const set = (to: string | undefined) => {
    if (to === undefined) delete process.env.GITHUB_SHA;
    else process.env.GITHUB_SHA = to;
  };
  set(sha);
  try {
    return (await loadConfigFromFile({ command: 'build', mode: 'production' }, FILE))!;
  } finally {
    set(GITHUB_SHA);
  }
}
const noRelease = once(() => loaded()),
  release = once(() => loaded('a'.repeat(40)));

test('the dev server neither restarts at an edit of config/ nor needs it to be right', async () => {
  const { dependencies } = await noRelease();
  assert.deepEqual(
    dependencies.filter((d) => /(^|\/)(src|config|schemas)\//.test(d)),
    [],
    'files that restart it',
  );
});

test('a release knows the balance version', async () => {
  const { config } = await release();
  assert.equal(config.define!.__BALANCE__, JSON.stringify(balanceOf(path.dirname(FILE))));
});

test('a build that is no release has no balance version', async () =>
  assert.equal((await noRelease()).config.define!.__BALANCE__, 'null'));

/** Does loading the config for this commit, or for no release, ask git anything? (A git of our own notes it. In CI's shallow clone the balance version is null either way.) */
async function asksGit(t: TestContext, sha?: string): Promise<boolean> {
  const folder = mkdtempSync(path.join(tmpdir(), 'vite-config-')),
    asked = path.join(folder, 'asked'),
    { PATH } = process.env;
  t.after(() => {
    process.env.PATH = PATH;
    rmSync(folder, { recursive: true });
  });
  writeFileSync(path.join(folder, 'git'), `#!/bin/sh\n: > '${asked}'\nexit 1\n`, { mode: 0o755 });
  process.env.PATH = `${folder}${path.delimiter}${PATH}`;
  await loaded(sha);
  return existsSync(asked);
}

test('a release counts its balance version in git', async (t) => assert.ok(await asksGit(t, 'a'.repeat(40))));

test('a local build or server starts without waiting for git', async (t) => assert.ok(!(await asksGit(t))));

test('a build that is no release has no hash of the rules', async () =>
  assert.equal((await noRelease()).config.define!.__RULES__, '""'));

test('a release knows its rules', async () => {
  const { config } = await release();
  assert.equal(config.define!.__RULES__, JSON.stringify(rulesHash(loadConfig(readJson))));
});

/** The scripts of a build, which writes nothing. `line`: added to the game's code. */
async function scripts(line = ''): Promise<Rolldown.OutputChunk[]> {
  const edit = {
    name: 'edit',
    transform: (code: string, id: string) => (id.endsWith('/src/pages/index.ts') ? `${code}\n${line}` : undefined),
  };
  const { output } = (await build({
    configFile: FILE,
    logLevel: 'silent',
    build: { write: false, sourcemap: false },
    plugins: line ? [edit] : [],
  })) as Rolldown.RolldownOutput;
  const chunks = output.filter((f) => f.type === 'chunk');
  assert.equal(
    chunks.some((f) => f.code.includes('an edited line')),
    !!line,
    'the edit is in the build',
  );
  return chunks;
}

/** What a file of the build is made of. */
const madeOf = (f: Rolldown.OutputChunk) =>
  Object.entries(f.modules)
    .filter(([, m]) => m.renderedLength)
    .map(([id]) => id);

const asItIs = once(() => scripts());
/** The names of the files that players download again once this line is added to the game. */
async function downloadedAgain(line: string) {
  const before = await asItIs(),
    after = (await scripts(line)).map((f) => f.fileName);
  return before
    .filter((f) => !after.includes(f.fileName))
    .map((f) => f.name)
    .sort();
}
// (What the game and the pilot arena's page both use is in a file of its own, which Vite names after one of its modules.)
const OURS = ['arena', 'editor', 'element', 'index'];
/** A module of the config editor, or of a library other than those that the page needs at once. */
const NOT_NEEDED_AT_ONCE =
  /\/src\/(editor|config-edits|config-text|config-docs|config-fields)\b|\/node_modules\/(?!three|react|scheduler|@sentry|web-vitals)/;

test('a release that changes only the game leaves players the libraries they have', async () => {
  assert.deepEqual(await downloadedAgain(`console.debug('an edited line');`), OURS);
});

// (Of three.js, the build holds what the game uses.)
test('a release that uses more of three.js has players download it again', async () => {
  assert.deepEqual(
    await downloadedAgain(
      `import { TorusKnotGeometry } from 'three'; console.debug('an edited line', TorusKnotGeometry);`,
    ),
    [...OURS, 'three'],
  );
});

test("the game's own files hold no library", async () => {
  const own = (await asItIs()).filter((f) => ['arena', 'element', 'index'].includes(f.name));
  assert.ok(own.length >= 3);
  assert.deepEqual(
    own.flatMap(madeOf).filter((id) => id.includes('/node_modules/')),
    [],
  );
});

test('Sentry comes without what the game never uses', async () => {
  assert.deepEqual(
    (await asItIs()).flatMap(madeOf).filter((id) => /@sentry\/(replay|feedback)/.test(id)),
    [],
  );
});

/** The modules of the files that the game's page loads at the start: its entry's, and of all that this imports. */
function loadedAtStart(files: Rolldown.OutputChunk[]): string[] {
  const first = new Set([files.find((f) => f.isEntry && f.name === 'index')!.fileName]);
  for (const name of first) for (const more of files.find((f) => f.fileName === name)!.imports) first.add(more);
  return files.filter((f) => first.has(f.fileName)).flatMap(madeOf);
}

test('what the page loads at the start leaves out the config editor, with the notes on every setting and its libraries', async () => {
  const early = loadedAtStart(await asItIs());
  assert.ok(early.some((id) => id.endsWith('/src/app/main.ts')));
  assert.deepEqual(
    early.filter((id) => NOT_NEEDED_AT_ONCE.test(id)),
    [],
  );
});

/** Each page, and what it can't do without. */
const NEEDS = {
  'index.html': ['/index.ts', '/shared/styles.css'],
  'arena.html': ['/arena.tsx', '/shared/styles.css'],
  'tools/model-gallery.html': ['/tools/model-gallery.tsx', '/tools/tools.css'],
  'tools/sound-board.html': ['/tools/sound-board.ts', '/tools/tools.css'],
  'tools/usage.html': ['/tools/usage.tsx', '/tools/tools.css'],
};
const PAGES = Object.keys(NEEDS);
/** The whole site, in a folder of its own. */
const siteFolder = mkdtempSync(path.join(tmpdir(), 'vite-build-'));
after(() => rmSync(siteFolder, { recursive: true }));
const site = once(async () => {
  await build({ configFile: FILE, logLevel: 'silent', build: { outDir: siteFolder, sourcemap: false } });
  return siteFolder;
});

test('the model gallery and the sound board are built where the game is', async () => {
  const folder = await site();
  assert.deepEqual(
    PAGES.filter((page) => !existsSync(path.join(folder, page))),
    [],
  );
});

for (const page of PAGES) {
  test(`${page} can report what stops it from starting, before it loads anything`, async () => {
    const html = readFileSync(path.join(await site(), page), 'utf8'),
      at = html.indexOf('sentry_key=');
    assert.ok(at > 0 && at < html.indexOf('type="module"') && !html.includes('REPORT_TO'));
  });
}

/** The code of all the scripts in a folder, as one text. */
const scriptsIn = (folder: string) =>
  readdirSync(folder)
    .filter((f) => f.endsWith('.js'))
    .map((f) => readFileSync(path.join(folder, f), 'utf8'))
    .join('\n');

test("the game's page says which release it is, as its code has it", async () => {
  const { id, at } = releaseIn(readFileSync(path.join(await site(), 'index.html'), 'utf8'))!;
  const code = scriptsIn(path.join(siteFolder, 'assets'));
  const [, codeId, codeAt] = /\{id:[`"'](\w+)[`"'],at:([\w.]+)/.exec(code)!; // (the minifier may write the number in hex)
  assert.deepEqual({ id, at }, { id: codeId, at: Number(codeAt) });
});

test('the model gallery and the sound board know the build that they are in, without which none of their code runs', async () => {
  const code = scriptsIn(path.join(await site(), 'tools/assets'));
  assert.deepEqual(code.match(/__(RELEASE|BUILT|RULES|BALANCE)__/g), null);
});

test('the tool pages show a tap as they show the mouse, which Tailwind leaves out by itself', async () => {
  const folder = path.join(await site(), 'tools/assets'),
    css = readdirSync(folder).filter((f) => f.endsWith('.css'));
  const styles = css.map((f) => readFileSync(path.join(folder, f), 'utf8')).join('');
  assert.ok(styles.includes(':hover') && !styles.includes('(hover:hover)'));
});

test('no file that the game needs has a name that ad blockers stop', async () => {
  assert.deepEqual(
    (await asItIs()).map((f) => f.fileName).filter((f) => /sentry|telemetry|analytics|track/i.test(f)),
    [],
  );
});

/** The dev server, for this test only, with nothing kept. */
async function devServer(t: TestContext, options: InlineConfig['server']) {
  const cacheDir = mkdtempSync(path.join(tmpdir(), 'vite-dev-'));
  const server = await createServer({
    configFile: FILE,
    logLevel: 'silent',
    cacheDir,
    optimizeDeps: { noDiscovery: true },
    server: { port: 0, host: '127.0.0.1', ws: false, ...options },
  });
  t.after(async () => {
    await server.close();
    rmSync(cacheDir, { recursive: true });
  });
  return server;
}

/**
 * What is wrong with the page at `at`: that it isn't there, or what it asks for and doesn't get, or what of `needs` it
 * doesn't ask for.
 */
async function missingOn(page: string, at: URL, needs: string[]): Promise<string[]> {
  const answer = await fetch(at);
  if (!answer.ok) return [page];
  const wanted = [
    ...(await answer.text()).matchAll(
      /<(?:link rel="(?:preload|stylesheet|icon)" href|script type="module" src)="([^"]+)"/g,
    ),
  ].map(([, url]) => new URL(url, at));
  const missing: string[] = [];
  for (const url of wanted) if (!(await fetch(url)).ok) missing.push(`${url.pathname} of ${page}`);
  const asked = wanted.map((url) => url.pathname);
  return [...missing, ...needs.filter((path) => !asked.includes(path)).map((path) => `${path} in ${page}`)];
}

// (One test for all the pages, as the server takes a while to start.)
test('the dev server has every page at its address on the site, with the font, styles and code that it asks for', async (t) => {
  const server = await (await devServer(t, { watch: null })).listen(),
    base = server.resolvedUrls!.local[0],
    missing: string[] = [];
  for (const [page, needs] of Object.entries(NEEDS))
    missing.push(...(await missingOn(page, new URL(page, base), needs)));
  assert.deepEqual(missing, []);
});

/** Waits for the server's watcher to watch all of these folders of the repository. */
async function untilWatched(server: ViteDevServer, folders: string[], signal: AbortSignal): Promise<void> {
  const waiting = new Set(folders.map((f) => path.join(path.dirname(FILE), f)));
  while (waiting.size) {
    signal.throwIfAborted();
    for (const folder of Object.keys(server.watcher.getWatched())) waiting.delete(folder);
    await new Promise((next) => setImmediate(next));
  }
}

test('the dev server notices a new file in any folder that the pages load from', { timeout: 5_000 }, async (t) => {
  const folders = ['src/ui', 'config/ships', 'schemas', 'pilots/arena', 'services/usage'];
  await untilWatched(await devServer(t, {}), folders, t.signal);
});

/** What the dev server tells the open pages when there is a new file, once it has loaded the game's styles. */
async function toldOfNewFile(t: TestContext, server: ViteDevServer): Promise<string[]> {
  const { client } = server.environments,
    told = Promise.withResolvers<string[]>();
  await client.transformRequest('/shared/styles.css');
  t.mock.method(client.hot, 'send', (message: HotPayload) =>
    told.resolve(message.type === 'update' ? message.updates.map((u) => u.path) : [message.type]),
  );
  // (A file that isn't there: a real one in src/ would be in the way of other tests.)
  server.watcher.emit('add', path.join(path.dirname(FILE), 'src/ui/new-screen.tsx'));
  return told.promise;
}

test('the dev server has the pages take their styles again when there is a new file', { timeout: 5_000 }, async (t) => {
  assert.deepEqual(await toldOfNewFile(t, await devServer(t, {})), ['/shared/styles.css']);
});

test('a new file loads no page again because of a style sheet that has failed', { timeout: 5_000 }, async (t) => {
  const server = await devServer(t, {});
  // (As Vite has one that it was asked for, and could not make.)
  await server.environments.client.moduleGraph.ensureEntryFromUrl('/tools/tools.css');
  assert.deepEqual(await toldOfNewFile(t, server), ['/shared/styles.css']);
});

/** Where a build with this --outDir goes, from the repository's folder, and whether it empties that first. */
async function output(outDir?: string) {
  const { root, build: to } = await resolveConfig({ configFile: FILE, logLevel: 'silent', build: { outDir } }, 'build');
  return { folder: path.relative(path.dirname(FILE), path.resolve(root, to.outDir)), emptied: !!to.emptyOutDir };
}

test('a build goes into dist/, in place of the one before', async () =>
  assert.deepEqual(await output(), { folder: 'dist', emptied: true }));

test('a build into another folder finds it from the repository', async () =>
  assert.equal((await output('elsewhere')).folder, 'elsewhere'));

test('a build into a folder outside the repository leaves what is there', async () =>
  assert.equal((await output(path.join(tmpdir(), 'not-ours'))).emptied, false));

const inRepository = (file: string) => readFileSync(fileURLToPath(new URL(`../${file}`, import.meta.url)), 'utf8');

for (const page of ['index.html', 'arena.html']) {
  test(`${page} asks for its font at once`, () => {
    const [, href] = /<link rel="preload" href="([^"]+)" as="font"/.exec(inRepository(`src/pages/${page}`)) ?? [];
    assert.ok(href && existsSync(fileURLToPath(new URL(`../src/pages/${href}`, import.meta.url))), href);
  });
}

test("the font's licence goes with the built site, as it asks", () => {
  assert.equal(
    inRepository('public/inter-license.txt'),
    inRepository('node_modules/@fontsource-variable/inter/LICENSE'),
  );
});

test("the licence of the music's instruments goes with the built site, as it asks", () => {
  assert.ok(inRepository('public/fluidr3-license.txt').includes('Copyright © 2000-2002, 2008 Frank Wen'));
});

test("no link on the pages goes above the folder that the game is in, which is not the site's own", () => {
  const src = new URL('../src/', import.meta.url),
    files = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter(
      (f) => f.endsWith('.tsx') && !f.startsWith('pages/tools/'),
    );
  assert.deepEqual(
    files.filter((f) => /href=.?["'`]\.\.\//.test(readFileSync(new URL(f, src), 'utf8'))),
    [],
  );
});
