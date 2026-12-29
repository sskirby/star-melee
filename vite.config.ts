// Vite builds the game into dist/ (what GitHub Pages serves) and runs the dev
// server behind `mise run serve`.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import { build, defineConfig, type Plugin } from 'vite';
import { balanceOf } from './tools/balance.ts';

const root = path.dirname(fileURLToPath(import.meta.url));

/**
 * The rulesHash of config/, for a release: no other copy can send a run to the leaderboard. (The names are put together
 * so that Vite doesn't see them: it would restart the dev server at every change to these files or config/, and fail with a broken one.)
 */
async function releaseRules(): Promise<string> {
  if (!process.env.GITHUB_SHA) return '';
  const load = <T>(file: string) => import(pathToFileURL(path.join(root, 'src', file)).href) as Promise<T>;
  const { loadConfig } = await load<typeof import('./src/config.ts')>('config.ts');
  const { rulesHash } = await load<typeof import('./src/gauntlet.ts')>('gauntlet.ts');
  return rulesHash(loadConfig((file) => JSON.parse(readFileSync(path.join(root, file), 'utf8'))));
}

/**
 * The hull gallery and the sound board, which the config editor links to: built after the game, on their own, into
 * tools/ with their own files. In one build they would share code with it, which splits the game's files into more.
 */
const sidePages = (): Plugin => {
  let into: { outDir: string; write: boolean; sourcemap: boolean | 'inline' | 'hidden' };
  return {
    name: 'side-pages',
    apply: 'build',
    configResolved({ build }) { into = build; },
    async closeBundle(error) {
      if (error || !into.write) return; // (a build that writes nothing, as the tests')
      const { outDir, sourcemap } = into;
      await build({
        configFile: false, root, base: './', publicDir: false, logLevel: 'warn',
        build: { outDir, emptyOutDir: false, assetsDir: 'tools/assets', sourcemap, chunkSizeWarningLimit: 2000, rolldownOptions: { input: ['tools/ship-gallery.html', 'tools/sound-board.html'] } },
      });
    },
  };
};

export default defineConfig({
  // Relative URLs, so the same build works at a site root and at
  // https://sskirby.github.io/star-melee/.
  base: './',
  // A missing file is a 404, as on GitHub Pages, not index.html.
  appType: 'mpa',
  publicDir: 'public', // the home-screen app's manifest and icon, copied as they are, and the pilot arena's fights (tools/arena-fights.ts)
  build: {
    outDir: 'dist',
    sourcemap: true,
    chunkSizeWarningLimit: 2000, // the game is ~1000 kB minified, three.js ~600
    // three.js, React, CodeMirror and the config files get a file each, which keeps its name, and so its place in players' browsers, when a release
    // changes only the game. (three.js's gets a new one when the game uses more or less of it: it holds only what is used.
    // Sentry and PeerJS, loaded later, have files of their own as it is, which share nothing with the game's.)
    rolldownOptions: { input: ['index.html', 'arena.html'], output: { codeSplitting: { groups: [
      { name: 'three', test: /[\\/]node_modules[\\/]three[\\/]/ },
      { name: 'react', test: /[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
      { name: 'config', test: /[\\/]config[\\/].*\.json$/ },
      // (Loaded only with the config editor.)
      { name: 'codemirror', test: /[\\/]node_modules[\\/](@codemirror|@lezer|@marijn|crelt|style-mod|w3c-keyname)[\\/]/ },
    ] } } },
  },
  server: {
    // A reload shows what is on disk, also in the pages of tools/, which fetch config/.
    headers: { 'Cache-Control': 'no-store' },
  },
  // The commit this build is made from, and when: which release a page runs (src/release.ts).
  // (Only a release counts its balance version, for the leaderboard: that takes seconds of git, which every start of a server would wait for.)
  define: { __RELEASE__: JSON.stringify(process.env.GITHUB_SHA ?? 'dev'), __BUILT__: String(Date.now()), __RULES__: JSON.stringify(await releaseRules()), __BALANCE__: JSON.stringify(process.env.GITHUB_SHA ? balanceOf(root) : null) },
  // Tailwind writes the CSS for the utility classes the UI uses (styles.css imports it).
  plugins: [tailwindcss(), sidePages()],
});
