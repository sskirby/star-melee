// The record of how well the mutation testing works (tools/untested-record.ts): its line on a pull request, and the sum of those.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withStamp } from '../tools/stamp.ts';
import { recordLine } from '../tools/untested.ts';
import { lineOf, recordOf, runIn, sumOf, withRecord, type Record } from '../tools/untested-record.ts';

const RUN = { tried: 196, unnoticed: 85, places: 34, unfinished: 80, minutes: 20 };
/** What a review made of a run that didn't get around to everything. */
const RECORD: Record = { run: RUN, findings: 3, valid: 2, missed: 1 };
const NO_LIST: Record = { run: 'No test to run: name some with --tests', findings: 0, valid: 0, missed: 2 };

test('the line on a pull request says what was tried and what came of it', () => {
  assert.equal(lineOf(RECORD), '**Mutation testing**: 196 breaks tried, 85 unnoticed at 34 places, 80 of them not tried by every test, 20 min; findings from it: 3, valid: 2, valid ones it missed: 1');
});

for (const [what, record] of Object.entries({ 'a run': RECORD, 'a run without a list': NO_LIST })) {
  test(`the record of ${what} is read back from a description as it was written`, () => {
    assert.deepEqual(recordOf(withRecord('Fixes the flak gun.\r\n\r\nIt burst late.', record)), record);
  });
}

test('a description without a record has none', () => {
  assert.equal(recordOf('**Mutation testing**: we should try it.'), undefined);
});

test('a new record replaces the old one', () => {
  const twice = withRecord(withRecord('Fixes the flak gun.', NO_LIST), RECORD);
  assert.equal(twice, `${lineOf(RECORD)}\n\nFixes the flak gun.`);
});

test('the record goes below the stamps', () => {
  const stamp = withStamp('', 'review', 'a'.repeat(40), '3 findings').trim();
  assert.equal(withRecord(`${stamp}\n\nFixes the flak gun.`, RECORD), `${stamp}\n\n${lineOf(RECORD)}\n\nFixes the flak gun.`);
});

test('the totals of a run are found at the end of what it printed', () => {
  assert.deepEqual(runIn(`Breaking src/ai.ts\n${recordLine(RUN)}\n`), RUN);
});

test('a run without a list is recorded with the reason it gave', () => {
  assert.equal(runIn('Breaking src/ai.ts\nNo test to run: name some with --tests\n'), 'No test to run: name some with --tests');
});

const said = (...records: Record[]) => sumOf(records.map((record, i) => ({ number: 101 + i, record }))).split('\n');

test('the sum says how many of the findings from the lists were valid', () => {
  assert.equal(said(RECORD, { ...RECORD, findings: 5, valid: 4 })[1], 'Of 8 findings from the lists, 6 were valid (75%)');
});

test('the sum says how many of the valid findings the lists had, also where there was no list', () => {
  assert.equal(said(RECORD, NO_LIST)[2], 'Of 5 valid findings about untested code, the lists had 2 (40%)');
});

test('the sum adds up what the runs did', () => {
  assert.equal(said(RECORD, RECORD, NO_LIST)[0], '3 pull requests, 2 with a list: 392 breaks tried, 170 unnoticed at 68 places, 40 minutes');
});

test('the sum names the pull requests that were not finished', () => {
  assert.equal(said(RECORD, { ...RECORD, run: { ...RUN, unfinished: 0 } })[3], 'Not finished: #101 (80 breaks)');
});

test('the sum names those without a list, and why', () => {
  assert.equal(said(NO_LIST).at(-1), 'No list: #101 (No test to run: name some with --tests)');
});

test('without findings there is no share of them', () => {
  assert.equal(said({ ...RECORD, findings: 0, valid: 0, missed: 0 })[1], 'Of 0 findings from the lists, 0 were valid');
});
