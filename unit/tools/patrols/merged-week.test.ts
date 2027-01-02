import '../../support/no-network.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertSays } from '../../support/says.ts';
import { type PullRequest, summaryOf } from '../../../tools/patrols/merged-week.ts';

const WEEK = { from: Date.parse('2027-01-04T00:00:00Z'), to: Date.parse('2027-01-11T00:00:00Z') };
const NO_TYPES = new Map<number, string>();

const mergedAt = (number: number, merged: string, ...labels: string[]): PullRequest => ({
  number,
  created_at: '2027-01-01T00:00:00Z',
  updated_at: merged,
  merged_at: merged,
  labels: labels.map((name) => ({ name })),
});

/** Merged in the week, so many minutes after it was opened. */
const openFor = (minutes: number, number: number): PullRequest => ({
  ...mergedAt(number, new Date(Date.parse('2027-01-05T10:00:00Z') + minutes * 60_000).toISOString()),
  created_at: '2027-01-05T10:00:00Z',
});

test('counts the merged pull requests of each type', () => {
  const types = new Map([
    [1, 'bug'],
    [2, 'feature'],
    [3, 'bug'],
  ]);
  assertSays(summaryOf([openFor(1, 1), openFor(1, 2), openFor(1, 3)], types, WEEK), '3 merged (bug 2, feature 1)');
});

test('says which have no type yet', () => {
  assertSays(summaryOf([openFor(1, 1)], NO_TYPES, WEEK), '1 merged (not sorted yet 1)');
});

test('counts only those with the label as high risk', () => {
  const prs = [
    mergedAt(1, '2027-01-05T10:00:00Z', 'high risk'),
    mergedAt(2, '2027-01-05T10:00:00Z', 'patrol: bug hunter'),
  ];
  assertSays(summaryOf(prs, NO_TYPES, WEEK), '1 of high risk');
});

test('gives the middle of how long they were open', () => {
  assertSays(summaryOf([openFor(10, 1), openFor(180, 2), openFor(30, 3)], NO_TYPES, WEEK), 'open for 30 min (middle)');
});

test('names the five slowest, slowest first', () => {
  const prs = [60, 360, 120, 300, 180, 240].map(openFor);
  assert.equal(
    summaryOf(prs, NO_TYPES, WEEK).split('\n')[1],
    '  slowest: #1 6.0 h, #3 5.0 h, #5 4.0 h, #4 3.0 h, #2 2.0 h',
  );
});

test('leaves out what was closed without a merge', () => {
  assert.equal(summaryOf([{ ...openFor(1, 1), merged_at: null }], NO_TYPES, WEEK), 'none merged');
});

test('a week begins at its first moment and ends before the next one does', () => {
  const prs = [
    mergedAt(1, '2027-01-03T23:59:59Z'),
    mergedAt(2, '2027-01-04T00:00:00Z'),
    mergedAt(3, '2027-01-11T00:00:00Z'),
  ];
  assertSays(summaryOf(prs, NO_TYPES, WEEK), '1 merged', 'slowest: #2');
});
