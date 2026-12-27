// Vite builds the game into dist/ (what GitHub Pages serves) and runs the dev
// server behind `mise run serve`.
//
// The JSON in config/ is not bundled: the game fetches it at run time, so a
// modder can edit the files of a built copy (or the player's saved tweaks can
// patch them) without rebuilding. The build copies the folder as-is.
// (src/shipped-config.ts has a copy of its own, for what a mod leaves out.)
import { execFile } from 'node:child_process';
import { cpSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig, type Plugin } from 'vite';
import { balanceOf } from './tools/balance.ts';

const root = path.dirname(fileURLToPath(import.meta.url));

/** Copy config/ next to the built page, unchanged. */
function copyConfig(): Plugin {
  let outDir = '';
  return {
    name: 'kirby-melee:copy-config',
    apply: 'build',
    configResolved(config) { outDir = path.resolve(config.root, config.build.outDir); },
    writeBundle() { cpSync(path.join(root, 'config'), path.join(outDir, 'config'), { recursive: true }); },
  };
}

/** The dev server flies the pilot arena's fights when its page first asks for them. (A deploy does it after the build: .github/workflows/pages.yml.) */
function arenaFights(): Plugin {
  let flown: Promise<string> | undefined;
  return {
    name: 'star-melee:arena-fights',
    apply: 'serve',
    configureServer(server) {
      // An edit to what may decide them has them flown again, at the next reload.
      server.watcher.on('all', (_event, file) => { if (/^(src|config|pilots)[\\/]/.test(path.relative(root, file))) flown = undefined; });
      server.middlewares.use('/arena-fights.json', (_request, response, next) => {
        // (In a program of its own, so that Vite doesn't restart whenever a file changes that decides fights.)
        flown ??= promisify(execFile)(process.execPath, [path.join(root, 'tools/arena-fights.ts'), '-'], { maxBuffer: 1e8 }).then(({ stdout }) => stdout);
        flown.then((json) => { response.setHeader('Content-Type', 'application/json'); response.end(json); }, (err: unknown) => { flown = undefined; next(err); });
      });
    },
  };
}

/**
 * The rulesHash of config/, for a release: no other copy can send a run to the leaderboard. (The names are put together
 * so that Vite doesn't see them: it would restart the dev server at every change to these files or config/, and fail with a broken one.)
 */
async function releaseRules(): Promise<string> {
  if (!process.env.GITHUB_SHA) return '';
  const load = <T>(file: string) => import(pathToFileURL(path.join(root, 'src', file)).href) as Promise<T>;
  const { loadConfig } = await load<typeof import('./src/config.ts')>('config.ts');
  const { rulesHash } = await load<typeof import('./src/gauntlet.ts')>('gauntlet.ts');
  return rulesHash(await loadConfig(async (file) => JSON.parse(await readFile(path.join(root, file), 'utf8'))));
}

export default defineConfig({
  // Relative URLs, so the same build works at a site root and at
  // https://sskirby.github.io/star-melee/.
  base: './',
  // A missing file is a 404, as on GitHub Pages, not index.html: the game
  // tells a missing config file apart from a bad one.
  appType: 'mpa',
  publicDir: 'public', // the home-screen app's manifest and icon, copied as they are
  build: {
    outDir: 'dist',
    sourcemap: true,
    chunkSizeWarningLimit: 2000, // the game is ~1000 kB minified, three.js ~600
    // three.js, React and CodeMirror get a file each, which keeps its name, and so its place in players' browsers, when a release
    // changes only the game. (three.js's gets a new one when the game uses more or less of it: it holds only what is used.
    // Sentry and PeerJS, loaded later, have files of their own as it is, which share nothing with the game's.)
    rolldownOptions: { input: ['index.html', 'arena.html'], output: { codeSplitting: { groups: [
      { name: 'three', test: /[\\/]node_modules[\\/]three[\\/]/ },
      { name: 'react', test: /[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
      // (Loaded only with the config editor.)
      { name: 'codemirror', test: /[\\/]node_modules[\\/](@codemirror|@lezer|@marijn|crelt|style-mod|w3c-keyname)[\\/]/ },
    ] } } },
  },
  server: {
    // The editor's save-and-reload rereads config/ through fetch; never serve it from cache.
    headers: { 'Cache-Control': 'no-store' },
  },
  // The commit this build is made from, and when: which release a page runs (src/release.ts).
  // (Only a release counts its balance version, for the leaderboard: that takes seconds of git, which every start of a server would wait for.)
  define: { __RELEASE__: JSON.stringify(process.env.GITHUB_SHA ?? 'dev'), __BUILT__: String(Date.now()), __RULES__: JSON.stringify(await releaseRules()), __BALANCE__: JSON.stringify(process.env.GITHUB_SHA ? balanceOf(root) : null) },
  // Tailwind writes the CSS for the utility classes the UI uses (styles.css imports it).
  plugins: [tailwindcss(), copyConfig(), arenaFights()],
});
