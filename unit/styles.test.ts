// styles.css, in which Tailwind makes only the classes it has read of in the files that are named there.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { matchesGlob } from 'node:path';

test("the classes of every file with components are made, a new one's too", () => {
  const read = [
    ...readFileSync(new URL('../styles.css', import.meta.url), 'utf8').matchAll(/^@source "\.\/(.+)";/gm),
  ].map(([, path]) => path);
  const files = readdirSync(new URL('../src/', import.meta.url), { recursive: true, encoding: 'utf8' })
    .filter((f) => f.endsWith('.tsx'))
    .map((f) => `src/${f}`);
  assert.deepEqual(
    files.filter((f) => !read.some((glob) => matchesGlob(f, glob))),
    [],
  );
});
