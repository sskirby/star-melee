// styles.css and the tool pages' tools.css, in which Tailwind makes only the classes it has read of in the files that are named there.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, matchesGlob, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = fileURLToPath(new URL('../../../../src/', import.meta.url));
/** The files that a style sheet names, from src/. */
function namedIn(sheet: string): string[] {
  const folder = dirname(resolve(SRC, sheet));
  return [...readFileSync(resolve(SRC, sheet), 'utf8').matchAll(/^@source "(.+)";/gm)].map(([, path]) =>
    relative(SRC, resolve(folder, path)),
  );
}
const GAME = namedIn('pages/shared/styles.css'),
  TOOLS = namedIn('pages/tools/tools.css');
const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' });
const isTool = (f: string) => f.startsWith('pages/tools/');
const unread = (those: string[], named: string[]) => those.filter((f) => !named.some((glob) => matchesGlob(f, glob)));

test("the classes of every file with components are made, a new one's too", () => {
  assert.deepEqual(
    unread(
      files.filter((f) => f.endsWith('.tsx') && !isTool(f)),
      GAME,
    ),
    [],
  );
});

test("the classes of the tool pages are made, in their HTML and their code, a new one's too", () => {
  const theirs = files.filter((f) => isTool(f) && /\.(html|tsx?)$/.test(f));
  assert.ok(theirs.length);
  assert.deepEqual(unread(theirs, TOOLS), []);
});

test('the pages whose classes are made are there', () => {
  assert.deepEqual(
    GAME.filter((f) => f.endsWith('.html') && !files.includes(f)),
    [],
  );
});
