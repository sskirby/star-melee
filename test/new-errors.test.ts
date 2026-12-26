// What is said about players' errors after a deploy (tools/new-errors.ts). That tools/pr.ts asks is in test/pr.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newOnes, report, type Issue } from '../tools/new-errors.ts';

const NOW = Date.parse('2026-12-25T23:00:00Z');
const issue = (shortId: string, more: Partial<Issue> = {}): Issue => ({ shortId, title: 'TypeError: no', count: '3', firstSeen: '2026-12-25T22:38:04Z', lastSeen: '2026-12-25T22:59:10Z', substatus: 'new', permalink: `https://sentry.example/${shortId}`, ...more });

test('new errors are those met in the last day, for the first time or again after they were mended', () => {
  const old = '2026-12-22T02:47:49Z';
  const found = newOnes([issue('A'), issue('B', { firstSeen: old, substatus: 'escalating' }), issue('C', { firstSeen: old, substatus: 'regressed' }), issue('D', { firstSeen: old, lastSeen: old, substatus: 'regressed' })], NOW);
  assert.deepEqual(found.map((i) => i.shortId), ['A', 'C']);
});

test('the report names each new error, and keeps what a visitor wrote short and on one line', () => {
  const said = report('200', JSON.stringify([issue('A', { title: `one\n\u009btwo\u202e${'!'.repeat(500)}` })]), NOW);
  assert.match(said, /^NEW ERRORS .*\nA, 3 times, .*"one  two !+" https:\/\/sentry\.example\/A$/);
  assert.ok(said.length < 600);
  assert.match(report('200', JSON.stringify(Array.from({ length: 8 }, (_, i) => issue(`X${i}`))), NOW), /\n\.\.\.and 3 more$/);
  assert.match(report('200', '[]', NOW), /no new error/);
});

test('without an answer from Sentry it says that nobody looked, not that all is well', () => {
  for (const [status, body] of [['401', '{"detail":"Invalid token"}'], ['', ''], ['200', '<html>'], ['200', '{}'], ['200', '[null]'], ['x'.repeat(2000), '']]) {
    const said = report(status, body, NOW);
    assert.match(said, /^Nobody looked/);
    assert.ok(said.length < 200);
  }
});
