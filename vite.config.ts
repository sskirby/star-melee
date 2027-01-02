// Vite builds the game into dist/ (what GitHub Pages serves) and runs the dev
// server behind `mise run serve`.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import { build, defineConfig, type Plugin, type UserConfig } from 'vite';

const root = path.dirname(fileURLToPath(import.meta.url));
/** Vite's own root: a page here (tools/usage.html) has the same address on the site (/tools/usage.html). */
const pages = path.join(root, 'src/pages');
const pageFiles = (...names: string[]) => names.map((name) => path.join(pages, name));

/** A file of src/. (The name is put together so that Vite doesn't see it: it would restart the dev server at every change to the file or what it imports, and fail with a broken one.) */
const load = <T>(file: string) => import(pathToFileURL(path.join(root, 'src', file)).href) as Promise<T>;

/** The rulesHash of config/, for a release: no other copy can send a run to the leaderboard. */
async function releaseRules(): Promise<string> {
  if (!process.env.GITHUB_SHA) return '';
  const { loadConfig } = await load<typeof import('./src/config/config.ts')>('config/config.ts');
  const { rulesHash } = await load<typeof import('./src/gauntlet/gauntlet.ts')>('gauntlet/gauntlet.ts');
  return rulesHash(loadConfig((file) => JSON.parse(readFileSync(path.join(root, file), 'utf8'))));
}

/** The balance version of a release, for the leaderboard. (No other copy counts it: that takes seconds of git, which every start of a server would wait for.) */
async function releaseBalance(): Promise<number | null> {
  if (!process.env.GITHUB_SHA) return null;
  const { balanceOf } = await load<typeof import('./src/leaderboard/balance-version.ts')>(
    'leaderboard/balance-version.ts',
  );
  return balanceOf(root);
}

/** Puts src/pages/shared/page-start.js into each page, before anything that the page loads can fail. */
const pageStart = (): Plugin => ({
  name: 'page-start',
  async transformIndexHtml(html) {
    const { SENTRY_DSN } = await load<typeof import('./src/telemetry/sentry-dsn.ts')>('telemetry/sentry-dsn.ts');
    const { origin, username, pathname } = new URL(SENTRY_DSN);
    const to = {
      envelope: `${origin}/api${pathname}/envelope/?sentry_version=7&sentry_key=${username}`,
      release: process.env.GITHUB_SHA ?? 'dev',
      liveHost: 'sskirby.github.io',
    };
    const script = readFileSync(path.join(root, 'src/pages/shared/page-start.js'), 'utf8')
      .replace(/^\s*(\/\/|\/\*\*).*\n/gm, '')
      .replace('REPORT_TO', () => JSON.stringify(to)); // (without the comments)
    return html.replace('<meta charset="utf-8">', (charset) => `${charset}\n  <script>\n${script}  </script>`);
  },
});

/** What this build is called, and when it was made: src/browser/release.ts. */
const RELEASE = { id: process.env.GITHUB_SHA ?? 'dev', at: Date.now() };

/** Has the game's page (and the pilot arena's) say which release it is. */
const releaseName = (): Plugin => ({
  name: 'release-name',
  async transformIndexHtml(html) {
    const { releaseTag } = await load<typeof import('./src/browser/release.ts')>('browser/release.ts');
    return html.replace('</title>', (end) => `${end}\n  ${releaseTag(RELEASE)}`);
  },
});

/** Has Vite's command line and dev server work on the whole repository, as if that were its root. */
const wholeRepository = (): Plugin => ({
  name: 'whole-repository',
  config({ build: { outDir = 'dist', emptyOutDir } = {} }) {
    const folder = path.resolve(root, outDir);
    // (By itself, Vite would also leave old files in dist/, which is outside its root. Other folders it leaves as they are, and says so.)
    return { build: { outDir: folder, emptyOutDir: emptyOutDir ?? (folder.startsWith(root + path.sep) || undefined) } };
  },
  // So that a page finds a file that is made only after something imports it.
  configureServer: ({ watcher }) =>
    void watcher.add(['src', 'config', 'schemas', 'pilots', 'services'].map((folder) => path.join(root, folder))),
});

/**
 * On the dev server, has Tailwind write the style sheets again when there is a new file, whose classes may not be in them yet. By itself it reads a new file only
 * when one that it knew of changes.
 */
