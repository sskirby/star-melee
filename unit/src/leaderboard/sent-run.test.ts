// What a run sent to the leaderboard has to be (src/leaderboard/sent-run.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { asSentRun, MAX_KEYS_LENGTH, type SentRun } from '../../../src/leaderboard/sent-run.ts';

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

test('a run of a day may be for two', () => {
  const run = { ...RUN, day: 3, partner: PARTNER };
  assert.deepEqual(asSentRun(run), run);
});

test('a run is taken as sent, without anything else in it', () => {
  assert.deepEqual(asSentRun({ ...RUN, extra: 1 }), RUN);
});

test('what cannot be a run is refused', () => {
  const bad: Record<keyof SentRun, unknown[]> = {
    release: ['dev', 'A'.repeat(40), `${RUN.release}\n`, undefined, `--${'a'.repeat(38)}`],
    ship: ['', '../x', 'a b', 5],
    seed: [-1, 1.5, 2 ** 32, '7', null],
    picks: [null, [-1], ['0'], Array(51).fill(0), { length: 1 }],
    keys: ['', 'a b', 'x'.repeat(MAX_KEYS_LENGTH + 4), 5],
    points: [-1, 0.5, NaN, '5'],
    day: [-1, 0.5, '5', null, 1e7],
    partner: [null, 5, {}, { ...PARTNER, ship: '../x' }, { ...PARTNER, picks: [-1] }, { ...PARTNER, keys: '' }],
  };
  for (const [field, values] of Object.entries(bad))
    for (const v of values) assert.equal(asSentRun({ ...RUN, [field]: v }), null, `${field}: ${v}`);
  for (const v of [null, undefined, 5, 'run', []]) assert.equal(asSentRun(v), null);
});
