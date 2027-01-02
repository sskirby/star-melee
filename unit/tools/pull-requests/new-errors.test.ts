// What is said about players' errors after a deploy (tools/pull-requests/new-errors.ts). That tools/pull-requests/pr.ts asks is in unit/tools/pull-requests/pr.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newOnes, report, type Issue } from '../../../tools/pull-requests/new-errors.ts';

const NOW = Date.parse('2026-12-25T23:00:00Z');
const issue = (shortId: string, more: Partial<Issue> = {}): Issue => ({
  shortId,
  title: 'TypeError: no',
  count: '3',
  firstSeen: '2026-12-25T22:38:04Z',
  lastSeen: '2026-12-25T22:59:10Z',
  substatus: 'new',
  permalink: `https://sentry.example/${shortId}`,
  ...more,
});

test('new errors are those met in the last day, for the first time or again after they were mended', () => {
  const old = '2026-12-22T02:47:49Z';
  const found = newOnes(
    [
      issue('A'),
      issue('B', { firstSeen: old, substatus: 'escalating' }),
      issue('C', { firstSeen: old, substatus: 'regressed' }),
      issue('D', { firstSeen: old, lastSeen: old, substatus: 'regressed' }),
    ],
    NOW,
  );
  assert.deepEqual(
    found.map((i) => i.shortId),
    ['A', 'C'],
  );
});

/** What is said when Sentry answers with these errors. */
const about = (issues: Issue[]) => report('200', JSON.stringify(issues), NOW);
/** An error whose title a visitor filled with line breaks, control characters and a lot of text. */
const rude = () => issue('A', { title: `one\n\u009btwo\u202e${'!'.repeat(500)}` });

test('the report names each new error, with how often it was met and where to look', () => {
  const [heading, line, ...more] = about([rude()]).split('\n');
  assert.ok(heading.startsWith('NEW ERRORS '), heading);
  assert.ok(line.startsWith('A, 3 times, ') && line.endsWith(' https://sentry.example/A'), line);
  assert.deepEqual(more, []);
});

test('what a visitor wrote is kept short and on one line', () => {
  const said = about([rude()]);
  assert.match(said, /"one  two !+"/);
  assert.ok(said.length < 600);
});

test('a long list of errors is cut off, and says how many more there are', () => {
  const said = about(Array.from({ length: 8 }, (_, i) => issue(`X${i}`)));
  assert.ok(said.endsWith('\n...and 3 more'), said);
});

test('with no new error the report says so', () => assert.ok(about([]).includes('no new error')));

for (const [answer, status, body] of [
  ['a refused token', '401', '{"detail":"Invalid token"}'],
  ['nothing', '', ''],
  ['a web page', '200', '<html>'],
  ['something other than a list', '200', '{}'],
  ['a list of nothing', '200', '[null]'],
  ['an endless status', 'x'.repeat(2000), ''],
] as const)
  test(`when Sentry answers with ${answer}, it says that nobody looked, not that all is well`, () => {
    const said = report(status, body, NOW);
    assert.ok(said.startsWith('Nobody looked'), said);
    assert.ok(said.length < 200);
  });
