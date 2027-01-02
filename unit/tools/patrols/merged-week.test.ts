import '../../support/no-network.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { type PullRequest, summaryOf } from '../../../tools/patrols/merged-week.ts';

const WEEK = { from: Date.parse('2027-01-04T00:00:00Z'), to: Date.parse('2027-01-11T00:00:00Z') };

const pr = (number: number, opened: string, merged: string | null, ...labels: string[]): PullRequest => ({
  number,
  created_at: opened,
  updated_at: merged ?? opened,
  merged_at: merged,
  labels: labels.map((name) => ({ name })),
});

test('counts what was merged by type, with the middle wait and the slowest first', () => {
  const prs = [
    pr(1, '2027-01-05T10:00:00Z', '2027-01-05T10:10:00Z'),
    pr(2, '2027-01-05T10:00:00Z', '2027-01-05T13:00:00Z', 'high risk'),
    pr(3, '2027-01-05T10:00:00Z', '2027-01-05T10:30:00Z'),
  ];
  const types = new Map([
    [1, 'bug'],
    [2, 'feature'],
  ]);
  assert.equal(
    summaryOf(prs, types, WEEK),
    '3 merged (bug 1, feature 1, not sorted yet 1), 1 of high risk, open for 30 min (middle)\n  slowest: #2 3.0 h, #3 0.5 h, #1 0.2 h',
  );
});

test('leaves out what was closed without a merge, or merged in another week', () => {
  const prs = [
    pr(1, '2027-01-05T10:00:00Z', null),
    pr(2, '2027-01-03T10:00:00Z', '2027-01-03T11:00:00Z'),
    pr(3, '2027-01-10T10:00:00Z', '2027-01-11T00:00:00Z'),
  ];
  assert.equal(summaryOf(prs, new Map(), WEEK), 'none merged');
});
