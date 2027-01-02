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
  planted: ['spendIt'],
  right: ['tryPay'],
};
const answer = (reading: string, ...findings: string[]) => ({
  reading,
  text: `COLD: yes\n\nSCORE: 1 of 2\n\n## WRONG GUESSES\n${findings.map((f) => `- ${f}`).join('\n')}\n\nCHANGE: none`,
});

const ANSWER = `COLD: yes
- not a finding
**WRONG GUESSES**
1. \`a\`: one
   and more
2. \`b\`: two

WORDS
- c
CHANGE
- d`;

test('the findings are the items of every list from the wrong guesses to the change', () =>
  assert.deepEqual(findingsIn(ANSWER), ['1. `a`: one and more', '2. `b`: two', '- c']));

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
  assert.deepEqual(claimsIn([{ ...FAULT, planted: ['haul'] }], [answer('1-a', '`everyHaul`')])[0].findings, [
    '- `everyHaul`',
  ]));

test('there is no report while a claim is to be judged', () => {
  const answers = [answer('1-a', '`spendIt`')];
  assert.throws(() => report([FAULT], answers, claimsIn([FAULT], answers)), /1 claims are still to be judged/);
});

test('the report tells faults found from right versions reported', () => {
  const answers = [answer('1-a', '`spendIt`'), answer('1-b', 'x', 'y'), answer('2-a', '`tryPay`')];
  const claims = claimsIn([FAULT], answers).map((c) => ({ ...c, counts: c.isPlanted && c.counts === null }));
  assertSays(
    report([FAULT], answers, claims),
    'Planted faults found in one reading: 1 of 2 (50%).',
    'In 2 readings together: 100%.',
    'Right versions reported with the same complaint: 0 of 1 (0%).',
    'Findings in an answer: 1, 2, 1.',
    '| `spendIt`: it can refuse | hides a part | 1 of 2 | 0 of 1 |',
  );
});

for (const [n, found, of, chance] of [
  [1, 1, 3, 1 / 3],
  [2, 1, 3, 2 / 3],
  [2, 2, 3, 1],
  [2, 0, 3, 0],
])
  test(`${n} of ${of} readings have what ${found} found ${Math.round(100 * chance)}% of the time`, () =>
    assert.ok(Math.abs(foundByAny(n, found, of) - chance) < 1e-9));
