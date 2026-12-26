// The build's own settings (vite.config.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, loadConfigFromFile, type Rolldown } from 'vite';
import { rulesHash } from '../src/gauntlet.ts';
import { loadConfig } from '../src/config.ts';
import { balanceOf } from '../tools/balance.ts';
import { readJson } from './helpers.ts';

const FILE = fileURLToPath(new URL('../vite.config.ts', import.meta.url));

test('the dev server neither restarts at an edit of config/ nor needs it to be right, and a release knows its rules', async (t) => {
  const { GITHUB_SHA } = process.env;
  t.after(() => { if (GITHUB_SHA === undefined) delete process.env.GITHUB_SHA; else process.env.GITHUB_SHA = GITHUB_SHA; });
  const rules = async () => {
    const { config, dependencies } = (await loadConfigFromFile({ command: 'build', mode: 'production' }, FILE))!;
    assert.deepEqual(dependencies.filter((d) => /(^|\/)(src|config|schemas)\//.test(d)), [], 'files that restart it');
    assert.equal(config.define!.__BALANCE__, JSON.stringify(balanceOf(path.dirname(FILE))));
    return config.define!.__RULES__;
  };
  delete process.env.GITHUB_SHA;
  assert.equal(await rules(), '""');
  process.env.GITHUB_SHA = 'a'.repeat(40);
  assert.equal(await rules(), JSON.stringify(rulesHash(await loadConfig(readJson))));
});

/** The scripts of a build, which writes nothing. `line`: added to the game's code. */
async function scripts(line = ''): Promise<Rolldown.OutputChunk[]> {
  const edit = { name: 'edit', transform: (code: string, id: string) => (id.endsWith('/src/boot.ts') ? `${code}\n${line}` : undefined) };
  const { output } = (await build({ configFile: FILE, logLevel: 'silent', build: { write: false, sourcemap: false }, plugins: line ? [edit] : [] })) as Rolldown.RolldownOutput;
  const chunks = output.filter((f) => f.type === 'chunk');
  assert.equal(chunks.some((f) => f.code.includes('an edited line')), !!line, 'the edit is in the build');
  return chunks;
}

/** What a file of the build is made of. */
const madeOf = (f: Rolldown.OutputChunk) => Object.entries(f.modules).filter(([, m]) => m.renderedLength).map(([id]) => id);

test('a release that changes only the game leaves players the libraries they have, and Sentry comes without what the game never uses', async () => {
  // (What the game and the pilot arena's page both use is in a file of its own, which Vite names after one of its modules.)
  const OURS = ['arena', 'editor', 'element', 'index'];
  const before = await scripts();
  const again = async (line: string) => {
    const after = (await scripts(line)).map((f) => f.fileName);
    return before.filter((f) => !after.includes(f.fileName)).map((f) => f.name).sort();
  };
  assert.deepEqual(await again(`console.debug('an edited line');`), OURS, 'files to download again');
  // (Of three.js, the build holds what the game uses.)
  assert.deepEqual(await again(`import { TorusKnotGeometry } from 'three'; console.debug('an edited line', TorusKnotGeometry);`), [...OURS, 'three']);
  assert.deepEqual(before.filter((f) => ['arena', 'element', 'index'].includes(f.name)).flatMap(madeOf).filter((id) => id.includes('/node_modules/')), [], 'libraries in the game\'s own files');
  assert.deepEqual(before.flatMap(madeOf).filter((id) => /@sentry\/(replay|feedback)/.test(id)), []);
  // What the page loads at the start leaves out the config editor, with the notes on every setting and its libraries.
  const first = new Set([before.find((f) => f.isEntry && f.name === 'index')!.fileName]);
  for (const name of first) for (const more of before.find((f) => f.fileName === name)!.imports) first.add(more);
  const early = before.filter((f) => first.has(f.fileName)).flatMap(madeOf);
  assert.ok(early.some((id) => id.endsWith('/src/main.ts')));
  assert.deepEqual(early.filter((id) => /\/src\/(editor|config-edits|config-text|config-docs|config-fields)\b|\/node_modules\/(?!three|react|scheduler)/.test(id)), []);
});
