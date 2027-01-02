// Counting what the cold reader found (tools/patrols/cold-reader-evals/score.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Fault } from '../../../../tools/patrols/cold-reader-evals/faults.ts';
import { claimsIn, findingsIn, foundByAny, report } from '../../../../tools/patrols/cold-reader-evals/score.ts';
import { assertSays } from '../../../support/says.ts';

/** A fault of the first copy: `tryPay` is called `spendIt` there. */
const FAULT: Fault = {
  copy: 1,
  kind: 'hides a part',
  says: 'it can refuse',
  renames: ['a.ts tryPay spendIt'],
  namesIfPlanted: ['spendIt'],
  namesIfRight: ['tryPay'],
};
const answer = (reading: string, ...findings: string[]) => ({
  reading,
  text: `COLD: yes\n\n## WRONG GUESSES\n${findings.map((f) => `- ${f}`).join('\n')}\n\nWORDS: none\nNAMES AND COMMENTS: none\nCHANGE: -`,
});

/** Ways to lay out a part, and the findings in it. */
const LAYOUTS: [string, string, string[]][] = [
  ['a list', 'WRONG GUESSES\n- a one\n- b two', ['- a one', '- b two']],
  ['numbers', '**WRONG GUESSES** (worst first)\n\n1. a one\n2. b two', ['1. a one', '2. b two']],
  ['numbers with a bracket', 'WRONG GUESSES\n1) a one\n2) b two', ['1) a one', '2) b two']],
  ['bold numbers', 'WRONG GUESSES\n**1.** a one\n**2.** b two', ['**1.** a one', '**2.** b two']],
  ['headings', '## 3. WRONG GUESSES\n### 1. a\none\n### 2. b\ntwo', ['### 1. a one', '### 2. b two']],
  ['a list in a list', '- WRONG GUESSES:\n  - a\n    - one\n  - b', ['- a - one', '- b']],
  ['a list under each number', 'WRONG GUESSES\n1. a\n- one\n2. b\n- two', ['1. a - one', '2. b - two']],
  ['groups', 'WRONG GUESSES\nUntrue comments:\n- a\n\n**Vague names** (worst first)\n\n- b', ['- a', '- b']],
  [
    'groups of another kind',
    'WRONG GUESSES\n**Untrue comments**\n1. a\n2. b\n\n**Vague names**\n- c',
    ['1. a', '2. b', '- c'],
  ],
  ['more lines', 'WRONG GUESSES\n- a\none\n\n- b\n  two', ['- a one', '- b two']],
];
for (const [layout, part, findings] of LAYOUTS)
  test(`findings are told apart in ${layout}`, () =>
    assert.deepEqual(findingsIn('1-a', `${part}\nWORDS: none\nNAMES AND COMMENTS: none`), findings));

test('each part of an answer but the change has findings', () =>
  assert.deepEqual(
    findingsIn('1-a', 'COLD: yes\n- no\nWRONG GUESSES\n- a\nWORDS\n- b\nNAMES AND COMMENTS\n- c\nCHANGE\n- no'),
    ['- a', '- b', '- c'],
  ));

test('"none" is no finding', () =>
  assert.deepEqual(findingsIn('1-a', 'WRONG GUESSES: none.\nWORDS\n\nNone\n- NAMES AND COMMENTS:\n- c'), ['- c']));

/** What would otherwise count as having found nothing, or less. */
const ODD: [string, string][] = [
  ['no parts', 'I could not open the folder.'],
  ['a part missing', 'WRONG GUESSES\n- a\n**Words**\n- b\nNAMES AND COMMENTS\n- c'],
  ['paragraphs', 'WRONG GUESSES\n\na one\n\nb two\nWORDS: none\nNAMES AND COMMENTS: none'],
  ['text before a list', 'WRONG GUESSES\n**a**\n- one\nWORDS: none\nNAMES AND COMMENTS: none'],
  ['text between items', 'WRONG GUESSES\n- a\n\nIt also means b.\n\n- c\nWORDS: none\nNAMES AND COMMENTS: none'],
  ['another kind of list after the first', 'WRONG GUESSES\n1. a\n\n- b\n- c\nWORDS: none\nNAMES AND COMMENTS: none'],
  ['findings in the heading', 'WRONG GUESSES: a and b\nWORDS: none\nNAMES AND COMMENTS: none'],
];
for (const [what, text] of ODD)
  test(`an answer with ${what} is refused`, () =>
    assert.throws(() => findingsIn('1-b', text), /1-b should have a list/));

/** Lines that could be a group's, but name code. */
const CODE_ABOVE_A_LIST = ['**The name `land`**', '**Comments in claw.ts**', 'The function flyHome:'];
for (const line of CODE_ABOVE_A_LIST)
  test(`"${line}" above a list isn't dropped as a subheading`, () =>
    assert.throws(() => findingsIn('1-b', `WRONG GUESSES\n${line}\n- one\nWORDS: none\nNAMES AND COMMENTS: none`)));

