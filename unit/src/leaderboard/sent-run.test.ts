// What a run sent to the leaderboard has to be (src/leaderboard/sent-run.ts).
import '../../support/no-network.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { asSentRun, besideAI, MAX_KEYS_LENGTH, type SentRun } from '../../../src/leaderboard/sent-run.ts';

const RUN: SentRun = {
  release: 'a'.repeat(40),
  ship: 'talon_interceptor',
  seed: 7,
  picks: [0, 2],
  keys: 'AAAA',
  points: 120,
};

const PARTNER = { ship: 'concord_explorer', picks: [1, 2], keys: 'BBBB' };

test("a run of two is taken with the partner's side of it, without anything else in it", () => {
  const sent = { ...RUN, partner: { ...PARTNER, online: true as const } };
  assert.deepEqual(asSentRun({ ...sent, partner: { ...sent.partner, extra: 1 } }), sent);
});

const WINGMAN = { ...PARTNER, keys: '', computer: 'easy' as const };

test('a run with a computer as wingman says how well that flew, and has no keys of it', () => {
  const sent = { ...RUN, partner: WINGMAN };
  assert.deepEqual(asSentRun(sent), sent);
});

test('a level that this page does not know is not said', () => {
  assert.equal(besideAI({ computer: 'superb' as 'hard' }), '');
});

test('a wingman was never online', () => {
  assert.deepEqual(asSentRun({ ...RUN, partner: { ...WINGMAN, online: true } }), { ...RUN, partner: WINGMAN });
});

test('a run of a day may be for two', () => {
  const run = { ...RUN, day: 3, partner: PARTNER };
  assert.deepEqual(asSentRun(run), run);
});

test('a run is taken as sent, without anything else in it', () => {
  assert.deepEqual(asSentRun({ ...RUN, extra: 1 }), RUN);
});

/** What makes it no run, for each thing that a run is made of. */
const NOT_RUNS: Record<keyof SentRun, [string, unknown][]> = {
  release: [
    ['of a copy that GitHub did not build', 'dev'],
    ['with a release in capitals', 'A'.repeat(40)],
    ['with a line break after its release', `${RUN.release}\n`],
    ['without a release', undefined],
    ['with dashes in its release', `--${'a'.repeat(38)}`],
  ],
  ship: [
    ['with a ship without a name', ''],
    ['with a path for a ship', '../x'],
    ['with a space in its ship', 'a b'],
    ['with a number for a ship', 5],
  ],
  seed: [
    ['with a seed below zero', -1],
    ['with half a seed', 1.5],
    ['with a seed that is too big', 2 ** 32],
    ['with a text for a seed', '7'],
    ['with no seed', null],
  ],
  picks: [
    ['with no list of choices', null],
    ['with a choice below zero', [-1]],
    ['with a text for a choice', ['0']],
    ['with too many choices', Array(51).fill(0)],
    ['with choices that only have a length', { length: 1 }],
  ],
  keys: [
    ['with no keys pressed', ''],
    ['with a space in its keys', 'a b'],
    ['with more keys than any run', 'x'.repeat(MAX_KEYS_LENGTH + 4)],
    ['with a number for keys', 5],
  ],
  points: [
    ['with points below zero', -1],
    ['with half a point', 0.5],
    ['with points that are no number', NaN],
    ['with a text for points', '5'],
  ],
  day: [
    ['of a day below zero', -1],
    ['of half a day', 0.5],
    ['with a text for a day', '5'],
    ['of no day that is a number', null],
    ['of a day too far off', 1e7],
  ],
  partner: [
    ['with nothing for a partner', null],
    ['with a number for a partner', 5],
    ['with an empty partner', {}],
    ['with a path for the ship of the partner', { ...PARTNER, ship: '../x' }],
    ['with a choice below zero of the partner', { ...PARTNER, picks: [-1] }],
    ['with no keys of the partner', { ...PARTNER, keys: '' }],
    ['with keys of a wingman', { ...WINGMAN, keys: 'BBBB' }],
    ['with a wingman of a level that there is not', { ...WINGMAN, computer: 'superb' }],
    ['with a wingman of no level', { ...WINGMAN, computer: false }],
  ],
};
for (const [field, values] of Object.entries(NOT_RUNS))
  for (const [what, value] of values) {
    test(`a run ${what} is refused`, () => assert.equal(asSentRun({ ...RUN, [field]: value }), null));
  }

for (const [what, sent] of [
  ['nothing', null],
  ['nothing at all', undefined],
  ['a number', 5],
  ['a word', 'run'],
  ['an empty list', []],
] as const) {
  test(`${what} is no run`, () => assert.equal(asSentRun(sent), null));
}
