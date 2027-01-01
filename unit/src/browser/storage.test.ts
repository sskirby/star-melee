// Everything is saved through src/browser/storage.ts. What happens when the browser refuses to: unit/src/telemetry/telemetry.storage.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';

test('all that the game saves goes through src/browser/storage.ts, which reports what is refused', async () => {
  const src = new URL('../../../src/', import.meta.url),
    files = (await readdir(src, { recursive: true })).filter((f) => /\.tsx?$/.test(f));
  const saving = await Promise.all(
    files.map(async (f) => ((await readFile(new URL(f, src), 'utf8')).includes('.setItem(') ? [f] : [])),
  );
  assert.deepEqual(saving.flat(), ['browser/storage.ts']);
});