test('a finding that names the fault waits to be judged', () => {
  const [claim] = claimsIn([FAULT], [answer('1-a', '`spendIt` refuses')]);
  assert.deepEqual([claim.findings, claim.isPlanted, claim.counts], [['- `spendIt` refuses'], true, null]);
});

test('the other copy is asked for the right name', () => {
  const [claim] = claimsIn([FAULT], [answer('2-a', '`tryPay` is vague', '`spendIt`')]);
  assert.deepEqual([claim.findings, claim.isPlanted, claim.counts], [['- `tryPay` is vague'], false, null]);
});

test('a fault that no finding names was not found', () =>
  assert.equal(claimsIn([FAULT], [answer('1-a', '`spendItAll`')])[0].counts, false));

test('a word is found in a longer name', () =>
  assert.deepEqual(claimsIn([{ ...FAULT, namesIfPlanted: ['haul'] }], [answer('1-a', '`everyHaul`')])[0].findings, [
    '- `everyHaul`',
  ]));

test('an untrue comment is also found by its file', () => {
  const comment: Fault = {
    ...FAULT,
    kind: 'untrue comment',
    edits: [{ file: 'sim/gear.ts', about: 'layMine', from: '', to: '' }],
  };
  assert.deepEqual(claimsIn([comment], [answer('1-a', 'gear.ts:59 is untrue', 'hull.ts:2')])[0].findings, [
    '- gear.ts:59 is untrue',
  ]);
});

/** Two readings of the first copy, of which one found the fault, and one of the second, which complained of the right name. */
const ANSWERS = [answer('1-a', '`spendIt`'), answer('1-b', 'x', 'y'), answer('2-a', '`tryPay`')];
const SORTED = claimsIn([FAULT], ANSWERS);
const JUDGED = [{ ...SORTED[0], counts: true }, SORTED[1], { ...SORTED[2], counts: true }];
const REPORT = report([FAULT], ANSWERS, JUDGED);

test('the report says how many faults one reading finds', () =>
  assertSays(REPORT, 'Planted faults found in one reading: 1 of 2 (50%).'));

test('the report says how many faults two readings find together', () =>
  assertSays(REPORT, 'In 2 readings together: 100%.'));

test('the report does not guess at more readings than there were', () =>
  assert.equal(REPORT.includes('In 3 readings'), false));

test('the report says how many right versions were reported', () =>
  assertSays(REPORT, 'Right versions reported with the same complaint: 1 of 1 (100%).'));

test('the report says how much was reported in all', () => assertSays(REPORT, 'Findings in an answer: 1, 2, 1.'));

test('the report has a line for each fault', () =>
  assertSays(REPORT, '| `spendIt`: it can refuse | hides a part | 1 of 2 | 1 of 1 |'));

test('the report counts each kind by itself', () => {
  const faults: Fault[] = [
    FAULT,
    { ...FAULT, kind: 'mixed words', namesIfPlanted: ['other'], namesIfRight: ['another'] },
  ];
  const [found, missed, ...others] = claimsIn(faults, [ANSWERS[0], ANSWERS[1], answer('2-a', 'x')]);
  assertSays(
    report(faults, [ANSWERS[0], ANSWERS[1], answer('2-a', 'x')], [{ ...found, counts: true }, missed, ...others]),
    '- hides a part: 1 of 2 (50%)',
    '- mixed words: 0 of 2 (0%)',
  );
});

test('there is no report while a claim is to be judged', () =>
  assert.throws(() => report([FAULT], ANSWERS, SORTED), /2 claims are still to be judged/));

test('a judgement in quotes is none', () => {
  const inQuotes = { ...JUDGED[0], counts: 'false' as unknown as boolean };
  assert.throws(() => report([FAULT], ANSWERS, [inQuotes, JUDGED[1], JUDGED[2]]), /1 claims are still to be judged/);
});

test('an answer that came after the claims were sorted is refused', () =>
  assert.throws(() => report([FAULT], [...ANSWERS, answer('2-b', 'x')], JUDGED), /sort them again/));

test('an answer that was replaced after the claims were sorted is refused', () =>
  assert.throws(() => report([FAULT], [answer('1-a', 'x'), ANSWERS[1], ANSWERS[2]], JUDGED), /sort them again/));

test('there is no report about one copy alone', () =>
  assert.throws(() => report([FAULT], ANSWERS.slice(0, 2), JUDGED.slice(0, 2)), /No answer about copy 2/));

for (const [n, found, of, chance] of [
  [1, 1, 3, 1 / 3],
  [2, 1, 3, 2 / 3],
  [2, 2, 3, 1],
  [2, 0, 3, 0],
])
  test(`${n} of ${of} readings have what ${found} found ${Math.round(100 * chance)}% of the time`, () =>
    assert.ok(Math.abs(foundByAny(n, found, of) - chance) < 1e-9));
