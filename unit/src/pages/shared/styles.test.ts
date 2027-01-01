// styles.css, in which Tailwind makes only the classes it has read of in the files that are named there.
import test from 'node:test';
import assert from 'node:assert/strict';
import { FILES, namedIn, unread } from '../../../support/style-sheets.ts';

const named = namedIn('pages/shared/styles.css');

// (The tool pages have a style sheet of their own: tools.css.)
test("the classes of every file with components are made, a new one's too", () => {
  const components = FILES.filter((f) => f.endsWith('.tsx') && !f.startsWith('pages/tools/'));
  assert.deepEqual(unread(components, named), []);
});

test('the pages whose classes are made are there', () => {
  assert.deepEqual(
    named.filter((f) => f.endsWith('.html') && !FILES.includes(f)),
    [],
  );
});
