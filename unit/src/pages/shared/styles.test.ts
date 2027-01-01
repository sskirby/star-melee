// styles.css, in which Tailwind makes only the classes it has read of in the files that are named there.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { matchesGlob, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = fileURLToPath(new URL('../../../../src/', import.meta.url)),
  FOLDER = resolve(SRC, 'pages/shared');
/** The files that it names, from src/. */
const named = [...readFileSync(resolve(FOLDER, 'styles.css'), 'utf8').matchAll(/^@source "(.+)";/gm)].map(([, path]) =>
  relative(SRC, resolve(FOLDER, path)),
);
const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' });

test("the classes of every file with components are made, a new one's too", () => {
  assert.deepEqual(
    files.filter((f) => f.endsWith('.tsx') && !named.some((glob) => matchesGlob(f, glob))),
    [],
  );
});

test('the pages whose classes are made are there', () => {
  assert.deepEqual(
    named.filter((f) => f.endsWith('.html') && !files.includes(f)),
    [],
  );
});