const classesOfNewFiles = (): Plugin => ({
  name: 'classes-of-new-files',
  apply: 'serve',
  hotUpdate({ type, modules }) {
    if (type !== 'create') return;
    // (Not one that failed to load: nothing on a page takes that, so Vite would load every page again.)
    const sheets = [...this.environment.moduleGraph.idToModuleMap.values()].filter(
      (m) => m.file?.endsWith('.css') && m.isSelfAccepting,
    );
    return [...modules, ...sheets];
  },
});

/** On the dev server, has the pages find their font, which is outside Vite's root, where its styles do. (A build finds it by itself.) */
const fontInDev = (): Plugin => ({
  name: 'font-in-dev',
  apply: 'serve',
  transformIndexHtml: (html) =>
    html.replace(
      /(<link rel="preload" href=")[./]*(?=node_modules\/)/g,
      (_, link: string) => `${link}/@fs/${root.replaceAll(path.sep, '/').replace(/^\//, '')}/`,
    ),
});

/**
 * The model gallery and the sound board, which the config editor links to, and the page of how the game is played: built after the game, on their own, into
 * tools/ with their own files. In one build they would share code with it, which splits the game's files into more.
 */
const sidePages = (): Plugin => {
  let into: { outDir: string; write: boolean; sourcemap: boolean | 'inline' | 'hidden' }, define: UserConfig['define'];
  return {
    name: 'side-pages',
    apply: 'build',
    configResolved(config) {
      into = config.build;
      ({ define } = config);
    },
    async closeBundle(error) {
      if (error || !into.write) return; // (a build that writes nothing, as the tests')
      const { outDir, sourcemap } = into;
      await build({
        configFile: false,
        root: pages,
        base: './',
        publicDir: false,
        logLevel: 'warn',
        define,
        plugins: [tailwindcss(), pageStart()],
        build: {
          outDir,
          emptyOutDir: false,
          assetsDir: 'tools/assets',
          sourcemap,
          chunkSizeWarningLimit: 2000,
          rolldownOptions: {
            input: pageFiles('tools/model-gallery.html', 'tools/sound-board.html', 'tools/usage.html'),
          },
        },
      });
    },
  };
};

export default defineConfig({
  root: pages,
  // Relative URLs, so the same build works at a site root and at
  // https://sskirby.github.io/star-melee/.
  base: './',
  // A missing file is a 404, as on GitHub Pages, not index.html.
  appType: 'mpa',
  publicDir: path.join(root, 'public'), // the home-screen app's manifest and icon, copied as they are, and the pilot arena's fights (pilots/arena-fights.ts)
  build: {
    sourcemap: true,
    chunkSizeWarningLimit: 2000, // the game is ~1000 kB minified, three.js ~600
    // three.js, React, Sentry, CodeMirror and the config files get a file each, which keeps its name, and so its place in players' browsers, when a release
    // changes only the game. (three.js's gets a new one when the game uses more or less of it: it holds only what is used.
    // PeerJS, loaded later, has a file of its own as it is, which shares nothing with the game's. Sentry's is not named after it: ad blockers
    // stop files by such names, and the game would not start.)
    rolldownOptions: {
      input: pageFiles('index.html', 'arena.html'),
      output: {
        codeSplitting: {
          groups: [
            { name: 'three', test: /[\\/]node_modules[\\/]three[\\/]/ },
            { name: 'react', test: /[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
            { name: 'support', test: /[\\/]node_modules[\\/](@sentry|web-vitals)[\\/]/ },
            { name: 'config', test: /[\\/]config[\\/].*\.json$/ },
            // (Loaded only with the config editor.)
            {
              name: 'codemirror',
              test: /[\\/]node_modules[\\/](@codemirror|@lezer|@marijn|crelt|style-mod|w3c-keyname)[\\/]/,
            },
          ],
        },
      },
    },
  },
  server: {
    // A reload shows what is on disk, also in the pages of tools/, which fetch config/.
    headers: { 'Cache-Control': 'no-store' },
    fs: { allow: [root] }, // most of what the pages load is outside src/pages/
  },
  // The commit this build is made from, and when: which release a page runs (src/browser/release.ts).
  define: {
    __RELEASE__: JSON.stringify(RELEASE.id),
    __BUILT__: String(RELEASE.at),
    __RULES__: JSON.stringify(await releaseRules()),
    __BALANCE__: JSON.stringify(await releaseBalance()),
  },
  // Tailwind writes the CSS for the utility classes the UI uses (styles.css and tools.css import it).
  plugins: [
    wholeRepository(),
    tailwindcss(),
    classesOfNewFiles(),
    pageStart(),
    releaseName(),
    fontInDev(),
    sidePages(),
  ],
});
