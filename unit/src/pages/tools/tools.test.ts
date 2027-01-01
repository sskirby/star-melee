// tools.css, in which Tailwind makes only the classes it has read of in the files that are named there.
import test from 'node:test';
import assert from 'node:assert/strict';
import { FILES, namedIn, unread } from '../../../support/style-sheets.ts';

test("the classes of the tool pages are made, in their HTML and their code, a new one's too", () => {
  const theirs = FILES.filter((f) => f.startsWith('pages/tools/') && !f.endsWith('.css'));
  assert.ok(theirs.length);
  assert.deepEqual(unread(theirs, namedIn('pages/tools/tools.css')), []);
});
