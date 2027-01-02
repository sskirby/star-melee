// The record of how well the mutation testing works (tools/testing/untested-record.ts): its lines on a pull request, and the sum of those.
import '../../support/no-network.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertSays } from '../../support/says.ts';
import { withStamp } from '../../../tools/pull-requests/stamp.ts';
import { recordLine } from '../../../tools/testing/untested.ts';
import {
  counted,
  recordOf,
  runIn,
  sumOf,
  textOf,
  withRecord,
  type Pull,
  type Record,
} from '../../../tools/testing/untested-record.ts';

const RUN = { tried: 196, unnoticed: 85, unfinished: 80, leftAlone: 0, minutes: 20 };
/** What a review made of a run that didn't get around to everything. */
const RECORD: Record = { run: RUN, findings: 3, valid: 2, missed: 1 };
const FINISHED: Record = {
  run: { tried: 216, unnoticed: 12, places: 9, unfinished: 0, leftAlone: 0, minutes: 12 },
  findings: 2,
  valid: 2,
  missed: 3,
};
const SKIPPED: Record = { ...RECORD, run: { ...RUN, leftAlone: 3 } };
const ONE_OF_EACH: Record = {
  run: { tried: 1, unnoticed: 1, unfinished: 1, leftAlone: 1, minutes: 1 },
  findings: 1,
  valid: 1,
  missed: 1,
};
const ONE_PLACE: Record = {
  ...FINISHED,
  run: { tried: 9, unnoticed: 1, places: 1, unfinished: 0, leftAlone: 0, minutes: 2 },
};
const NO_LIST: Record = { run: 'No test to run: name some with --tests', findings: 0, valid: 0, missed: 2 };

test('the lines on a pull request say what was tried and what came of it', () => {
  assert.equal(
    textOf(FINISHED),
    `**Mutation testing** (breaking the changed code on purpose, to see if its tests notice), 12 min
- **Breaks:** 216 tried, 204 caught, 12 missed (in 9 places)
- **Test gaps found in review:** 2 reported from this list, 2 of them real; 3 more real ones that it missed`,
  );
});

test('breaks that some tests did not get to are counted apart from the others', () => {
  assertSays(
    textOf(RECORD),
    '- **Breaks:** 116 tried, 111 caught, 5 missed\n',
    '- **Not fully checked:** 80 more breaks, missed by the fast tests but not tried by all the slower ones\n',
  );
});

test('they say how many changed files were skipped', () => {
  assertSays(textOf(SKIPPED), '- **Files skipped:** 3 changed files, where no breaks were made, to save time\n');
});

test('without a list, they say why', () => {
  assertSays(textOf(NO_LIST), '- **No list:** No test to run: name some with --tests\n');
});

for (const [what, record] of Object.entries({
  'a run that got around to everything': FINISHED,
  'a run that ran out of time': RECORD,
  'a run that skipped files': SKIPPED,
  'a run with one place': ONE_PLACE,
  'a run with one of each': ONE_OF_EACH,
  'a run without a list': NO_LIST,
})) {
  test(`the record of ${what} is read back from a description as it was written`, () => {
    assert.deepEqual(recordOf(withRecord('Fixes the flak gun.\r\n\r\nIt burst late.', record)), record);
  });
}

/** The records of RECORD and NO_LIST, as they were written until January 2027. */
const OLD =
    '**Mutation testing**: 196 breaks tried, 85 unnoticed at 34 places, 80 of them not tried by every test, 0 changed files left out, 20 min; findings from it: 3, valid: 2, valid ones it missed: 1',
  OLD_NO_LIST =
    '**Mutation testing**: no list (No test to run: name some with --tests); findings from it: 0, valid: 0, valid ones it missed: 2';

test('a record in the old words is still read', () => {
  assert.deepEqual(recordOf(`${OLD}\r\n\r\nFixes the flak gun.`), { ...RECORD, run: { ...RUN, places: 34 } });
});

test('one without a list in the old words is still read', () => {
  assert.deepEqual(recordOf(`${OLD_NO_LIST}\r\n\r\nFixes the flak gun.`), NO_LIST);
});

test('a new record replaces one in the old words', () => {
  assert.equal(withRecord(`${OLD}\n\nFixes the flak gun.`, RECORD), `${textOf(RECORD)}\n\nFixes the flak gun.`);
});

test('a description without a record has none', () => {
  assert.equal(recordOf('**Mutation testing**: we should try it.'), undefined);
});

test('a new record replaces the old one', () => {
  const twice = withRecord(withRecord('Fixes the flak gun.', NO_LIST), RECORD);
  assert.equal(twice, `${textOf(RECORD)}\n\nFixes the flak gun.`);
});

test('the record goes below the stamps', () => {
  const stamp = withStamp('', 'review', 'a'.repeat(40), '3 findings').trim();
  assert.equal(
    withRecord(`${stamp}\n\nFixes the flak gun.`, RECORD),
    `${stamp}\n\n${textOf(RECORD)}\n\nFixes the flak gun.`,
  );
});

test('the totals of a run are found at the end of what it printed', () => {
  const totals = { ...RUN, places: 34 };
  assert.deepEqual(runIn(`Breaking src/ai/ai.ts\n${recordLine(totals)}\n`), totals);
});

test('a run without a list is recorded with the reason it gave', () => {
  assert.equal(
    runIn('Breaking src/ai/ai.ts\nNo test to run: name some with --tests\n'),
    'No test to run: name some with --tests',
  );
});

const said = (...records: Record[]) => sumOf(records.map((record, i) => ({ number: 101 + i, record }))).split('\n');

test('the sum says how many of the findings from the lists were valid', () => {
  assert.equal(
    said(RECORD, { ...RECORD, findings: 5, valid: 4 })[1],
    'Of 8 findings from the lists, 6 were valid (75%)',
  );
});

test('the sum says how many of the valid findings the lists had, also where there was no list', () => {
  assert.equal(said(RECORD, NO_LIST)[2], 'Of 5 valid findings about untested code, the lists had 2 (40%)');
});

test('the sum adds up what the runs did', () => {
  assert.equal(
    said(RECORD, RECORD, NO_LIST)[0],
    '3 pull requests, 2 with a list: 392 breaks tried, 170 unnoticed, 40 minutes',
  );
});

test('the sum names the pull requests that were not finished', () => {
  assert.equal(said(RECORD, { ...RECORD, run: { ...RUN, unfinished: 0 } })[3], 'Not finished: #101 (80 breaks)');
});

test('one whose run left changed files out was not finished either', () => {
  assert.equal(said({ ...RECORD, run: { ...RUN, unfinished: 0, leftAlone: 2 } })[3], 'Not finished: #101 (2 files)');
});

const PULL: Pull = {
  number: 101,
  body: '',
  merged_at: '2026-12-20T00:00:00Z',
  updated_at: '2026-12-21T00:00:00Z',
  author_association: 'OWNER',
};
const DAY_BEFORE = Date.parse('2026-12-19'),
  DAY_AFTER = Date.parse('2026-12-21');

test('a pull request of ours counts once it is merged', () => {
  assert.deepEqual(counted([PULL, { ...PULL, merged_at: null }], DAY_BEFORE), [PULL]);
});

test('one that was merged before the days asked for does not count', () => {
  assert.deepEqual(counted([PULL], DAY_AFTER), []);
});

test('one by somebody else does not count, as they can write what they like in it', () => {
  assert.deepEqual(counted([{ ...PULL, author_association: 'NONE' }], DAY_BEFORE), []);
});

test('the sum names those without a list, and why', () => {
  assert.equal(said(NO_LIST).at(-1), 'No list: #101 (No test to run: name some with --tests)');
});

test('without findings there is no share of them', () => {
  assert.equal(said({ ...RECORD, findings: 0, valid: 0, missed: 0 })[1], 'Of 0 findings from the lists, 0 were valid');
});
